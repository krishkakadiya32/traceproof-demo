import { calculateCustom } from './custom.mjs';
import { parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { plan, replay } from './model.mjs';
import { validate } from './request.mjs';

// Only verified, server-generated samples enter this cache. Its key space is 25 + 19.
const results = new Map();
function calculate({ task, ...input }) {
  if (task === 'custom' || task === 'custom-check') return calculateCustom({ task, ...input });
  const { market, limit, receipt, variant } = validate(task, input);
  const key = market + '/' + limit;
  let data = results.get(key);
  if (!data) {
    data = plan(market, limit);
    // Timing varies between runs and is outside the proof. Verify the exact exported copy.
    delete data.file.certificateBundle.certificate.latencyMs;
    const check = replay(market, limit, data.file);
    if (!check.valid || !check.referenceChecked) throw Error('Unverified sample');
    data.receipt = createHash('sha256').update(JSON.stringify(data.file)).digest('hex');
    results.set(key, data);
  }
  if (task === 'plan') return data;
  if (receipt !== data.receipt) return { stale: true };
  const copy = structuredClone(data.file);
  if (variant === 'changed-total') copy.summary.value = '0';
  return replay(market, limit, copy);
}

parentPort.on('message', (input) => {
  try {
    parentPort.postMessage(calculate(input));
  } catch {
    parentPort.postMessage({ unavailable: true });
  }
});
