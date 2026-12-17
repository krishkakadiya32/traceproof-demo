import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';

import { join } from 'node:path';
import { createService } from '../server.mjs';
import { enquiries } from '../demo/enquiry.mjs';
import { customModel } from '../demo/custom-input.mjs';
import { calculateCustom } from '../demo/custom.mjs';
import { configuredLedger, remoteLedger, provision, digest } from '../demo/ledger.mjs';
import { checkDecisionFile } from '../src/server/decision_review.mjs';
import { describe, checkedReport } from '../public/custom-report.js';
import { publication } from '../public/publication.js';
import { workbook } from '../public/workbook.js';
import { PDFDocument } from '../public/vendor/pdf-lib.js';
import { unzipSync, strFromU8 } from '../public/vendor/fflate.js';

function model() {
  return {
    currency: 'USD',
    goal: 'profit',
    items: [
      { name: 'Workshop A', price: '11.11', cost: '3.21', min: 0, max: 9 },
      { name: 'Workshop B', price: '15.61', cost: '5.18', min: 0, max: 7 },
    ],
    minimum: 3,
    budget: '33.75',
    resources: [{ name: 'Packing', unit: 'hours', limit: '16.75', use: ['2.25', '3.75'] }],
  };
}

async function start(t, opts = {}) {
  const s = createService({ env: {}, ...opts });
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const base = 'http://127.0.0.1:' + s.address().port;
  const close = () =>
    new Promise((resolve) => {
      if (!s.listening) return resolve();
      s.close(resolve);
      s.closeAllConnections();
    });
  (t.release ??= []).push(close);
  t.after(close);
  async function post(path, data, token = '') {
    const r = await fetch(base + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return { status: r.status, ...(await r.json()) };
  }
  return { post, close, base };
}
function database(t) {
  const dir = mkdtempSync(join(process.cwd(), 'traceproof-demo-'));
  t.after(async () => {
    for (const close of t.release || []) await close();
    rmSync(dir, { recursive: true, force: true });
  });
  return join(dir, 'trial.sqlite');
}
test('exactly five custom optima per identity across restarts, simultaneous tabs and key rotation', async (t) => {
  const path = database(t),
    key = provision(path, 'abc123'),
    other = provision(path, 'other');
  const opts = { env: { TRIAL_DB: path } };
  const a = await start(t, opts),
    b = await start(t, opts);
  const input = model();
  const solve = (server, expected, k = key) => server.post('/trial/solve', { input, expected }, k);
  assert.equal((await solve(a, 0, '')).status, 401);
  assert.equal((await solve(a, 0, other)).used, 1);
  for (const bad of [
    { ...input, minimum: 80 },
    { ...input, minimum: 1.5 },
    { ...input, extra: 'x' },
  ]) {
    const out = await a.post('/trial/solve', { input: bad, expected: 0 }, key);
    assert([400, 422].includes(out.status));
  }
  assert.equal((await a.post('/trial/status', {}, key)).used, 0);
  const sample = await a.post('/plan', { market: 'uk', limit: 35 });
  assert.equal(sample.amount, 218.75);
  const first = await solve(a, 0);
  assert.equal(first.used, 1);
  const evidence = {
    input,
    file: first.file,
    signature: first.signature,
    id: first.used,
    issued: first.issued,
  };
  assert.equal((await b.post('/trial/check', evidence, key)).valid, true);
  assert.equal((await b.post('/trial/check', evidence, other)).valid, false);
  const altered = structuredClone(evidence);
  altered.file.summary.value = '0';
  assert.equal((await b.post('/trial/check', altered, key)).valid, false);
  assert.equal((await solve(a, 0)).status, 409);
  for (const expected of [1, 2, 3]) assert.equal((await solve(b, expected)).used, expected + 1);
  const race = await Promise.all([solve(a, 4), solve(b, 4), solve(b, 4)]);
  assert.equal(race.filter((r) => r.file).length, 1);
  assert.equal(race.find((r) => r.file).used, 5);
  await a.close();
  await b.close();
  assert.throws(() => provision(path, 'ABC123'));
  const rotated = provision(path, 'abc123', true);
  const after = await start(t, opts);
  assert.equal((await solve(after, 0, key)).status, 401);
  assert.equal((await solve(after, 0, rotated)).status, 403);
  assert.equal((await solve(after, 5, rotated)).status, 403);
  assert.equal((await after.post('/trial/check', evidence, rotated)).valid, true);
  assert.equal((await after.post('/trial/status', {}, rotated)).used, 5);
  assert.equal((await after.post('/trial/status', {}, other)).used, 1);
  const stored = readFileSync(path);
  for (const data of [input.items[0].name, JSON.stringify(input), first.signature, key, rotated])
    assert(!stored.includes(data));
});
test('bounded input schema rejects incomplete models, precision loss, excess sizes and duplicate names', () => {
  const base = model(),
    item = base.items[0],
    row = base.resources[0];
  for (const invalid of [
    { currency: 'EUR' },
    { goal: 'other' },
    { minimum: -1 },
    { budget: '1.234' },
    { budget: '1e2' },
    { items: [] },
    { items: Array(5).fill(item) },
    { items: [item, item] },
    { resources: Array(4).fill(row) },
    { resources: [{ ...row, use: ['5'] }] },
    { goal: 'cost', minimum: 0 },
    ...['=X', '<abc>', '   ', 'x'.repeat(23)].map((name) => ({ items: [{ ...item, name }, base.items[1]] })),
    ...[
      { min: 15 },
      { max: 501 },
      { cost: '0.009' },
      { max: 2.4 },
      { price: '-0.01' },
      { price: 1.001 },
      { extra: 0 },
    ].map((change) => ({ items: [{ ...item, ...change }, base.items[1]] })),
  ])
    assert.throws(() => customModel({ ...base, ...invalid }), { status: 400 });
});
test('customer decisions match independent whole-unit enumeration in cents and pence', () => {
  for (const currency of ['USD', 'GBP'])
    for (const goal of ['profit', 'cost'])
      for (let target = 0; target < 9; target++) {
        const input = { ...model(), currency, goal, minimum: target + 1 };
        let best = null;
        for (let x = 0; x <= 9; x++)
          for (let y = 0; y <= 7; y++) {
            const cost = 321 * x + 518 * y;
            if (x + y < input.minimum || cost > 3375 || 225 * x + 375 * y > 1675) continue;
            const value = goal === 'cost' ? cost : 1111 * x + 1561 * y - cost;
            if (best === null || (goal === 'cost' ? value < best : value > best)) best = value;
          }
        const out = calculateCustom({ task: 'custom', input });
        if (best === null) {
          assert(out.infeasible);
          continue;
        }
        assert(checkDecisionFile(out.file, customModel(input)).valid);
        const [num, den = 1] = out.file.summary.value.split('/').map(Number);
        assert.equal(num * 100, best * den);
      }
});
test('custom PDF and Excel output cover one to four items, negative, zero and positive totals', async () => {
  for (let count = 1; count <= 4; count++) {
    const input = model();
    input.minimum = 1;
    input.currency = count % 2 ? 'USD' : 'GBP';
    input.budget = count === 1 ? null : '99999999';
    input.items = Array.from({ length: count }, (_, i) => ({
      name: 'W'.repeat(21) + i,
      min: 0,
      max: 10,
      price: count === 1 ? '0' : count === 2 ? '1' : '99999',
      cost: '1',
    }));
    input.resources = Array.from({ length: count - 1 }, (_, i) => ({
      name: 'W'.repeat(17) + i,
      unit: 'days',
      limit: '50',
      use: input.items.map(() => '1.25'),
    }));
    const { file } = calculateCustom({ input, task: 'custom' });
    const entry = { id: 1, evidence: { input, file }, date: new Date() };
    const custom = describe(entry, entry);
    const r = await checkedReport({
      custom,
      recheck: async () => assert(checkDecisionFile(file, customModel(input)).valid),
    });
    const doc = await publication(r);
    assert.equal((await PDFDocument.load(doc.bytes)).getPageCount(), 2);
    assert(doc.pages[0].commands.some((c) => c[2] === r.money(r.amount)));
    assert.equal(r.amount, count === 1 ? -1 : count === 2 ? 0 : 99998 * 10 * count);
    const zip = unzipSync(workbook(r));
    const values = strFromU8(zip['xl/worksheets/sheet1.xml']);
    assert(values.includes('<v>' + r.amount + '</v>'));
    assert(!/NaN|undefined|Illustrative/.test(values));
    assert(strFromU8(zip['xl/worksheets/sheet2.xml']).includes(r.receipt));
  }
});
test('hosted mode never falls back to ephemeral files, and remote counter accepts only opaque usage data', async (t) => {
  const path = database(t),
    token = digest(provision(path, 'test'));
  for (const env of [{}, { RENDER: 'true' }, { NODE_ENV: 'production' }, { DEMO_BIND: '0.0.0.0' }]) {
    if (Object.keys(env).length) env.TRIAL_DB = path;
    assert.equal(configuredLedger(env), null);
  }
  const { post, base } = await start(t);
  assert.equal((await post('/trial/solve', {})).status, 503);
  assert.equal((await post('/enquiry', {})).status, 503);
  for (const path of [
    '/api/decision/capacity',
    '/demo/trial.sql',
    '/demo/custom.mjs',
    '/api/research',
    '/src/server/decision_review.mjs',
  ])
    assert.equal((await fetch(base + path)).status, 404);
  const calls = [];
  const mock = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    return Response.json({
      used: body.expected_used === null ? 0 : body.expected_used + 1,
      seal: 'a'.repeat(64),
    });
  };
  const ledger = remoteLedger('https://example.invalid/rpc/tp_trial', 'a'.repeat(32), mock);
  assert.equal((await ledger.lookup(token)).used, 0);
  assert.equal((await ledger.charge(token, 0)).used, 1);
  assert.deepEqual(calls, [
    { token_hash: token, expected_used: null },
    { token_hash: token, expected_used: 0 },
  ]);
  await assert.rejects(
    remoteLedger(
      'https://example.invalid',
      'a'.repeat(32),
      async () => new Response('', { status: 500 })
    ).lookup(token),
    { status: 503 }
  );
});
test('enquiry setup keeps delivery private until the destination and public settings are separate', async (t) => {
  const env = {
    ENQUIRY_URL: 'https://inbox.example.invalid/receive',
    ENQUIRY_RECIPIENT: 'Test recipient',
    ENQUIRY_PRIVACY_URL: 'https://example.invalid/privacy',
    ENQUIRY_TOKEN: 'x'.repeat(43),
    ENQUIRY_VERIFIED: '1',
  };
  const disabled = [
    ...Object.keys(env).map((key) => ({ [key]: '' })),
    { ENQUIRY_VERIFIED: '0' },
    { ENQUIRY_URL: 'http://example.invalid/receive' },
    { ENQUIRY_URL: 'https://example.invalid/receive?key=hidden' },
    { ENQUIRY_PRIVACY_URL: env.ENQUIRY_URL },
    { ENQUIRY_PRIVACY_URL: 'https://example.invalid/' + env.ENQUIRY_TOKEN },
    { ENQUIRY_RECIPIENT: env.ENQUIRY_TOKEN },
    { ENQUIRY_RECIPIENT: env.ENQUIRY_URL },
    { ENQUIRY_RECIPIENT: 'Invalid\nname' },
    { ENQUIRY_TOKEN: ' '.repeat(43) },
    { ENQUIRY_TOKEN: 'Bearer ' + env.ENQUIRY_TOKEN },
  ];
  for (const change of disabled) {
    const contact = enquiries({ ...env, ...change }, () => assert.fail('Unexpected delivery'));
    assert.deepEqual(contact.publicInfo, { enabled: false });
    await assert.rejects(contact.handle({ url: '/enquiry/start' }), { status: 503 });
  }
  const { base } = await start(t, { contact: enquiries(env, () => assert.fail('Unexpected delivery')) });
  const result = await fetch(base + '/availability');
  assert.deepEqual((await result.json()).contact, {
    enabled: true,
    recipient: env.ENQUIRY_RECIPIENT,
    policy: env.ENQUIRY_PRIVACY_URL,
  });
});

