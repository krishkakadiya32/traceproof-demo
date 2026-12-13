import { Rat, parseLinearConstraint } from './lia_solver.mjs';

/**
 * E86: Exact BigInt Rational Linear Programming (LP) Optimizer with Primal-Dual Strong-Duality,
 * Farkas Infeasibility, and Unboundedness Recession-Ray Zero-Trust Certificates.
 *
 * Solves continuous LP over Q^n:
 *   optimize (min/max) c^T x + c0
 *   subject to         A x <= b   (arbitrary <=, >=, == linear constraints; free variables x in Q^n)
 *
 * Uses exact BigInt Two-Phase Simplex with Bland's anti-cycling rule and emits an
 * independently verifiable certificate for every verdict:
 *   - OPTIMAL:    primal x* + dual shadow prices y* >= 0 satisfying A x* <= b, A^T y* == +/-c, c^T x* == +/-b^T y*
 *   - INFEASIBLE: Farkas vector y >= 0 satisfying A^T y == 0 and b^T y < 0
 *   - UNBOUNDED:  feasible anchor x0 (A x0 <= b) + recession ray d satisfying A d <= 0 and +/-c^T d > 0
 */

function parseExactRat(s) {
  if (s instanceof Rat) return s;
  const str = String(s).trim();
  const slash = str.indexOf('/');
  if (slash === -1) return new Rat(BigInt(str), 1n);
  return new Rat(BigInt(str.slice(0, slash)), BigInt(str.slice(slash + 1)));
}

/**
 * Normalizes `(variables, rawConstraints, objectiveExpr)` into canonical `<=` rows:
 *   rows[i] = { coeffs: Rat[n], rhs: Rat, raw: string }  representing  sum_j coeffs[j]*x_j <= rhs
 * plus exact objective `{ c: Rat[n], c0: Rat }`.
 */
function normalizeLpProblem(variables, rawConstraints, objectiveExpr) {
  const n = variables.length;
  const varIdx = new Map(variables.map((v, i) => [v, i]));
  const rows = [];

  for (const raw of rawConstraints) {
    const parsed = parseLinearConstraint(raw);
    if (!parsed || parsed.length === 0) return { error: `Unsupported constraint: ${raw}` };
    for (const p of parsed) {
      if (p.strict) return { error: `Strict inequality not supported in closed LP optimization: ${raw}` };
      const coeffs = Array.from({ length: n }, () => Rat.ZERO);
      for (const [v, coef] of p.coeffs.entries()) {
        const idx = varIdx.get(v);
        if (idx === undefined) return { error: `Unknown variable "${v}" in constraint: ${raw}` };
        coeffs[idx] = coeffs[idx].add(coef);
      }
      // `parseLinearConstraint` emits `<=` rows (`sum c_j x_j <= bound`, splitting `==` into two `<=` rows!)
      rows.push({ coeffs, rhs: p.bound, raw: String(raw) });
    }
  }

  const objParsed = parseLinearConstraint(`${objectiveExpr} <= 0`);
  if (!objParsed || objParsed.length !== 1) {
    return { error: `Unsupported linear objective: ${objectiveExpr}` };
  }
  const c = Array.from({ length: n }, () => Rat.ZERO);
  for (const [v, coef] of objParsed[0].coeffs.entries()) {
    const idx = varIdx.get(v);
    if (idx === undefined) return { error: `Unknown variable "${v}" in objective: ${objectiveExpr}` };
    c[idx] = c[idx].add(coef);
  }
  // `c^T x <= bound` where original was `expr <= 0` => `expr = c^T x - bound`, so `c0 = -bound`
  const c0 = objParsed[0].bound.neg();

  return { n, rows, c, c0 };
}

/**
 * Performs one exact BigInt Rat Gauss-Jordan pivot at `(pivotRow, pivotCol)` on `tab`
 * (including objective row at index `0` and constraint rows `1..m`).
 */
