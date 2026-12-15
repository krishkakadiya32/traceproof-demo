import { createHmac, timingSafeEqual } from 'node:crypto';
import { digest, offline, total } from './ledger.mjs';
import { requireFields, customModel } from './custom-input.mjs';
import { error, readJson } from './request.mjs';

const denied = () => error(401, 'Enter a valid trial invitation.');
const exhausted = () =>
  error(403, 'All five calculations have been used. Proof checks and downloads remain available.');
const stale = () => error(409, 'Your usage changed. Refresh the counter before calculating again.');
const seal = (secret, input, file, id, issued) =>
  createHmac('sha256', secret).update(JSON.stringify({ input, file, id, issued })).digest('hex');

export async function trial(req, ledger, pool, signal) {
  if (!ledger) throw offline();
  const match = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  if (!match) throw denied();
  const token = digest(match[1]);
  const action = req.url.split('/').pop();
  const body = await readJson(req, action === 'check' ? 200000 : 4096);
  const account = await ledger.lookup(token);
  if (!account) throw denied();
  const used = account.used;
  if (action === 'status') {
    requireFields(body, []);
    return { used, total };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw error(400, 'Check the required fields.');
  const { input } = body;
  if (action === 'check') {
    requireFields(body, ['input', 'file', 'id', 'issued', 'signature']);
    const { file, id, issued, signature } = body;
    // Only replay certificates previously issued to this account. No general
    // user-supplied proof interpreter or optimization on the unmetered route.
    if (
      typeof signature !== 'string' ||
      !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(seal(account.seal, input, file, id, issued)))
    )
      return { valid: false, used, total };
    customModel(input);
    const result = await pool.run({ task: 'custom-check', input, file }, signal);
    return { valid: result.valid === true, used, total };
  }
  if (used >= total) throw exhausted();
  requireFields(body, ['input', 'expected']);
  if (body.expected !== used) throw stale();
  customModel(input);
  const result = await pool.run({ task: 'custom', input }, signal);
  if (result.infeasible)
    throw error(
      422,
      'No mix meets every requirement. Check your minimums, budget and capacity. No calculation used.'
    );
  if (signal.aborted || result.file?.summary?.status !== 'OPTIMAL')
    throw error(503, 'No verified plan available. No calculation used.');
  const issued = new Date().toISOString();
  const signature = seal(account.seal, input, result.file, used + 1, issued);
  // Compare-and-increment is atomic in the ledger, including across instances.
  // Do not return a solution unless its exact usage slot was committed.
  const updated = await ledger.charge(token, used);
  if (!updated) throw stale();
  return { used: updated.used, total, file: result.file, issued, signature };
}
