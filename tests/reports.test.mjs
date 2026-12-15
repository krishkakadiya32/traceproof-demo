import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { calculator } from '../demo/pool.mjs';
import { bounds } from '../demo/request.mjs';
import { snapshot } from '../public/snapshot.js';
import { publication } from '../public/publication.js';
import { workbook } from '../public/workbook.js';
import { PDFDocument } from '../public/vendor/pdf-lib.js';
import { unzipSync, strFromU8 } from '../public/vendor/fflate.js';

function service(t) {
  const pool = calculator();
  t.after(() => pool.close());
  return (task, body, signal = t.signal) => pool.run({ task, ...body }, signal);
}
function pagesText(pages) {
  return pages.map((p) =>
    p.commands
      .filter(([type]) => type === 'text')
      .map(([, , value]) => value)
      .join(' ')
  );
}
function cachedValue(sheet, ref) {
  const cell = sheet.split(`<c r="${ref}" `)[1]?.split('</c>')[0];
  assert(cell, ref);
  return Number(cell.match(/<v>([^<]+)<\/v>/)[1]);
}

test('all 44 plans produce matched preview, PDF, evidence and linked workbook values', async (t) => {
  const api = service(t);
  for (const [market, [min, max]] of Object.entries(bounds)) {
    for (let limit = min; limit <= max; limit++) {
      const current = await api('plan', { market, limit });
      const r = await snapshot({ market, limit, current }, t.signal, api);
      const { bytes, pages } = await publication(r);
      const pdf = await PDFDocument.load(bytes);
      assert.equal(pdf.getPageCount(), 2);
      assert.equal(Math.round(pdf.getPage(0).getHeight()), market === 'us' ? 792 : 842);
      const [summary, evidence] = pagesText(pages);
      assert(summary.includes(r.money(current.amount)));
      assert(summary.includes(r.selection));
      assert(summary.includes(r.dated));
      assert(summary.includes(r.info.currency));
      assert(summary.includes('Mathematical verification passed'));
      assert(evidence.includes(current.receipt));
      assert(evidence.includes('LIMITATIONS'));
      assert.equal(createHash('sha256').update(JSON.stringify(r.file)).digest('hex'), current.receipt);
      const parts = unzipSync(workbook(r));
      const sheet = strFromU8(parts['xl/worksheets/sheet1.xml']);
      const data = strFromU8(parts['xl/worksheets/sheet2.xml']);
      assert(data.includes(current.receipt));
      assert.equal(cachedValue(data, 'F11'), limit);
      assert.equal(cachedValue(sheet, 'E8'), current.amount);
      assert.equal(cachedValue(sheet, 'D12'), current.amount - r.start.amount);
      assert.match(sheet, /<f>SUM\(E6:E7\)<\/f>/);
      assert.match(sheet, /<f>C12-B12<\/f>/);
      assert(!/NaN|undefined|#REF!/.test(sheet + data + summary + evidence));
      current.file.summary.items.forEach((item, i) => {
        assert.equal(cachedValue(sheet, 'C' + (6 + i)), Number(item.quantity));
        assert.equal(cachedValue(data, 'C' + (6 + i)), current.file.model.variables[i].coeff);
        assert.equal(
          cachedValue(sheet, 'E' + (6 + i)),
          Number(item.quantity) * current.file.model.variables[i].coeff
        );
      });
      current.file.summary.resources.forEach((rule, i) => {
        assert.equal(cachedValue(sheet, 'E' + (16 + i)), Number(rule.used));
        assert.equal(cachedValue(sheet, 'F' + (16 + i)), Number(rule.slack));
      });
    }
  }
});

test('unverified, changed, mismatched or stale plans cannot be exported', async (t) => {
  const api = service(t),
    selection = { market: 'us', limit: 64 };
  const current = await api('plan', selection);
  const options = { ...selection, current };
  const run = (opts, call = api) => snapshot(opts, t.signal, call);
  await assert.rejects(run({ ...options, limit: 65 }));
  await assert.rejects(run({ ...options, base: current }));
  await assert.rejects(run({ ...options, current: { ...current, amount: 0 } }));
  const altered = structuredClone(options);
  altered.current.file.summary.value = '0';
  await assert.rejects(run(altered), /receipt mismatch/);
  for (const failure of [
    { valid: false, referenceChecked: true },
    { valid: true, referenceChecked: false },
  ]) {
    await assert.rejects(
      run(options, async () => failure),
      /Unverified/
    );
  }
});

test('pilot brief includes local checklist and a separately verified baseline', async (t) => {
  const api = service(t);
  const stale = await api('plan', { market: 'us', limit: 68 });
  for (const count of [0, 2, 4]) {
    const pilot = {
      goal: 'Choose a packing mix',
      tasks: Array.from({ length: 4 }, (_, i) => ({ text: 'Private task ' + i, done: i < count })),
    };
    const r = await snapshot({ market: 'uk', pilot, current: stale }, t.signal, (task, body, signal) => {
      assert(!/Private task|goal|ticks/.test(JSON.stringify(body)));
      return api(task, body, signal);
    });
    assert.equal(r.limit, 35);
    const { bytes, pages } = await publication(r);
    assert.equal((await PDFDocument.load(bytes)).getPageCount(), 3);
    const [brief, summary] = pagesText(pages);
    assert(brief.includes(count + ' of 4 complete'));
    assert.equal((brief.match(/READY/g) || []).length, count);
    assert.equal((brief.match(/OPEN/g) || []).length, 4 - count);
    assert(brief.includes(pilot.goal));
    assert(summary.includes(r.money(r.amount)));
    assert(!JSON.stringify(r.file).includes('Private task'));
  }
});
