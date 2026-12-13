import {
  Rat,
  optimizeLinearSystem,
  verifyIlpOptimalityCertificate,
  optimizeLexicographicLinearSystem,
  verifyLexIlpCertificate,
  verifyLiaUnsatProof,
  optimizeRationalLP,
  verifyLpOptimalityCertificate
} from './lia_solver.mjs';

/**
 * TRACEPROOF Decision Intelligence Engine
 *
 * Bridges executive business optimization models (production planning, cost minimization,
 * profit maximization, multi-objective allocation) directly to TRACEPROOF's exact BigInt
 * mathematical solvers and zero-trust independent certificate verifiers:
 *   - Continuous LP:      E86 Two-Phase Bland Simplex (Strong Duality / Farkas / Ray)
 *   - Whole-Unit ILP:     E78 Exact Dual-Simplex B&B + CG Cuts (E73 UNSAT Proof Tree)
 *   - Two-Priority ILP:   E82 Lexicographic Chained Certified ILP
 *
 * Zero fabricated outputs: every number, slack, shadow price, and proof check comes
 * directly from exact BigInt rational arithmetic.
 */

const SAFE_ID_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,23}$/;
const ALLOWED_OPS = new Set(['<=', '>=', '==']);
const MAX_VARIABLES = 12;
const MAX_CONSTRAINTS = 24;
const MAX_ABS_COEFF = 1e9;

/**
 * Curated interactive business examples — explicitly tagged `isSampleData: true`.
 */
export const SAMPLE_BUSINESS_SCENARIOS = [
  {
    id: 'aerospace-production-mix',
    shortTitle: 'Production Mix',
    title: 'Precision Component Production Mix',
    category: 'Profit Maximization',
    isSampleData: true,
    dataOrigin: 'sample',
    sampleDisclaimer: 'Illustrative sample data for demonstration. Edit any value or create a blank model to analyze your own business figures.',
    description: 'Allocate CNC machining, cleanroom assembly, and titanium billet supply across three indivisible manufactured product lines using exact whole-unit optimization.',
    mode: 'integer',
    goal: 'maximize',
    currency: '$',
    objectiveLabel: 'Modeled Weekly Contribution',
    variables: [
      { id: 'x1', name: 'Actuator Units', unit: 'units', coeff: 320, min: 10, max: 120 },
      { id: 'x2', name: 'Sensor Arrays', unit: 'units', coeff: 480, min: 5, max: 90 },
      { id: 'x3', name: 'Avionics Housings', unit: 'units', coeff: 260, min: 0, max: 150 }
    ],
    constraints: [
      {
        id: 'c1',
        name: 'CNC Machining Capacity',
        unit: 'hrs',
        operator: '<=',
        limit: 420,
        coeffs: { x1: 3, x2: 5, x3: 2 }
      },
      {
        id: 'c2',
        name: 'Cleanroom Assembly Hours',
        unit: 'hrs',
        operator: '<=',
        limit: 310,
        coeffs: { x1: 2, x2: 4, x3: 1.5 }
      },
      {
        id: 'c3',
        name: 'Titanium Billet Supply',
        unit: 'kg',
        operator: '<=',
        limit: 680,
        coeffs: { x1: 6, x2: 4, x3: 5 }
      },
      {
        id: 'c4',
        name: 'Minimum Combined Output',
        unit: 'units',
        operator: '>=',
        limit: 80,
        coeffs: { x1: 1, x2: 1, x3: 1 }
      }
    ]
  },
  {
    id: 'freight-cost-minimization',
    shortTitle: 'Freight Cost',
    title: 'Multi-Plant Bulk Freight & Sourcing Plan',
    category: 'Cost Minimization',
    isSampleData: true,
    dataOrigin: 'sample',
    sampleDisclaimer: 'Illustrative sample data for demonstration. Edit any value or create a blank model to analyze your own business figures.',
    description: 'Allocate divisible regional bulk tonnage across four freight lanes to minimize modeled weekly transport cost while meeting SLA volume and emissions limits.',
    mode: 'continuous',
    goal: 'minimize',
    currency: '$',
    objectiveLabel: 'Modeled Weekly Freight Cost',
    variables: [
      { id: 'x1', name: 'North Rail Lane', unit: 'tons', coeff: 85, min: 0, max: 140 },
      { id: 'x2', name: 'Midwest Intermodal', unit: 'tons', coeff: 112, min: 0, max: 120 },
      { id: 'x3', name: 'Direct Express Freight', unit: 'tons', coeff: 165, min: 0, max: 100 },
      { id: 'x4', name: 'Coastal Barge Route', unit: 'tons', coeff: 74, min: 0, max: 90 }
    ],
    constraints: [
      {
        id: 'c1',
        name: 'Total Regional Demand',
        unit: 'tons',
        operator: '>=',
        limit: 260,
        coeffs: { x1: 1, x2: 1, x3: 1, x4: 1 }
      },
      {
        id: 'c2',
        name: 'Priority Next-Day SLA Volume',
        unit: 'tons',
        operator: '>=',
        limit: 75,
        coeffs: { x1: 0, x2: 0.5, x3: 1, x4: 0 }
      },
      {
        id: 'c3',
        name: 'Carbon Emissions Ceiling',
        unit: 'kg CO2',
        operator: '<=',
        limit: 1950,
        coeffs: { x1: 6, x2: 8, x3: 14, x4: 4 }
      },
      {
        id: 'c4',
        name: 'North & Coastal Port Dock Cap',
        unit: 'tons',
        operator: '<=',
        limit: 185,
        coeffs: { x1: 1, x2: 0, x3: 0, x4: 1 }
      }
    ]
  },
  {
    id: 'discrete-batch-planning',
    shortTitle: 'Batch Schedule',
    title: 'Discrete Batch Manufacturing Schedule',
    category: 'Production Planning',
    isSampleData: true,
    dataOrigin: 'sample',
    sampleDisclaimer: 'Illustrative sample data for demonstration. Edit any value or create a blank model to analyze your own business figures.',
    description: 'Schedule whole-number equipment batch runs where partial batches are impossible. Uses exact whole-unit optimization to prove no better integer schedule exists under your stated limits.',
    mode: 'integer',
    goal: 'maximize',
    currency: '$',
    objectiveLabel: 'Modeled Contribution Margin',
    variables: [
      { id: 'x1', name: 'Polymer Line A Batches', unit: 'batches', coeff: 1450, min: 0, max: 25 },
      { id: 'x2', name: 'Composite Line B Batches', unit: 'batches', coeff: 2100, min: 0, max: 20 },
      { id: 'x3', name: 'Specialty Line C Batches', unit: 'batches', coeff: 980, min: 0, max: 30 }
    ],
    constraints: [
      {
        id: 'c1',
        name: 'Autoclave Cure Hours',
        unit: 'hrs',
        operator: '<=',
        limit: 85,
        coeffs: { x1: 4, x2: 7, x3: 3 }
      },
      {
        id: 'c2',
        name: 'Certified Technician Shifts',
        unit: 'shifts',
        operator: '<=',
        limit: 52,
        coeffs: { x1: 3, x2: 4, x3: 2 }
      },
      {
        id: 'c3',
        name: 'Resin Feedstock Inventory',
        unit: 'drums',
        operator: '<=',
        limit: 110,
        coeffs: { x1: 6, x2: 8, x3: 5 }
      },
      {
        id: 'c4',
        name: 'Contracted Line B Minimum',
        unit: 'batches',
        operator: '>=',
        limit: 3,
        coeffs: { x1: 0, x2: 1, x3: 0 }
      }
    ]
  },
  {
    id: 'multi-objective-fleet',
    shortTitle: 'Multi-Objective',
    title: 'Priority-Ordered Fleet & Capacity Plan',
    category: 'Business Optimization',
    isSampleData: true,
    dataOrigin: 'sample',
    sampleDisclaimer: 'Illustrative sample data for demonstration. Edit any value or create a blank model to analyze your own business figures.',
    description: 'First maximize modeled weekly service margin across whole vehicle deployments; then among all margin-optimal plans, minimize total maintenance hours using chained exact proofs.',
    mode: 'lexicographic',
    goal: 'maximize',
    currency: '$',
    objectiveLabel: 'Modeled Weekly Service Margin',
    secondaryGoal: 'minimize',
    secondaryLabel: 'Maintenance Hours',
    secondaryUnit: 'hrs',
    variables: [
      { id: 'x1', name: 'Electric Vans', unit: 'vehicles', coeff: 600, secondaryCoeff: 2, min: 0, max: 20 },
      { id: 'x2', name: 'Hybrid Box Trucks', unit: 'vehicles', coeff: 900, secondaryCoeff: 5, min: 0, max: 16 },
      { id: 'x3', name: 'Heavy Diesel Rigs', unit: 'vehicles', coeff: 1200, secondaryCoeff: 9, min: 0, max: 12 }
    ],
    constraints: [
      {
        id: 'c1',
        name: 'Available Drivers',
        unit: 'drivers',
        operator: '<=',
        limit: 18,
        coeffs: { x1: 1, x2: 1, x3: 1 }
      },
      {
        id: 'c2',
        name: 'Depot Charging & Fuel Budget',
        unit: 'credits',
        operator: '<=',
        limit: 48,
        coeffs: { x1: 2, x2: 3, x3: 4 }
      },
      {
        id: 'c3',
        name: 'Minimum Heavy Freight Coverage',
        unit: 'vehicles',
        operator: '>=',
        limit: 4,
        coeffs: { x1: 0, x2: 1, x3: 1 }
      }
    ]
  }
];

