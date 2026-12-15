import { error } from './request.mjs';

export function requireFields(obj, fields) {
  if (
    !obj ||
    typeof obj !== 'object' ||
    Array.isArray(obj) ||
    Object.keys(obj).length !== fields.length ||
    fields.some((k) => !Object.hasOwn(obj, k))
  )
    throw error(400, 'Check the required fields.');
}
function ensure(ok, message) {
  if (!ok) throw error(400, message);
}
function whole(n, max = 500) {
  ensure(Number.isSafeInteger(n) && n >= 0 && n <= max, `Use whole quantities from 0 to ${max}.`);
  return n;
}
// Decimal text on the wire prevents binary rounding of prices before validation.
function hundredths(value, max = 99999) {
  ensure(
    typeof value === 'string' && /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value) && Number(value) <= max,
    `Use amounts from 0 to ${max} with up to two decimal places.`
  );
  const [units, frac = ''] = value.split('.');
  return Number(units) * 100 + Number(frac.padEnd(2, '0'));
}
function label(s, max) {
  ensure(
    typeof s === 'string' &&
      s.length <= max &&
      s === s.trim() &&
      /^[A-Za-z0-9][A-Za-z0-9 &'()./+%-]*$/.test(s),
    `Use a short name starting with a letter or number, up to ${max} characters.`
  );
  return s;
}
export function customModel(input) {
  requireFields(input, ['goal', 'currency', 'items', 'resources', 'minimum', 'budget']);
  const { goal, currency, items, resources, minimum, budget } = input;
  ensure(
    ['USD', 'GBP'].includes(currency) && ['profit', 'cost'].includes(goal),
    'Select USD or GBP and a goal.'
  );
  ensure(
    Array.isArray(items) && items.length >= 1 && items.length <= 4,
    'Use one to four products or services.'
  );
  ensure(Array.isArray(resources) && resources.length <= 3, 'Use up to three resources.');
  const variables = items.map((v, i) => {
    requireFields(v, ['name', 'price', 'cost', 'min', 'max']);
    const price = hundredths(v.price),
      cost = hundredths(v.cost);
    ensure(whole(v.min) <= whole(v.max) && v.max > 0, 'Each maximum must be positive and cover the minimum.');
    return {
      id: 'x' + (i + 1),
      name: label(v.name, 22),
      unit: 'units',
      min: v.min,
      max: v.max,
      coeff: (goal === 'profit' ? price - cost : cost) / 100,
    };
  });
  const distinct = (rows) => new Set(rows.map((r) => r.name.toLowerCase())).size === rows.length;
  ensure(distinct(variables), 'Give each product or service a distinct name.');
  whole(minimum, 2000);
  ensure(
    goal !== 'cost' || minimum > 0 || items.some((i) => i.min > 0),
    'For minimum cost, set a positive order requirement or item minimum.'
  );
  const constraints = [];
  function add(name, unit, limit, values, operator = '<=') {
    constraints.push({
      id: 'c' + (constraints.length + 1),
      name,
      unit,
      operator,
      limit,
      coeffs: Object.fromEntries(variables.map((v, i) => [v.id, values[i]])),
    });
  }
  add(
    'Minimum output',
    'units',
    minimum,
    items.map(() => 1),
    '>='
  );
  if (budget !== null)
    add(
      'Budget',
      currency,
      hundredths(budget, 99999999) / 100,
      items.map((i) => hundredths(i.cost) / 100)
    );
  for (const row of resources) {
    requireFields(row, ['name', 'unit', 'limit', 'use']);
    ensure(Array.isArray(row.use) && row.use.length === items.length, 'Enter usage for each item.');
    const usage = row.use.map((v) => hundredths(v) / 100);
    ensure(
      usage.some((n) => n > 0),
      'At least one item must use each resource.'
    );
    add(label(row.name, 18), label(row.unit, 8), hundredths(row.limit, 99999999) / 100, usage);
  }
  ensure(distinct(constraints), 'Use distinct resource names. Budget and minimum output are reserved.');
  return {
    id: 'custom',
    title: 'Custom business decision',
    mode: 'integer',
    isSampleData: false,
    dataOrigin: 'user',
    goal: goal === 'profit' ? 'maximize' : 'minimize',
    currency: currency === 'USD' ? '$' : '£',
    objectiveLabel: goal === 'profit' ? 'Profit before fixed costs' : 'Total variable cost',
    variables,
    constraints,
  };
}
