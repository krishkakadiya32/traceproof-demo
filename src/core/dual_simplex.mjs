import { Rat, parseLinearConstraint } from './lia_solver.mjs';

/**
 * E64: Exact BigInt Dutertre–de Moura Incremental Dual-Simplex Engine
 * with `push()` / `pop()` Tableau Backtracking & Machine-Verifiable Farkas UNSAT Certificates.
 *
 * Reference architecture: Bruno Dutertre & Leonardo de Moura,
 * "A Fast Linear-Arithmetic Solver for DPLL(T)", CAV 2006.
 *
 * Key properties:
 *   1. Maintains exact `(Rat, delta)` variable valuations and bounds `[lo, hi]`
 *      for both problem variables `x_0..x_{n-1}` and slack/row variables `s_0..s_{m-1}`.
 *   2. Tableau invariant: `x_b = sum_{j in N} a_{b,j} * x_j` for every basic var `b`,
 *      while every non-basic variable `j` ALWAYS satisfies `lo[j] <= val[j] <= hi[j]`.
 *   3. New constraints (`addConstraint` / `addRows`) assert bounds incrementally and
 *      restore feasibility via Bland-rule Dual-Simplex pivots WITHOUT rebuilding Phase-1
 *      artificial tableaux.
 *   4. On UNSAT, directly extracts exact non-negative Farkas multipliers from the
 *      conflicting tableau row (`farkasCertificate`), independently checkable via
 *      `verifyFarkasCertificate(...)`.
 */

const dZero = () => ({ r: Rat.ZERO, e: Rat.ZERO });
const dFrom = (r, e = Rat.ZERO) => ({ r, e });
const dAdd = (a, b) => ({ r: a.r.add(b.r), e: a.e.add(b.e) });
const dSub = (a, b) => ({ r: a.r.sub(b.r), e: a.e.sub(b.e) });
const dScale = (v, k) => ({ r: v.r.mul(k), e: v.e.mul(k) });
const dCmp = (a, b) => {
  const c = a.r.cmp(b.r);
  return c !== 0 ? c : a.e.cmp(b.e);
};

function dIsStrictLT(a, b) { return dCmp(a, b) < 0; }
function dIsStrictGT(a, b) { return dCmp(a, b) > 0; }

export class IncrementalDualSimplex {
  constructor(varNames = [], options = {}) {
    this.varNames = [];
    this.varToId = new Map();
    this.isBasic = []; // boolean per varId
    this.lo = []; // { r, e } | null
    this.hi = []; // { r, e } | null
    this.loOrigin = []; // { kind: 'box'|'row', id, bound, strict, expr } | null
    this.hiOrigin = []; // { kind: 'box'|'row', id, bound, strict, expr } | null
    this.val = []; // { r, e }
    this.tableau = new Map(); // basicVarId -> Map<nonBasicVarId, Rat>
    this.rowDefs = []; // { slackId, origCoeffs }
    this.slackOrigCoeffs = new Map(); // slackId -> Map<varName, Rat>
    this.slackIntegerSet = new Set(); // slackId where all origCoeffs are integer
    this.assertedConstraints = []; // { id, coeffs: Map<varName, Rat>, bound: Rat, strict: boolean, label: string }
    this.unsatFlag = false;
    this.lastFarkas = null;
    this.totalPivots = 0;
    this.maxPivots = options.maxPivots || 512;
    this.checkpoints = [];

    const [domLoRaw, domHiRaw] = Array.isArray(options.domain) ? options.domain : [-100, 100];
    this.defaultLo = Rat.fromString(String(domLoRaw)) || new Rat(-100n, 1n);
    this.defaultHi = Rat.fromString(String(domHiRaw)) || new Rat(100n, 1n);

    for (const v of varNames) this.ensureVar(v);
  }

