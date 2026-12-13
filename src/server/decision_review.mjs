// Commercial boundary around the frozen E100 engine. Never use its fallback
// integer search box as evidence that a customer's domain was exhausted.
import { isDeepStrictEqual } from 'node:util';
import {
  validateDecisionModel,
  compileModelToAlgebraic,
  solveBusinessDecision,
  verifyDecisionCertificate,
  numberToExactRat,
} from '../core/decision_engine.mjs';
import { Rat } from '../core/lia_solver.mjs';
import { ensure, dot, parseQ } from '../core/mixed_proof.mjs';

const SCHEMA = 'traceproof.decision.file.v1';
const json = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b, reason) => ensure(isDeepStrictEqual(a, b), reason);

function decimal(value, label) {
  ensure(
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9,
    label + ' needs a number from −1 billion to 1 billion. Enter 0 for none.'
  );
  ensure(
    !numberToExactRat(value).cmp(Rat.fromString(String(value))),
    label + ' must have at most six decimal places.'
  );
}

export function checkInputs(input) {
  ensure(
    ['continuous', 'integer', 'lexicographic'].includes(input?.mode),
    'Choose how items can be divided.'
  );
  ensure(['minimize', 'maximize'].includes(input.goal), 'Select a goal.');
  const lex = input.mode === 'lexicographic';
  if (lex) ensure(['minimize', 'maximize'].includes(input.secondaryGoal), 'Select the second goal.');
  const checked = validateDecisionModel(input);
  ensure(checked.valid, checked.error);
  const m = checked.model;
  if (input.currency !== undefined)
    ensure(m.currency && m.currency === input.currency, 'Check the currency label.');
  const ids = new Set(m.variables.map((v) => v.id));
  ensure(
    new Set(m.constraints.map((c) => c.id)).size === m.constraints.length,
    'Give each resource a distinct identifier.'
  );
  for (const [i, v] of m.variables.entries()) {
    const raw = input.variables[i];
    ensure(v.id === raw.id, 'Check the identifier for ' + v.name + '.');
    decimal(raw.coeff, v.name + ' unit value');
    if (lex) decimal(raw.secondaryCoeff, v.name + ' second value');
    if (raw.min !== undefined) decimal(raw.min, v.name + ' minimum');
    if (raw.max != null) decimal(raw.max, v.name + ' maximum');
  }
  for (const [i, c] of m.constraints.entries()) {
    const raw = input.constraints[i];
    ensure(raw.id === c.id, 'Check the identifier for ' + c.name + '.');
    decimal(raw.limit, c.name + ' limit');
    for (const [key, x] of Object.entries(raw.coeffs)) {
      ensure(ids.has(key), c.name + ' references an unknown item.');
      decimal(x, c.name + ' usage for ' + key);
    }
  }
  return m;
}

// For a*x + sum(b*y) <= L with a > 0, subtract each smallest possible
// b*y before taking floor. A negative b needs a known upper bound on y.
// Every derived maximum is implied by original rows and earlier bounds.
// A loose bound at min in an impossible row leaves infeasibility to E100.
function prepare(input) {
  const initial = checkInputs(input);
  const model = structuredClone(input);
  const derivedBounds = [];
  if (initial.mode !== 'continuous') {
    const upper = initial.variables.map((v) => v.maxRat);
    for (let pass = 0; pass < upper.length && upper.includes(null); pass++) {
      let advanced = false;
      for (const [i, v] of initial.variables.entries()) {
        if (upper[i]) continue;
        let best;
        for (const row of initial.constraints) {
          const a = row.coeffRats[i];
          if (a.isZero() || (a.isNeg() && row.operator === '<=') || (a.isPos() && row.operator === '>='))
            continue;
          let rhs = row.limitRat;
          for (const [j, b] of row.coeffRats.entries()) {
            if (i === j || b.isZero()) continue;
            const extreme = a.isNeg() === b.isNeg() ? initial.variables[j].minRat : upper[j];
            if (!extreme) {
              rhs = null;
              break;
            }
            rhs = rhs.sub(b.mul(extreme));
          }
          if (rhs === null) continue;
          const bound = rhs.div(a).floorBigInt();
          if (bound > 1000000000n) continue;
          const max = Math.max(v.min, Number(bound));
          if (!best || max < best.max) best = { id: v.id, resource: row.id, max };
        }
        if (best) {
          model.variables[i].max = best.max;
          upper[i] = new Rat(BigInt(best.max));
          derivedBounds.push(best);
          advanced = true;
        }
      }
      if (!advanced) break;
    }
    const missing = upper.indexOf(null);
    ensure(
      missing < 0,
      'Enter a maximum for ' +
        initial.variables[missing]?.name +
        '. The resource limits do not establish a usable whole-unit cap.'
    );
  }
  return { model, derivedBounds, m: derivedBounds.length ? checkInputs(model) : initial };
}