function pow10BigInt(exp) {
  let out = 1n;
  for (let i = 0; i < exp; i++) out *= 10n;
  return out;
}

/**
 * Converts a finite decimal JS number or numeric string into an exact `Rat`.
 */
export function numberToExactRat(value) {
  if (value instanceof Rat) return value;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  if (Object.is(num, -0) || num === 0) return Rat.ZERO;
  // Normalize scientific notation cleanly up to 6 decimal places
  const str = Number.isInteger(num) ? String(Math.trunc(num)) : num.toFixed(6).replace(/\.?0+$/, '');
  return Rat.fromString(str);
}

/**
 * Formats an exact `Rat` into a clean decimal number and exact rational string.
 */
export function ratToDisplay(rat, decimals = 2) {
  if (!(rat instanceof Rat)) return { numeric: 0, exact: '0', isInteger: true };
  const exact = rat.toString();
  const isInteger = rat.isInt();
  const numeric = rat.toNumber();
  const rounded = Number.isFinite(numeric)
    ? Number(numeric.toFixed(decimals)) + 0
    : numeric;
  return { numeric, rounded, exact, isInteger };
}

function parseExactRatStr(str) {
  if (str instanceof Rat) return str;
  const s = String(str).trim();
  const slash = s.indexOf('/');
  if (slash === -1) return new Rat(BigInt(s), 1n);
  return new Rat(BigInt(s.slice(0, slash)), BigInt(s.slice(slash + 1)));
}

/**
 * Builds an exact linear algebraic expression string from `Rat` coefficients, e.g. `320*x1 + 480*x2`.
 */
function buildLinearExprFromRats(varIds, ratCoeffs) {
  const parts = [];
  for (let i = 0; i < varIds.length; i++) {
    const c = ratCoeffs[i];
    if (!c || c.isZero()) continue;
    const isNeg = c.isNeg();
    const absC = isNeg ? c.neg() : c;
    const absStr = absC.isInt() ? absC.n.toString() : `${absC.n}/${absC.d}`;
    const term = absStr === '1' ? varIds[i] : `${absStr}*${varIds[i]}`;
    if (parts.length === 0) {
      parts.push(isNeg ? `-${term}` : term);
    } else {
      parts.push(isNeg ? `- ${term}` : `+ ${term}`);
    }
  }
  return parts.length > 0 ? parts.join(' ') : '0';
}

/**
 * Computes the minimal power-of-10 integer scaling factor (up to 10^4) that turns
 * a list of `Rat` coefficients into exact integers (for exact ILP integer objectives).
 */
function computeIntegerScale(rats) {
  const gcd = (a, b) => {
    let x = a < 0n ? -a : a;
    let y = b < 0n ? -b : b;
    while (y !== 0n) { const t = x % y; x = y; y = t; }
    return x;
  };
  const lcm = (a, b) => (a === 0n || b === 0n ? 0n : (a / gcd(a, b)) * b);
  let scale = 1n;
  for (const r of rats) {
    if (!r || r.isZero()) continue;
    scale = lcm(scale, r.d);
  }
  return scale;
}

/**
 * Strictly validates and normalizes an incoming business decision model.
 */