  ensureVar(name) {
    if (this.varToId.has(name)) return this.varToId.get(name);
    const id = this.varNames.length;
    this.varNames.push(name);
    this.varToId.set(name, id);
    this.isBasic.push(false);
    const initVal = (this.defaultLo.cmp(Rat.ZERO) <= 0 && this.defaultHi.cmp(Rat.ZERO) >= 0)
      ? dZero()
      : dFrom(this.defaultLo, Rat.ZERO);
    this.lo.push(dFrom(this.defaultLo, Rat.ZERO));
    this.hi.push(dFrom(this.defaultHi, Rat.ZERO));
    const loCid = this._recordAssertedConstraint(new Map([[name, Rat.NEG_ONE]]), this.defaultLo.neg(), false, `${name} >= ${this.defaultLo}`);
    const hiCid = this._recordAssertedConstraint(new Map([[name, Rat.ONE]]), this.defaultHi, false, `${name} <= ${this.defaultHi}`);
    this.loOrigin.push(loCid);
    this.hiOrigin.push(hiCid);
    this.val.push(initVal);
    return id;
  }

  _recordAssertedConstraint(coeffsMap, boundRat, strict, label) {
    const id = this.assertedConstraints.length;
    this.assertedConstraints.push({ id, coeffs: coeffsMap, bound: boundRat, strict: Boolean(strict), label });
    return id;
  }

  _updateNonBasicVal(varId, newVal) {
    const delta = dSub(newVal, this.val[varId]);
    if (delta.r.isZero() && delta.e.isZero()) return;
    this.val[varId] = newVal;
    for (const [bId, rowMap] of this.tableau.entries()) {
      const coeff = rowMap.get(varId);
      if (coeff && !coeff.isZero()) {
        this.val[bId] = dAdd(this.val[bId], dScale(delta, coeff));
      }
    }
  }

  _pivot(basicId, nonBasicId) {
    const row = this.tableau.get(basicId);
    const aij = row.get(nonBasicId);
    if (!aij || aij.isZero()) throw new Error('Invalid zero pivot in Dual-Simplex');

    // Solve `basicId = aij * nonBasicId + sum_{k != nonBasicId} aik * k`
    // => `nonBasicId = (1/aij) * basicId - sum_{k != nonBasicId} (aik/aij) * k`
    const invA = Rat.ONE.div(aij);
    const newRow = new Map();
    newRow.set(basicId, invA);
    for (const [k, c] of row.entries()) {
      if (k === nonBasicId || c.isZero()) continue;
      newRow.set(k, c.neg().mul(invA));
    }

    this.tableau.delete(basicId);
    this.tableau.set(nonBasicId, newRow);
    this.isBasic[basicId] = false;
    this.isBasic[nonBasicId] = true;

    // Substitute `nonBasicId` out of every other basic row
    for (const [otherB, otherRow] of this.tableau.entries()) {
      if (otherB === nonBasicId) continue;
      const coeff = otherRow.get(nonBasicId);
      if (!coeff || coeff.isZero()) continue;
      otherRow.delete(nonBasicId);
      for (const [k, c] of newRow.entries()) {
        const next = (otherRow.get(k) || Rat.ZERO).add(coeff.mul(c));
        if (next.isZero()) otherRow.delete(k);
        else otherRow.set(k, next);
      }
    }
    this.totalPivots++;
  }

  _pivotAndUpdate(basicId, nonBasicId, targetBasicVal) {
    const aij = this.tableau.get(basicId).get(nonBasicId);
    const theta = dScale(dSub(targetBasicVal, this.val[basicId]), Rat.ONE.div(aij));
    this.val[basicId] = targetBasicVal;
    this.val[nonBasicId] = dAdd(this.val[nonBasicId], theta);
    for (const [otherB, otherRow] of this.tableau.entries()) {
      if (otherB === basicId) continue;
      const coeff = otherRow.get(nonBasicId);
      if (coeff && !coeff.isZero()) {
        this.val[otherB] = dAdd(this.val[otherB], dScale(theta, coeff));
      }
    }
    this._pivot(basicId, nonBasicId);
  }

  _assertUpperBound(varId, newHi, cid) {
    if (this.unsatFlag) return false;
    if (this.hi[varId] !== null && dCmp(newHi, this.hi[varId]) >= 0) return true;
    if (this.lo[varId] !== null && dCmp(newHi, this.lo[varId]) < 0) {
      this.unsatFlag = true;
      this.lastFarkas = this._buildDirectBoundFarkas(varId, this.loOrigin[varId], cid);
      return false;
    }
    this.hi[varId] = newHi;
    this.hiOrigin[varId] = cid;
    if (!this.isBasic[varId] && dIsStrictGT(this.val[varId], newHi)) {
      this._updateNonBasicVal(varId, newHi);
    }
    return true;
  }