function pivotTableau(tab, basis, pivotRow, pivotCol) {
  const numRows = tab.length;
  const numCols = tab[0].length;
  const piv = tab[pivotRow][pivotCol];
  for (let j = 0; j < numCols; j++) {
    tab[pivotRow][j] = tab[pivotRow][j].div(piv);
  }
  for (let r = 0; r < numRows; r++) {
    if (r === pivotRow) continue;
    const factor = tab[r][pivotCol];
    if (factor.isZero()) continue;
    for (let j = 0; j < numCols; j++) {
      const val = tab[pivotRow][j];
      if (!val.isZero()) {
        tab[r][j] = tab[r][j].sub(factor.mul(val));
      }
    }
  }
  basis[pivotRow - 1] = pivotCol;
}

/**
 * Runs exact Bland's-rule Simplex on tableau `tab` where:
 *   - `tab[0]` stores reduced costs for MAXIMIZATION:
 *       `Z + sum_{j=0..numVars-1} tab[0][j] * z_j = tab[0][rhsCol]`
 *     So a column `j` with `tab[0][j] < 0` can IMPROVE (increase) `Z`!
 *   - `tab[1..m]` store basic equations `z_{B[r-1]} + ... = tab[r][rhsCol] >= 0`.
 * Returns `{ status: 'OPTIMAL' | 'UNBOUNDED' | 'TIMEOUT', enteringCol? }`.
 */
function runExactSimplexMax(tab, basis, activeVarCount, maxPivots = 4000, deadline = Infinity) {
  const m = tab.length - 1;
  const rhsCol = tab[0].length - 1;

  for (let iter = 0; iter < maxPivots; iter++) {
    if ((iter & 31) === 0 && Date.now() > deadline) {
      return { status: 'TIMEOUT', pivots: iter };
    }

    // Bland's rule: choose smallest column index with tab[0][j] < 0
    let enterCol = -1;
    for (let j = 0; j < activeVarCount; j++) {
      if (tab[0][j].isNeg()) {
        enterCol = j;
        break;
      }
    }
    if (enterCol === -1) {
      return { status: 'OPTIMAL', pivots: iter };
    }

    // Minimum ratio test with Bland's tie-breaking (smallest basic variable index leaves)
    let leaveRow = -1;
    let bestRatio = null;
    let bestBasicVar = Infinity;
    for (let r = 1; r <= m; r++) {
      const a = tab[r][enterCol];
      if (!a.isPos()) continue;
      const ratio = tab[r][rhsCol].div(a);
      if (
        bestRatio === null ||
        ratio.cmp(bestRatio) < 0 ||
        (ratio.cmp(bestRatio) === 0 && basis[r - 1] < bestBasicVar)
      ) {
        bestRatio = ratio;
        leaveRow = r;
        bestBasicVar = basis[r - 1];
      }
    }

    if (leaveRow === -1) {
      return { status: 'UNBOUNDED', enteringCol: enterCol, pivots: iter };
    }

    pivotTableau(tab, basis, leaveRow, enterCol);
  }

  return { status: 'TIMEOUT', pivots: maxPivots };
}

/**
 * E86: Solves a continuous Rational LP in exact `BigInt Rat` arithmetic with zero-trust certificates.
 */