export function validateDecisionModel(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Decision model must be a JSON object.' };
  }

  const mode = raw.mode === 'continuous' || raw.mode === 'lexicographic' ? raw.mode : 'integer';
  const goal = raw.goal === 'minimize' ? 'minimize' : 'maximize';
  const secondaryGoal = raw.secondaryGoal === 'maximize' ? 'maximize' : 'minimize';
  const currency = typeof raw.currency === 'string' && raw.currency.trim().length <= 6
    ? raw.currency.trim()
    : '$';
  const title = typeof raw.title === 'string' && raw.title.trim()
    ? raw.title.trim().slice(0, 96)
    : 'Custom Optimization Model';
  const objectiveLabel = typeof raw.objectiveLabel === 'string' && raw.objectiveLabel.trim()
    ? raw.objectiveLabel.trim().slice(0, 64)
    : (goal === 'minimize' ? 'Total Cost' : 'Total Profit');
  const secondaryLabel = typeof raw.secondaryLabel === 'string' && raw.secondaryLabel.trim()
    ? raw.secondaryLabel.trim().slice(0, 64)
    : (secondaryGoal === 'minimize' ? 'Secondary Cost' : 'Secondary Benefit');
  const secondaryUnit = typeof raw.secondaryUnit === 'string' && raw.secondaryUnit.trim().length <= 16
    ? raw.secondaryUnit.trim()
    : '';

  if (!Array.isArray(raw.variables) || raw.variables.length === 0) {
    return { valid: false, error: 'Add at least one decision variable.' };
  }
  if (raw.variables.length > MAX_VARIABLES) {
    return { valid: false, error: `Maximum ${MAX_VARIABLES} decision variables supported.` };
  }

  const seenIds = new Set();
  const variables = [];
  for (let i = 0; i < raw.variables.length; i++) {
    const v = raw.variables[i];
    if (!v || typeof v !== 'object') {
      return { valid: false, error: `Variable #${i + 1} is invalid.` };
    }
    const id = typeof v.id === 'string' && SAFE_ID_RE.test(v.id.trim())
      ? v.id.trim()
      : `x${i + 1}`;
    if (seenIds.has(id)) {
      return { valid: false, error: `Duplicate variable identifier "${id}".` };
    }
    seenIds.add(id);

    const name = typeof v.name === 'string' && v.name.trim()
      ? v.name.trim().slice(0, 64)
      : `Decision ${i + 1}`;
    const unit = typeof v.unit === 'string' && v.unit.trim()
      ? v.unit.trim().slice(0, 20)
      : 'units';

    const coeff = Number(v.coeff);
    if (!Number.isFinite(coeff) || Math.abs(coeff) > MAX_ABS_COEFF) {
      return { valid: false, error: `Variable "${name}" has an invalid objective rate.` };
    }
    const secondaryCoeff = mode === 'lexicographic' ? Number(v.secondaryCoeff ?? 0) : 0;
    if (!Number.isFinite(secondaryCoeff) || Math.abs(secondaryCoeff) > MAX_ABS_COEFF) {
      return { valid: false, error: `Variable "${name}" has an invalid secondary rate.` };
    }

    const minVal = v.min === '' || v.min === null || v.min === undefined ? 0 : Number(v.min);
    const hasMax = v.max !== '' && v.max !== null && v.max !== undefined;
    const maxVal = hasMax ? Number(v.max) : null;

    if (!Number.isFinite(minVal) || Math.abs(minVal) > MAX_ABS_COEFF) {
      return { valid: false, error: `Variable "${name}" has an invalid minimum bound.` };
    }
    if (hasMax && (!Number.isFinite(maxVal) || Math.abs(maxVal) > MAX_ABS_COEFF)) {
      return { valid: false, error: `Variable "${name}" has an invalid maximum bound.` };
    }
    if (hasMax && minVal > maxVal) {
      return { valid: false, error: `Variable "${name}" has Min (${minVal}) greater than Max (${maxVal}).` };
    }
    if (mode !== 'continuous') {
      if (!Number.isInteger(minVal)) {
        return { valid: false, error: `Variable "${name}" minimum must be a whole integer in ${mode === 'integer' ? 'Whole Units' : 'Two-Priority'} mode.` };
      }
      if (hasMax && !Number.isInteger(maxVal)) {
        return { valid: false, error: `Variable "${name}" maximum must be a whole integer in ${mode === 'integer' ? 'Whole Units' : 'Two-Priority'} mode.` };
      }
    }

    variables.push({
      id,
      name,
      unit,
      coeff,
      coeffRat: numberToExactRat(coeff),
      secondaryCoeff,
      secondaryCoeffRat: numberToExactRat(secondaryCoeff),
      min: minVal,
      minRat: numberToExactRat(minVal),
      max: maxVal,
      maxRat: hasMax ? numberToExactRat(maxVal) : null
    });
  }

  if (!Array.isArray(raw.constraints)) {
    return { valid: false, error: 'Constraints must be an array.' };
  }
  if (raw.constraints.length > MAX_CONSTRAINTS) {
    return { valid: false, error: `Maximum ${MAX_CONSTRAINTS} constraints supported.` };
  }

  const constraints = [];
  for (let i = 0; i < raw.constraints.length; i++) {
    const c = raw.constraints[i];
    if (!c || typeof c !== 'object') {
      return { valid: false, error: `Constraint #${i + 1} is invalid.` };
    }
    const id = typeof c.id === 'string' && SAFE_ID_RE.test(c.id.trim())
      ? c.id.trim()
      : `c${i + 1}`;
    const name = typeof c.name === 'string' && c.name.trim()
      ? c.name.trim().slice(0, 64)
      : `Constraint ${i + 1}`;
    const unit = typeof c.unit === 'string' && c.unit.trim()
      ? c.unit.trim().slice(0, 20)
      : '';
    const operator = ALLOWED_OPS.has(c.operator) ? c.operator : null;
    if (!operator) {
      return { valid: false, error: `Constraint "${name}" must use <=, >=, or ==.` };
    }
    const limit = Number(c.limit);
    if (!Number.isFinite(limit) || Math.abs(limit) > MAX_ABS_COEFF) {
      return { valid: false, error: `Constraint "${name}" has an invalid limit value.` };
    }

    const rawCoeffs = c.coeffs && typeof c.coeffs === 'object' ? c.coeffs : {};
    const coeffs = {};
    const coeffRats = [];
    let anyNonZero = false;
    for (const v of variables) {
      const val = rawCoeffs[v.id] === '' || rawCoeffs[v.id] === undefined || rawCoeffs[v.id] === null
        ? 0
        : Number(rawCoeffs[v.id]);
      if (!Number.isFinite(val) || Math.abs(val) > MAX_ABS_COEFF) {
        return { valid: false, error: `Constraint "${name}" has an invalid coefficient for "${v.name}".` };
      }
      coeffs[v.id] = val;
      const r = numberToExactRat(val);
      coeffRats.push(r);
      if (!r.isZero()) anyNonZero = true;
    }
    if (!anyNonZero) {
      return { valid: false, error: `Constraint "${name}" must reference at least one variable with a non-zero coefficient.` };
    }

    constraints.push({
      id,
      name,
      unit,
      operator,
      limit,
      limitRat: numberToExactRat(limit),
      coeffs,
      coeffRats
    });
  }

  const dataOrigin = raw.dataOrigin === 'sample' || raw.dataOrigin === 'document'
    ? raw.dataOrigin
    : (raw.isSampleData ? 'sample' : 'customer');

  return {
    valid: true,
    model: {
      title,
      mode,
      goal,
      currency,
      objectiveLabel,
      secondaryGoal,
      secondaryLabel,
      secondaryUnit,
      isSampleData: dataOrigin === 'sample',
      dataOrigin,
      variables,
      constraints
    }
  };
}

/**
 * Compiles a validated business model into canonical exact algebraic inputs and row metadata
 * mapping every algebraic row back to its business constraint or variable bound.
 */