  _assertLowerBound(varId, newLo, cid) {
    if (this.unsatFlag) return false;
    if (this.lo[varId] !== null && dCmp(newLo, this.lo[varId]) <= 0) return true;
    if (this.hi[varId] !== null && dCmp(newLo, this.hi[varId]) > 0) {
      this.unsatFlag = true;
      this.lastFarkas = this._buildDirectBoundFarkas(varId, cid, this.hiOrigin[varId]);
      return false;
    }
    this.lo[varId] = newLo;
    this.loOrigin[varId] = cid;
    if (!this.isBasic[varId] && dIsStrictLT(this.val[varId], newLo)) {
      this._updateNonBasicVal(varId, newLo);
    }
    return true;
  }

  _buildDirectBoundFarkas(varId, loCid, hiCid) {
    // Both loCid (-v <= -lo) and hiCid (+v <= +hi) sum with multiplier 1 to 0 <= hi - lo < 0!
    return {
      terms: [
        { constraintId: loCid, multiplier: Rat.ONE, constraint: this.assertedConstraints[loCid] },
        { constraintId: hiCid, multiplier: Rat.ONE, constraint: this.assertedConstraints[hiCid] }
      ],
      reason: `Direct conflicting bounds on ${this.varNames[varId]}`
    };
  }

  _buildRowFarkas(basicId, violatedKind) {
    // Row identity: `basicId - sum_{j in N} a_j * x_j == 0`.
    // Case 'hi' (`val[basicId] > hi[basicId]`):
    //   Take +1 * (basicId <= hi)  +  sum_{a_j > 0} a_j * (-x_j <= -lo_j)  +  sum_{a_j < 0} (-a_j) * (x_j <= hi_j)
    //   LHS = basicId - sum a_j x_j === 0; RHS = hi - val[basicId] < 0!
    // Case 'lo' (`val[basicId] < lo[basicId]`):
    //   Take +1 * (-basicId <= -lo)  +  sum_{a_j > 0} a_j * (x_j <= hi_j)  +  sum_{a_j < 0} (-a_j) * (-x_j <= -lo_j)
    //   LHS = -basicId + sum a_j x_j === 0; RHS = -lo + val[basicId] < 0!
    const multByCid = new Map();
    const addMult = (cid, m) => {
      if (cid === null || cid === undefined || m.isZero()) return;
      const next = (multByCid.get(cid) || Rat.ZERO).add(m);
      if (next.isZero()) multByCid.delete(cid);
      else multByCid.set(cid, next);
    };

    const row = this.tableau.get(basicId);
    if (violatedKind === 'hi') {
      addMult(this.hiOrigin[basicId], Rat.ONE);
      for (const [j, a] of row.entries()) {
        if (a.isPos()) addMult(this.loOrigin[j], a);
        else if (a.isNeg()) addMult(this.hiOrigin[j], a.neg());
      }
    } else {
      addMult(this.loOrigin[basicId], Rat.ONE);
      for (const [j, a] of row.entries()) {
        if (a.isPos()) addMult(this.hiOrigin[j], a);
        else if (a.isNeg()) addMult(this.loOrigin[j], a.neg());
      }
    }

    const terms = Array.from(multByCid.entries()).map(([cid, m]) => ({
      constraintId: cid,
      multiplier: m,
      constraint: this.assertedConstraints[cid]
    }));
    return {
      terms,
      reason: `Dual-Simplex Farkas conflict on basic variable ${this.varNames[basicId]} (${violatedKind})`
    };
  }

