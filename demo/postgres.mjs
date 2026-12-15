import { readFileSync } from 'node:fs';
import { getCACertificates } from 'node:tls';
import pg from 'pg';

const load = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const preflight = load('./verify-trial.sql');
const reviewed = load('./trial.sql').split('$$')[1];
const unavailable = () => new Error('Trial database unavailable.');

// pg enables PLUS when offered. If the URL explicitly requires it, fail closed
// before running SQL unless the pinned driver negotiated that mechanism.
class TrialClient extends pg.Client {
  constructor(options) {
    super(options);
    this.connection.once('authenticationSASLContinue', () => {
      this.bound = this.saslSession?.mechanism === 'SCRAM-SHA-256-PLUS';
    });
  }
}

function connection(value) {
  // Do not pass the URL back to pg. Its query parameters can override TLS
  // options, load files or replace connection fields.
  const url = new URL(value);
  const args = url.searchParams;
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !url.hostname ||
    url.hash ||
    user !== 'tp_trial_api' ||
    !password ||
    password.includes('\0') ||
    !database ||
    /[\/\0]/.test(database) ||
    url.port === '0' ||
    [...args.keys()].some(
      (k) => !['sslmode', 'channel_binding', 'sslrootcert'].includes(k) || args.getAll(k).length !== 1
    ) ||
    ![null, 'verify-full', 'require'].includes(args.get('sslmode')) ||
    ![null, 'prefer', 'require'].includes(args.get('channel_binding')) ||
    ![null, 'system'].includes(args.get('sslrootcert'))
  )
    throw unavailable();
  const requireBinding = args.get('channel_binding') === 'require';
  return {
    Client: TrialClient,
    host: url.hostname,
    port: Number(url.port || 5432),
    user,
    password,
    database,
    ssl: {
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      ...(args.get('sslrootcert') === 'system' ? { ca: getCACertificates('system') } : {}),
    },
    enableChannelBinding: true,
    max: 2,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 6000,
    query_timeout: 5000,
    async onConnect(client) {
      if (!client.connection.stream.authorized || (requireBinding && !client.bound)) throw unavailable();
      await verify(client);
    },
  };
}

async function verify(client) {
  const {
    rows: [row],
  } = await client.query(preflight);
  if (
    !row?.restricted ||
    !row.persistent ||
    !row.restricted_function ||
    !reviewed ||
    row.body?.replaceAll('\r\n', '\n') !== reviewed
  )
    throw unavailable();
}

// Only the digest and expected count may cross this boundary. A single statement
// performs each conditional write. Never retry a write after an ambiguous timeout.
export function postgresTransport(value) {
  let pending,
    validUntil = 0,
    online = false;
  const pool = new pg.Pool(connection(value));
  function failed() {
    online = false;
    validUntil = Date.now() + 5000;
  }
  pool.on('error', failed); // Never log connection details or raw database errors.
  async function ready() {
    if (Date.now() < validUntil) return online;
    pending ??= verify(pool)
      .then(() => {
        online = true;
        validUntil = Date.now() + 30000;
      }, failed)
      .finally(() => {
        pending = undefined;
      });
    await pending;
    return online;
  }
  return {
    ready,
    async rpc(token, expected) {
      if (!(await ready())) throw unavailable();
      try {
        const result = await pool.query('SELECT public.tp_trial($1::text, $2::integer) AS account', [
          token,
          expected,
        ]);
        return result.rows[0].account;
      } catch {
        failed();
        throw unavailable();
      }
    },
    close: () => pool.end(),
  };
}