test('enquiries require verified configuration, explicit consent, one-use challenges and positive acknowledgement', async (t) => {
  const env = {
    ENQUIRY_URL: 'https://example.invalid/enquiries',
    ENQUIRY_RECIPIENT: 'Test fixture',
    ENQUIRY_PRIVACY_URL: 'https://example.invalid/privacy',
    ENQUIRY_TOKEN: 'a'.repeat(30),
  };
  let time = 0,
    accepted = true;
  const sent = [];
  const delivery = async (url, options) => {
    sent.push(JSON.parse(options.body));
    return Response.json({ accepted });
  };
  assert(!enquiries(env, delivery).publicInfo.enabled);
  env.ENQUIRY_VERIFIED = '1';
  const contact = enquiries(env, delivery, () => time);
  const { post } = await start(t, { contact });
  const challenge = async () => {
    const { nonce } = await post('/enquiry/start', {});
    return nonce;
  };
  const request = {
    type: 'pilot',
    email: 'qa@example.invalid',
    company: 'Test',
    market: 'UK',
    interest: 'Capacity',
    consent: true,
    website: '',
    nonce: await challenge(),
  };
  assert.equal((await post('/enquiry', request)).status, 400);
  time += 2500;
  assert.equal((await post('/enquiry', { ...request, consent: false })).status, 400);
  assert.equal((await post('/enquiry', { ...request, website: 'trap' })).status, 400);
  assert.equal(sent.length, 0);
  assert.equal((await post('/enquiry', request)).accepted, true);
  assert.equal((await post('/enquiry', request)).status, 400);
  assert.equal((await post('/enquiry', request)).status, 429);
  assert.equal(sent.length, 1);
  assert(!Object.hasOwn(sent[0], 'nonce'));
  accepted = false;
  const second = await start(t, { contact });
  request.nonce = (await second.post('/enquiry/start', {})).nonce;
  time += 2500;
  assert.equal((await second.post('/enquiry', { ...request, type: 'sales' })).status, 502);
});

test('oversize requests and an unavailable counter cannot release a verified answer', async (t) => {
  const key = 'b'.repeat(64);
  let attempts = 0;
  const ledger = {
    lookup: () => ({ used: 0, seal: 'a'.repeat(64) }),
    charge: () => {
      attempts++;
      throw Error('test storage failure');
    },
  };
  const { post } = await start(t, { ledger });
  assert.equal((await post('/trial/solve', null, key)).status, 400);
  assert.equal((await post('/trial/solve', { input: 'x'.repeat(4200), expected: 0 }, key)).status, 413);
  assert.equal((await post('/trial/check', { file: 'x'.repeat(200000) }, key)).status, 413);
  assert.equal(attempts, 0);
  const out = await post('/trial/solve', { input: model(), expected: 0 }, key);
  assert.equal(attempts, 1);
  assert(out.status >= 500);
  assert(!out.file && !out.signature && !out.error.includes('test storage'));
});