export function optimizeRationalLP(variables, rawConstraints, objectiveExpr, options = {}) {
  const startedAt = performance.now();
  const minimize = Boolean(options.minimize);
  const timeoutMs = options.timeoutMs ?? 1500;
  const deadline = Date.now() + timeoutMs;

  const norm = normalizeLpProblem(variables, rawConstraints, objectiveExpr);
  if (norm.error) {
    return {
      status: 'UNSUPPORTED_CONSTRAINT',
      reason: norm.error,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  const { n, rows, c, c0 } = norm;
  const m = rows.length;
  // Objective to maximize: cTilde = minimize ? -c : +c
  const cTilde = minimize ? c.map((v) => v.neg()) : c.slice();

  // Trivial case: 0 constraints
  if (m === 0) {
    const nzIdx = cTilde.findIndex((v) => !v.isZero());
    if (nzIdx === -1) {
      const zeroAssign = Object.fromEntries(variables.map((v) => [v, '0']));
      const cert = {
        status: 'OPTIMAL',
        minimize,
        optimalValueRat: c0.toString(),
        optimalValue: c0.toNumber(),
        primalRationals: zeroAssign,
        dualMultipliers: [],
        verified: true,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
      return cert;
    }
    const ray = variables.map((_, j) => (j === nzIdx ? (cTilde[j].isPos() ? '1' : '-1') : '0'));
    return {
      status: 'UNBOUNDED',
      minimize,
      feasiblePointRationals: Object.fromEntries(variables.map((v) => [v, '0'])),
      recessionRayRationals: Object.fromEntries(variables.map((v, j) => [v, ray[j]])),
      verified: true,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  // Variables layout in standard tableau:
  //   0 .. n-1         : x_0^+ .. x_{n-1}^+
  //   n .. 2n-1        : x_0^- .. x_{n-1}^-
  //   2n .. 2n+m-1     : slack s_0 .. s_{m-1}
  //   2n+m .. 2n+m+K-1 : artificial vars a_0 .. a_{K-1} (only for rows with b_i < 0)
  //   last col         : RHS
  const artRows = [];
  for (let i = 0; i < m; i++) {
    if (rows[i].rhs.isNeg()) artRows.push(i);
  }
  const K = artRows.length;
  const realVarCount = 2 * n + m;
  const totalVars = realVarCount + K;
  const rhsCol = totalVars;

  const tab = Array.from({ length: m + 1 }, () => Array.from({ length: totalVars + 1 }, () => Rat.ZERO));
  const basis = new Array(m).fill(-1);

  let artIdx = 0;
  for (let i = 0; i < m; i++) {
    const r = i + 1;
    const negRow = rows[i].rhs.isNeg();
    const sgn = negRow ? Rat.ONE.neg() : Rat.ONE;
    for (let j = 0; j < n; j++) {
      const aij = rows[i].coeffs[j].mul(sgn);
      tab[r][j] = aij;
      tab[r][n + j] = aij.neg();
    }
    tab[r][2 * n + i] = sgn; // slack s_i
    tab[r][rhsCol] = rows[i].rhs.mul(sgn); // >= 0

    if (negRow) {
      const aCol = realVarCount + artIdx;
      tab[r][aCol] = Rat.ONE;
      basis[i] = aCol;
      artIdx++;
    } else {
      basis[i] = 2 * n + i;
    }
  }

  let totalPivots = 0;

  // === PHASE I: Maximize Z_1 = -sum(a_k) <= 0 ===
  // Initial row 0: Z_1 + sum(a_k) = 0  => tab[0][aCol] = +1
  // Eliminate basic artificial variables by subtracting each artificial row from row 0.
  if (K > 0) {
    for (let k = 0; k < K; k++) {
      tab[0][realVarCount + k] = Rat.ONE;
    }
    for (let i = 0; i < m; i++) {
      if (basis[i] >= realVarCount) {
        const r = i + 1;
        for (let j = 0; j <= rhsCol; j++) {
          tab[0][j] = tab[0][j].sub(tab[r][j]);
        }
      }
    }

    const p1 = runExactSimplexMax(tab, basis, totalVars, 4000, deadline);
    totalPivots += p1.pivots || 0;
    if (p1.status !== 'OPTIMAL') {
      return {
        status: 'UNKNOWN',
        reason: `Phase I simplex did not converge (${p1.status})`,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }

    // If Z_1^* = tab[0][rhsCol] < 0 => INFEASIBLE! Extract exact Farkas certificate y_i = tab[0][2n + i] >= 0!
    if (tab[0][rhsCol].isNeg()) {
      const farkasMultipliers = [];
      for (let i = 0; i < m; i++) {
        farkasMultipliers.push(tab[0][2 * n + i].toString());
      }
      const res = {
        status: 'INFEASIBLE',
        minimize,
        farkasMultipliers,
        pivots: totalPivots,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
      const check = verifyLpOptimalityCertificate(variables, rawConstraints, objectiveExpr, { minimize }, res);
      res.verified = check.valid;
      return res;
    }

    // Drive any degenerate (zero-valued) artificial variables out of the basis before Phase II
    for (let i = 0; i < m; i++) {
      if (basis[i] >= realVarCount) {
        const r = i + 1;
        let pivotCol = -1;
        for (let j = 0; j < realVarCount; j++) {
          if (!tab[r][j].isZero()) { pivotCol = j; break; }
        }
        if (pivotCol !== -1) {
          pivotTableau(tab, basis, r, pivotCol);
          totalPivots++;
        }
      }
    }
  }

  // === PHASE II: Maximize Z = cTilde^T (x^+ - x^-) over realVarCount ===
  // Initialize row 0: Z - cTilde^T x^+ + cTilde^T x^- = 0
  for (let j = 0; j <= rhsCol; j++) tab[0][j] = Rat.ZERO;
  for (let j = 0; j < n; j++) {
    tab[0][j] = cTilde[j].neg();
    tab[0][n + j] = cTilde[j];
  }
  // Eliminate basic variables from row 0
  for (let i = 0; i < m; i++) {
    const bCol = basis[i];
    if (bCol >= realVarCount) continue; // redundant 0=0 row left over
    const coeff = tab[0][bCol];
    if (!coeff.isZero()) {
      const r = i + 1;
      for (let j = 0; j <= rhsCol; j++) {
        tab[0][j] = tab[0][j].sub(coeff.mul(tab[r][j]));
      }
    }
  }

  const p2 = runExactSimplexMax(tab, basis, realVarCount, 4000, deadline);
  totalPivots += p2.pivots || 0;

  if (p2.status === 'TIMEOUT') {
    return {
      status: 'UNKNOWN',
      reason: 'Phase II simplex exceeded pivot or timeout budget',
      pivots: totalPivots,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  // Extract current primal feasible vertex x0 from basis
  const zVals = Array.from({ length: realVarCount }, () => Rat.ZERO);
  for (let i = 0; i < m; i++) {
    if (basis[i] < realVarCount) zVals[basis[i]] = tab[i + 1][rhsCol];
  }
  const xRats = [];
  for (let j = 0; j < n; j++) xRats.push(zVals[j].sub(zVals[n + j]));
  const primalRationals = Object.fromEntries(variables.map((v, j) => [v, xRats[j].toString()]));

  if (p2.status === 'UNBOUNDED') {
    const eCol = p2.enteringCol;
    const dZ = Array.from({ length: realVarCount }, () => Rat.ZERO);
    dZ[eCol] = Rat.ONE;
    for (let i = 0; i < m; i++) {
      if (basis[i] < realVarCount) {
        dZ[basis[i]] = tab[i + 1][eCol].neg();
      }
    }
    const dX = [];
    for (let j = 0; j < n; j++) dX.push(dZ[j].sub(dZ[n + j]));
    const recessionRayRationals = Object.fromEntries(variables.map((v, j) => [v, dX[j].toString()]));
    const res = {
      status: 'UNBOUNDED',
      minimize,
      feasiblePointRationals: primalRationals,
      recessionRayRationals,
      pivots: totalPivots,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
    const check = verifyLpOptimalityCertificate(variables, rawConstraints, objectiveExpr, { minimize }, res);
    res.verified = check.valid;
    return res;
  }

  // OPTIMAL: Extract exact dual shadow prices y_i = tab[0][2n + i] >= 0!
  const dualMultipliers = [];
  for (let i = 0; i < m; i++) {
    dualMultipliers.push(tab[0][2 * n + i].toString());
  }
  const zStarMax = tab[0][rhsCol];
  const optValRat = (minimize ? zStarMax.neg() : zStarMax).add(c0);

  const res = {
    status: 'OPTIMAL',
    minimize,
    optimalValueRat: optValRat.toString(),
    optimalValue: optValRat.toNumber(),
    primalRationals,
    dualMultipliers,
    pivots: totalPivots,
    latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
  };
  const check = verifyLpOptimalityCertificate(variables, rawConstraints, objectiveExpr, { minimize }, res);
  res.verified = check.valid;
  return res;
}

/**
 * E86: Independent Zero-Trust Algebraic Verifier for Continuous Rational LP Certificates.
 *
 * Independently re-parses `(variables, rawConstraints, objectiveExpr)` into exact `BigInt Rat`
 * canonical rows `A x <= b` and objective `c^T x + c0`, and checks:
 *   - OPTIMAL:
 *       1. Primal Feasibility:  A x* <= b
 *       2. Dual Non-Negativity: y* >= 0
 *       3. Dual Feasibility:    A^T y* == (minimize ? -c : +c)
 *       4. Strong Duality:      (minimize ? -1 : +1) * (b^T y*) + c0 == c^T x* + c0 == optimalValueRat
 *   - INFEASIBLE:
 *       1. Farkas Non-Negativity: y >= 0
 *       2. Dual Cancellation:     A^T y == 0
 *       3. Strict Contradiction:  b^T y < 0
 *   - UNBOUNDED:
 *       1. Anchor Feasibility:    A x0 <= b
 *       2. Recession Cone:        A d <= 0
 *       3. Strictly Improving:    (minimize ? -c^T d : c^T d) > 0
 */
export function verifyLpOptimalityCertificate(variables, rawConstraints, objectiveExpr, options = {}, cert = null) {
  if (!cert || !cert.status) {
    return { valid: false, reason: 'Missing LP certificate or status' };
  }
  const minimize = Boolean(options.minimize);
  const norm = normalizeLpProblem(variables, rawConstraints, objectiveExpr);
  if (norm.error) return { valid: false, reason: norm.error };

  const { n, rows, c, c0 } = norm;
  const m = rows.length;
  const cTilde = minimize ? c.map((v) => v.neg()) : c.slice();

  if (cert.status === 'OPTIMAL') {
    if (!cert.primalRationals || !Array.isArray(cert.dualMultipliers) || cert.dualMultipliers.length !== m) {
      return { valid: false, reason: `Missing primalRationals or dualMultipliers length mismatch (${cert.dualMultipliers?.length} != ${m})` };
    }
    let x, y, claimedOpt;
    try {
      x = variables.map((v) => parseExactRat(cert.primalRationals[v]));
      y = cert.dualMultipliers.map((s) => parseExactRat(s));
      claimedOpt = parseExactRat(cert.optimalValueRat);
    } catch {
      return { valid: false, reason: 'Unparseable rational number in OPTIMAL certificate' };
    }

    // 1. Primal feasibility: A x <= b
    for (let i = 0; i < m; i++) {
      let lhs = Rat.ZERO;
      for (let j = 0; j < n; j++) lhs = lhs.add(rows[i].coeffs[j].mul(x[j]));
      if (lhs.cmp(rows[i].rhs) > 0) {
        return { valid: false, reason: `Primal feasibility violated at row ${i} (${rows[i].raw}): ${lhs.toString()} > ${rows[i].rhs.toString()}` };
      }
    }

    // 2. Dual non-negativity: y >= 0
    for (let i = 0; i < m; i++) {
      if (y[i].isNeg()) {
        return { valid: false, reason: `Negative dual multiplier y[${i}] = ${y[i].toString()}` };
      }
    }

    // 3. Dual gradient match: A^T y == cTilde
    for (let j = 0; j < n; j++) {
      let grad = Rat.ZERO;
      for (let i = 0; i < m; i++) grad = grad.add(y[i].mul(rows[i].coeffs[j]));
      if (grad.cmp(cTilde[j]) !== 0) {
        return { valid: false, reason: `Dual stationarity mismatch for ${variables[j]}: A^T y = ${grad.toString()} != ${cTilde[j].toString()}` };
      }
    }

    // 4. Strong duality: c^T x + c0 == (minimize ? -b^T y : +b^T y) + c0 == claimedOpt
    let primalObj = c0;
    for (let j = 0; j < n; j++) primalObj = primalObj.add(c[j].mul(x[j]));
    let dualDot = Rat.ZERO;
    for (let i = 0; i < m; i++) dualDot = dualDot.add(y[i].mul(rows[i].rhs));
    const dualObj = (minimize ? dualDot.neg() : dualDot).add(c0);

    if (primalObj.cmp(dualObj) !== 0) {
      return { valid: false, reason: `Non-zero duality gap: primal=${primalObj.toString()} != dual=${dualObj.toString()}` };
    }
    if (primalObj.cmp(claimedOpt) !== 0) {
      return { valid: false, reason: `Claimed optimalValueRat ${claimedOpt.toString()} != exact ${primalObj.toString()}` };
    }

    return {
      valid: true,
      status: 'OPTIMAL',
      primalObj: primalObj.toString(),
      dualObj: dualObj.toString(),
      dualityGap: '0'
    };
  }

  if (cert.status === 'INFEASIBLE') {
    if (!Array.isArray(cert.farkasMultipliers) || cert.farkasMultipliers.length !== m) {
      return { valid: false, reason: 'Missing or mismatched farkasMultipliers in INFEASIBLE certificate' };
    }
    let y;
    try {
      y = cert.farkasMultipliers.map((s) => parseExactRat(s));
    } catch {
      return { valid: false, reason: 'Unparseable rational in farkasMultipliers' };
    }
    for (let i = 0; i < m; i++) {
      if (y[i].isNeg()) return { valid: false, reason: `Negative Farkas multiplier y[${i}]` };
    }
    for (let j = 0; j < n; j++) {
      let sum = Rat.ZERO;
      for (let i = 0; i < m; i++) sum = sum.add(y[i].mul(rows[i].coeffs[j]));
      if (!sum.isZero()) {
        return { valid: false, reason: `Farkas cancellation failed for ${variables[j]}: ${sum.toString()} != 0` };
      }
    }
    let rhsSum = Rat.ZERO;
    for (let i = 0; i < m; i++) rhsSum = rhsSum.add(y[i].mul(rows[i].rhs));
    if (!rhsSum.isNeg()) {
      return { valid: false, reason: `Farkas RHS sum is not negative: ${rhsSum.toString()}` };
    }
    return { valid: true, status: 'INFEASIBLE', farkasContradiction: `${rhsSum.toString()} < 0` };
  }

  if (cert.status === 'UNBOUNDED') {
    if (!cert.feasiblePointRationals || !cert.recessionRayRationals) {
      return { valid: false, reason: 'Missing feasiblePointRationals or recessionRayRationals' };
    }
    let x0, d;
    try {
      x0 = variables.map((v) => parseExactRat(cert.feasiblePointRationals[v]));
      d = variables.map((v) => parseExactRat(cert.recessionRayRationals[v]));
    } catch {
      return { valid: false, reason: 'Unparseable rational in UNBOUNDED certificate' };
    }
    for (let i = 0; i < m; i++) {
      let lhs0 = Rat.ZERO;
      let lhsD = Rat.ZERO;
      for (let j = 0; j < n; j++) {
        lhs0 = lhs0.add(rows[i].coeffs[j].mul(x0[j]));
        lhsD = lhsD.add(rows[i].coeffs[j].mul(d[j]));
      }
      if (lhs0.cmp(rows[i].rhs) > 0) {
        return { valid: false, reason: `Anchor point violates row ${i}: ${lhs0.toString()} > ${rows[i].rhs.toString()}` };
      }
      if (lhsD.isPos()) {
        return { valid: false, reason: `Recession ray violates A*d <= 0 at row ${i}: ${lhsD.toString()} > 0` };
      }
    }
    let improvement = Rat.ZERO;
    for (let j = 0; j < n; j++) improvement = improvement.add(cTilde[j].mul(d[j]));
    if (!improvement.isPos()) {
      return { valid: false, reason: `Recession ray does not strictly improve objective: ${improvement.toString()}` };
    }
    return { valid: true, status: 'UNBOUNDED', rayImprovementPerUnit: improvement.toString() };
  }

  return { valid: false, reason: `Unrecognized LP certificate status: ${cert.status}` };
}
