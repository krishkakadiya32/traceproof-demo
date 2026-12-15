import { solveReviewed, checkDecisionFile } from '../src/server/decision_review.mjs';
import { customModel } from './custom-input.mjs';

export function calculateCustom({ task, input, file }) {
  const model = customModel(input);
  if (task === 'custom-check') {
    const review = checkDecisionFile(file, model);
    return { valid: review.valid && review.referenceChecked && review.summary.status === 'OPTIMAL' };
  }
  const answer = solveReviewed(model);
  if (answer.status === 'INFEASIBLE') return { infeasible: true };
  if (!answer.verified || answer.status !== 'OPTIMAL') return { unavailable: true };
  const decision = JSON.parse(
    JSON.stringify({ ...answer.review, model, certificateBundle: answer.certificateBundle })
  );
  delete decision.certificateBundle.certificate.latencyMs;
  const check = checkDecisionFile(decision, model);
  if (
    !check.valid ||
    !check.referenceChecked ||
    check.summary.status !== 'OPTIMAL' ||
    Buffer.byteLength(JSON.stringify(decision)) > 180000
  )
    return { unavailable: true };
  return { file: decision };
}
