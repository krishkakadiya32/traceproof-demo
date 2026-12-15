import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { calculator } from '../demo/pool.mjs';
import { bounds, validate } from '../demo/request.mjs';
import { checkDecisionFile } from '../src/server/decision_review.mjs';
import { inputs } from '../demo/model.mjs';
import { createService, budget } from '../server.mjs';
import { files, web, interval } from '../assets.mjs';

// Independent finite reference, in cents or pence. No solver or saved responses.
function reference(market, limit) {
  const us = market === 'us';
  let best;
  for (let x = 0; x <= (us ? 24 : 16); x++) {
    for (let y = 0; y <= (us ? 18 : 14); y++) {
      const hours = us ? null : 3 * x + 2 * y;
      if (us ? 2 * x + 3 * y > limit || x + 2 * y > 35 || y < 5 : 2 * x + 3 * y < limit || hours > 38)
        continue;
      const value = us ? 1875 * x + 2750 * y : 1250 * x + 1875 * y;
      if (
        !best ||
        (us ? value > best.value : value < best.value || (value === best.value && hours < best.hours))
      )
        best = { x, y, value, hours };
    }
  }
  return best;
}

test('all 44 choices agree with enumeration and replay the checked evidence', async (t) => {
  const pool = calculator();
  t.after(() => pool.close());
  const run = (input) => pool.run(input, new AbortController().signal);
  let count = 0;
  for (const [market, [low, high]] of Object.entries(bounds)) {
    for (let limit = low; limit <= high; limit++) {
      const input = { market, limit },
        ref = reference(market, limit);
      const { amount, hours, file, receipt } = await run({ task: 'plan', ...input });
      assert.equal(100 * amount, ref.value);
      assert.equal(hours, ref.hours);
      assert.equal(file.summary.status, 'OPTIMAL');
      assert.deepEqual(
        file.summary.items.map((i) => +i.quantity),
        [ref.x, ref.y]
      );
      assert.equal(receipt, createHash('sha256').update(JSON.stringify(file)).digest('hex'));
      const checked = checkDecisionFile(file, inputs(market, limit));
      assert(checked.valid && checked.referenceChecked);
      const replay = { task: 'replay', ...input, receipt, variant: 'original' };
      assert.deepEqual(await run(replay), { valid: true, referenceChecked: true });
      assert.equal((await run({ ...replay, variant: 'changed-total' })).valid, false);
      assert.equal((await run(replay)).valid, true);
      count++;
    }
  }
  assert.equal(count, 44);
});

test('input contract accepts just the two integer ranges and named replay options', () => {
  for (const [market, limit] of [
    ['us', 48],
    ['us', 72],
    ['uk', 30],
    ['uk', 48],
  ])
    assert.deepEqual(validate('plan', { market, limit }), { task: 'plan', market, limit });
  for (const sample of [
    undefined,
    null,
    [],
    {},
    { market: 'us', limit: 47 },
    { market: 'us', limit: 73 },
    { market: 'uk', limit: 29 },
    { market: 'uk', limit: 49 },
    { market: 'uk', limit: 40.2 },
    { market: 'us', limit: '60' },
    { market: 'us', limit: 60, extra: 0 },
    { market: 'US', limit: 60 },
  ])
    assert.throws(() => validate('plan', sample), { status: 400 });
  assert.throws(
    () => validate('replay', { market: 'uk', limit: 35, receipt: '0'.repeat(64), variant: 'other' }),
    { status: 400 }
  );
});

test('one worker and five queued selections, with a bounded request budget', async (t) => {
  let now = 0;
  const allow = budget(() => now);
  for (let i = 0; i < 16; i++) assert(allow());
  assert(!allow());
  now += 200;
  assert(allow());
  assert(!allow());
  const pool = calculator();
  t.after(() => pool.close());
  const runs = await Promise.allSettled(
    Array.from({ length: 7 }, () =>
      pool.run({ task: 'plan', market: 'us', limit: 60 }, new AbortController().signal)
    )
  );
  assert.equal(runs.filter((r) => r.status === 'fulfilled').length, 6);
  assert.equal(runs[6].reason.status, 503);
});

async function service(t) {
  const server = createService({ env: {} });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      })
  );
  const base = 'http://127.0.0.1:' + server.address().port;
  return (path, options) => fetch(base + path, options);
}

test('guided HTTP requests bind the displayed receipt to the selected model and limit', async (t) => {
  const get = await service(t);
  const post = (name, body, type = 'application/json') =>
    get('/' + name, {
      method: 'POST',
      headers: { 'content-type': type },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  const selected = { market: 'uk', limit: 35 };
  const plan = await (await post('plan', selected)).json();
  assert.equal(plan.amount, 218.75);
  assert.equal(plan.hours, 25);
  const original = { ...selected, receipt: plan.receipt, variant: 'original' };
  assert.equal((await (await post('replay', original)).json()).valid, true);
  assert.equal((await post('replay', { ...original, limit: 36 })).status, 409);
  assert.equal((await post('plan', { ...selected, limit: 35.5 })).status, 400);
  assert.equal((await post('plan', selected, 'text/plain')).status, 415);
  assert.equal((await post('plan', '{')).status, 400);
  assert.equal((await post('plan', ' '.repeat(257))).status, 413);
  assert.equal((await post('plan', { ...selected, model: {} })).status, 400);
  assert.equal((await post('replay', { ...original, file: {} })).status, 400);
});

test('landing page, guided UI, media and health contract', async (t) => {
  const get = await service(t);
  assert.deepEqual(await (await get('/health')).json(), { status: 'ok' });
  for (const path of ['/', '/demo', '/demo/', ...files.map((file) => '/' + file)]) {
    const res = await get(path, { method: 'HEAD' });
    assert.equal(res.status, 200, path);
    assert(Number(res.headers.get('content-length')) > 0);
  }
  const page = await get('/');
  assert.match(await page.text(), /Beyond Predictions/);
  const cached = await get('/', { headers: { 'If-None-Match': page.headers.get('etag') } });
  assert.equal(cached.status, 304);
  const video = await get('/TRACEPROOF.mp4', { headers: { range: 'bytes=0-31' } });
  assert.equal(video.status, 206);
  assert.equal(video.headers.get('content-type'), 'video/mp4');
  assert.equal((await video.arrayBuffer()).byteLength, 32);
  assert.deepEqual(interval('bytes=-10', 100), { start: 90, end: 99 });
  assert.equal(interval('bytes=100-110', 100), undefined);
  for (const code of ['US', 'UK']) {
    const pdf = await get('/brochure-' + code + '.pdf');
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.deepEqual(
      Buffer.from(await pdf.arrayBuffer()),
      readFileSync(new URL('brochure-' + code + '.pdf', web))
    );
  }
});

test('receipts can be checked again after an empty process cache', async (t) => {
  const input = { market: 'us', limit: 64 };
  const run = (pool, action) => pool.run({ ...input, ...action }, new AbortController().signal);
  const first = calculator();
  t.after(() => first.close());
  const { receipt } = await run(first, { task: 'plan' });
  await first.close();
  const next = calculator();
  t.after(() => next.close());
  const result = await run(next, { task: 'replay', receipt, variant: 'original' });
  assert.deepEqual(result, { valid: true, referenceChecked: true });
});
