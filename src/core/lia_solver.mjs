/**
 * E39: Exact BigInt-Rational Simplex & Branch-and-Bound Linear Arithmetic Solver (LRA / LIA).
 *
 * Solves arbitrary weighted multi-variable linear inequality/equality systems:
 *   `a_1 * x_1 + a_2 * x_2 + ... + a_n * x_n <= | < | >= | > | == c`
 *
 * Scientific design (zero IEEE-754 floating-point drift):
 *   1. Exact `BigInt` Fraction (`Rat`) arithmetic (`num / den`, `den > 0n`, `gcd = 1n`).
 *   2. Exact GCD integer normalization & parity infeasibility theorem (`4*a + 6*b == 7` -> `UNSAT`).
 *   3. Bounded box domain shift (`u_j = x_j - lo_j >= 0`) + Phase-1 Simplex with Bland's Rule
 *      for guaranteed cycle-free rational LP feasibility proofs.
 *   4. Branch-and-Bound over integer lattice boundaries (`x_f <= floor(v)` | `x_f >= ceil(v)`)
 *      with bounded budget (`maxNodes`, `timeoutMs`), returning exact `SAT`, exact `UNSAT`
 *      when all branches prune, or honest `INCONCLUSIVE` on budget exhaustion.
 */

import { IncrementalDualSimplex, verifyFarkasCertificate } from './dual_simplex.mjs';
export { IncrementalDualSimplex, verifyFarkasCertificate };

function bigAbs(n) {
  return n < 0n ? -n : n;
}