  /**
   * Adds a parsed linear inequality row `{ coeffs: Map<varName, Rat>, bound: Rat, strict: boolean }`.
   */
  addParsedRow(row, label = '') {
    if (this.unsatFlag) return false;
    const entries = Array.from(row.coeffs.entries()).filter(([, c]) => !c.isZero());
    if (entries.length === 0) {
      const zeroC = dFrom(row.bound, row.strict ? Rat.NEG_ONE : Rat.ZERO);
      if (dIsStrictLT(zeroC, dZero())) {
        const cid = this._recordAssertedConstraint(new Map(), row.bound, row.strict, label || '0 <= c');
        this.unsatFlag = true;
        this.lastFarkas = {
          terms: [{ constraintId: cid, multiplier: Rat.ONE, constraint: this.assertedConstraints[cid] }],
          reason: 'Constant infeasible row'
        };
        return false;
      }
      return true;
    }

    // Single-variable constraint -> direct bound tightening (0 new rows!)
    if (entries.length === 1) {
      const [[vName, c]] = entries;
      const vid = this.ensureVar(vName);
      if (c.isPos()) {
        const b = row.bound.div(c);
        const cid = this._recordAssertedConstraint(new Map([[vName, Rat.ONE]]), b, row.strict, label || `${vName} <= ${b}`);
        return this._assertUpperBound(vid, dFrom(b, row.strict ? Rat.NEG_ONE : Rat.ZERO), cid);
      } else {
        const absC = c.neg();
        const b = row.bound.div(absC).neg(); // c*v <= bound => -|c|*v <= bound => v >= -bound/|c|
        const cid = this._recordAssertedConstraint(new Map([[vName, Rat.NEG_ONE]]), b.neg(), row.strict, label || `${vName} >= ${b}`);
        return this._assertLowerBound(vid, dFrom(b, row.strict ? Rat.ONE : Rat.ZERO), cid);
      }
    }

    // Multi-variable row -> allocate fresh slack variable `s_k = sum c_i x_i`
    for (const [vName] of entries) this.ensureVar(vName);
    const slackId = this.varNames.length;
    const slackName = `__s${slackId}`;
    this.varNames.push(slackName);
    this.varToId.set(slackName, slackId);
    this.isBasic.push(true);
    this.lo.push(null);
    this.hi.push(null);
    this.loOrigin.push(null);
    this.hiOrigin.push(null);

    // Express `s_k` purely in terms of current non-basic variables
    const nbRow = new Map();
    const origCoeffs = new Map();
    for (const [vName, c] of entries) {
      origCoeffs.set(vName, c);
      const vid = this.varToId.get(vName);
      if (!this.isBasic[vid]) {
        const next = (nbRow.get(vid) || Rat.ZERO).add(c);
        if (next.isZero()) nbRow.delete(vid);
        else nbRow.set(vid, next);
      } else {
        const bRow = this.tableau.get(vid);
        for (const [nbId, bc] of bRow.entries()) {
          const next = (nbRow.get(nbId) || Rat.ZERO).add(c.mul(bc));
          if (next.isZero()) nbRow.delete(nbId);
          else nbRow.set(nbId, next);
        }
      }
    }

    let sVal = dZero();
    for (const [nbId, c] of nbRow.entries()) {
      sVal = dAdd(sVal, dScale(this.val[nbId], c));
    }
    this.val.push(sVal);
    this.tableau.set(slackId, nbRow);
    this.rowDefs.push({ slackId, origCoeffs });
    this.slackOrigCoeffs.set(slackId, origCoeffs);
    let allIntCoeffs = true;
    for (const c of origCoeffs.values()) {
      if (!c.isInt()) { allIntCoeffs = false; break; }
    }
    if (allIntCoeffs) this.slackIntegerSet.add(slackId);

    const cid = this._recordAssertedConstraint(origCoeffs, row.bound, row.strict, label || `row_${slackId}`);
    return this._assertUpperBound(slackId, dFrom(row.bound, row.strict ? Rat.NEG_ONE : Rat.ZERO), cid);
  }

  /**
   * E67: Directly asserts an upper bound `varName <= boundRat` (or `<`) in O(1) without allocating a slack row.
   */
  assertVarUpperBound(varName, boundRat, strict = false, label = '') {
    if (this.unsatFlag) return false;
    const vid = this.ensureVar(varName);
    const b = boundRat instanceof Rat ? boundRat : Rat.fromString(String(boundRat));
    const cid = this._recordAssertedConstraint(new Map([[varName, Rat.ONE]]), b, strict, label || `${varName} ${strict ? '<' : '<='} ${b}`);
    return this._assertUpperBound(vid, dFrom(b, strict ? Rat.NEG_ONE : Rat.ZERO), cid);
  }

  /**
   * E67: Directly asserts a lower bound `varName >= boundRat` (or `>`) in O(1) without allocating a slack row.
   */
  assertVarLowerBound(varName, boundRat, strict = false, label = '') {
    if (this.unsatFlag) return false;
    const vid = this.ensureVar(varName);
    const b = boundRat instanceof Rat ? boundRat : Rat.fromString(String(boundRat));
    const cid = this._recordAssertedConstraint(new Map([[varName, Rat.NEG_ONE]]), b.neg(), strict, label || `${varName} ${strict ? '>' : '>='} ${b}`);
    return this._assertLowerBound(vid, dFrom(b, strict ? Rat.ONE : Rat.ZERO), cid);
  }