// Recompile the business inputs and replay the original certificate. Separately
// check the witness in original units without relying on compiled row scaling.
function replay(prepared, bundle) {
  const { m } = prepared;
  const compiled = compileModelToAlgebraic(m);
  const lex = m.mode === 'lexicographic';
  const lp = m.mode === 'continuous';
  const expected = json({
    schema: 'traceproof.decision.certificate.v1',
    mode: m.mode,
    goal: m.goal,
    secondaryGoal: lex ? m.secondaryGoal : undefined,
    algebraic: {
      variables: compiled.varIds,
      constraints: compiled.rawConstraints,
      primaryObjective: compiled.primaryObjectiveExpr,
      primaryScale: compiled.primaryScale,
      secondaryObjective: lex ? compiled.secondaryObjectiveExpr : undefined,
      secondaryScale: lex ? compiled.secondaryScale : undefined,
      domain: lp ? undefined : compiled.domain,
    },
  });
  const { certificate: cert, ...header } = bundle;
  same(header, expected, 'The proof does not describe these inputs, goals, scales and bounds.');
  ensure(
    ['OPTIMAL', 'INFEASIBLE', 'UNBOUNDED'].includes(cert?.status),
    'No conclusive proof. Narrow the range and retry.'
  );
  const verification = verifyDecisionCertificate(bundle);
  ensure(verification.valid, verification.reason || 'Proof replay failed.');
  const summary = {
    status: cert.status,
    title: m.title,
    currency: m.currency,
    objective: m.objectiveLabel,
    origin: m.dataOrigin,
    secondary: lex ? m.secondaryLabel : null,
    secondaryUnit: lex ? m.secondaryUnit : null,
  };
  if (cert.status !== 'OPTIMAL') return { verification, summary };
  const x = m.variables.map((v) => {
    const n = lp ? parseQ(cert.primalRationals[v.id]) : parseQ(String(cert.assignment[v.id]));
    ensure(
      (lp || n.isInt()) && n.cmp(v.minRat) >= 0 && (!v.maxRat || n.cmp(v.maxRat) <= 0),
      'Quantity outside the stated bounds.'
    );
    return n;
  });
  summary.items = m.variables.map((v, i) => ({
    id: v.id,
    name: v.name,
    unit: v.unit,
    quantity: String(x[i]),
    impact: String(v.coeffRat.mul(x[i])),
  }));
  summary.resources = m.constraints.map((row) => {
    const used = dot(row.coeffRats, x);
    const cmp = used.cmp(row.limitRat);
    ensure(
      row.operator === '==' ? cmp === 0 : row.operator === '<=' ? cmp <= 0 : cmp >= 0,
      'Resource check failed for ' + row.name + '.'
    );
    return {
      id: row.id,
      name: row.name,
      unit: row.unit,
      used: String(used),
      slack: String(row.operator === '>=' ? used.sub(row.limitRat) : row.limitRat.sub(used)),
    };
  });
  const value = dot(
    m.variables.map((v) => v.coeffRat),
    x
  );
  const score = lp ? cert.optimalValueRat : lex ? cert.exactOptimalValues[0] : cert.exactOptimalValue;
  same(
    String(value.mul(new Rat(BigInt(compiled.primaryScale)))),
    String(score),
    'Objective total does not match the proof.'
  );
  summary.value = String(value);
  if (lex) {
    const secondary = dot(
      m.variables.map((v) => v.secondaryCoeffRat),
      x
    );
    same(
      String(secondary.mul(new Rat(BigInt(compiled.secondaryScale)))),
      String(cert.exactOptimalValues[1]),
      'Second objective does not match the proof.'
    );
    summary.secondaryValue = String(secondary);
  }
  return { verification, summary };
}

export function solveReviewed(input) {
  const prepared = prepare(input);
  const result = solveBusinessDecision(prepared.model, { timeoutMs: 1500 });
  ensure(result.ok, result.error);
  ensure(result.verified, 'No verified answer. Check the limits or simplify the model and try again.');
  const bundle = json(result.certificateBundle);
  const { summary } = replay(prepared, bundle);
  same(result.status, summary.status, 'Result and proof disagree.');
  if (summary.status === 'OPTIMAL') {
    same(result.optimalValueExact, summary.value, 'Primary value mismatch.');
    same(result.secondaryOptimalValueExact, summary.secondaryValue ?? null, 'Secondary value mismatch.');
    same(
      result.decisions.map((d) => [d.id, d.quantityExact, d.contributionExact]),
      summary.items.map((d) => [d.id, d.quantity, d.impact]),
      'Allocation mismatch.'
    );
    same(
      result.constraints.map((c) => [c.id, c.usedExact, c.slackExact]),
      summary.resources.map((c) => [c.id, c.used, c.slack]),
      'Resource accounting mismatch.'
    );
    if (result.decisions.some((d) => !d.isExactInteger || d.quantity < 0)) {
      result.executiveSummary =
        (result.modelSummary.isSampleData ? 'Illustrative plan. ' : '') +
        'Exact quantities are ' +
        summary.items.map((d) => d.name + ' ' + d.quantity + ' ' + d.unit).join(', ') +
        '. Use the exact amounts when checking limits. Rounded figures can change feasibility.';
    }
  } else {
    result.modelingDisclaimer =
      'The proof applies to these inputs only. There is no recommended operating plan.';
  }
  result.review = { schema: SCHEMA, derivedBounds: prepared.derivedBounds, summary };
  return result;
}

export function checkDecisionFile(file, expectedInput) {
  const start = performance.now();
  try {
    ensure(file?.schema === SCHEMA, 'Choose a TRACEPROOF decision file with inputs, summary and proof.');
    const { model, certificateBundle } = file;
    if (expectedInput !== undefined)
      same(model, expectedInput, 'The input file differs from the supplied reference.');
    const prepared = prepare(model);
    same(file.derivedBounds, prepared.derivedBounds, 'The derived limits have changed.');
    const { summary } = replay(prepared, certificateBundle);
    same(file.summary, summary, 'The reported quantities, resource use or totals differ from the proof.');
    return {
      valid: true,
      summary,
      referenceChecked: expectedInput !== undefined,
      latencyMs: Math.round(performance.now() - start),
    };
  } catch (error) {
    return { valid: false, reason: error.message, latencyMs: Math.round(performance.now() - start) };
  }
}