function bigGcd(a, b) {
  let x = bigAbs(a);
  let y = bigAbs(b);
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function bigLcm(a, b) {
  const x = bigAbs(a);
  const y = bigAbs(b);
  if (x === 0n || y === 0n) return 0n;
  return (x / bigGcd(x, y)) * y;
}

export class Rat {
  constructor(num, den = 1n) {
    if (den === 0n) throw new RangeError('Division by zero in Rat');
    let n = typeof num === 'bigint' ? num : BigInt(num);
    let d = typeof den === 'bigint' ? den : BigInt(den);
    if (d < 0n) { n = -n; d = -d; }
    if (n === 0n) {
      this.n = 0n;
      this.d = 1n;
    } else {
      const g = bigGcd(n, d);
      this.n = n / g;
      this.d = d / g;
    }
  }

  static fromString(raw) {
    const s = String(raw).trim();
    const sm = s.match(/^([+-]?)(\d+(?:\.\d+)?)(?:[eE]([+-]?\d+))?$/);
    if (!sm) return null;
    const neg = sm[1] === '-';
    const mantissa = sm[2];
    const exp = sm[3] ? parseInt(sm[3], 10) : 0;
    const parts = mantissa.split('.');
    const intPart = parts[0];
    const fracPart = parts[1] || '';
    let num = BigInt(intPart + fracPart);
    let pow10 = exp - fracPart.length;
    let den = 1n;
    if (pow10 >= 0) num *= (10n ** BigInt(pow10));
    else den = 10n ** BigInt(-pow10);
    return new Rat(neg ? -num : num, den);
  }

  static ZERO = new Rat(0n, 1n);
  static ONE = new Rat(1n, 1n);
  static NEG_ONE = new Rat(-1n, 1n);

  isZero() { return this.n === 0n; }
  isNeg() { return this.n < 0n; }
  isPos() { return this.n > 0n; }
  isInt() { return this.d === 1n; }
  neg() { return new Rat(-this.n, this.d); }
  add(o) { return new Rat(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o) { return new Rat(this.n * o.d - o.n * this.d, this.d * o.d); }
  mul(o) { return new Rat(this.n * o.n, this.d * o.d); }
  div(o) { return new Rat(this.n * o.d, this.d * o.n); }
  cmp(o) {
    const lhs = this.n * o.d;
    const rhs = o.n * this.d;
    return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
  }
  floorBigInt() {
    if (this.d === 1n) return this.n;
    if (this.n >= 0n) return this.n / this.d;
    return (this.n - this.d + 1n) / this.d;
  }
  ceilBigInt() {
    if (this.d === 1n) return this.n;
    if (this.n >= 0n) return (this.n + this.d - 1n) / this.d;
    return this.n / this.d;
  }
  toNumber() {
    if (this.d === 1n && this.n <= BigInt(Number.MAX_SAFE_INTEGER) && this.n >= BigInt(Number.MIN_SAFE_INTEGER)) {
      return Number(this.n);
    }
    return Number(this.n) / Number(this.d);
  }
  toString() {
    return this.d === 1n ? this.n.toString() : `${this.n}/${this.d}`;
  }
}

const LINEAR_PARSE_CACHE = new Map();

/**
 * Parses an arbitrary linear constraint `sum(c_i * x_i) <= | < | >= | > | == | === c`
 * using exact BigInt rationals (cached for repeated string formulas). Returns null if non-linear/unrecognized.
 */
export function parseLinearConstraint(input) {
  const isStr = typeof input === 'string';
  const raw = isStr ? input.trim() : String(input?.expr || '').trim();
  if (isStr && LINEAR_PARSE_CACHE.has(raw)) {
    return LINEAR_PARSE_CACHE.get(raw).map((r) => ({
      coeffs: new Map(r.coeffs),
      bound: r.bound,
      strict: r.strict,
      isEq: r.isEq
    }));
  }
  const m = raw.match(/^(.+?)\s*(<=|>=|===|==|<|>)\s*(.+)$/);
  if (!m) return null;
  const [, lhsStr, op, rhsStr] = m;

  const parseLinearSide = (s) => {
    const terms = new Map();
    let constant = Rat.ZERO;
    const str = s.trim();
    if (!str) return null;
    let pos = 0;
    const skipWs = () => { while (pos < str.length && /\s/.test(str[pos])) pos++; };
    const readNumber = () => {
      const mNum = str.slice(pos).match(/^(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![A-Za-z_$0-9])/);
      if (!mNum) return null;
      pos += mNum[0].length;
      return Rat.fromString(mNum[1]);
    };
    const readIdent = () => {
      const mId = str.slice(pos).match(/^[A-Za-z_$][\w$.]*/);
      if (!mId) return null;
      pos += mId[0].length;
      return mId[0];
    };

    let expectSign = false;
    while (pos < str.length) {
      skipWs();
      if (pos >= str.length) break;
      let sign = Rat.ONE;
      let sawSign = false;
      while (pos < str.length && (str[pos] === '+' || str[pos] === '-')) {
        if (str[pos] === '-') sign = sign.neg();
        pos++;
        sawSign = true;
        skipWs();
      }
      if (expectSign && !sawSign) return null;
      if (pos >= str.length) return null;

      const numVal = readNumber();
      if (numVal) {
        skipWs();
        if (str[pos] === '*') {
          pos++;
          skipWs();
          const varName = readIdent();
          if (!varName) return null;
          terms.set(varName, (terms.get(varName) || Rat.ZERO).add(sign.mul(numVal)));
        } else {
          constant = constant.add(sign.mul(numVal));
        }
      } else {
        const varName = readIdent();
        if (!varName) return null;
        skipWs();
        let mag = Rat.ONE;
        if (str[pos] === '*') {
          pos++;
          skipWs();
          let rSign = Rat.ONE;
          while (str[pos] === '+' || str[pos] === '-') {
            if (str[pos] === '-') rSign = rSign.neg();
            pos++;
            skipWs();
          }
          const rightNum = readNumber();
          if (!rightNum) return null;
          mag = rSign.mul(rightNum);
        }
        terms.set(varName, (terms.get(varName) || Rat.ZERO).add(sign.mul(mag)));
      }
      expectSign = true;
    }
    return { terms, constant };
  };

  const L = parseLinearSide(lhsStr);
  const R = parseLinearSide(rhsStr);
  if (!L || !R) return null;

  const combined = new Map();
  for (const [v, c] of L.terms.entries()) combined.set(v, (combined.get(v) || Rat.ZERO).add(c));
  for (const [v, c] of R.terms.entries()) combined.set(v, (combined.get(v) || Rat.ZERO).sub(c));
  const netConst = R.constant.sub(L.constant);

  const coeffs = new Map();
  for (const [v, c] of combined.entries()) {
    if (!c.isZero()) coeffs.set(v, c);
  }

  const negCoeffs = (mp) => {
    const out = new Map();
    for (const [v, c] of mp.entries()) out.set(v, c.neg());
    return out;
  };

  let outRows = null;
  if (op === '<=' || op === '<') outRows = [{ coeffs, bound: netConst, strict: op === '<', isEq: false }];
  else if (op === '>=' || op === '>') outRows = [{ coeffs: negCoeffs(coeffs), bound: netConst.neg(), strict: op === '>', isEq: false }];
  else if (op === '==' || op === '===') {
    outRows = [
      { coeffs, bound: netConst, strict: false, isEq: true },
      { coeffs: negCoeffs(coeffs), bound: netConst.neg(), strict: false, isEq: false }
    ];
  }
  if (outRows && isStr) {
    if (LINEAR_PARSE_CACHE.size >= 2048) LINEAR_PARSE_CACHE.clear();
    LINEAR_PARSE_CACHE.set(raw, outRows.map((r) => ({ coeffs: new Map(r.coeffs), bound: r.bound, strict: r.strict, isEq: r.isEq })));
  }
  return outRows;
}

/**
 * Normalizes a linear constraint over Z: scales by LCM of denominators, divides by GCD of integer
 * coefficients, tightens strict/fractional RHS, and detects immediate integer GCD contradiction.
 */
function normalizeRowForInteger(row) {
  let lcmDen = row.bound.d;
  for (const c of row.coeffs.values()) lcmDen = bigLcm(lcmDen, c.d);

  const scaledCoeffs = new Map();
  let g = 0n;
  for (const [v, c] of row.coeffs.entries()) {
    const intC = (c.n * (lcmDen / c.d));
    if (intC !== 0n) {
      scaledCoeffs.set(v, intC);
      g = g === 0n ? bigAbs(intC) : bigGcd(g, intC);
    }
  }
  const scaledB = row.bound.n * (lcmDen / row.bound.d);

  if (scaledCoeffs.size === 0) {
    // Constant inequality 0 <= bound or 0 < bound
    const zeroOk = row.strict ? scaledB > 0n : scaledB >= 0n;
    return zeroOk ? { coeffs: new Map(), bound: Rat.ZERO, strict: false, unsat: false } : { unsat: true, reason: 'Constant contradiction' };
  }

  const normCoeffs = new Map();
  for (const [v, c] of scaledCoeffs.entries()) normCoeffs.set(v, new Rat(c / g, 1n));
  const dividedB = new Rat(scaledB, g);

  if (row.isEq && !dividedB.isInt()) {
    return {
      unsat: true,
      isGcdParity: true,
      divisor: g,
      origRow: row,
      reason: `GCD parity contradiction: gcd(${g}) does not divide RHS (${scaledB})`
    };
  }

  let tightB = dividedB.floorBigInt();
  if (row.strict && dividedB.isInt()) tightB -= 1n;
  const tightRat = new Rat(tightB, 1n);
  const rounded = tightRat.cmp(dividedB) < 0 || Boolean(row.strict);
  const res = { coeffs: normCoeffs, bound: tightRat, strict: false, unsat: false };
  if (rounded) {
    res.cgDerivation = {
      multipliers: [{ multiplier: new Rat(lcmDen, g), constraint: { coeffs: row.coeffs, bound: row.bound, strict: Boolean(row.strict) } }],
      rhsBeforeFloor: dividedB,
      rhsAfterFloor: tightRat
    };
  }
  return res;
}

const dZero = () => ({ r: Rat.ZERO, e: Rat.ZERO });
const dFrom = (r, e = Rat.ZERO) => ({ r, e });
const dIsNeg = (v) => v.r.isNeg() || (v.r.isZero() && v.e.isNeg());
const dIsPos = (v) => v.r.isPos() || (v.r.isZero() && v.e.isPos());
const dNeg = (v) => ({ r: v.r.neg(), e: v.e.neg() });
const dAdd = (a, b) => ({ r: a.r.add(b.r), e: a.e.add(b.e) });
const dSub = (a, b) => ({ r: a.r.sub(b.r), e: a.e.sub(b.e) });
const dScale = (v, k) => ({ r: v.r.mul(k), e: v.e.mul(k) });
const dDiv = (v, k) => ({ r: v.r.div(k), e: v.e.div(k) });
const dCmp = (a, b) => {
  const c = a.r.cmp(b.r);
  return c !== 0 ? c : a.e.cmp(b.e);
};

/**
 * Exact BigInt Phase-1 Simplex feasibility solver using Dutertre-de Moura `(Rat, delta)`
 * infinitesimal RHS pairs for exact strict `<` handling and Bland's Rule termination safety.
 */
function solveLraFeasibility(varNames, normRows, boxes, extractCut = false) {
  const n = varNames.length;
  const varIdx = new Map(varNames.map((v, idx) => [v, idx]));

  const shiftedRows = [];
  for (const v of varNames) {
    const bx = boxes.get(v);
    if (bx.lo.cmp(bx.hi) > 0) return { feasible: false, reason: `Empty box on ${v}` };
    const span = bx.hi.sub(bx.lo);
    const vec = new Array(n).fill(Rat.ZERO);
    vec[varIdx.get(v)] = Rat.ONE;
    shiftedRows.push({ a: vec, b: dFrom(span, Rat.ZERO) });
  }

  for (const row of normRows) {
    let shiftConst = Rat.ZERO;
    const vec = new Array(n).fill(Rat.ZERO);
    let nonZero = false;
    for (const [v, c] of row.coeffs.entries()) {
      const idx = varIdx.get(v);
      vec[idx] = c;
      shiftConst = shiftConst.add(c.mul(boxes.get(v).lo));
      if (!c.isZero()) nonZero = true;
    }
    const rhs = dFrom(row.bound.sub(shiftConst), row.strict ? Rat.NEG_ONE : Rat.ZERO);
    if (!nonZero) {
      if (dIsNeg(rhs)) return { feasible: false, reason: 'Shifted constant row infeasible' };
      continue;
    }
    shiftedRows.push({ a: vec, b: rhs });
  }

  if (shiftedRows.every((r) => !dIsNeg(r.b))) {
    const point = new Map();
    for (const v of varNames) point.set(v, boxes.get(v).lo);
    return { feasible: true, point };
  }

  const m = shiftedRows.length;
  const negIndices = [];
  shiftedRows.forEach((r, i) => { if (dIsNeg(r.b)) negIndices.push(i); });

  const totalCols = n + m + negIndices.length;
  const rhsCol = totalCols;
  const basis = new Array(m);
  const tableau = Array.from({ length: m + 1 }, () => new Array(totalCols).fill(Rat.ZERO));
  const rhsVec = Array.from({ length: m + 1 }, () => dZero());

  let artPtr = 0;
  for (let i = 0; i < m; i++) {
    const row = shiftedRows[i];
    if (!dIsNeg(row.b)) {
      for (let j = 0; j < n; j++) tableau[i][j] = row.a[j];
      tableau[i][n + i] = Rat.ONE;
      rhsVec[i] = row.b;
      basis[i] = n + i;
    } else {
      for (let j = 0; j < n; j++) tableau[i][j] = row.a[j].neg();
      tableau[i][n + i] = Rat.NEG_ONE;
      const artCol = n + m + artPtr++;
      tableau[i][artCol] = Rat.ONE;
      rhsVec[i] = dNeg(row.b);
      basis[i] = artCol;
    }
  }

  for (let i = 0; i < m; i++) {
    if (basis[i] >= n + m) {
      for (let col = 0; col < totalCols; col++) {
        tableau[m][col] = tableau[m][col].add(tableau[i][col]);
      }
      rhsVec[m] = dAdd(rhsVec[m], rhsVec[i]);
      tableau[m][basis[i]] = Rat.ZERO;
    }
  }

  let optimal = false;
  const maxPivots = Math.max(256, (m + n) * 16);
  for (let iter = 0; iter < maxPivots; iter++) {
    let enterCol = -1;
    for (let col = 0; col < totalCols; col++) {
      if (tableau[m][col].isPos()) {
        enterCol = col;
        break;
      }
    }
    if (enterCol === -1) {
      optimal = true;
      break;
    }

    let leaveRow = -1;
    let bestRatio = null;
    for (let i = 0; i < m; i++) {
      const a = tableau[i][enterCol];
      if (!a.isPos()) continue;
      const ratio = dDiv(rhsVec[i], a);
      if (bestRatio === null || dCmp(ratio, bestRatio) < 0 || (dCmp(ratio, bestRatio) === 0 && basis[i] < basis[leaveRow])) {
        bestRatio = ratio;
        leaveRow = i;
      }
    }
    if (leaveRow === -1) return { feasible: null, reason: 'Unbounded Phase-1 direction' };

    const piv = tableau[leaveRow][enterCol];
    for (let col = 0; col < totalCols; col++) {
      if (!tableau[leaveRow][col].isZero()) tableau[leaveRow][col] = tableau[leaveRow][col].div(piv);
    }
    rhsVec[leaveRow] = dDiv(rhsVec[leaveRow], piv);

    for (let r = 0; r <= m; r++) {
      if (r === leaveRow || tableau[r][enterCol].isZero()) continue;
      const factor = tableau[r][enterCol];
      for (let col = 0; col < totalCols; col++) {
        if (!tableau[leaveRow][col].isZero()) {
          tableau[r][col] = tableau[r][col].sub(factor.mul(tableau[leaveRow][col]));
        }
      }
      rhsVec[r] = dSub(rhsVec[r], dScale(rhsVec[leaveRow], factor));
    }
    basis[leaveRow] = enterCol;
  }

  if (!optimal) {
    return { feasible: null, reason: `Phase-1 Simplex pivot budget (${maxPivots}) exhausted` };
  }
  if (dIsPos(rhsVec[m])) {
    return { feasible: false, reason: 'Phase-1 Simplex proved LP infeasibility (exact delta)' };
  }

  // Extract symbolic `(r_j, e_j)` and compute valid positive rational delta0
  const xSym = new Map();
  const uSym = new Array(n).fill(null).map(() => dZero());
  for (let i = 0; i < m; i++) {
    if (basis[i] < n) uSym[basis[i]] = rhsVec[i];
  }
  for (let j = 0; j < n; j++) {
    const v = varNames[j];
    xSym.set(v, dFrom(boxes.get(v).lo.add(uSym[j].r), uSym[j].e));
  }

  let maxDelta = null;
  const capDelta = (gapR, slopeE) => {
    if (slopeE.isPos() && gapR.isPos()) {
      const boundD = gapR.div(slopeE);
      if (maxDelta === null || boundD.cmp(maxDelta) < 0) maxDelta = boundD;
    }
  };
  for (const v of varNames) {
    const bx = boxes.get(v);
    const sx = xSym.get(v);
    capDelta(sx.r.sub(bx.lo), sx.e.neg());
    capDelta(bx.hi.sub(sx.r), sx.e);
  }
  for (const row of normRows) {
    let lhsR = Rat.ZERO;
    let lhsE = Rat.ZERO;
    for (const [v, c] of row.coeffs.entries()) {
      const sx = xSym.get(v);
      lhsR = lhsR.add(c.mul(sx.r));
      lhsE = lhsE.add(c.mul(sx.e));
    }
    capDelta(row.bound.sub(lhsR), lhsE);
  }

  const delta0 = maxDelta === null ? Rat.ONE : maxDelta.div(new Rat(2n, 1n));
  const point = new Map();
  for (const v of varNames) {
    const sx = xSym.get(v);
    point.set(v, sx.r.add(sx.e.mul(delta0)));
  }

  let gomoryCut = null;
  if (extractCut) {
    // Find first basic shifted variable `u_f` (`basis[i] < n`) with fractional RHS `rhsVec[i].r`
    for (let i = 0; i < m; i++) {
      if (basis[i] >= n || !rhsVec[i].e.isZero() || rhsVec[i].r.isInt()) continue;
      const bFrac = rhsVec[i].r.sub(new Rat(rhsVec[i].r.floorBigInt(), 1n));
      if (bFrac.isZero()) continue;

      // Exact Gomory fractional cut: sum_{j non-basic} frac(t_ij) * v_j >= bFrac
      // Substitute v_j back into u_0..u_{n-1}:
      //   j < n => u_j; j = n + r => (row_r.b.r - row_r.a . u)
      const uCutCoeffs = new Array(n).fill(Rat.ZERO);
      let cutConstRhs = bFrac;
      const isBasic = new Set(basis);
      for (let col = 0; col < n + m; col++) {
        if (isBasic.has(col)) continue;
        const t = tableau[i][col];
        const fCol = t.sub(new Rat(t.floorBigInt(), 1n));
        if (fCol.isZero()) continue;
        if (col < n) {
          uCutCoeffs[col] = uCutCoeffs[col].add(fCol);
        } else {
          const r = col - n;
          if (!shiftedRows[r].b.e.isZero()) { uCutCoeffs.fill(Rat.ZERO); break; }
          cutConstRhs = cutConstRhs.sub(fCol.mul(shiftedRows[r].b.r));
          for (let j = 0; j < n; j++) {
            if (!shiftedRows[r].a[j].isZero()) {
              uCutCoeffs[j] = uCutCoeffs[j].sub(fCol.mul(shiftedRows[r].a[j]));
            }
          }
        }
      }

      // Express `-sum(uCutCoeffs_j * (x_j - lo_j)) <= -cutConstRhs` as integer `x` constraint!
      const rawCoeffs = new Map();
      let rhsBound = cutConstRhs.neg();
      for (let j = 0; j < n; j++) {
        const negC = uCutCoeffs[j].neg();
        if (!negC.isZero()) {
          rawCoeffs.set(varNames[j], negC);
          rhsBound = rhsBound.add(negC.mul(boxes.get(varNames[j]).lo));
        }
      }
      if (rawCoeffs.size > 0) {
        gomoryCut = normalizeRowForInteger({ coeffs: rawCoeffs, bound: rhsBound, strict: false, isEq: false });
        break;
      }
    }
  }

  void rhsCol;
  return { feasible: true, point, gomoryCut };
}

/**
 * Solves a general linear arithmetic system over Z (`integer: true`) or Q (`integer: false`).
 * Returns `{ satisfiable: true|false|null, status, assignment, exactRationals, reason, latencyMs }`.
 */
export function solveLinearSystem(variables = [], rawConstraints = [], options = {}) {
  const startedAt = performance.now();
  const integerMode = options.integer !== false;
  const [domLoRaw, domHiRaw] = Array.isArray(options.domain) ? options.domain : [-100, 100];
  let domLo = Rat.fromString(String(domLoRaw)) || new Rat(-100n, 1n);
  let domHi = Rat.fromString(String(domHiRaw)) || new Rat(100n, 1n);
  if (integerMode) {
    domLo = new Rat(domLo.ceilBigInt(), 1n);
    domHi = new Rat(domHi.floorBigInt(), 1n);
  }
  const maxNodes = options.maxNodes || 128;
  const maxMs = options.timeoutMs || 250;

  const parsed = [];
  for (const rawC of rawConstraints) {
    if (typeof rawC === 'string' && !rawC.trim()) continue;
    const rows = parseLinearConstraint(rawC);
    if (!rows) {
      return {
        satisfiable: null,
        status: 'UNSUPPORTED_CONSTRAINT',
        reason: `Non-linear or unparseable constraint: ${JSON.stringify(rawC)}`,
        assignment: null,
        verifiedAllConstraints: false,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
    for (const r of rows) parsed.push(r);
  }

  const allVars = Array.from(new Set([
    ...variables,
    ...parsed.flatMap((r) => Array.from(r.coeffs.keys()))
  ]));

  const normRows = [];
  const allDualRows = []; // All normalized rows (including single-var) for sound proof-producing Dual-Simplex
  const preCgSteps = [];
  const initBoxes = new Map(allVars.map((v) => [v, { lo: domLo, hi: domHi }]));

  const wrapProofWithCg = (steps, innerProof) => {
    if (!innerProof) return null;
    let cur = innerProof;
    for (let i = steps.length - 1; i >= 0; i--) {
      cur = {
        kind: 'gomory_cut',
        cut: steps[i].cut,
        derivation: steps[i].derivation,
        child: cur
      };
    }
    return cur;
  };

  const buildDirectDualFarkasProof = (extraRows = allDualRows) => {
    const dSim = new IncrementalDualSimplex(allVars, { domain: [domLo.toString(), domHi.toString()] });
    for (const r of extraRows) {
      dSim.addParsedRow(r);
      if (dSim.unsatFlag) break;
    }
    const rCheck = dSim.unsatFlag ? { satisfiable: false, farkasCertificate: dSim.lastFarkas } : dSim.check();
    if (rCheck.satisfiable === false && rCheck.farkasCertificate && verifyFarkasCertificate(rCheck.farkasCertificate).valid) {
      return wrapProofWithCg(preCgSteps, { kind: 'farkas', certificate: rCheck.farkasCertificate });
    }
    return null;
  };

  for (const r of parsed) {
    if (integerMode) {
      const nr = normalizeRowForInteger(r);
      if (nr.unsat) {
        const proof = nr.isGcdParity
          ? {
            kind: 'gcd_parity',
            constraint: { coeffs: nr.origRow.coeffs, bound: nr.origRow.bound, strict: false },
            divisor: nr.divisor.toString(),
            reason: nr.reason
          }
          : buildDirectDualFarkasProof([r]);
        return {
          satisfiable: false,
          status: 'UNSAT',
          reason: `UNSAT (LIA): ${nr.reason}`,
          assignment: null,
          verifiedAllConstraints: false,
          liaUnsatProof: proof,
          latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
        };
      }
      if (nr.cgDerivation && nr.coeffs.size > 0) {
        preCgSteps.push({
          cut: { coeffs: nr.coeffs, bound: nr.bound, strict: false },
          derivation: nr.cgDerivation
        });
      }
      if (nr.coeffs.size > 0) allDualRows.push(nr);
      if (nr.coeffs.size === 1) {
        const [[v, c]] = Array.from(nr.coeffs.entries());
        const b = nr.bound.div(c);
        const bx = initBoxes.get(v);
        if (c.isPos()) bx.hi = bx.hi.cmp(b) > 0 ? b : bx.hi;
        else bx.lo = bx.lo.cmp(b) < 0 ? b : bx.lo;
        bx.hi = new Rat(bx.hi.floorBigInt(), 1n);
        bx.lo = new Rat(bx.lo.ceilBigInt(), 1n);
        if (bx.lo.cmp(bx.hi) > 0) {
          return {
            satisfiable: false,
            status: 'UNSAT',
            reason: `UNSAT (LIA): Empty tightened unary bound on ${v}`,
            assignment: null,
            verifiedAllConstraints: false,
            liaUnsatProof: buildDirectDualFarkasProof(allDualRows),
            latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
          };
        }
      } else if (nr.coeffs.size > 0) {
        normRows.push(nr);
      }
    } else {
      normRows.push({ coeffs: r.coeffs, bound: r.bound, strict: r.strict });
    }
  }

  const verifyRatPoint = (pt) => parsed.every((r) => {
    let sum = Rat.ZERO;
    for (const [v, c] of r.coeffs.entries()) sum = sum.add(c.mul(pt.get(v) || Rat.ZERO));
    const c = sum.cmp(r.bound);
    return r.strict ? c < 0 : c <= 0;
  });

  // E64: Rational LRA mode via Exact Incremental Dual-Simplex with Machine-Verifiable Farkas UNSAT Certificates
  if (!integerMode) {
    const dual = new IncrementalDualSimplex(allVars, { domain: [domLo.toString(), domHi.toString()] });
    for (let i = 0; i < normRows.length; i++) {
      dual.addParsedRow(normRows[i]);
      if (dual.unsatFlag) break;
    }
    const dRes = dual.check();
    if (dRes.satisfiable === true && dRes.point && verifyRatPoint(dRes.point)) {
      return {
        satisfiable: true,
        status: 'SAT',
        assignment: dRes.assignment,
        exactRationals: dRes.exactRationals,
        verifiedAllConstraints: true,
        pivotsUsed: dRes.pivotsUsed,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
    if (dRes.satisfiable === false) {
      const certCheck = dRes.farkasCertificate ? verifyFarkasCertificate(dRes.farkasCertificate) : { valid: false };
      return {
        satisfiable: false,
        status: 'UNSAT',
        reason: `UNSAT (LRA Dual-Simplex): ${dRes.farkasCertificate?.reason || 'Proved LP infeasibility'}`,
        assignment: null,
        verifiedAllConstraints: false,
        pivotsUsed: dRes.pivotsUsed,
        farkasCertificate: certCheck.valid ? dRes.farkasCertificate : null,
        farkasVerified: certCheck.valid,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
    // Fallback to Phase-1 Simplex only if Dual-Simplex exhausted pivot budget
    const lp = solveLraFeasibility(allVars, normRows, initBoxes);
    if (lp.feasible === true && verifyRatPoint(lp.point)) {
      const assign = Object.fromEntries(allVars.map((v) => [v, lp.point.get(v).toNumber()]));
      const exactRationals = Object.fromEntries(allVars.map((v) => [v, lp.point.get(v).toString()]));
      return {
        satisfiable: true,
        status: 'SAT',
        assignment: assign,
        exactRationals,
        verifiedAllConstraints: true,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
    return {
      satisfiable: lp.feasible === false ? false : null,
      status: lp.feasible === false ? 'UNSAT' : 'INCONCLUSIVE',
      reason: lp.reason || 'LRA Simplex UNSAT',
      assignment: null,
      verifiedAllConstraints: false,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  // E58: Exact Integer Interval Box-Tightening & Zero-Simplex Feasibility Pre-Check
  for (let pass = 0; pass < 2; pass++) {
    let tightened = false;
    for (const r of normRows) {
      let minSum = Rat.ZERO;
      for (const [v, c] of r.coeffs.entries()) {
        const b = initBoxes.get(v);
        minSum = minSum.add(c.isPos() ? c.mul(b.lo) : c.mul(b.hi));
      }
      const cmpMin = minSum.cmp(r.bound);
      if (r.strict ? cmpMin >= 0 : cmpMin > 0) {
        const directProof = buildDirectDualFarkasProof(allDualRows);
        if (directProof) {
          return {
            satisfiable: false,
            status: 'UNSAT',
            reason: `UNSAT (${integerMode ? 'LIA' : 'LRA'}): Interval bound propagation detected infeasible constraint`,
            assignment: null,
            verifiedAllConstraints: false,
            liaUnsatProof: directProof,
            nodesExplored: 0,
            latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
          };
        }
        // Integer rounding during box tightening closed the polytope while LP relaxation is still SAT;
        // fall through to proof-producing Dual-Simplex CG+B&B so every rounding step is machine-certified!
        tightened = false;
        pass = 2;
        break;
      }
      for (const [v, c] of r.coeffs.entries()) {
        const b = initBoxes.get(v);
        const contrib = c.isPos() ? c.mul(b.lo) : c.mul(b.hi);
        const restMin = minSum.sub(contrib);
        const rem = r.bound.sub(restMin);
        const ratio = rem.div(c);
        if (c.isPos()) {
          let newHi = ratio;
          if (integerMode) {
            const hiInt = r.strict && ratio.d === 1n ? ratio.n - 1n : ratio.floorBigInt();
            newHi = new Rat(hiInt, 1n);
          }
          if (newHi.cmp(b.hi) < 0) {
            b.hi = newHi;
            tightened = true;
          }
        } else {
          let newLo = ratio;
          if (integerMode) {
            const loInt = r.strict && ratio.d === 1n ? ratio.n + 1n : ratio.ceilBigInt();
            newLo = new Rat(loInt, 1n);
          }
          if (newLo.cmp(b.lo) > 0) {
            b.lo = newLo;
            tightened = true;
          }
        }
        if (b.lo.cmp(b.hi) > 0) {
          const directProof = buildDirectDualFarkasProof(allDualRows);
          if (directProof) {
            return {
              satisfiable: false,
              status: 'UNSAT',
              reason: `UNSAT (${integerMode ? 'LIA' : 'LRA'}): Box domain collapsed to empty [${b.lo}, ${b.hi}] on ${v}`,
              assignment: null,
              verifiedAllConstraints: false,
              liaUnsatProof: directProof,
              nodesExplored: 0,
              latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
            };
          }
          // Fall through to proof-producing Dual-Simplex B&B so integer rounding steps are certified
          tightened = false;
          pass = 2;
          break;
        }
      }
    }
    if (!tightened) break;
  }

  // Test tightened box lower/upper/zero corners before allocating BigInt Simplex matrices
  const cornerPts = [
    new Map(allVars.map((v) => [v, initBoxes.get(v).lo])),
    new Map(allVars.map((v) => [v, initBoxes.get(v).hi])),
    new Map(allVars.map((v) => {
      const b = initBoxes.get(v);
      return [v, b.lo.cmp(Rat.ZERO) <= 0 && b.hi.cmp(Rat.ZERO) >= 0 ? Rat.ZERO : b.lo];
    }))
  ];
  for (const cpt of cornerPts) {
    if (verifyRatPoint(cpt)) {
      const assign = Object.fromEntries(allVars.map((v) => [v, cpt.get(v).toNumber()]));
      const exactRationals = Object.fromEntries(allVars.map((v) => [v, cpt.get(v).toString()]));
      return {
        satisfiable: true,
        status: 'SAT',
        assignment: assign,
        exactRationals,
        verifiedAllConstraints: true,
        nodesExplored: 0,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
  }

  // E67 + E73: Integer LIA Mode via Incremental Dual-Simplex (`push()`/`pop()`) + Proof-Carrying CG Cuts & B&B Trees
  // Initialize Dual-Simplex from original domain bounds + all normalized rows so every Farkas leaf traces directly to active constraints
  const dual = new IncrementalDualSimplex(allVars, { domain: [domLo.toString(), domHi.toString()] });
  for (const r of allDualRows) {
    dual.addParsedRow(r);
    if (dual.unsatFlag) break;
  }

  const farkasPrunedLeaves = [];
  const recordFarkasLeaf = (cert) => {
    if (!cert) return;
    if (verifyFarkasCertificate(cert).valid) {
      if (farkasPrunedLeaves.length < 32) farkasPrunedLeaves.push(cert);
    }
  };

  let rootCutsAdded = 0;
  let dualRootNodes = 0;
  let dualExhausted = false;
  const rootCutSteps = [];

  for (let c = 0; c < 4; c++) {
    if (performance.now() - startedAt > maxMs) break;
    dualRootNodes++;
    const dRes = dual.unsatFlag ? { satisfiable: false, farkasCertificate: dual.lastFarkas } : dual.check();
    if (dRes.satisfiable === false) {
      recordFarkasLeaf(dRes.farkasCertificate);
      const leafProof = dRes.farkasCertificate ? { kind: 'farkas', certificate: dRes.farkasCertificate } : null;
      return {
        satisfiable: false,
        status: 'UNSAT',
        reason: `UNSAT (LIA Dual-Simplex): Gomory cutting-plane closure (${rootCutsAdded} cuts) proved infeasibility`,
        assignment: null,
        verifiedAllConstraints: false,
        usedIncrementalDualBB: true,
        farkasPrunedLeaves,
        liaUnsatProof: wrapProofWithCg([...preCgSteps, ...rootCutSteps], leafProof),
        nodesExplored: dualRootNodes,
        cutsAdded: rootCutsAdded,
        pivotsUsed: dual.totalPivots,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
    if (dRes.satisfiable === null) {
      dualExhausted = true;
      break;
    }
    if (dRes.satisfiable === true && dRes.point && allVars.every((v) => dRes.point.get(v).isInt()) && verifyRatPoint(dRes.point)) {
      return {
        satisfiable: true,
        status: 'SAT',
        assignment: dRes.assignment,
        exactRationals: dRes.exactRationals,
        verifiedAllConstraints: true,
        usedIncrementalDualBB: true,
        farkasPrunedLeaves,
        nodesExplored: dualRootNodes,
        cutsAdded: rootCutsAdded,
        pivotsUsed: dual.totalPivots,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }

    const cut = dual.extractGomoryCut(allVars, normalizeRowForInteger);
    if (!cut || cut.unsat || cut.coeffs.size === 0 || !cut.cgDerivation) break;
    dual.addParsedRow(cut, `gomory_cut_${c + 1}`);
    rootCutSteps.push({
      cut: { coeffs: cut.coeffs, bound: cut.bound, strict: false },
      derivation: cut.cgDerivation
    });
    rootCutsAdded++;
    if (dual.unsatFlag) {
      recordFarkasLeaf(dual.lastFarkas);
      const leafProof = dual.lastFarkas ? { kind: 'farkas', certificate: dual.lastFarkas } : null;
      return {
        satisfiable: false,
        status: 'UNSAT',
        reason: `UNSAT (LIA Dual-Simplex): Gomory cut ${rootCutsAdded} immediately closed LP relaxation`,
        assignment: null,
        verifiedAllConstraints: false,
        usedIncrementalDualBB: true,
        farkasPrunedLeaves,
        liaUnsatProof: wrapProofWithCg([...preCgSteps, ...rootCutSteps], leafProof),
        nodesExplored: dualRootNodes,
        cutsAdded: rootCutsAdded,
        pivotsUsed: dual.totalPivots,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
  }

  let visited = 0;
  let aborted = dualExhausted;
  let satSolution = null;

  const branchAndBoundDual = (depth = 0) => {
    if (satSolution) return null;
    if (visited >= maxNodes || performance.now() - startedAt > maxMs || depth > 40) {
      aborted = true;
      return null;
    }
    visited++;

    const dRes = dual.check();
    if (dRes.satisfiable === false) {
      recordFarkasLeaf(dRes.farkasCertificate);
      return dRes.farkasCertificate ? { kind: 'farkas', certificate: dRes.farkasCertificate } : null;
    }
    if (dRes.satisfiable === null) {
      aborted = true;
      return null;
    }

    // Pick most-fractional integer variable (closest to 0.5) for balanced pruning
    let fracVar = null;
    let bestDist = null;
    const half = new Rat(1n, 2n);
    for (const v of allVars) {
      const q = dRes.point.get(v);
      if (!q.isInt()) {
        const f = q.sub(new Rat(q.floorBigInt(), 1n));
        const d = f.sub(half);
        const absD = d.isNeg() ? d.neg() : d;
        if (bestDist === null || absD.cmp(bestDist) < 0) {
          bestDist = absD;
          fracVar = v;
        }
      }
    }

    if (!fracVar) {
      if (verifyRatPoint(dRes.point)) {
        satSolution = dRes;
      }
      return null;
    }

    const val = dRes.point.get(fracVar);
    const flBig = val.floorBigInt();
    const fl = new Rat(flBig, 1n);
    const ce = new Rat(val.ceilBigInt(), 1n);

    // Left child: `fracVar <= floor(val)` using O(1) incremental push/pop
    let leftProof = null;
    dual.push();
    const okLeft = dual.assertVarUpperBound(fracVar, fl, false, `${fracVar} <= ${fl}`);
    if (okLeft) {
      leftProof = branchAndBoundDual(depth + 1);
    } else {
      recordFarkasLeaf(dual.lastFarkas);
      leftProof = dual.lastFarkas ? { kind: 'farkas', certificate: dual.lastFarkas } : null;
    }
    dual.pop();
    if (satSolution) return null;

    // Right child: `fracVar >= ceil(val)` using O(1) incremental push/pop
    let rightProof = null;
    dual.push();
    const okRight = dual.assertVarLowerBound(fracVar, ce, false, `${fracVar} >= ${ce}`);
    if (okRight) {
      rightProof = branchAndBoundDual(depth + 1);
    } else {
      recordFarkasLeaf(dual.lastFarkas);
      rightProof = dual.lastFarkas ? { kind: 'farkas', certificate: dual.lastFarkas } : null;
    }
    dual.pop();

    if (leftProof && rightProof) {
      return {
        kind: 'branch',
        varName: fracVar,
        floorVal: flBig.toString(),
        leftChild: leftProof,
        rightChild: rightProof
      };
    }
    return null;
  };

  let bbProof = null;
  if (!dualExhausted) {
    bbProof = branchAndBoundDual(0);
  }

  if (satSolution) {
    return {
      satisfiable: true,
      status: 'SAT',
      assignment: satSolution.assignment,
      exactRationals: satSolution.exactRationals,
      verifiedAllConstraints: true,
      usedIncrementalDualBB: true,
      farkasPrunedLeaves,
      nodesExplored: visited,
      cutsAdded: rootCutsAdded,
      pivotsUsed: dual.totalPivots,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  if (!aborted) {
    return {
      satisfiable: false,
      status: 'UNSAT',
      reason: `UNSAT (LIA Dual-Simplex B&B): Exact Branch-and-Bound pruned all ${visited} nodes (${farkasPrunedLeaves.length} Farkas-certified leaves)`,
      assignment: null,
      verifiedAllConstraints: false,
      usedIncrementalDualBB: true,
      farkasPrunedLeaves,
      liaUnsatProof: wrapProofWithCg([...preCgSteps, ...rootCutSteps], bbProof),
      nodesExplored: visited,
      cutsAdded: rootCutsAdded,
      pivotsUsed: dual.totalPivots,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  return {
    satisfiable: null,
    status: 'INCONCLUSIVE',
    reason: `INCONCLUSIVE (LIA Dual-Simplex B&B): Branch-and-Bound reached budget (${visited}/${maxNodes} nodes) with open branches`,
    assignment: null,
    verifiedAllConstraints: false,
    usedIncrementalDualBB: true,
    farkasPrunedLeaves,
    nodesExplored: visited,
    cutsAdded: rootCutsAdded,
    pivotsUsed: dual.totalPivots,
    latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
  };
}

/**
 * E73: Independent Zero-Trust Mathematical Checker for Unified LIA UNSAT Proof Trees.
 *
 * Independently verifies that an integer linear system (rawConstraints + integer domain box)
 * is unsatisfiable over Z by checking every proof node from raw input constraints:
 *   - `farkas`: verifies `verifyFarkasCertificate` AND checks every referenced constraint is
 *     an exact positive scalar multiple of an active constraint in scope.
 *   - `gcd_parity`: verifies an active equality `sum a_j x_j == rhs` has integer `a_j` all
 *     divisible by integer `divisor > 1` while `rhs` is not divisible by `divisor`.
 *   - `gomory_cut`: verifies non-negative rational multipliers on active constraints produce
 *     an exact integer-coefficient LHS and valid Chvatal-Gomory `floor(rhs)` rounding before
 *     adding the cut to scope and checking `child`.
 *   - `branch`: verifies integer `floorVal` split into `varName <= floorVal` (`leftChild`)
 *     AND `varName >= floorVal + 1` (`rightChild`).
 */
export function verifyLiaUnsatProof(variables = [], rawConstraints = [], domain = [-100, 100], proof = null) {
  if (!proof || typeof proof !== 'object') {
    return { valid: false, reason: 'Missing LIA UNSAT proof object' };
  }

  const [domLoRaw, domHiRaw] = Array.isArray(domain) ? domain : [-100, 100];
  const domLoR = Rat.fromString(String(domLoRaw)) || new Rat(-100n, 1n);
  const domHiR = Rat.fromString(String(domHiRaw)) || new Rat(100n, 1n);
  const domLo = new Rat(domLoR.ceilBigInt(), 1n);
  const domHi = new Rat(domHiR.floorBigInt(), 1n);

  const baseActive = [];
  const allVarSet = new Set(variables);
  for (const rawC of rawConstraints) {
    if (typeof rawC === 'string' && !rawC.trim()) continue;
    const rows = parseLinearConstraint(rawC);
    if (!rows) return { valid: false, reason: `Unparseable constraint in proof check: ${rawC}` };
    for (const r of rows) {
      for (const v of r.coeffs.keys()) allVarSet.add(v);
      baseActive.push({ coeffs: r.coeffs, bound: r.bound, strict: Boolean(r.strict) });
    }
  }
  for (const v of allVarSet) {
    baseActive.push({ coeffs: new Map([[v, Rat.ONE]]), bound: domHi, strict: false });
    baseActive.push({ coeffs: new Map([[v, Rat.NEG_ONE]]), bound: domLo.neg(), strict: false });
  }

  const nonZeroEntries = (coeffsMap) => {
    if (!coeffsMap || typeof coeffsMap.entries !== 'function') return null;
    const out = [];
    for (const [k, v] of coeffsMap.entries()) {
      if (!(v instanceof Rat)) return null;
      if (!v.isZero()) out.push([k, v]);
    }
    return out;
  };

  // Checks if `target` is an exact positive rational multiple (`alpha > 0`) of some constraint in `pool`
  const isDerivedInPool = (target, pool) => {
    if (!target || !(target.bound instanceof Rat)) return false;
    const tEntries = nonZeroEntries(target.coeffs);
    if (!tEntries) return false;
    for (const act of pool) {
      const aEntries = nonZeroEntries(act.coeffs);
      if (!aEntries || aEntries.length !== tEntries.length) continue;
      if (tEntries.length === 0) {
        if (act.bound.isNeg() && target.bound.isNeg()) return true;
        if (act.bound.isZero() && act.strict && target.bound.isZero() && target.strict) return true;
        continue;
      }
      const [firstVar, firstTC] = tEntries[0];
      const firstAC = act.coeffs.get(firstVar);
      if (!firstAC || firstAC.isZero()) continue;
      const alpha = firstTC.div(firstAC);
      if (!alpha.isPos()) continue;
      let match = true;
      for (const [v, tc] of tEntries) {
        const ac = act.coeffs.get(v);
        if (!ac || ac.mul(alpha).cmp(tc) !== 0) { match = false; break; }
      }
      if (!match) continue;
      const scaledBound = act.bound.mul(alpha);
      // Exact bound match (or weakening `scaledBound <= target.bound` when target is not stricter)
      const cmpB = scaledBound.cmp(target.bound);
      if (cmpB < 0) return true;
      if (cmpB === 0 && (!target.strict || act.strict)) return true;
    }
    return false;
  };

  let leafCount = 0;
  let cutCount = 0;
  let branchCount = 0;

  const checkNode = (node, activePool, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 80) {
      return { valid: false, reason: 'Null proof node or excessive depth' };
    }

    if (node.kind === 'farkas') {
      const cert = node.certificate;
      const fCheck = verifyFarkasCertificate(cert);
      if (!fCheck.valid) return { valid: false, reason: `Invalid Farkas leaf: ${fCheck.reason}` };
      for (const term of cert.terms) {
        if (!isDerivedInPool(term.constraint, activePool)) {
          return { valid: false, reason: `Farkas leaf references unverified constraint: ${term.constraint?.label || 'unknown'}` };
        }
      }
      leafCount++;
      return { valid: true };
    }

    if (node.kind === 'gcd_parity') {
      let d;
      try { d = BigInt(node.divisor); } catch { return { valid: false, reason: 'Invalid GCD divisor' }; }
      if (d <= 1n) return { valid: false, reason: 'GCD divisor must be > 1' };
      const con = node.constraint;
      if (!con || !(con.bound instanceof Rat)) return { valid: false, reason: 'Missing GCD constraint' };
      // Verify BOTH directions of equality are in activePool
      const negCoeffs = new Map();
      for (const [v, c] of con.coeffs.entries()) negCoeffs.set(v, c.neg());
      const negCon = { coeffs: negCoeffs, bound: con.bound.neg(), strict: false };
      if (!isDerivedInPool(con, activePool) || !isDerivedInPool(negCon, activePool)) {
        return { valid: false, reason: 'GCD parity constraint is not an active equality in scope' };
      }
      // Clear denominators via LCM to check integer divisibility
      let lcmD = con.bound.d;
      for (const c of con.coeffs.values()) lcmD = bigLcm(lcmD, c.d);
      let anyCoeff = false;
      for (const c of con.coeffs.values()) {
        if (c.isZero()) continue;
        anyCoeff = true;
        const intC = c.n * (lcmD / c.d);
        if (intC % d !== 0n) return { valid: false, reason: `Coefficient ${intC} not divisible by ${d}` };
      }
      const intRhs = con.bound.n * (lcmD / con.bound.d);
      if (!anyCoeff || intRhs % d === 0n) {
        return { valid: false, reason: `RHS ${intRhs} is divisible by ${d}; not a parity contradiction` };
      }
      leafCount++;
      return { valid: true };
    }

    if (node.kind === 'gomory_cut') {
      const cut = node.cut;
      const deriv = node.derivation;
      if (!cut || !(cut.bound instanceof Rat) || !cut.bound.isInt() || cut.strict) {
        return { valid: false, reason: 'Invalid Gomory cut target' };
      }
      if (!deriv || !Array.isArray(deriv.multipliers) || deriv.multipliers.length === 0) {
        return { valid: false, reason: 'Gomory cut missing non-empty derivation multipliers' };
      }
      const combCoeffs = new Map();
      let combRhs = Rat.ZERO;
      let anyStrict = false;
      for (const term of deriv.multipliers) {
        const m = term.multiplier;
        const con = term.constraint;
        if (!(m instanceof Rat) || !m.isPos() || !isDerivedInPool(con, activePool)) {
          return { valid: false, reason: 'Gomory cut uses non-positive multiplier or unverified active constraint' };
        }
        for (const [v, c] of con.coeffs.entries()) {
          const next = (combCoeffs.get(v) || Rat.ZERO).add(m.mul(c));
          if (next.isZero()) combCoeffs.delete(v);
          else combCoeffs.set(v, next);
        }
        combRhs = combRhs.add(m.mul(con.bound));
        if (con.strict) anyStrict = true;
      }
      // Every combined LHS coefficient MUST be an exact integer and match `cut.coeffs`
      const cutEntries = nonZeroEntries(cut.coeffs);
      if (!cutEntries || cutEntries.length !== combCoeffs.size) {
        return { valid: false, reason: 'Gomory cut LHS does not match derived linear combination' };
      }
      for (const [v, c] of combCoeffs.entries()) {
        if (!c.isInt()) return { valid: false, reason: `Gomory cut combined coeff on ${v} (${c}) is not an integer` };
        const cutC = cut.coeffs.get(v);
        if (!cutC || cutC.cmp(c) !== 0) {
          return { valid: false, reason: `Gomory cut coeff mismatch on ${v}` };
        }
      }
      let expectedFloor = combRhs.floorBigInt();
      if (anyStrict && combRhs.isInt()) expectedFloor -= 1n;
      if (cut.bound.n < expectedFloor) {
        return { valid: false, reason: `Gomory cut RHS ${cut.bound} is tighter than valid floor(${combRhs}) = ${expectedFloor}` };
      }
      cutCount++;
      const nextPool = [...activePool, { coeffs: cut.coeffs, bound: cut.bound, strict: false }];
      return checkNode(node.child, nextPool, depth + 1);
    }

    if (node.kind === 'branch') {
      if (!node.varName || !allVarSet.has(node.varName)) {
        return { valid: false, reason: `Branch references unknown variable: ${node.varName}` };
      }
      let fl;
      try {
        fl = typeof node.floorVal === 'bigint' ? node.floorVal : BigInt(String(node.floorVal));
      } catch {
        return { valid: false, reason: `Non-integer branch floorVal: ${node.floorVal}` };
      }
      if (!node.leftChild || !node.rightChild) {
        return { valid: false, reason: 'Branch node missing leftChild or rightChild' };
      }
      branchCount++;
      const leftBound = { coeffs: new Map([[node.varName, Rat.ONE]]), bound: new Rat(fl, 1n), strict: false };
      const rightBound = { coeffs: new Map([[node.varName, Rat.NEG_ONE]]), bound: new Rat(-(fl + 1n), 1n), strict: false };
      const lRes = checkNode(node.leftChild, [...activePool, leftBound], depth + 1);
      if (!lRes.valid) return lRes;
      const rRes = checkNode(node.rightChild, [...activePool, rightBound], depth + 1);
      if (!rRes.valid) return rRes;
      return { valid: true };
    }

    return { valid: false, reason: `Unknown LIA proof node kind: ${node.kind}` };
  };

  const rootRes = checkNode(proof, baseActive, 0);
  if (!rootRes.valid) return rootRes;
  return { valid: true, leafCount, cutCount, branchCount };
}

/**
 * E62: Batched Incremental Warm-Start Linear System Solver (`solveLinearSystemBatch`).
 *
 * Solves `baseConstraints` ONCE (caching parsed ASTs, tightened boxes, and base witness point)
 * and evaluates each sibling `queryConstraintLists[k]` via:
 *   1. O(1) UNSAT broadcast when `baseConstraints` is itself infeasible.
 *   2. Zero-pivot primal reuse when the base exact rational witness already satisfies `query[k]`.
 *   3. Exact box-tightened / Gomory / B&B escalation inheriting parsed base constraints.
 */
export function solveLinearSystemBatch(variables = [], baseConstraints = [], queryConstraintLists = [], options = {}) {
  const startedAt = performance.now();
  const baseParsed = [];
  for (const rawC of baseConstraints) {
    if (typeof rawC === 'string' && !rawC.trim()) continue;
    const rows = parseLinearConstraint(rawC);
    if (!rows) {
      const unsupported = {
        satisfiable: null,
        status: 'UNSUPPORTED_CONSTRAINT',
        reason: `Non-linear or unparseable base constraint: ${JSON.stringify(rawC)}`,
        assignment: null,
        verifiedAllConstraints: false,
        latencyMs: 0
      };
      return {
        results: queryConstraintLists.map(() => ({ ...unsupported })),
        baseSatisfiable: null,
        primalReusedCount: 0,
        fastBoxRejectedCount: 0,
        totalNodesExplored: 0,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
    for (const r of rows) baseParsed.push(r);
  }

  const baseVars = Array.from(new Set([...variables, ...baseParsed.flatMap((r) => Array.from(r.coeffs.keys()))]));
  const baseSol = solveLinearSystem(baseVars, baseConstraints, options);
  const integerMode = options.integer !== false;

  if (baseSol.satisfiable === false) {
    const unsatRes = {
      satisfiable: false,
      status: 'UNSAT',
      reason: `UNSAT (Base prefix infeasible): ${baseSol.reason}`,
      assignment: null,
      verifiedAllConstraints: false,
      nodesExplored: 0,
      reusedBaseWitness: false
    };
    return {
      results: queryConstraintLists.map(() => ({ ...unsatRes, latencyMs: 0 })),
      baseSatisfiable: false,
      primalReusedCount: 0,
      fastBoxRejectedCount: queryConstraintLists.length,
      totalNodesExplored: baseSol.nodesExplored || 0,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  // E64: Build ONE warmed IncrementalDualSimplex base tableau for LRA cutting-batch push()/pop() reuse!
  let baseSimplex = null;
  if (!integerMode && baseSol.satisfiable === true) {
    const dom = Array.isArray(options.domain) ? options.domain : [-100, 100];
    const sim = new IncrementalDualSimplex(baseVars, { domain: dom });
    for (const r of baseParsed) {
      sim.addParsedRow(r);
      if (sim.unsatFlag) break;
    }
    const baseCheck = sim.check();
    if (baseCheck.satisfiable === true) baseSimplex = sim;
  }

  let baseRatPoint = null;
  if (baseSol.satisfiable === true && baseSol.exactRationals) {
    baseRatPoint = new Map();
    for (const [v, rStr] of Object.entries(baseSol.exactRationals)) {
      const s = String(rStr);
      let parsedRat = null;
      if (s.includes('/')) {
        const [nStr, dStr] = s.split('/');
        parsedRat = new Rat(BigInt(nStr), BigInt(dStr));
      } else {
        parsedRat = Rat.fromString(s);
      }
      if (parsedRat) baseRatPoint.set(v, parsedRat);
    }
  }

  const results = [];
  let primalReusedCount = 0;
  let dualSimplexReusedCount = 0;
  let totalDualPivots = 0;
  let fastBoxRejectedCount = 0;
  let totalNodesExplored = baseSol.nodesExplored || 0;

  for (const qList of queryConstraintLists) {
    const qStart = performance.now();
    const qParsed = [];
    let parseErr = null;
    for (const rawQ of (qList || [])) {
      if (typeof rawQ === 'string' && !rawQ.trim()) continue;
      const rows = parseLinearConstraint(rawQ);
      if (!rows) { parseErr = rawQ; break; }
      for (const r of rows) qParsed.push(r);
    }
    if (parseErr !== null) {
      results.push({
        satisfiable: null,
        status: 'UNSUPPORTED_CONSTRAINT',
        reason: `Non-linear or unparseable query constraint: ${JSON.stringify(parseErr)}`,
        assignment: null,
        verifiedAllConstraints: false,
        nodesExplored: 0,
        latencyMs: Math.round((performance.now() - qStart) * 10) / 10
      });
      continue;
    }

    const qVars = Array.from(new Set([...baseVars, ...qParsed.flatMap((r) => Array.from(r.coeffs.keys()))]));
    const allVarPresentInBase = qVars.every((v) => baseRatPoint?.has(v));
    if (baseRatPoint && allVarPresentInBase) {
      const allHoldAtBase = qParsed.every((r) => {
        let sum = Rat.ZERO;
        for (const [v, c] of r.coeffs.entries()) sum = sum.add(c.mul(baseRatPoint.get(v) || Rat.ZERO));
        const cmp = sum.cmp(r.bound);
        return r.strict ? cmp < 0 : cmp <= 0;
      });
      const intOk = !integerMode || qVars.every((v) => (baseRatPoint.get(v) || Rat.ZERO).isInt());
      if (allHoldAtBase && intOk) {
        primalReusedCount++;
        results.push({
          satisfiable: true,
          status: 'SAT',
          assignment: { ...baseSol.assignment },
          exactRationals: { ...baseSol.exactRationals },
          verifiedAllConstraints: true,
          reusedBaseWitness: true,
          usedIncrementalDualSimplex: false,
          nodesExplored: 0,
          latencyMs: Math.round((performance.now() - qStart) * 10) / 10
        });
        continue;
      }
    }

    // E64: Cutting query (invalidates base witness) -> restore feasibility via push()/pop() on warmed Dual-Simplex tableau!
    if (baseSimplex && !integerMode) {
      baseSimplex.push();
      for (const r of qParsed) {
        baseSimplex.addParsedRow(r);
        if (baseSimplex.unsatFlag) break;
      }
      const dRes = baseSimplex.check();
      baseSimplex.pop();
      totalDualPivots += dRes.pivotsUsed || 0;

      if (dRes.satisfiable === true && dRes.point) {
        const allOk = [...baseParsed, ...qParsed].every((r) => {
          let sum = Rat.ZERO;
          for (const [v, c] of r.coeffs.entries()) sum = sum.add(c.mul(dRes.point.get(v) || Rat.ZERO));
          const cmp = sum.cmp(r.bound);
          return r.strict ? cmp < 0 : cmp <= 0;
        });
        if (allOk) {
          dualSimplexReusedCount++;
          results.push({
            satisfiable: true,
            status: 'SAT',
            assignment: dRes.assignment,
            exactRationals: dRes.exactRationals,
            verifiedAllConstraints: true,
            reusedBaseWitness: false,
            usedIncrementalDualSimplex: true,
            pivotsUsed: dRes.pivotsUsed,
            nodesExplored: 0,
            latencyMs: Math.round((performance.now() - qStart) * 10) / 10
          });
          continue;
        }
      } else if (dRes.satisfiable === false) {
        const certCheck = dRes.farkasCertificate ? verifyFarkasCertificate(dRes.farkasCertificate) : { valid: false };
        dualSimplexReusedCount++;
        results.push({
          satisfiable: false,
          status: 'UNSAT',
          reason: `UNSAT (Incremental Dual-Simplex): ${dRes.farkasCertificate?.reason || 'Proved LP infeasibility'}`,
          assignment: null,
          verifiedAllConstraints: false,
          reusedBaseWitness: false,
          usedIncrementalDualSimplex: true,
          pivotsUsed: dRes.pivotsUsed,
          farkasCertificate: certCheck.valid ? dRes.farkasCertificate : null,
          farkasVerified: certCheck.valid,
          nodesExplored: 0,
          latencyMs: Math.round((performance.now() - qStart) * 10) / 10
        });
        continue;
      }
    }

    const fullSol = solveLinearSystem(qVars, [...baseConstraints, ...(qList || [])], options);
    totalNodesExplored += fullSol.nodesExplored || 0;
    if (fullSol.satisfiable === false && (fullSol.nodesExplored || 0) === 0) fastBoxRejectedCount++;
    results.push({ ...fullSol, reusedBaseWitness: false, usedIncrementalDualSimplex: false });
  }

  return {
    results,
    baseSatisfiable: baseSol.satisfiable,
    primalReusedCount,
    dualSimplexReusedCount,
    totalDualPivots,
    fastBoxRejectedCount,
    totalNodesExplored,
    latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
  };
}

/**
 * E78 Helper: Parses an affine integer objective expression (e.g. `3*x + 4*y - 1`)
 * into `{ coeffs: Map<string, bigint>, constant: bigint }`.
 * Returns null if non-linear or non-integer coefficients are present.
 */
function parseIntegerObjective(objectiveStr) {
  const rows = parseLinearConstraint(`${String(objectiveStr).trim()} <= 0`);
  if (!rows || rows.length !== 1) return null;
  const row = rows[0];
  // row represents: sum(c_v * v) <= bound, which came from (sum(c_v * v) + constTerm) <= 0 => constTerm = -bound
  const constantRat = row.bound.neg();
  if (!constantRat.isInt()) return null;
  const coeffs = new Map();
  for (const [v, r] of row.coeffs.entries()) {
    if (!r.isInt()) return null;
    if (r.n !== 0n) coeffs.set(v, r.n);
  }
  return { coeffs, constant: constantRat.n };
}

function evalIntegerObjective(obj, assignment) {
  let acc = obj.constant;
  for (const [v, c] of obj.coeffs.entries()) {
    const val = assignment[v];
    if (typeof val !== 'number' && typeof val !== 'bigint') return null;
    if (typeof val === 'number' && !Number.isInteger(val)) return null;
    acc += c * BigInt(val);
  }
  return acc;
}

/**
 * E78: Exact BigInt Integer Linear Programming (ILP) Optimizer with Machine-Checkable Optimality Certificates.
 *
 * Solves `min/max objective` subject to `constraints` over `Z^n ∩ [L, U]^n` using exact
 * Dual-Simplex B&B + Gomory cuts (`solveLinearSystem`) with binary objective tightening,
 * and emits an independently verifiable E73 `liaUnsatProof` proving no strictly better
 * integer solution exists.
 */
export function optimizeLinearSystem(variables = [], rawConstraints = [], objectiveStr = '', options = {}) {
  const startedAt = performance.now();
  const minimize = options.minimize !== false;
  const domain = Array.isArray(options.domain) ? options.domain : [-100, 100];
  const timeoutMs = options.timeoutMs || 1000;
  const deadline = startedAt + timeoutMs;

  const obj = parseIntegerObjective(objectiveStr);
  if (!obj) {
    return {
      status: 'UNSUPPORTED_OBJECTIVE',
      optimalValue: null,
      assignment: null,
      reason: `Non-linear or non-integer objective: ${objectiveStr}`,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  const allVars = Array.from(new Set([...variables, ...obj.coeffs.keys()]));

  // 1. Check initial feasibility over Z^n
  const initSol = solveLinearSystem(allVars, rawConstraints, {
    domain,
    integer: true,
    timeoutMs: Math.max(80, Math.floor(timeoutMs * 0.4))
  });
  let totalNodes = initSol.nodesExplored || 0;
  let solverCalls = 1;

  if (initSol.satisfiable === false) {
    return {
      status: 'INFEASIBLE',
      optimalValue: null,
      assignment: null,
      liaUnsatProof: initSol.liaUnsatProof || null,
      nodesExplored: totalNodes,
      solverCalls,
      reason: initSol.reason || 'Constraints infeasible over integers',
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }
  if (initSol.satisfiable !== true || !initSol.assignment) {
    return {
      status: initSol.status || 'UNKNOWN',
      optimalValue: null,
      assignment: null,
      nodesExplored: totalNodes,
      solverCalls,
      reason: initSol.reason || 'Could not determine initial feasibility',
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  let bestAssign = { ...initSol.assignment };
  let bestVal = evalIntegerObjective(obj, bestAssign);
  if (bestVal === null) {
    return { status: 'UNKNOWN', optimalValue: null, assignment: null, reason: 'Failed to evaluate incumbent objective' };
  }

  // Exact domain-derived objective bounds [objMin, objMax]
  const domLo = BigInt(Math.ceil(domain[0]));
  const domHi = BigInt(Math.floor(domain[1]));
  let objLo = obj.constant;
  let objHi = obj.constant;
  for (const [, c] of obj.coeffs.entries()) {
    if (c > 0n) { objLo += c * domLo; objHi += c * domHi; }
    else { objLo += c * domHi; objHi += c * domLo; }
  }

  // 2. Binary-search objective tightening with direct incumbent jumps
  let lo = minimize ? objLo : bestVal;
  let hi = minimize ? bestVal : objHi;
  let certProof = null;
  let certCutVal = null;

  const floorDiv2 = (a, b) => {
    const s = a + b;
    return s >= 0n ? s / 2n : -((-s + 1n) / 2n);
  };
  const ceilDiv2 = (a, b) => {
    const s = a + b;
    return s >= 0n ? (s + 1n) / 2n : -((-s) / 2n);
  };

  while (lo < hi) {
    if (performance.now() > deadline) {
      return {
        status: 'TIMEOUT',
        optimalValue: Number(bestVal),
        assignment: bestAssign,
        nodesExplored: totalNodes,
        solverCalls,
        reason: 'Optimization timeout before proving optimality',
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }

    const mid = minimize ? floorDiv2(lo, hi - 1n) : ceilDiv2(lo + 1n, hi);
    const cutStr = minimize
      ? `${objectiveStr} <= ${mid.toString()}`
      : `${objectiveStr} >= ${mid.toString()}`;
    const remMs = Math.max(50, Math.floor(deadline - performance.now()));
    const q = solveLinearSystem(allVars, [...rawConstraints, cutStr], {
      domain,
      integer: true,
      timeoutMs: remMs
    });
    totalNodes += q.nodesExplored || 0;
    solverCalls++;

    if (q.satisfiable === true && q.assignment) {
      const qVal = evalIntegerObjective(obj, q.assignment);
      if (qVal !== null && (minimize ? qVal < bestVal : qVal > bestVal)) {
        bestVal = qVal;
        bestAssign = { ...q.assignment };
      }
      if (minimize) hi = bestVal;
      else lo = bestVal;
    } else if (q.satisfiable === false) {
      certProof = q.liaUnsatProof || null;
      certCutVal = mid;
      if (minimize) lo = mid + 1n;
      else hi = mid - 1n;
    } else {
      return {
        status: 'UNKNOWN',
        optimalValue: Number(bestVal),
        assignment: bestAssign,
        nodesExplored: totalNodes,
        solverCalls,
        reason: q.reason || 'Subproblem solver returned UNKNOWN',
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
  }

  // 3. Ensure we have an exact machine-checkable E73 UNSAT proof for the tight bound (v* - 1 or v* + 1)
  const targetCutVal = minimize ? (bestVal - 1n) : (bestVal + 1n);
  const optimalityCut = minimize
    ? `${objectiveStr} <= ${targetCutVal.toString()}`
    : `${objectiveStr} >= ${targetCutVal.toString()}`;

  if (!certProof || certCutVal !== targetCutVal) {
    const remMs = Math.max(80, Math.floor(deadline - performance.now()));
    const finalCheck = solveLinearSystem(allVars, [...rawConstraints, optimalityCut], {
      domain,
      integer: true,
      timeoutMs: remMs
    });
    totalNodes += finalCheck.nodesExplored || 0;
    solverCalls++;
    if (finalCheck.satisfiable !== false || !finalCheck.liaUnsatProof) {
      return {
        status: 'UNKNOWN',
        optimalValue: Number(bestVal),
        assignment: bestAssign,
        nodesExplored: totalNodes,
        solverCalls,
        reason: 'Could not construct tight optimality UNSAT proof certificate',
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
    certProof = finalCheck.liaUnsatProof;
  }

  return {
    status: 'OPTIMAL',
    minimize,
    optimalValue: Number(bestVal),
    exactOptimalValue: bestVal.toString(),
    assignment: bestAssign,
    optimalityCut,
    optimalityProof: certProof,
    nodesExplored: totalNodes,
    solverCalls,
    latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
  };
}

/**
 * E78: Zero-Trust Independent Verifier for ILP Global Optimality Certificates.
 *
 * Independently validates:
 *   1. Primal feasibility: `cert.assignment` is integer, within `domain`, satisfies every constraint
 *      in `rawConstraints` in exact BigInt `Rat` arithmetic, and evaluates `objectiveStr` to `cert.optimalValue`.
 *   2. Dual / Global Optimality: `verifyLiaUnsatProof` proves `rawConstraints ∪ { objective <= v* - 1 }`
 *      (for min) or `{ objective >= v* + 1 }` (for max) has NO integer solution in `domain`.
 */
export function verifyIlpOptimalityCertificate(variables = [], rawConstraints = [], objectiveStr = '', options = {}, cert = null) {
  if (!cert || cert.status !== 'OPTIMAL' || !cert.assignment || !cert.optimalityProof) {
    return { valid: false, reason: 'Missing OPTIMAL status, assignment, or optimalityProof' };
  }
  const minimize = options.minimize !== false;
  const domain = Array.isArray(options.domain) ? options.domain : [-100, 100];

  const obj = parseIntegerObjective(objectiveStr);
  if (!obj) return { valid: false, reason: `Invalid objective: ${objectiveStr}` };

  // Parse all original constraints
  const parsedRows = [];
  for (const rawC of rawConstraints) {
    if (typeof rawC === 'string' && !rawC.trim()) continue;
    const rows = parseLinearConstraint(rawC);
    if (!rows) return { valid: false, reason: `Unparseable constraint: ${rawC}` };
    for (const r of rows) parsedRows.push(r);
  }

  const allVars = Array.from(new Set([
    ...variables,
    ...obj.coeffs.keys(),
    ...parsedRows.flatMap((r) => Array.from(r.coeffs.keys()))
  ]));

  // 1. Verify integrality and domain bounds of assignment
  const domLo = BigInt(Math.ceil(domain[0]));
  const domHi = BigInt(Math.floor(domain[1]));
  const ratPoint = new Map();
  for (const v of allVars) {
    const val = cert.assignment[v];
    if (typeof val !== 'number' && typeof val !== 'bigint') {
      return { valid: false, reason: `Missing assignment for variable ${v}` };
    }
    if (typeof val === 'number' && !Number.isInteger(val)) {
      return { valid: false, reason: `Non-integer value ${val} for variable ${v}` };
    }
    const bv = BigInt(val);
    if (bv < domLo || bv > domHi) {
      return { valid: false, reason: `Variable ${v}=${bv} outside domain [${domLo}, ${domHi}]` };
    }
    ratPoint.set(v, new Rat(bv, 1n));
  }

  // 2. Verify every constraint exactly in Rat arithmetic
  for (const r of parsedRows) {
    let sum = Rat.ZERO;
    for (const [v, c] of r.coeffs.entries()) {
      sum = sum.add(c.mul(ratPoint.get(v) || Rat.ZERO));
    }
    const cmp = sum.cmp(r.bound);
    const holds = r.strict ? cmp < 0 : cmp <= 0;
    if (!holds) {
      return { valid: false, reason: `Primal witness violates constraint (lhs=${sum.toString()}, bound=${r.bound.toString()})` };
    }
  }

  // 3. Verify exact objective value matches claimed optimalValue
  const actualObj = evalIntegerObjective(obj, cert.assignment);
  let claimedObj;
  try {
    claimedObj = cert.exactOptimalValue !== undefined
      ? BigInt(String(cert.exactOptimalValue))
      : BigInt(cert.optimalValue);
  } catch {
    return { valid: false, reason: `Non-integer claimed optimalValue: ${cert.optimalValue}` };
  }
  if (typeof cert.optimalValue === 'number' && BigInt(cert.optimalValue) !== actualObj) {
    return { valid: false, reason: `Claimed optimalValue ${cert.optimalValue} != actual objective ${actualObj}` };
  }
  if (claimedObj !== actualObj) {
    return { valid: false, reason: `Claimed exactOptimalValue ${claimedObj} != actual objective ${actualObj}` };
  }

  // 4. Verify zero-trust LIA UNSAT proof for strictly better objective cut
  const betterCutVal = minimize ? (actualObj - 1n) : (actualObj + 1n);
  const betterCut = minimize
    ? `${objectiveStr} <= ${betterCutVal.toString()}`
    : `${objectiveStr} >= ${betterCutVal.toString()}`;
  const proofCheck = verifyLiaUnsatProof(allVars, [...rawConstraints, betterCut], domain, cert.optimalityProof);
  if (!proofCheck.valid) {
    return { valid: false, reason: `Optimality UNSAT proof rejected: ${proofCheck.reason}` };
  }

  return {
    valid: true,
    optimalValue: Number(actualObj),
    exactOptimalValue: actualObj.toString(),
    proofStats: {
      leafCount: proofCheck.leafCount,
      cutCount: proofCheck.cutCount,
      branchCount: proofCheck.branchCount
    }
  };
}

/**
 * E82: Proof-Certified Exact BigInt Lexicographic Multi-Objective ILP Optimizer.
 *
 * Optimizes an ordered sequence of affine integer objectives `objectives = [{ expr, minimize }, ...]`
 * lexicographically: solves stage `s` to certified integer optimum `v_s*` (emitting a zero-trust
 * E73 LIA UNSAT proof for strictly better values), locks `expr_s == v_s*`, and proceeds to stage `s+1`.
 */
export function optimizeLexicographicLinearSystem(variables = [], rawConstraints = [], objectives = [], options = {}) {
  const startedAt = performance.now();
  const domain = Array.isArray(options.domain) ? options.domain : [-100, 100];
  const timeoutMs = options.timeoutMs || 1500;
  const deadline = startedAt + timeoutMs;

  if (!Array.isArray(objectives) || objectives.length === 0) {
    return {
      status: 'UNSUPPORTED_OBJECTIVE',
      optimalValues: null,
      assignment: null,
      reason: 'Missing objectives array for lexicographic ILP optimization',
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
    };
  }

  const parsedObjs = [];
  const allVarSet = new Set(variables);
  for (let i = 0; i < objectives.length; i++) {
    const spec = typeof objectives[i] === 'string'
      ? { expr: objectives[i], minimize: true }
      : { expr: String(objectives[i]?.expr || ''), minimize: objectives[i]?.minimize !== false };
    const parsed = parseIntegerObjective(spec.expr);
    if (!parsed) {
      return {
        status: 'UNSUPPORTED_OBJECTIVE',
        optimalValues: null,
        assignment: null,
        reason: `Invalid objective at stage ${i}: ${spec.expr}`,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }
    for (const v of parsed.coeffs.keys()) allVarSet.add(v);
    parsedObjs.push({ ...spec, parsed });
  }

  const allVars = Array.from(allVarSet);
  const lockedEqualities = [];
  const stages = [];
  let totalNodes = 0;
  let totalCalls = 0;
  let finalAssignment = null;

  for (let s = 0; s < parsedObjs.length; s++) {
    const remMs = Math.max(80, Math.floor(deadline - performance.now()));
    if (performance.now() > deadline) {
      return {
        status: 'TIMEOUT',
        optimalValues: stages.map((st) => st.optimalValue),
        assignment: finalAssignment,
        stages,
        nodesExplored: totalNodes,
        solverCalls: totalCalls,
        reason: `Lexicographic ILP timeout before stage ${s}`,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }

    const { expr, minimize } = parsedObjs[s];
    const activeConstraints = [...rawConstraints, ...lockedEqualities];
    const stageRes = optimizeLinearSystem(allVars, activeConstraints, expr, {
      minimize,
      integer: true,
      domain,
      timeoutMs: remMs
    });
    totalNodes += stageRes.nodesExplored || 0;
    totalCalls += stageRes.solverCalls || 0;

    if (s === 0 && stageRes.status === 'INFEASIBLE') {
      return {
        status: 'INFEASIBLE',
        optimalValues: null,
        assignment: null,
        liaUnsatProof: stageRes.liaUnsatProof || null,
        nodesExplored: totalNodes,
        solverCalls: totalCalls,
        reason: stageRes.reason || 'Constraints infeasible over integers',
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }

    if (stageRes.status !== 'OPTIMAL' || !stageRes.assignment || !stageRes.optimalityProof) {
      return {
        status: stageRes.status || 'UNKNOWN',
        optimalValues: stages.map((st) => st.optimalValue),
        assignment: finalAssignment,
        stages,
        nodesExplored: totalNodes,
        solverCalls: totalCalls,
        reason: stageRes.reason || `Stage ${s} optimization did not reach certified OPTIMAL`,
        latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
      };
    }

    stages.push({
      stage: s,
      expr,
      minimize,
      optimalValue: stageRes.optimalValue,
      exactOptimalValue: stageRes.exactOptimalValue,
      optimalityCut: stageRes.optimalityCut,
      optimalityProof: stageRes.optimalityProof,
      lockedPriorConstraints: lockedEqualities.slice()
    });
    finalAssignment = stageRes.assignment;
    lockedEqualities.push(`${expr} == ${stageRes.exactOptimalValue}`);
  }

  return {
    status: 'OPTIMAL',
    optimalValues: stages.map((st) => st.optimalValue),
    exactOptimalValues: stages.map((st) => st.exactOptimalValue),
    assignment: finalAssignment,
    stages,
    nodesExplored: totalNodes,
    solverCalls: totalCalls,
    latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
  };
}

/**
 * E82: Independent Zero-Trust Verifier for Lexicographic Multi-Objective ILP Certificates.
 *
 * Independently verifies:
 *   1. Final integer `cert.assignment` lies in `domain` and satisfies every constraint in `rawConstraints`.
 *   2. For every stage `s = 0..k-1`, `objectives[s]` evaluated at `cert.assignment` equals the claimed
 *      optimum `v_s*`, AND `verifyLiaUnsatProof` validates that `rawConstraints ∪ { obj_j == v_j* (j < s) }
 *      ∪ { obj_s <= v_s* - 1 (or >= v_s* + 1) }` has NO integer solution in `domain`.
 */
export function verifyLexIlpCertificate(variables = [], rawConstraints = [], objectives = [], options = {}, cert = null) {
  if (!cert || cert.status !== 'OPTIMAL' || !cert.assignment || !Array.isArray(cert.stages)) {
    return { valid: false, reason: 'Missing OPTIMAL status, assignment, or stages in lexicographic certificate' };
  }
  if (!Array.isArray(objectives) || objectives.length === 0 || cert.stages.length !== objectives.length) {
    return { valid: false, reason: `Stage count mismatch (${cert.stages.length} vs ${objectives?.length})` };
  }
  const domain = Array.isArray(options.domain) ? options.domain : [-100, 100];

  const parsedObjs = [];
  const allVarSet = new Set(variables);
  for (let s = 0; s < objectives.length; s++) {
    const spec = typeof objectives[s] === 'string'
      ? { expr: objectives[s], minimize: true }
      : { expr: String(objectives[s]?.expr || ''), minimize: objectives[s]?.minimize !== false };
    const parsed = parseIntegerObjective(spec.expr);
    if (!parsed) return { valid: false, reason: `Invalid objective at stage ${s}: ${spec.expr}` };
    for (const v of parsed.coeffs.keys()) allVarSet.add(v);
    parsedObjs.push({ ...spec, parsed });
  }

  const parsedRows = [];
  for (const rawC of rawConstraints) {
    if (typeof rawC === 'string' && !rawC.trim()) continue;
    const rows = parseLinearConstraint(rawC);
    if (!rows) return { valid: false, reason: `Unparseable constraint: ${rawC}` };
    for (const r of rows) {
      for (const v of r.coeffs.keys()) allVarSet.add(v);
      parsedRows.push(r);
    }
  }
  const allVars = Array.from(allVarSet);

  // 1. Check primal integer assignment feasibility in exact Rat arithmetic
  const domLo = BigInt(Math.ceil(domain[0]));
  const domHi = BigInt(Math.floor(domain[1]));
  const ratPoint = new Map();
  for (const v of allVars) {
    const val = cert.assignment[v];
    if (typeof val !== 'number' && typeof val !== 'bigint') {
      return { valid: false, reason: `Missing assignment for variable ${v}` };
    }
    if (typeof val === 'number' && !Number.isInteger(val)) {
      return { valid: false, reason: `Non-integer assignment ${val} for ${v}` };
    }
    const bv = BigInt(val);
    if (bv < domLo || bv > domHi) {
      return { valid: false, reason: `Variable ${v}=${bv} outside domain [${domLo}, ${domHi}]` };
    }
    ratPoint.set(v, new Rat(bv, 1n));
  }

  for (const r of parsedRows) {
    let sum = Rat.ZERO;
    for (const [v, c] of r.coeffs.entries()) {
      sum = sum.add(c.mul(ratPoint.get(v) || Rat.ZERO));
    }
    const cmp = sum.cmp(r.bound);
    if (!(r.strict ? cmp < 0 : cmp <= 0)) {
      return { valid: false, reason: `Primal witness violates base constraint (lhs=${sum.toString()}, bound=${r.bound.toString()})` };
    }
  }

  // 2. Verify every stage's objective value and zero-trust E73 tight-cut UNSAT proof under locked prior stages
  const lockedPrior = [];
  const stageStats = [];

  for (let s = 0; s < parsedObjs.length; s++) {
    const { expr, minimize, parsed } = parsedObjs[s];
    const st = cert.stages[s];
    if (!st || !st.optimalityProof) {
      return { valid: false, failedStage: s, reason: `Missing optimalityProof at stage ${s}` };
    }
    const actualObj = evalIntegerObjective(parsed, cert.assignment);
    if (actualObj === null) {
      return { valid: false, failedStage: s, reason: `Failed to evaluate objective at stage ${s}` };
    }
    if (Array.isArray(cert.optimalValues) && BigInt(cert.optimalValues[s]) !== actualObj) {
      return { valid: false, failedStage: s, reason: `Claimed optimalValues[${s}]=${cert.optimalValues[s]} != actual ${actualObj}` };
    }
    if (Array.isArray(cert.exactOptimalValues) && BigInt(String(cert.exactOptimalValues[s])) !== actualObj) {
      return { valid: false, failedStage: s, reason: `Claimed exactOptimalValues[${s}] != actual ${actualObj}` };
    }
    if (st.exactOptimalValue !== undefined && BigInt(String(st.exactOptimalValue)) !== actualObj) {
      return { valid: false, failedStage: s, reason: `Stage ${s} exactOptimalValue != actual ${actualObj}` };
    }

    const betterVal = minimize ? (actualObj - 1n) : (actualObj + 1n);
    const betterCut = minimize
      ? `${expr} <= ${betterVal.toString()}`
      : `${expr} >= ${betterVal.toString()}`;
    const proofCheck = verifyLiaUnsatProof(
      allVars,
      [...rawConstraints, ...lockedPrior, betterCut],
      domain,
      st.optimalityProof
    );
    if (!proofCheck.valid) {
      return {
        valid: false,
        failedStage: s,
        reason: `Stage ${s} optimality UNSAT proof rejected: ${proofCheck.reason}`
      };
    }

    stageStats.push({
      stage: s,
      optimalValue: Number(actualObj),
      leafCount: proofCheck.leafCount,
      cutCount: proofCheck.cutCount,
      branchCount: proofCheck.branchCount
    });
    lockedPrior.push(`${expr} == ${actualObj.toString()}`);
  }

  return {
    valid: true,
    stageCount: parsedObjs.length,
    stageStats
  };
}

export { optimizeRationalLP, verifyLpOptimalityCertificate } from './rational_lp.mjs';


