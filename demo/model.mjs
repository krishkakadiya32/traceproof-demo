// Two fixed illustrative cases. The user can change just one integer limit.
import { readFileSync } from 'node:fs';
import { solveReviewed, checkDecisionFile } from '../src/server/decision_review.mjs';
const scenarios = Object.fromEntries(
  ['us', 'uk'].map((k) => [
    k,
    JSON.parse(readFileSync(new URL('./models/' + k + '.json', import.meta.url), 'utf8')),
  ])
);
export function inputs(market, limit) {
  const bounds = market === 'us' ? [48, 72] : market === 'uk' ? [30, 48] : null;
  if (!bounds || !Number.isInteger(limit) || limit < bounds[0] || limit > bounds[1])
    throw Error('Choose an available case and a whole number inside the displayed range.');
  const model = structuredClone(scenarios[market]);
  model.constraints[0].limit = limit;
  return model;
}
export function plan(market, limit) {
  const model = inputs(market, limit);
  const result = solveReviewed(model);
  if (!result.verified || result.status !== 'OPTIMAL')
    throw Error('No verified plan available. Please retry.');
  const file = JSON.parse(
    JSON.stringify({ ...result.review, model, certificateBundle: result.certificateBundle })
  );
  if (!checkDecisionFile(file, model).valid) throw Error('The exported decision could not be checked.');
  return { file, amount: result.optimalValue, hours: result.secondaryOptimalValue };
}
export function replay(market, limit, file) {
  const original = inputs(market, limit);
  const check = checkDecisionFile(file, original);
  return {
    valid: check.valid && check.summary.status === 'OPTIMAL',
    referenceChecked: !!check.referenceChecked,
  };
}