  /**
   * E67: Extracts an exact BigInt Chvatal-Gomory fractional cut directly from the current
   * feasible Dual-Simplex tableau for a fractional basic integer variable.
   *
   * Given basic integer variable `x_b = sum_{j in N} a_j * x_j` with every non-basic `j`
   * integer-valued (original integer variable or integer-coefficient slack) and bounded:
   *   - If `j` uses lower bound `lo_j` (integer): `d_j = x_j - lo_j >= 0`, `gamma_j = -a_j`
   *   - If `j` uses upper bound `hi_j` (integer): `d_j = hi_j - x_j >= 0`, `gamma_j = +a_j`
   * Then `sum_{j in N} frac(gamma_j) * d_j >= frac(R)` is valid for ALL integer points,
   * and we verify strict separation against the current LP point before returning.
   */
  extractGomoryCut(integerVarNames, normalizeRowFn) {
    if (this.unsatFlag) return null;
    const intNameSet = new Set(integerVarNames);
    const isIntVarId = (id) => {
      const nm = this.varNames[id];
      if (!nm) return false;
      if (nm.startsWith('__s')) return this.slackIntegerSet.has(id);
      return intNameSet.has(nm);
    };

    // Prefer the most fractional basic integer variable (closest to 0.5)
    const candidates = [];
    for (const [bId, row] of this.tableau.entries()) {
      const nm = this.varNames[bId];
      if (!nm || nm.startsWith('__s') || !intNameSet.has(nm)) continue;
      const v = this.val[bId];
      if (!v || !v.e.isZero() || v.r.isInt()) continue;
      const frac = v.r.sub(new Rat(v.r.floorBigInt(), 1n));
      const distHalf = frac.sub(new Rat(1n, 2n));
      const absDist = distHalf.isNeg() ? distHalf.neg() : distHalf;
      candidates.push({ bId, row, absDist });
    }
    candidates.sort((a, b) => a.absDist.cmp(b.absDist));

    for (const { bId, row } of candidates) {
      let validRow = true;
      let R = Rat.ZERO;
      const chosen = []; // { j, side: 'lo'|'hi', boundInt: Rat, fracGamma: Rat }

      for (const [j, a] of row.entries()) {
        if (a.isZero()) continue;
        if (!isIntVarId(j)) { validRow = false; break; }
        const vj = this.val[j];
        if (!vj || !vj.e.isZero()) { validRow = false; break; }

        let side = null;
        let boundInt = null;
        const loOk = this.lo[j] !== null && this.lo[j].e.isZero() && this.lo[j].r.isInt();
        const hiOk = this.hi[j] !== null && this.hi[j].e.isZero() && this.hi[j].r.isInt();

        if (loOk && vj.r.cmp(this.lo[j].r) === 0) {
          side = 'lo'; boundInt = this.lo[j].r;
        } else if (hiOk && vj.r.cmp(this.hi[j].r) === 0) {
          side = 'hi'; boundInt = this.hi[j].r;
        } else if (loOk) {
          side = 'lo'; boundInt = this.lo[j].r;
        } else if (hiOk) {
          side = 'hi'; boundInt = this.hi[j].r;
        } else {
          validRow = false;
          break;
        }

        R = R.add(a.mul(boundInt));
        const gamma = side === 'lo' ? a.neg() : a;
        const fracGamma = gamma.sub(new Rat(gamma.floorBigInt(), 1n));
        if (!fracGamma.isZero()) {
          chosen.push({ j, side, boundInt, fracGamma });
        }
      }

      if (!validRow || chosen.length === 0) continue;
      const f0 = R.sub(new Rat(R.floorBigInt(), 1n));
      if (f0.isZero()) continue;

      // Build `-sum f_j * d_j <= -f0` in original variables AND exact CG derivation from asserted bounds
      const origCutCoeffs = new Map();
      let cutRhs = f0.neg();
      const cgMultByCid = new Map();
      const addVarCoeff = (varName, deltaC) => {
        const next = (origCutCoeffs.get(varName) || Rat.ZERO).add(deltaC);
        if (next.isZero()) origCutCoeffs.delete(varName);
        else origCutCoeffs.set(varName, next);
      };

      for (const { j, side, boundInt, fracGamma } of chosen) {
        const originCid = side === 'lo' ? this.loOrigin[j] : this.hiOrigin[j];
        if (originCid === null || originCid === undefined || !this.assertedConstraints[originCid]) {
          validRow = false;
          break;
        }
        cgMultByCid.set(originCid, (cgMultByCid.get(originCid) || Rat.ZERO).add(fracGamma));

        // side === 'lo': -f_j * (x_j - lo_j) = -f_j * x_j + f_j * lo_j -> move to RHS => rhs -= f_j * lo_j
        // side === 'hi': -f_j * (hi_j - x_j) = +f_j * x_j - f_j * hi_j -> move to RHS => rhs += f_j * hi_j
        const xCoeff = side === 'lo' ? fracGamma.neg() : fracGamma;
        cutRhs = side === 'lo'
          ? cutRhs.sub(fracGamma.mul(boundInt))
          : cutRhs.add(fracGamma.mul(boundInt));

        const nm = this.varNames[j];
        if (nm.startsWith('__s')) {
          const sMap = this.slackOrigCoeffs.get(j);
          if (!sMap) { validRow = false; break; }
          for (const [vName, sc] of sMap.entries()) {
            addVarCoeff(vName, xCoeff.mul(sc));
          }
        } else {
          addVarCoeff(nm, xCoeff);
        }
      }

      if (!validRow || origCutCoeffs.size === 0) continue;

      // Verify strict separation at current LP point before emitting
      let curLhs = Rat.ZERO;
      for (const [vName, c] of origCutCoeffs.entries()) {
        const vid = this.varToId.get(vName);
        if (vid === undefined) { validRow = false; break; }
        curLhs = curLhs.add(c.mul(this.val[vid].r));
      }
      if (!validRow || curLhs.cmp(cutRhs) <= 0) continue;

      // Check whether all coefficients are already exact integers (pure Chvatal-Gomory form)
      let allIntCut = true;
      for (const c of origCutCoeffs.values()) {
        if (!c.isInt()) { allIntCut = false; break; }
      }
      const cgMultipliers = Array.from(cgMultByCid.entries()).map(([cid, m]) => ({
        constraintId: cid,
        multiplier: m,
        constraint: this.assertedConstraints[cid]
      }));

      if (allIntCut && cutRhs.isInt()) {
        let rhsBefore = Rat.ZERO;
        for (const t of cgMultipliers) rhsBefore = rhsBefore.add(t.multiplier.mul(t.constraint.bound));
        return {
          coeffs: origCutCoeffs,
          bound: cutRhs,
          strict: false,
          isEq: false,
          cgDerivation: {
            multipliers: cgMultipliers,
            rhsBeforeFloor: rhsBefore,
            rhsAfterFloor: cutRhs
          }
        };
      }

      const rawCut = { coeffs: origCutCoeffs, bound: cutRhs, strict: false, isEq: false };
      return typeof normalizeRowFn === 'function' ? normalizeRowFn(rawCut) : rawCut;
    }

    return null;
  }

