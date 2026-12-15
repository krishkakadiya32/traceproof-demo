import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { postgresTransport } from './postgres.mjs';
import { error } from './request.mjs';

export const total = 5;
export const digest = (text) => createHash('sha256').update(text).digest('hex');
export const offline = () =>
  error(503, 'Custom trials are unavailable. You can still explore the guided examples.');
const hex = /^[a-f0-9]{64}$/;
function database(path) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(path, { timeout: 1200 });
  db.exec('PRAGMA synchronous = FULL');
  return db;
}

// Administrative operation only. Retain the stable customer reference on rotation.
export function provision(path, reference, rotate = false) {
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(reference))
    throw Error('Supply a stable, non-personal customer reference.');
  const id = digest(reference.toLowerCase()),
    key = randomBytes(32).toString('hex');
  const db = database(path);
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS trial (id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, seal TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND 5)) STRICT'
    );
    if (rotate) {
      if (!db.prepare('UPDATE trial SET token=? WHERE id=?').run(digest(key), id).changes)
        throw Error('Unknown customer.');
    } else if (
      !db
        .prepare('INSERT OR IGNORE INTO trial (id,token,seal) VALUES (?,?,?)')
        .run(id, digest(key), randomBytes(32).toString('hex')).changes
    )
      throw Error('Customer already enrolled. Rotate the invitation to keep their existing count.');
    return key;
  } finally {
    db.close();
  }
}

export function sqliteLedger(path) {
  if (!path || !existsSync(path)) throw offline();
  const db = database(path);
  const get = db.prepare('SELECT used,seal FROM trial WHERE token=?');
  const increment = db.prepare(
    'UPDATE trial SET used=used+1 WHERE token=? AND used=? AND used<5 RETURNING used,seal'
  );
  return {
    lookup: (token) => get.get(token),
    charge: (token, expected) => increment.get(token, expected),
    close: () => db.close(),
  };
}

export function secureUrl(text) {
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search) return url;
  } catch {}
  return null;
}

// Optional PostgREST transport. The function runs under a dedicated restricted
// service role. Only a token hash and the expected usage count cross this boundary.
export function remoteLedger(url, key, send = fetch) {
  const endpoint = secureUrl(url);
  if (!endpoint || !key || key.length < 24) throw offline();
  return checkedLedger({
    async rpc(token, expected) {
      const res = await send(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token_hash: token, expected_used: expected }),
      });
      if (!res.ok) throw offline();
      return res.json();
    },
  });
}

function checkedLedger({ rpc, ready, close }) {
  async function request(token, expected) {
    try {
      if (
        !hex.test(token) ||
        (expected !== null && (!Number.isInteger(expected) || expected < 0 || expected >= total))
      )
        throw offline();
      const data = await rpc(token, expected);
      if (data === null) return null;
      if (
        typeof data.seal !== 'string' ||
        !Number.isInteger(data.used) ||
        data.used < 0 ||
        data.used > total ||
        !hex.test(data.seal) ||
        (expected !== null && data.used !== expected + 1)
      )
        throw offline();
      return data;
    } catch {
      throw offline();
    }
  }
  return { lookup: (token) => request(token, null), charge: request, ready, close };
}

export function configuredLedger(env) {
  try {
    const rpc = env.TRIAL_RPC_URL || env.TRIAL_RPC_TOKEN;
    // Refuse ambiguous settings instead of resetting an account on a different ledger.
    if ([env.DATABASE_URL, rpc, env.TRIAL_DB].filter(Boolean).length > 1) return null;
    if (env.DATABASE_URL) return checkedLedger(postgresTransport(env.DATABASE_URL));
    if (rpc) return remoteLedger(env.TRIAL_RPC_URL, env.TRIAL_RPC_TOKEN);
    if (env.TRIAL_DB && !env.RENDER && env.NODE_ENV !== 'production' && env.DEMO_BIND !== '0.0.0.0')
      return sqliteLedger(env.TRIAL_DB);
  } catch {}
  return null;
}