export function compileModelToAlgebraic(model) {
  const varIds = model.variables.map((v) => v.id);
  const rawConstraints = [];
  const rowMetadata = [];

  for (const c of model.constraints) {
    const rowScale = computeIntegerScale([...c.coeffRats, c.limitRat]);
    const scaleRat = new Rat(rowScale, 1n);
    const scaledCoeffs = c.coeffRats.map((r) => r.mul(scaleRat));
    const scaledLimit = c.limitRat.mul(scaleRat);
    const lhs = buildLinearExprFromRats(varIds, scaledCoeffs);
    const rhsStr = scaledLimit.toString();
    const expr = `${lhs} ${c.operator} ${rhsStr}`;
    rawConstraints.push(expr);
    // `parseLinearConstraint` splits `==` into two `<=` rows (<= rhs, then >= rhs)
    if (c.operator === '==') {
      rowMetadata.push({ kind: 'constraint', constraintId: c.id, name: c.name, unit: c.unit, direction: '<=', originalOp: '==', rowScale: rowScale.toString(), expr });
      rowMetadata.push({ kind: 'constraint', constraintId: c.id, name: c.name, unit: c.unit, direction: '>=', originalOp: '==', rowScale: rowScale.toString(), expr });
    } else {
      rowMetadata.push({ kind: 'constraint', constraintId: c.id, name: c.name, unit: c.unit, direction: c.operator, originalOp: c.operator, rowScale: rowScale.toString(), expr });
    }
  }

  // Add explicit variable bounds (`x_i >= min`, `x_i <= max`), clearing denominators if fractional
  for (const v of model.variables) {
    const minScale = computeIntegerScale([v.minRat]);
    const minLhs = minScale === 1n ? v.id : `${minScale}*${v.id}`;
    const minRhs = v.minRat.mul(new Rat(minScale, 1n)).toString();
    const minExpr = `${minLhs} >= ${minRhs}`;
    rawConstraints.push(minExpr);
    rowMetadata.push({ kind: 'bound_min', varId: v.id, name: `${v.name} (Minimum >= ${v.min})`, unit: v.unit, direction: '>=', originalOp: '>=', rowScale: minScale.toString(), expr: minExpr });

    if (v.maxRat !== null) {
      const maxScale = computeIntegerScale([v.maxRat]);
      const maxLhs = maxScale === 1n ? v.id : `${maxScale}*${v.id}`;
      const maxRhs = v.maxRat.mul(new Rat(maxScale, 1n)).toString();
      const maxExpr = `${maxLhs} <= ${maxRhs}`;
      rawConstraints.push(maxExpr);
      rowMetadata.push({ kind: 'bound_max', varId: v.id, name: `${v.name} (Maximum <= ${v.max})`, unit: v.unit, direction: '<=', originalOp: '<=', rowScale: maxScale.toString(), expr: maxExpr });
    }
  }

  // Primary objective (clear denominators across all modes for exact integer-coefficient parsing)
  const primaryScale = computeIntegerScale(model.variables.map((v) => v.coeffRat));
  const scaledPrimaryRats = model.variables.map((v) => v.coeffRat.mul(new Rat(primaryScale, 1n)));
  const primaryObjectiveExpr = buildLinearExprFromRats(varIds, scaledPrimaryRats);

  // Secondary objective (for lexicographic mode)
  const secondaryScale = model.mode === 'lexicographic'
    ? computeIntegerScale(model.variables.map((v) => v.secondaryCoeffRat))
    : 1n;
  const scaledSecondaryRats = model.variables.map((v) => v.secondaryCoeffRat.mul(new Rat(secondaryScale, 1n)));
  const secondaryObjectiveExpr = buildLinearExprFromRats(varIds, scaledSecondaryRats);

  // Compute safe exact integer domain box for ILP modes
  let domainLo = 0;
  let domainHi = 1000;
  if (model.mode !== 'continuous') {
    const mins = model.variables.map((v) => v.min);
    const maxs = model.variables.map((v) => (v.max !== null ? v.max : null));
    domainLo = Math.min(0, ...mins);
    const explicitMax = maxs.filter((m) => m !== null);
    if (explicitMax.length === model.variables.length) {
      domainHi = Math.max(10, ...explicitMax);
    } else {
      const maxLimit = model.constraints.reduce((acc, c) => Math.max(acc, Math.abs(c.limit)), 100);
      domainHi = Math.min(10000, Math.max(200, Math.ceil(maxLimit * 2), ...explicitMax));
    }
  }

  return {
    varIds,
    rawConstraints,
    rowMetadata,
    primaryObjectiveExpr,
    primaryScale: primaryScale.toString(),
    secondaryObjectiveExpr,
    secondaryScale: secondaryScale.toString(),
    domain: [domainLo, domainHi]
  };
}

/**
 * Formats currency/unit figures clearly for plain-language executive explanations.
 */
function formatMoney(num, currency = '$') {
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(num) ? 0 : 2, maximumFractionDigits: 2 });
  return `${num < 0 ? '-' : ''}${currency}${formatted}`;
}

/**
 * Computes exact constraint utilization, slack, binding status, and shadow prices
 * from an exact `Rat` primal point and optional LP dual multipliers.
 */