  addConstraintString(str) {
    const rows = parseLinearConstraint(str);
    if (!rows) return { ok: false, unsupported: true };
    for (const r of rows) {
      this.addParsedRow(r, str);
      if (this.unsatFlag) break;
    }
    return { ok: true, unsupported: false };
  }

  /**
   * Saves a compact snapshot of the warmed basis, tableau, bounds, and valuation for `pop()`.
   */
  push() {
    const snapTableau = new Map();
    for (const [bId, row] of this.tableau.entries()) {
      snapTableau.set(bId, new Map(row));
    }
    this.checkpoints.push({
      varCount: this.varNames.length,
      rowDefCount: this.rowDefs.length,
      assertedCount: this.assertedConstraints.length,
      isBasic: this.isBasic.slice(),
      lo: this.lo.slice(),
      hi: this.hi.slice(),
      loOrigin: this.loOrigin.slice(),
      hiOrigin: this.hiOrigin.slice(),
      val: this.val.slice(),
      tableau: snapTableau,
      unsatFlag: this.unsatFlag,
      lastFarkas: this.lastFarkas
    });
  }

  /**
   * Restores the exact warmed base tableau and valuation in O(|tableau|) without re-pivoting.
   */
  pop() {
    if (this.checkpoints.length === 0) return false;
    const cp = this.checkpoints.pop();
    while (this.varNames.length > cp.varCount) {
      const removedId = this.varNames.length - 1;
      const removed = this.varNames.pop();
      this.varToId.delete(removed);
      this.slackOrigCoeffs.delete(removedId);
      this.slackIntegerSet.delete(removedId);
    }
    this.rowDefs.length = cp.rowDefCount;
    this.assertedConstraints.length = cp.assertedCount;
    this.isBasic = cp.isBasic;
    this.lo = cp.lo;
    this.hi = cp.hi;
    this.loOrigin = cp.loOrigin;
    this.hiOrigin = cp.hiOrigin;
    this.val = cp.val;
    this.tableau = cp.tableau;
    this.unsatFlag = cp.unsatFlag;
    this.lastFarkas = cp.lastFarkas;
    return true;
  }

