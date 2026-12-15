// Optional, isolated integration test. No connection string argument, no hosted DB.
// Uses an ephemeral loopback port, temporary SCRAM users and a process-only TLS root.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { createServer } from 'node:net';
import { setDefaultCACertificates } from 'node:tls';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { createService } from '../server.mjs';
import { configuredLedger, digest } from '../demo/ledger.mjs';

delete process.env.DATABASE_URL;
for (const k of Object.keys(process.env)) {
  if (/^(PG|TRIAL_|ENQUIRY_|NEON_)/i.test(k)) delete process.env[k];
}
const host = '127.0.0.1';
const socket = createServer().listen(0, host);
await once(socket, 'listening');
const { port } = socket.address();
await new Promise((done) => socket.close(done));

const cache = resolve('.cache');
mkdirSync(cache, { recursive: true });
const root = mkdtempSync(join(cache, 'pg-test-'));
const data = join(root, 'data');
const rand = () => randomBytes(32).toString('hex');
const password = rand(),
  login = rand(),
  first = rand(),
  second = rand();
const bin = (name) => join(process.env.POSTGRES_BIN || '', name);
const run = (file, args) =>
  execFileSync(file, args, {
    cwd: root,
    windowsHide: true,
    stdio: 'pipe',
    timeout: 30000,
  });
const cluster = {
  host,
  port,
  user: 'qa_root',
  database: 'postgres',
  password,
  connectionTimeoutMillis: 1500,
  query_timeout: 4000,
};
let child,
  owner,
  appLogin,
  stage = 'initialization';
const stopTasks = new Set();
function pass(name) {
  console.log('PASS', name);
}
const read = (name) => readFileSync(new URL('../demo/' + name, import.meta.url), 'utf8');
const url =
  'postgresql://tp_trial_api:' +
  login +
  '@' +
  host +
  ':' +
  port +
  '/demo?sslmode=require&channel_binding=require';