function buildConstraintAnalysis(model, primalRats, dualMultipliers = null, rowMetadata = [], primaryScaleStr = '1') {
  // Map constraintId -> exact shadow price Rat (for LP), accounting for row & objective denominator scaling
  const objScaleRat = new Rat(BigInt(primaryScaleStr || '1'), 1n);
  const shadowByConstraint = new Map();
  if (Array.isArray(dualMultipliers) && dualMultipliers.length === rowMetadata.length) {
    for (let i = 0; i < rowMetadata.length; i++) {
      const meta = rowMetadata[i];
      if (meta.kind !== 'constraint') continue;
      const yScaled = parseExactRatStr(dualMultipliers[i]);
      if (yScaled.isZero()) continue;
      const rowScaleRat = new Rat(BigInt(meta.rowScale || '1'), 1n);
      const y = yScaled.mul(rowScaleRat).div(objScaleRat);
      // For `<=` row, increasing limit b_i relaxes the constraint, improving objective by +y (for max) or -y (for min).
      // For `>=` row (`-a^T x <= -b`), increasing b_i tightens the constraint, worsening objective by -y (for max) or +y (for min).
      const signedImpact = meta.direction === '<='
        ? (model.goal === 'maximize' ? y : y.neg())
        : (model.goal === 'maximize' ? y.neg() : y);
      const prev = shadowByConstraint.get(meta.constraintId) || Rat.ZERO;
      shadowByConstraint.set(meta.constraintId, prev.add(signedImpact));
    }
  }

  return model.constraints.map((c) => {
    let usedRat = Rat.ZERO;
    for (let j = 0; j < model.variables.length; j++) {
      const v = model.variables[j];
      usedRat = usedRat.add(c.coeffRats[j].mul(primalRats.get(v.id) || Rat.ZERO));
    }
    const diffRat = c.operator === '>='
      ? usedRat.sub(c.limitRat)
      : c.limitRat.sub(usedRat);
    const isBinding = diffRat.isZero();
    const usedDisp = ratToDisplay(usedRat, 2);
    const limitDisp = ratToDisplay(c.limitRat, 2);
    const slackDisp = ratToDisplay(diffRat, 2);

    const utilizationPct = c.limit !== 0
      ? Math.max(0, Math.round((usedDisp.numeric / c.limit) * 1000) / 10)
      : (isBinding ? 100 : 0);

    const shadowRat = shadowByConstraint.has(c.id) ? shadowByConstraint.get(c.id) : (dualMultipliers ? Rat.ZERO : null);
    const shadowDisp = shadowRat !== null ? ratToDisplay(shadowRat, 2) : null;

    let economicNote = '';
    if (shadowRat !== null) {
      if (!shadowRat.isZero()) {
        const absShadow = ratToDisplay(shadowRat.isNeg() ? shadowRat.neg() : shadowRat, 2);
        const singularMap = { units: 'unit', hrs: 'hr', hours: 'hour', pallets: 'pallet', batches: 'batch', vehicles: 'vehicle', drivers: 'driver', shifts: 'shift', drums: 'drum', credits: 'credit' };
        const cleanUnit = c.unit ? (singularMap[c.unit.toLowerCase()] || c.unit) : 'unit';
        const signed = (shadowRat.isNeg() ? '−' : '+') + formatMoney(absShadow.rounded, model.currency);
        economicNote = `At this limit the shadow price is ${signed} per ${cleanUnit}. The actual change can differ as soon as the limit moves. Compare the proposed limit before relying on this rate.`;
      } else if (isBinding) {
        economicNote = 'Operating exactly at limit (degenerate boundary; zero marginal shadow price).';
      } else {
        economicNote = c.operator === '>='
          ? `Exceeds minimum requirement by ${slackDisp.rounded} ${c.unit || 'units'}.`
          : `${slackDisp.rounded} ${c.unit || 'units'} of unused capacity remaining.`;
      }
    } else {
      if (isBinding) {
        economicNote = 'Active bottleneck at exact integer capacity.';
      } else {
        economicNote = c.operator === '>='
          ? `Exceeds minimum requirement by ${slackDisp.rounded} ${c.unit || 'units'}.`
          : `${slackDisp.rounded} ${c.unit || 'units'} remaining under limit.`;
      }
    }

    return {
      id: c.id,
      name: c.name,
      unit: c.unit,
      operator: c.operator,
      limit: limitDisp.rounded,
      limitExact: limitDisp.exact,
      used: usedDisp.rounded,
      usedExact: usedDisp.exact,
      slack: slackDisp.rounded,
      slackExact: slackDisp.exact,
      utilizationPct,
      status: isBinding ? 'Binding' : 'Slack',
      shadowPrice: shadowDisp ? shadowDisp.rounded : null,
      shadowPriceExact: shadowDisp ? shadowDisp.exact : null,
      economicNote
    };
  });
}

/**
 * Computes exact per-variable decision rows & contributions.
 */
function buildDecisionRows(model, primalRats, totalObjRat) {
  let absContribSum = 0;
  const preliminary = model.variables.map((v) => {
    const qtyRat = primalRats.get(v.id) || Rat.ZERO;
    const contribRat = qtyRat.mul(v.coeffRat);
    const secContribRat = model.mode === 'lexicographic' ? qtyRat.mul(v.secondaryCoeffRat) : null;
    const qtyDisp = ratToDisplay(qtyRat, 2);
    const contribDisp = ratToDisplay(contribRat, 2);
    const secDisp = secContribRat ? ratToDisplay(secContribRat, 2) : null;
    absContribSum += Math.abs(contribDisp.numeric);

    let boundStatus = 'Interior';
    if (qtyRat.cmp(v.minRat) === 0) boundStatus = v.min === 0 ? 'Not Selected (0)' : 'At Min Bound';
    else if (v.maxRat !== null && qtyRat.cmp(v.maxRat) === 0) boundStatus = 'At Max Cap';

    return {
      id: v.id,
      name: v.name,
      unit: v.unit,
      rate: v.coeff,
      secondaryRate: model.mode === 'lexicographic' ? v.secondaryCoeff : null,
      quantity: qtyDisp.rounded,
      quantityExact: qtyDisp.exact,
      isExactInteger: qtyDisp.isInteger,
      contribution: contribDisp.rounded,
      contributionExact: contribDisp.exact,
      secondaryContribution: secDisp ? secDisp.rounded : null,
      secondaryContributionExact: secDisp ? secDisp.exact : null,
      min: v.min,
      max: v.max,
      boundStatus
    };
  });

  const denom = Math.abs(totalObjRat.toNumber()) > 1e-12 ? Math.abs(totalObjRat.toNumber()) : absContribSum;
  return preliminary.map((row) => ({
    ...row,
    sharePct: denom > 1e-12 ? Math.round((Math.abs(row.contribution) / denom) * 1000) / 10 : 0
  }));
}

/**
 * Translates exact mathematical certificate structures into plain-language audit steps
 * alongside the full machine-checkable proof artifact.
 */
