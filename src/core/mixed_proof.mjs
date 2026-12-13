/**
 * Exact checker for a mixed linear problem in matrix form.
 * Maximize objective · x subject to a · x <= b for every row.
 * Only variables indexed by integers must be whole. All others are free.
 * No simplex calls or expression parsing during replay.
 */
import { Rat } from './lia_solver.mjs';

export const TREE_LIMIT = 511;
export function ensure(ok, reason) {
  if (!ok) throw Error(reason);
}
export function parseQ(s) {
  ensure(
    typeof s === 'string' && /^-?\d{1,512}(?:\/[1-9]\d{0,511})?$/.test(s),
    'Expected an exact rational string.'
  );
  const [n, d = '1'] = s.split('/');
  const x = new Rat(BigInt(n), BigInt(d));
  ensure(String(x) === s, 'Use reduced rationals.');
  return x;
}
export const dot = (a, x) => a.reduce((s, v, i) => s.add(v.mul(x[i])), Rat.ZERO);
export function validateMatrix({ objective, rows, integers }) {
  const n = objective?.length;
  const vector = (v) => Array.isArray(v) && v.length === n && Array.from(v).every((x) => x instanceof Rat);
  ensure(n > 0 && n <= 20 && vector(objective), 'Invalid objective vector.');
  ensure(
    Array.isArray(rows) && rows.length <= 100 && rows.every((r) => vector(r.a) && r.b instanceof Rat),
    'Invalid model rows.'
  );
  ensure(
    Array.isArray(integers) &&
      new Set(integers).size === integers.length &&
      integers.every((i) => Number.isInteger(i) && i >= 0 && i < n),
    'Invalid integer columns.'
  );
}

export function checkPoint({ objective, rows, integers }, point) {
  ensure(Array.isArray(point) && point.length === objective.length, 'Missing operating quantities.');
  const x = Array.from(point, parseQ);
  ensure(
    integers.every((i) => x[i].isInt()),
    'A whole quantity is fractional.'
  );
  ensure(
    rows.every((r) => dot(r.a, x).cmp(r.b) <= 0),
    'The proposed plan violates a limit.'
  );
  return dot(objective, x);
}

// If every nonzero objective coefficient multiplies an integer, every
// feasible score lies on this rational lattice. No such rounding is
// justified for an objective with even one priced continuous column.
export function objectiveStep({ objective, integers }) {
  let step = Rat.ZERO;
  for (const [i, c] of objective.entries()) {
    if (c.isZero()) continue;
    if (!integers.includes(i)) return null;
    let a = step.n * c.d,
      b = (c.n < 0n ? -c.n : c.n) * step.d;
    while (b) [a, b] = [b, a % b];
    step = new Rat(a, step.d * c.d);
  }
  return step.isZero() ? null : step;
}

// A leaf is just a sparse nonnegative combination of the original rows
// and the branch assumptions on this path. No claimed LP optimum is trusted.
function combination(terms, rows, objective) {
  ensure(Array.isArray(terms) && terms.length <= rows.length, 'Invalid weighted rows.');
  const a = objective.map(() => Rat.ZERO);
  let b = Rat.ZERO,
    prev = -1;
  for (const term of terms) {
    ensure(Array.isArray(term) && term.length === 2, 'Invalid weight.');
    const [i, s] = term;
    ensure(Number.isInteger(i) && i > prev && i < rows.length, 'Invalid or repeated row.');
    prev = i;
    const y = parseQ(s);
    ensure(y.isPos(), 'Weights must be positive.');
    for (let j = 0; j < a.length; j++) a[j] = a[j].add(rows[i].a[j].mul(y));
    b = b.add(rows[i].b.mul(y));
  }
  return { a, b };
}

export function checkMixedProof(problem, proof) {
  try {
    validateMatrix(problem);
    const { objective, rows, integers } = problem;
    const optimal = proof?.status === 'OPTIMAL';
    ensure(optimal || proof?.status === 'INFEASIBLE', 'No complete mixed result.');
    const best = optimal ? checkPoint(problem, proof.point) : null;
    ensure(
      optimal ? String(best) === proof.value : proof.point === null && proof.value === null,
      'Incorrect objective or feasibility claim.'
    );
    const step = objectiveStep(problem);
    const stats = { nodes: 0, bounds: 0, empty: 0, splits: 0, rounded: 0 };
    function visit(node, path, depth) {
      ensure(++stats.nodes <= TREE_LIMIT && depth <= 80, 'Proof exceeds replay budget.');
      ensure(node && typeof node === 'object' && !Array.isArray(node), 'Incomplete proof.');
      if (node.kind === 'split') {
        const { column } = node;
        ensure(integers.includes(column), 'Can split only a whole quantity.');
        const k = parseQ(node.at);
        ensure(k.isInt(), 'Noninteger split threshold.');
        const a = objective.map((_, j) => (j === column ? Rat.ONE : Rat.ZERO));
        // The two branches must cover every possible integer, including negatives.
        stats.splits++;
        visit(node.left, [...path, { a, b: k }], depth + 1);
        visit(node.right, [...path, { a: a.map((v) => v.neg()), b: k.add(Rat.ONE).neg() }], depth + 1);
        return;
      }
      const { a, b } = combination(node.terms, path, objective);
      if (node.kind === 'empty') {
        ensure(a.every((c) => c.isZero()) && b.isNeg(), 'Missing contradiction at an infeasible leaf.');
        stats.empty++;
      } else {
        ensure(node.kind === 'bound' && optimal, 'Every infeasible branch needs a contradiction.');
        ensure(
          a.every((c, j) => !c.cmp(objective[j])),
          'A leaf does not bound the objective.'
        );
        if (b.cmp(best) > 0) {
          ensure(step && b.cmp(best.add(step)) < 0, 'An uncovered branch could still improve the plan.');
          stats.rounded++;
        }
        stats.bounds++;
      }
    }
    visit(proof.tree, rows, 0);
    return { valid: true, ...stats };
  } catch (e) {
    return { valid: false, reason: e.message };
  }
}