  /**
   * Runs incremental Dual-Simplex pivots (Bland's rule) from the current warmed basis.
   * Returns `{ satisfiable: true|false|null, status, point, assignment, exactRationals, farkasCertificate, pivotsUsed }`.
   */
  check() {
    const pivotsBefore = this.totalPivots;
    if (this.unsatFlag) {
      return {
        satisfiable: false,
        status: 'UNSAT',
        point: null,
        assignment: null,
        farkasCertificate: this.lastFarkas,
        pivotsUsed: 0
      };
    }

    for (let iter = 0; iter < this.maxPivots; iter++) {
      // Bland's rule: pick smallest basic varId violating its lower or upper bound
      let basicId = -1;
      let violated = null;
      for (const bId of this.tableau.keys()) {
        if (this.lo[bId] !== null && dIsStrictLT(this.val[bId], this.lo[bId])) {
          if (basicId === -1 || bId < basicId) { basicId = bId; violated = 'lo'; }
        } else if (this.hi[bId] !== null && dIsStrictGT(this.val[bId], this.hi[bId])) {
          if (basicId === -1 || bId < basicId) { basicId = bId; violated = 'hi'; }
        }
      }

      if (basicId === -1) {
        const { point, assignment, exactRationals } = this._extractConcretePoint();
        return {
          satisfiable: true,
          status: 'SAT',
          point,
          assignment,
          exactRationals,
          farkasCertificate: null,
          pivotsUsed: this.totalPivots - pivotsBefore
        };
      }

      const row = this.tableau.get(basicId);
      let enterId = -1;
      if (violated === 'lo') {
        // Need to INCREASE basicId -> choose non-basic j with (a_j > 0 and val[j] < hi[j]) OR (a_j < 0 and val[j] > lo[j])
        for (const [j, a] of row.entries()) {
          const canMove = (
            (a.isPos() && (this.hi[j] === null || dIsStrictLT(this.val[j], this.hi[j]))) ||
            (a.isNeg() && (this.lo[j] === null || dIsStrictGT(this.val[j], this.lo[j])))
          );
          if (canMove && (enterId === -1 || j < enterId)) enterId = j;
        }
        if (enterId === -1) {
          this.unsatFlag = true;
          this.lastFarkas = this._buildRowFarkas(basicId, 'lo');
          return {
            satisfiable: false,
            status: 'UNSAT',
            point: null,
            assignment: null,
            farkasCertificate: this.lastFarkas,
            pivotsUsed: this.totalPivots - pivotsBefore
          };
        }
        this._pivotAndUpdate(basicId, enterId, this.lo[basicId]);
      } else {
        // Need to DECREASE basicId -> choose non-basic j with (a_j > 0 and val[j] > lo[j]) OR (a_j < 0 and val[j] < hi[j])
        for (const [j, a] of row.entries()) {
          const canMove = (
            (a.isPos() && (this.lo[j] === null || dIsStrictGT(this.val[j], this.lo[j]))) ||
            (a.isNeg() && (this.hi[j] === null || dIsStrictLT(this.val[j], this.hi[j])))
          );
          if (canMove && (enterId === -1 || j < enterId)) enterId = j;
        }
        if (enterId === -1) {
          this.unsatFlag = true;
          this.lastFarkas = this._buildRowFarkas(basicId, 'hi');
          return {
            satisfiable: false,
            status: 'UNSAT',
            point: null,
            assignment: null,
            farkasCertificate: this.lastFarkas,
            pivotsUsed: this.totalPivots - pivotsBefore
          };
        }
        this._pivotAndUpdate(basicId, enterId, this.hi[basicId]);
      }
    }

    return {
      satisfiable: null,
      status: 'INCONCLUSIVE',
      point: null,
      assignment: null,
      farkasCertificate: null,
      pivotsUsed: this.totalPivots - pivotsBefore
    };
  }