function buildPlainLanguageProof({ model, compiled, status, rawCert, verification, constraintAnalysis }) {
  if (model.mode === 'continuous') {
    if (status === 'OPTIMAL') {
      const bindingNames = constraintAnalysis.filter((c) => c.status === 'Binding').map((c) => c.name);
      return {
        engineName: 'Exact Rational Two-Phase Simplex (Bland Anti-Cycling)',
        theorem: 'LP Strong Duality Theorem',
        summary: `No feasible plan can improve on this ${model.objectiveLabel.toLowerCase()}. Every constraint is satisfied in exact rational arithmetic, and the dual shadow-price valuation matches the primal objective with a mathematically zero duality gap.`,
        checks: [
          {
            label: 'Primal Feasibility',
            passed: Boolean(verification.valid),
            detail: `All ${compiled.rawConstraints.length} operational constraints and variable bounds verified exactly (A·x* ≤ b).`
          },
          {
            label: 'Dual Shadow-Price Non-Negativity',
            passed: Boolean(verification.valid),
            detail: `All ${rawCert.dualMultipliers?.length || 0} exact rational multipliers satisfy y* ≥ 0.`
          },
          {
            label: 'Dual Stationarity',
            passed: Boolean(verification.valid),
            detail: 'Weighted constraint gradients exactly equal every variable objective rate (Aᵀ·y* = c).'
          },
          {
            label: 'Strong Duality Gap',
            passed: Boolean(verification.valid && verification.dualityGap === '0'),
            detail: `Primal value (${verification.primalObj}) equals Dual upper/lower bound (${verification.dualObj}) — gap = 0.`
          }
        ],
        highlights: bindingNames.length > 0
          ? `Active bottlenecks: ${bindingNames.join(', ')}.`
          : 'Optimal plan is determined by variable bounds.',
        stats: {
          pivots: rawCert.pivots || 0,
          dualityGap: verification.dualityGap || '0'
        }
      };
    }
    if (status === 'INFEASIBLE') {
      const conflicts = [];
      if (Array.isArray(rawCert.farkasMultipliers)) {
        for (let i = 0; i < rawCert.farkasMultipliers.length; i++) {
          const y = parseExactRatStr(rawCert.farkasMultipliers[i]);
          if (!y.isZero() && compiled.rowMetadata[i]) {
            conflicts.push({
              name: compiled.rowMetadata[i].name,
              expression: compiled.rowMetadata[i].expr,
              multiplier: y.toString()
            });
          }
        }
      }
      return {
        engineName: 'Exact Rational Two-Phase Simplex (Farkas Infeasibility)',
        theorem: "Farkas' Lemma",
        summary: `No plan can satisfy all constraints simultaneously. A non-negative combination of ${conflicts.length} conflicting constraints proves an impossible contradiction (${verification.farkasContradiction || '0 <= negative'}).`,
        conflicts,
        checks: [
          {
            label: 'Non-Negative Farkas Weights',
            passed: Boolean(verification.valid),
            detail: 'All Farkas combination multipliers satisfy y ≥ 0.'
          },
          {
            label: 'Exact Variable Cancellation',
            passed: Boolean(verification.valid),
            detail: 'Combined variable coefficients cancel identically to 0 (Aᵀ·y = 0).'
          },
          {
            label: 'Strict Contradiction',
            passed: Boolean(verification.valid),
            detail: `Combined limit sums to ${verification.farkasContradiction || '< 0'}, proving impossibility.`
          }
        ],
        stats: { pivots: rawCert.pivots || 0 }
      };
    }
    if (status === 'UNBOUNDED') {
      const growingVars = model.variables
        .map((v) => {
          const exactStr = rawCert.recessionRayRationals?.[v.id] ?? '0';
          const delta = parseExactRatStr(exactStr).toNumber();
          return { name: v.name, delta, exact: exactStr };
        })
        .filter((d) => Math.abs(d.delta) > 1e-12);
      return {
        engineName: 'Exact Rational Two-Phase Simplex (Recession Ray)',
        theorem: 'Unbounded Recession-Ray Certificate',
        summary: `The objective can improve without limit because ${growingVars.map((g) => g.name).join(', ')} can increase indefinitely along a feasible direction without hitting any constraint.`,
        growingVars,
        checks: [
          {
            label: 'Feasible Starting Plan',
            passed: Boolean(verification.valid),
            detail: 'Anchor point x₀ satisfies all constraints (A·x₀ ≤ b).'
          },
          {
            label: 'Feasible Infinite Direction',
            passed: Boolean(verification.valid),
            detail: 'Recession ray d never violates any limit (A·d ≤ 0).'
          },
          {
            label: 'Strictly Improving Rate',
            passed: Boolean(verification.valid),
            detail: `Each unit step along ray d improves objective by ${verification.rayImprovementPerUnit || '> 0'}.`
          }
        ],
        stats: { pivots: rawCert.pivots || 0 }
      };
    }
  }

  if (model.mode === 'integer') {
    if (status === 'OPTIMAL') {
      const ps = verification.proofStats || { leafCount: 0, cutCount: 0, branchCount: 0 };
      const scaleNote = compiled.primaryScale !== '1'
        ? ` (exact integer scaling ×${compiled.primaryScale} applied for decimal currency rates)`
        : '';
      return {
        engineName: 'Exact BigInt Dual-Simplex Branch-and-Bound + Chvátal-Gomory Cuts',
        theorem: 'Primal Integer Witness + Zero-Trust LIA UNSAT Proof Tree',
        summary: `This whole-unit plan is provably the best integer solution${scaleNote}. An independently checked proof tree (${ps.branchCount} branch splits, ${ps.cutCount} Chvátal-Gomory cuts, ${ps.leafCount} Farkas-certified leaves) proves no strictly better integer plan exists.`,
        checks: [
          {
            label: 'Exact Whole-Unit Feasibility',
            passed: Boolean(verification.valid),
            detail: 'Every decision quantity is an exact integer within bounds and satisfies all constraints.'
          },
          {
            label: 'Tight Optimality Cut UNSAT Proof',
            passed: Boolean(verification.valid),
            detail: `Proved no integer solution satisfies ${rawCert.optimalityCut}.`
          },
          {
            label: 'Proof Tree Integrity',
            passed: Boolean(verification.valid),
            detail: `Verified ${ps.branchCount} B&B splits, ${ps.cutCount} integer CG cuts, and ${ps.leafCount} Farkas/GCD leaves.`
          }
        ],
        stats: {
          nodesExplored: rawCert.nodesExplored || 0,
          solverCalls: rawCert.solverCalls || 0,
          branchCount: ps.branchCount,
          cutCount: ps.cutCount,
          leafCount: ps.leafCount
        }
      };
    }
    if (status === 'INFEASIBLE') {
      return {
        engineName: 'Exact BigInt Dual-Simplex Branch-and-Bound',
        theorem: 'Zero-Trust Integer UNSAT Proof Tree',
        summary: 'No whole-unit combination satisfies every constraint simultaneously within the allowed variable bounds.',
        checks: [
          {
            label: 'Integer Infeasibility Proof',
            passed: Boolean(verification.valid),
            detail: verification.valid
              ? `Verified UNSAT tree (${verification.branchCount || 0} splits, ${verification.cutCount || 0} cuts, ${verification.leafCount || 0} leaves).`
              : 'Infeasibility detected by exact integer solver.'
          }
        ],
        stats: { nodesExplored: rawCert.nodesExplored || 0 }
      };
    }
  }

  if (model.mode === 'lexicographic') {
    if (status === 'OPTIMAL') {
      const stages = verification.stageStats || [];
      return {
        engineName: 'Exact BigInt Lexicographic Multi-Objective ILP',
        theorem: 'Chained Priority-Locked Optimality Proofs',
        summary: `First proved the global integer optimum for Priority 1 (${model.objectiveLabel}), locked that exact value as a hard equality, and then proved the global integer optimum for Priority 2 (${model.secondaryLabel}).`,
        checks: stages.map((st, idx) => ({
          label: idx === 0 ? `Priority 1 (${model.objectiveLabel})` : `Priority 2 (${model.secondaryLabel})`,
          passed: Boolean(verification.valid),
          detail: `Verified integer optimality tree (${st.branchCount} splits, ${st.cutCount} CG cuts, ${st.leafCount} Farkas/GCD leaves).`
        })),
        stats: {
          nodesExplored: rawCert.nodesExplored || 0,
          solverCalls: rawCert.solverCalls || 0,
          stageCount: stages.length
        }
      };
    }
    if (status === 'INFEASIBLE') {
      return {
        engineName: 'Exact BigInt Lexicographic Multi-Objective ILP',
        theorem: 'Zero-Trust Integer UNSAT Proof Tree',
        summary: 'No whole-unit plan can satisfy all constraints simultaneously.',
        checks: [
          {
            label: 'Integer Infeasibility Proof',
            passed: Boolean(verification.valid),
            detail: verification.valid
              ? `Verified UNSAT tree (${verification.branchCount || 0} splits, ${verification.cutCount || 0} cuts, ${verification.leafCount || 0} leaves).`
              : 'Infeasibility detected by exact integer solver.'
          }
        ],
        stats: { nodesExplored: rawCert.nodesExplored || 0 }
      };
    }
  }

  return {
    engineName: 'TRACEPROOF Exact Symbolic Engine',
    theorem: 'Bounded Solver Verdict',
    summary: rawCert?.reason || 'The solver could not certify optimality within the time budget. Try tightening variable bounds or simplifying constraints.',
    checks: [],
    stats: {}
  };
}

