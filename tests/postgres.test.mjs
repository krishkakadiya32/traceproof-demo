import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { configuredLedger } from '../demo/ledger.mjs';

test('PostgreSQL accepts one restricted TLS ledger and rejects unsafe or competing settings offline', async () => {
  const secret = randomBytes(16).toString('hex');
  const base = 'postgresql://tp_trial_api:' + secret + '@db.example.invalid/demo';
  const rendered = { NODE_ENV: 'production', RENDER: 'true', DEMO_BIND: '0.0.0.0' };
  for (const spec of [
    '',
    '?sslmode=require&channel_binding=require',
    '?sslmode=verify-full&sslrootcert=system',
  ]) {
    const ledger = configuredLedger({ ...rendered, DATABASE_URL: base + spec });
    assert.equal(typeof ledger?.ready, 'function');
    assert(!JSON.stringify(ledger).includes(secret));
    await ledger.close();
  }
  for (const value of [
    secret,
    base.replace('postgresql:', 'http:'),
    base.replace('tp_trial_api', 'owner'),
    base.replace(secret, ''),
    base.replace('/demo', ''),
    base + '#value',
    ...[
      'sslmode=disable',
      'sslmode=no-verify',
      'channel_binding=disable',
      'host=override',
      'sslkey=file',
      'options=params',
      'sslmode=require&sslmode=verify-full',
    ].map((q) => base + '?' + q),
  ]) {
    assert.equal(configuredLedger({ ...rendered, DATABASE_URL: value }), null);
  }
  for (const other of [
    { TRIAL_DB: 'file' },
    { TRIAL_RPC_TOKEN: secret },
    { TRIAL_RPC_URL: 'https://example.invalid/' },
  ]) {
    assert.equal(configuredLedger({ DATABASE_URL: base, ...other }), null);
  }
});