  _extractConcretePoint() {
    // Choose positive rational delta0 small enough that all `(r + e * delta0)` respect every bound
    let maxDelta = null;
    const capDelta = (gapR, slopeE) => {
      if (slopeE.isPos() && gapR.isPos()) {
        const ratio = gapR.div(slopeE);
        if (maxDelta === null || ratio.cmp(maxDelta) < 0) maxDelta = ratio;
      }
    };

    for (let id = 0; id < this.varNames.length; id++) {
      const v = this.val[id];
      if (this.lo[id] !== null) {
        // v.r + v.e*d >= lo.r + lo.e*d  <=>  (lo.e - v.e)*d <= v.r - lo.r
        capDelta(v.r.sub(this.lo[id].r), this.lo[id].e.sub(v.e));
      }
      if (this.hi[id] !== null) {
        // v.r + v.e*d <= hi.r + hi.e*d  <=>  (v.e - hi.e)*d <= hi.r - v.r
        capDelta(this.hi[id].r.sub(v.r), v.e.sub(this.hi[id].e));
      }
    }

    const delta0 = maxDelta === null ? Rat.ONE : maxDelta.div(new Rat(2n, 1n));
    const point = new Map();
    const assignment = {};
    const exactRationals = {};
    for (let id = 0; id < this.varNames.length; id++) {
      const nm = this.varNames[id];
      if (nm.startsWith('__s')) continue;
      const qVal = this.val[id].r.add(this.val[id].e.mul(delta0));
      point.set(nm, qVal);
      assignment[nm] = qVal.toNumber();
      exactRationals[nm] = qVal.toString();
    }
    return { point, assignment, exactRationals };
  }
}

/**
 * Independent Mathematical Verifier for a Dual-Simplex Farkas UNSAT Certificate.
 *
 * Checks that:
 *   1. Every multiplier lambda_k > 0.
 *   2. sum_k lambda_k * c_{k, v} === 0 for EVERY variable v.
 *   3. sum_k lambda_k * bound_k < 0 (or === 0 with at least one strict `<` inequality).
 */
export function verifyFarkasCertificate(cert) {
  if (!cert || !Array.isArray(cert.terms) || cert.terms.length === 0) {
    return { valid: false, reason: 'Empty Farkas certificate' };
  }
  const combinedCoeffs = new Map();
  let combinedRhs = Rat.ZERO;
  let anyStrict = false;

  for (const term of cert.terms) {
    const m = term.multiplier;
    const con = term.constraint;
    if (!(m instanceof Rat) || !m.isPos() || !con) {
      return { valid: false, reason: 'Non-positive multiplier or missing constraint' };
    }
    for (const [v, c] of con.coeffs.entries()) {
      const next = (combinedCoeffs.get(v) || Rat.ZERO).add(m.mul(c));
      if (next.isZero()) combinedCoeffs.delete(v);
      else combinedCoeffs.set(v, next);
    }
    combinedRhs = combinedRhs.add(m.mul(con.bound));
    if (con.strict) anyStrict = true;
  }

  if (combinedCoeffs.size !== 0) {
    return { valid: false, reason: `Variable coefficients failed to cancel: ${Array.from(combinedCoeffs.keys()).join(', ')}` };
  }
  const provesContradiction = combinedRhs.isNeg() || (combinedRhs.isZero() && anyStrict);
  if (!provesContradiction) {
    return { valid: false, reason: `Combined RHS (${combinedRhs.toString()}) does not prove 0 < 0 contradiction` };
  }
  return {
    valid: true,
    combinedRhs: combinedRhs.toString(),
    strictContradiction: anyStrict,
    termCount: cert.terms.length
  };
}