/**
 * Strips live `Rat`/`Map` instances inside LIA UNSAT proof trees into pure JSON-safe
 * canonical structures so certificates can be downloaded, inspected, and re-verified cleanly.
 */
export function serializeProofTree(node) {
  if (!node || typeof node !== 'object') return node;
  if (node instanceof Rat) return { __rat: node.toString() };
  if (node instanceof Map) {
    const obj = {};
    for (const [k, v] of node.entries()) obj[k] = serializeProofTree(v);
    return { __map: obj };
  }
  if (typeof node === 'bigint') return node.toString();
  if (Array.isArray(node)) return node.map(serializeProofTree);
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    out[k] = serializeProofTree(v);
  }
  return out;
}

/**
 * Hydrates serialized proof trees back into `Rat`/`Map` instances for independent zero-trust verification.
 */
export function deserializeProofTree(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(deserializeProofTree);
  if (Object.keys(node).length === 1 && typeof node.__rat === 'string') {
    return parseExactRatStr(node.__rat);
  }
  if (Object.keys(node).length === 1 && node.__map && typeof node.__map === 'object') {
    const m = new Map();
    for (const [k, v] of Object.entries(node.__map)) {
      m.set(k, deserializeProofTree(v));
    }
    return m;
  }
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    out[k] = deserializeProofTree(v);
  }
  return out;
}

/**
 * Solves a business decision model using TRACEPROOF's exact mathematical engines,
 * runs the independent zero-trust certificate verifier, and returns a rich executive result.
 */
export function solveBusinessDecision(rawModel, options = {}) {
  const startedAt = performance.now();
  const validation = validateDecisionModel(rawModel);
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }

  const { model } = validation;
  const compiled = compileModelToAlgebraic(model);
  const timeoutMs = Math.min(2000, Math.max(200, Number(options.timeoutMs ?? 1500)));

  let rawResult;
  let verification;
  let primalRats = null;
  let optimalObjRat = null;
  let secondaryObjRat = null;
  let dualMultipliers = null;

  if (model.mode === 'continuous') {
    const minimize = model.goal === 'minimize';
    rawResult = optimizeRationalLP(
      compiled.varIds,
      compiled.rawConstraints,
      compiled.primaryObjectiveExpr,
      { minimize, timeoutMs, maxPivots: 4000 }
    );
    verification = verifyLpOptimalityCertificate(
      compiled.varIds,
      compiled.rawConstraints,
      compiled.primaryObjectiveExpr,
      { minimize },
      rawResult
    );
    if (rawResult.status === 'OPTIMAL' && rawResult.primalRationals) {
      primalRats = new Map();
      for (const id of compiled.varIds) {
        primalRats.set(id, parseExactRatStr(rawResult.primalRationals[id]));
      }
      optimalObjRat = parseExactRatStr(rawResult.optimalValueRat).div(new Rat(BigInt(compiled.primaryScale), 1n));
      dualMultipliers = rawResult.dualMultipliers || null;
    }
  } else if (model.mode === 'integer') {
    const minimize = model.goal === 'minimize';
    rawResult = optimizeLinearSystem(
      compiled.varIds,
      compiled.rawConstraints,
      compiled.primaryObjectiveExpr,
      { minimize, domain: compiled.domain, timeoutMs }
    );
    if (rawResult.status === 'OPTIMAL') {
      verification = verifyIlpOptimalityCertificate(
        compiled.varIds,
        compiled.rawConstraints,
        compiled.primaryObjectiveExpr,
        { minimize, domain: compiled.domain },
        rawResult
      );
      primalRats = new Map();
      for (const id of compiled.varIds) {
        primalRats.set(id, new Rat(BigInt(rawResult.assignment[id]), 1n));
      }
      const scale = BigInt(compiled.primaryScale);
      optimalObjRat = new Rat(BigInt(rawResult.exactOptimalValue), scale);
    } else if (rawResult.status === 'INFEASIBLE' && rawResult.liaUnsatProof) {
      verification = verifyLiaUnsatProof(
        compiled.varIds,
        compiled.rawConstraints,
        compiled.domain,
        rawResult.liaUnsatProof
      );
    } else {
      verification = { valid: false, reason: rawResult.reason || 'No certificate generated' };
    }
  } else {
    // Lexicographic two-priority ILP (E82)
    const objectives = [
      { expr: compiled.primaryObjectiveExpr, minimize: model.goal === 'minimize' },
      { expr: compiled.secondaryObjectiveExpr, minimize: model.secondaryGoal === 'minimize' }
    ];
    rawResult = optimizeLexicographicLinearSystem(
      compiled.varIds,
      compiled.rawConstraints,
      objectives,
      { domain: compiled.domain, timeoutMs }
    );
    if (rawResult.status === 'OPTIMAL') {
      verification = verifyLexIlpCertificate(
        compiled.varIds,
        compiled.rawConstraints,
        objectives,
        { domain: compiled.domain },
        rawResult
      );
      primalRats = new Map();
      for (const id of compiled.varIds) {
        primalRats.set(id, new Rat(BigInt(rawResult.assignment[id]), 1n));
      }
      optimalObjRat = new Rat(BigInt(rawResult.exactOptimalValues[0]), BigInt(compiled.primaryScale));
      secondaryObjRat = new Rat(BigInt(rawResult.exactOptimalValues[1]), BigInt(compiled.secondaryScale));
    } else if (rawResult.status === 'INFEASIBLE' && rawResult.liaUnsatProof) {
      verification = verifyLiaUnsatProof(
        compiled.varIds,
        compiled.rawConstraints,
        compiled.domain,
        rawResult.liaUnsatProof
      );
    } else {
      verification = { valid: false, reason: rawResult.reason || 'No certificate generated' };
    }
  }

  const status = rawResult.status || 'UNKNOWN';
  const decisions = primalRats ? buildDecisionRows(model, primalRats, optimalObjRat) : [];
  const constraints = primalRats
    ? buildConstraintAnalysis(model, primalRats, dualMultipliers, compiled.rowMetadata, compiled.primaryScale)
    : [];

  const optDisp = optimalObjRat ? ratToDisplay(optimalObjRat, 2) : null;
  const secDisp = secondaryObjRat ? ratToDisplay(secondaryObjRat, 2) : null;

  // Plain-language executive recommendation
  let executiveSummary = '';
  if (status === 'OPTIMAL') {
    const active = decisions.filter((d) => d.quantity > 0);
    const planText = active.length > 0
      ? active
          .map((d) => {
            const nameLower = d.name.toLowerCase();
            const unitLower = (d.unit || '').toLowerCase();
            const alreadyHasUnit = unitLower && nameLower.endsWith(unitLower);
            return alreadyHasUnit ? `${d.quantity} ${d.name}` : `${d.quantity} ${d.unit} of ${d.name}`;
          })
          .join(', ')
      : 'zero allocation across all variables';
    const bindings = constraints.filter((c) => c.status === 'Binding');
    const bottleneckText = bindings.length > 0
      ? ` Key binding limit${bindings.length > 1 ? 's' : ''}: ${bindings.map((b) => b.name).join(', ')}.`
      : ' All resource limits have remaining slack.';
    const secText = secDisp
      ? ` Secondary objective (${model.secondaryLabel}): ${secDisp.rounded}${model.secondaryUnit ? ' ' + model.secondaryUnit : ''}.`
      : '';
    const objPhrase = model.objectiveLabel.toLowerCase().startsWith('modeled ')
      ? model.objectiveLabel.toLowerCase()
      : `modeled ${model.objectiveLabel.toLowerCase()}`;
    const prefix = model.isSampleData ? 'Sample plan (illustrative figures): ' : 'Recommended operating plan: ';
    executiveSummary = `${prefix}${planText}, yielding a ${objPhrase} of ${formatMoney(optDisp.rounded, model.currency)} under your stated assumptions.${secText}${bottleneckText}`;
  } else if (status === 'INFEASIBLE') {
    executiveSummary = 'No plan can satisfy all constraints simultaneously. Review the conflicting requirements in Verify Evidence and relax at least one competing limit.';
  } else if (status === 'UNBOUNDED') {
    executiveSummary = 'The modeled objective improves without bound because at least one variable has no effective capacity cap. Add a resource limit or maximum quantity to produce a realistic operating plan.';
  } else {
    executiveSummary = rawResult.reason || 'The solver reached its time limit before proving optimality. Try narrowing variable bounds.';
  }

  const modelingDisclaimer = model.isSampleData
    ? 'Calculated from illustrative sample data. Mathematical optimality holds strictly for these inputs; replace with your own operational figures before making business decisions.'
    : 'Mathematical optimality is proved strictly for your entered assumptions and resource limits. Real-world financial performance depends on actual market demand, pricing, and operating execution — model results do not guarantee business profits.';

  const proofExplanation = buildPlainLanguageProof({
    model,
    compiled,
    status,
    rawCert: rawResult,
    verification,
    constraintAnalysis: constraints
  });

  // Portable JSON-serializable certificate bundle for independent re-verification & audit download
  const certificateBundle = {
    schema: 'traceproof.decision.certificate.v1',
    mode: model.mode,
    goal: model.goal,
    secondaryGoal: model.mode === 'lexicographic' ? model.secondaryGoal : undefined,
    algebraic: {
      variables: compiled.varIds,
      constraints: compiled.rawConstraints,
      primaryObjective: compiled.primaryObjectiveExpr,
      primaryScale: compiled.primaryScale,
      secondaryObjective: model.mode === 'lexicographic' ? compiled.secondaryObjectiveExpr : undefined,
      secondaryScale: model.mode === 'lexicographic' ? compiled.secondaryScale : undefined,
      domain: model.mode === 'continuous' ? undefined : compiled.domain
    },
    certificate: serializeProofTree(rawResult)
  };

  return {
    ok: true,
    status,
    verified: Boolean(verification?.valid),
    verification,
    modelSummary: {
      title: model.title,
      mode: model.mode,
      goal: model.goal,
      currency: model.currency,
      objectiveLabel: model.objectiveLabel,
      secondaryGoal: model.mode === 'lexicographic' ? model.secondaryGoal : null,
      secondaryLabel: model.mode === 'lexicographic' ? model.secondaryLabel : null,
      secondaryUnit: model.mode === 'lexicographic' ? model.secondaryUnit : null,
      isSampleData: model.isSampleData,
      dataOrigin: model.dataOrigin,
      variableCount: model.variables.length,
      constraintCount: model.constraints.length
    },
    optimalValue: optDisp ? optDisp.rounded : null,
    optimalValueExact: optDisp ? optDisp.exact : null,
    secondaryOptimalValue: secDisp ? secDisp.rounded : null,
    secondaryOptimalValueExact: secDisp ? secDisp.exact : null,
    executiveSummary,
    modelingDisclaimer,
    decisions,
    constraints,
    proof: proofExplanation,
    certificateBundle,
    latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
  };
}