const env = { DATABASE_URL: url, NODE_ENV: 'production', RENDER: 'true', DEMO_BIND: '0.0.0.0' };
async function connect(config) {
  const db = new pg.Client(config);
  await db.connect();
  return db;
}
async function start() {
  child = spawn(bin('postgres'), ['-D', data], {
    cwd: root,
    windowsHide: true,
    stdio: 'ignore',
  });
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw Error('startup');
    try {
      return await connect(cluster);
    } catch {
      await delay(125);
    }
  }
  throw Error('timeout');
}
function stop() {
  if (child && child.exitCode === null) run(bin('pg_ctl'), ['-D', data, 'stop', '-m', 'fast', '-w']);
  child = undefined;
}
async function service() {
  const server = createService({ env });
  server.listen(0, host);
  await once(server, 'listening');
  const address = 'http://' + host + ':' + server.address().port;
  const close = async () => {
    stopTasks.delete(close);
    const done = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await done;
  };
  stopTasks.add(close);
  async function post(path, body, key = first) {
    const res = await fetch(address + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    assert(![login, key, digest(key), 'tp_private', 'postgresql://'].some((s) => text.includes(s)));
    return { status: res.status, ...JSON.parse(text) };
  }
  const out = {
    post,
    close,
    available: async () => (await (await fetch(address + '/availability')).json()).trial,
  };
  return out;
}
async function verifyReady(expected) {
  const ledger = configuredLedger(env);
  try {
    assert.equal(await ledger.ready(), expected);
  } finally {
    await ledger.close();
  }
}

try {
  stage = 'initdb';
  writeFileSync(join(root, 'pw'), password + '\n', { mode: 0o600 });
  run(bin('initdb'), [
    '-D',
    data,
    '-U',
    'qa_root',
    '-A',
    'scram-sha-256',
    '--pwfile=' + join(root, 'pw'),
    '--no-locale',
    '-E',
    'UTF8',
  ]);
  stage = 'local TLS';
  run(process.env.OPENSSL_EXE || 'openssl', [
    'req',
    '-x509',
    '-nodes',
    '-newkey',
    'rsa:2048',
    '-keyout',
    join(data, 'server.key'),
    '-out',
    join(data, 'server.crt'),
    '-days',
    '1',
    '-subj',
    '/CN=localhost',
    '-addext',
    'subjectAltName=IP:127.0.0.1',
  ]);
  const ca = readFileSync(join(data, 'server.crt'), 'utf8');
  cluster.ssl = { rejectUnauthorized: true, ca };
  appendFileSync(
    join(data, 'postgresql.conf'),
    "\nlisten_addresses='127.0.0.1'\nport=" +
      port +
      "\nssl=on\nunix_socket_directories=''\nmax_connections=20\nshared_buffers='16MB'\nlog_min_error_statement=panic\n"
  );
  writeFileSync(join(data, 'pg_hba.conf'), 'hostssl all all 127.0.0.1/32 scram-sha-256\n');
  stage = 'database startup';
  const rootDb = await start();
  console.log('PostgreSQL', (await rootDb.query('SHOW server_version')).rows[0].server_version);
  stage = 'dedicated database';
  await rootDb.query("CREATE ROLE qa_owner LOGIN CREATEROLE PASSWORD '" + password + "'");
  await rootDb.query('CREATE DATABASE demo OWNER qa_owner');
  await rootDb.end();
  owner = await connect({ ...cluster, user: 'qa_owner', database: 'demo' });
  stage = 'original migration';
  await owner.query(read('trial.sql'));
  await owner.query('INSERT INTO tp_private.trials (customer_id,token,used) VALUES ($1,$2,3)', [
    'existing',
    digest(rand()),
  ]);
  stage = 'restricted login migration';
  await owner.query(read('neon.sql'));
  await owner.query("ALTER ROLE tp_trial_api PASSWORD '" + login + "'");
  assert.equal(
    (await owner.query("SELECT used FROM tp_private.trials WHERE customer_id='existing'")).rows[0].used,
    3
  );
  pass('both migrations as non-superuser, preserving prior usage');
  stage = 'untrusted certificate';
  await verifyReady(false);
  setDefaultCACertificates([ca]);
  stage = 'restricted role preflight';
  const api = (appLogin = await connect({
    ...cluster,
    database: 'demo',
    user: 'tp_trial_api',
    password: login,
  }));
  const check = (await api.query(read('verify-trial.sql'))).rows[0];
  assert(check?.restricted);
  assert(check.persistent);
  assert(check.restricted_function);
  await verifyReady(true);
  stage = 'operator db:check';
  const cli = execFileSync(process.execPath, ['demo/check-db.mjs'], {
    windowsHide: true,
    env: { ...process.env, ...env, NODE_EXTRA_CA_CERTS: join(data, 'server.crt') },
    stdio: 'pipe',
    encoding: 'utf8',
    timeout: 15000,
  });
  assert(cli.startsWith('PASS:') && !cli.includes(login));
  pass('TLS certificate verification, SCRAM channel binding and read-only db:check');
  stage = 'permissions';
  for (const sql of [
    'SELECT * FROM tp_private.trials',
    'UPDATE tp_private.trials SET used=0 WHERE false',
    'DELETE FROM tp_private.trials WHERE false',
    'INSERT INTO tp_private.trials DEFAULT VALUES',
    'CREATE TABLE public.unwanted (a integer)',
    'CREATE TEMP TABLE unwanted (a integer)',
    'CREATE SCHEMA unwanted',
    'SET ROLE qa_owner',
  ])
    await assert.rejects(api.query(sql), { code: '42501' });
  await api.end();
  appLogin = undefined;
  await owner.query('GRANT SELECT ON tp_private.trials TO tp_trial_api');
  await verifyReady(false);
  await owner.query('REVOKE SELECT ON tp_private.trials FROM tp_trial_api');
  await owner.query('GRANT EXECUTE ON FUNCTION public.tp_trial(text,integer) TO PUBLIC');
  await verifyReady(false);
  await owner.query('REVOKE EXECUTE ON FUNCTION public.tp_trial(text,integer) FROM PUBLIC');
  await owner.query('ALTER ROLE tp_trial_api INHERIT');
  await verifyReady(false);
  await owner.query('ALTER ROLE tp_trial_api NOINHERIT');
  const original = read('trial.sql').split('CREATE FUNCTION ')[1].split('$$;')[0];
  await owner.query(
    'CREATE OR REPLACE FUNCTION ' + original.replace('DECLARE', '-- changed\nDECLARE') + '$$;'
  );
  await verifyReady(false);
  await owner.query('CREATE OR REPLACE FUNCTION ' + original + '$$;');
  await verifyReady(true);
  pass('direct access and DDL denied, excess privileges rejected');
  stage = 'customer setup';
  await owner.query('INSERT INTO tp_private.trials(customer_id,token) VALUES ($1,$2), ($3,$4)', [
    'customer-a',
    digest(first),
    'customer-b',
    digest(second),
  ]);
  const a = await service(),
    b = await service();
  assert((await a.available()) && (await b.available()));
  const input = {
    currency: 'USD',
    goal: 'profit',
    items: [{ name: 'Assembly', price: '24.50', cost: '14.10', min: 0, max: 8 }],
    minimum: 1,
    budget: '100',
    resources: [],
  };
  const solve = (svc, expected, data = input, token = first) =>
    svc.post('/trial/solve', { input: data, expected }, token);
  stage = 'uncharged requests';
  assert.equal((await solve(a, 0, input, rand())).status, 401);
  assert.equal((await solve(a, 0, { ...input, minimum: 30 })).status, 422);
  assert.equal((await solve(b, 0, { ...input, currency: 'EUR' })).status, 400);
  assert.equal((await a.post('/plan', { market: 'uk', limit: 35 })).status, 200);
  assert.equal((await b.post('/trial/status', {})).used, 0);
  stage = 'custom optima';
  const plan = await solve(a, 0);
  assert.equal(plan.used, 1);
  const evidence = { input, file: plan.file, issued: plan.issued, id: 1, signature: plan.signature };
  assert.equal((await b.post('/trial/check', evidence)).valid, true);
  assert.equal((await solve(b, 0)).status, 409);
  assert.equal((await solve(b, 1, { ...input, currency: 'GBP', goal: 'cost', minimum: 3 })).used, 2);
  assert.equal((await solve(a, 2)).used, 3);
  assert.equal((await solve(b, 3)).used, 4);
  stage = 'concurrent fifth calculation';
  const attempts = await Promise.all([solve(a, 4), solve(b, 4), solve(a, 4), solve(b, 4)]);
  assert.equal(attempts.filter((r) => r.file && r.used === 5).length, 1);
  assert.equal(attempts.filter((r) => !r.file && [403, 409].includes(r.status)).length, 3);
  assert.equal((await solve(b, 5)).status, 403);
  assert.equal((await a.post('/trial/status', {}, second)).used, 0);
  pass('four simultaneous final-slot requests across two services, exactly one success');
  stage = 'rotation';
  const replacement = rand();
  await owner.query('UPDATE tp_private.trials SET token=$1 WHERE customer_id=$2', [
    digest(replacement),
    'customer-a',
  ]);
  const stored = (await owner.query('SELECT * FROM tp_private.trials')).rows;
  assert.deepEqual(Object.keys(stored[0]), ['customer_id', 'token', 'seal', 'used']);
  const storedText = JSON.stringify(stored);
  assert(
    ![first, second, replacement, input.items[0].name, plan.signature].some((x) => storedText.includes(x))
  );
  await owner.end();
  owner = undefined;
  await a.close();
  await b.close();
  stop();
  stage = 'offline trial';
  const offline = await service();
  assert.equal(await offline.available(), false);
  assert.equal((await solve(offline, 0, input, second)).status, 503);
  assert.equal((await offline.post('/plan', { market: 'us', limit: 48 })).status, 200);
  await offline.close();
  stage = 'restart database and application';
  await (await start()).end();
  const resumed = await service();
  assert.equal((await resumed.post('/trial/status', {})).status, 401);
  assert.equal((await solve(resumed, 0, input, replacement)).status, 403);
  assert.equal((await resumed.post('/trial/check', evidence, replacement)).valid, true);
  assert.equal((await resumed.post('/trial/status', {}, replacement)).used, 5);
  assert.equal((await solve(resumed, 0, input, second)).used, 1);
  pass('restart, credential rotation, proof replay, distinct accounts and fail-closed outage');
} catch (err) {
  const code = /^[0-9A-Z]{5}$/.test(err.code) ? err.code : 'check failed';
  console.error(
    'FAIL',
    stage,
    code,
    err.stack
      ?.split('\n')
      .find((line) => line.includes('at file:'))
      ?.match(/:(\d+):\d+/)?.[1] || ''
  );
  process.exitCode = 1;
} finally {
  for (const close of stopTasks) await close();
  await appLogin?.end();
  await owner?.end();
  stop();
  if (dirname(root) === cache && root.startsWith(join(cache, 'pg-test-')))
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
