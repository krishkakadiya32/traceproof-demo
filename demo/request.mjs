export const error = (status, message) => Object.assign(new Error(message), { status });
const invalid = () => error(400, 'Select an available US or UK example and a whole number in its range.');
export const bounds = Object.freeze({ us: [48, 72], uk: [30, 48] });

export function validate(task, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
  const keys = task === 'plan' ? ['market', 'limit'] : ['market', 'limit', 'receipt', 'variant'];
  if (
    !['plan', 'replay'].includes(task) ||
    Object.keys(input).length !== keys.length ||
    !keys.every((k) => Object.hasOwn(input, k))
  )
    throw invalid();
  const { market, limit, receipt, variant } = input;
  if (market !== 'us' && market !== 'uk') throw invalid();
  const [lo, hi] = bounds[market];
  if (!Number.isSafeInteger(limit) || limit < lo || limit > hi) throw invalid();
  if (task === 'plan') return { task, market, limit };
  if (
    !['original', 'changed-total'].includes(variant) ||
    typeof receipt !== 'string' ||
    !/^[0-9a-f]{64}$/.test(receipt)
  )
    throw invalid();
  return { task, market, limit, receipt, variant };
}

export async function readJson(req, cap) {
  const type = req.headers['content-type'] || '';
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type) || req.headers['content-encoding'])
    throw error(415, 'This demo accepts only JSON selections.');
  const tooLarge = () => error(413, 'This demo accepts a small selection only.');
  if (Number(req.headers['content-length']) > cap) throw tooLarge();
  let length = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > cap) throw tooLarge();
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw error(400, 'Please check the request format.');
  }
  return parsed;
}

export async function readSelection(req, task) {
  return validate(task, await readJson(req, 256));
}