/**
 * Stateless zero-trust re-verification of a portable `certificateBundle` sent by a client
 * or third-party auditor. Does NOT trust any prior `verified` flag.
 */
export function verifyDecisionCertificate(bundle) {
  const startedAt = performance.now();
  if (!bundle || typeof bundle !== 'object' || !bundle.algebraic || !bundle.certificate) {
    return { valid: false, reason: 'Invalid certificate bundle structure.', latencyMs: 0 };
  }

  const { mode, goal, secondaryGoal, algebraic } = bundle;
  const vars = Array.isArray(algebraic.variables) ? algebraic.variables : [];
  const constraints = Array.isArray(algebraic.constraints) ? algebraic.constraints : [];
  const cert = deserializeProofTree(bundle.certificate);

  let result;
  if (mode === 'continuous') {
    result = verifyLpOptimalityCertificate(
      vars,
      constraints,
      String(algebraic.primaryObjective || ''),
      { minimize: goal === 'minimize' },
      cert
    );
  } else if (mode === 'integer') {
    const domain = Array.isArray(algebraic.domain) ? algebraic.domain : [-100, 100];
    if (cert?.status === 'INFEASIBLE') {
      result = verifyLiaUnsatProof(vars, constraints, domain, cert.liaUnsatProof);
    } else {
      result = verifyIlpOptimalityCertificate(
        vars,
        constraints,
        String(algebraic.primaryObjective || ''),
        { minimize: goal === 'minimize', domain },
        cert
      );
    }
  } else if (mode === 'lexicographic') {
    const domain = Array.isArray(algebraic.domain) ? algebraic.domain : [-100, 100];
    const objectives = [
      { expr: String(algebraic.primaryObjective || ''), minimize: goal === 'minimize' },
      { expr: String(algebraic.secondaryObjective || ''), minimize: secondaryGoal !== 'maximize' }
    ];
    if (cert?.status === 'INFEASIBLE') {
      result = verifyLiaUnsatProof(vars, constraints, domain, cert.liaUnsatProof);
    } else {
      result = verifyLexIlpCertificate(vars, constraints, objectives, { domain }, cert);
    }
  } else {
    return { valid: false, reason: `Unsupported certificate mode: ${String(mode)}`, latencyMs: 0 };
  }

  return {
    ...result,
    checkedAt: new Date().toISOString(),
    latencyMs: Math.round((performance.now() - startedAt) * 10) / 10
  };
}
