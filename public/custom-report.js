function number(s) {
  const [n, d = 1] = s.split('/').map(Number);
  return n / d;
}
export function describe(entry, first) {
  const { file, input } = entry.evidence;
  const { model, summary: proof } = file;
  const { currency, goal } = input,
    us = currency === 'USD',
    profit = goal === 'profit';
  const info = {
    currency,
    locale: us ? 'en-US' : 'en-GB',
    metric: model.objectiveLabel,
    name: us ? 'US planning' : 'UK planning',
  };
  const format = new Intl.NumberFormat(info.locale, { style: 'currency', currency });
  const money = (n) => format.format(n);
  const items = model.variables.map((v, i) => ({
    ...v,
    price: Number(input.items[i].price),
    cost: Number(input.items[i].cost),
    quantity: number(proof.items[i].quantity),
    impact: number(proof.items[i].impact),
  }));
  const rules = model.constraints.map((c, i) => ({
    ...c,
    used: number(proof.resources[i].used),
    slack: number(proof.resources[i].slack),
    minimum: c.operator === '>=',
  }));
  const amount = number(proof.value);
  const baseline = first.evidence;
  const comparable =
    entry.id !== first.id && baseline.input.currency === currency && baseline.input.goal === goal;
  const start = comparable ? number(baseline.file.summary.value) : null;
  const delta = comparable ? Math.round((amount - start) * 100) / 100 : null;
  const comparison =
    entry.id === first.id
      ? 'This is the first plan in this tab.'
      : comparable
        ? `Plan ${first.id} was ${money(start)}. The change in ${profit ? 'profit' : 'cost'} is ${delta > 0 ? '+' : ''}${money(delta)}. Review differences in the inputs.`
        : 'Switch to the same currency and goal to compare plans.';
  const units = items.reduce((a, v) => a + v.quantity, 0);
  const summary = units
    ? `Allocate ${units} whole ${units === 1 ? 'unit' : 'units'} for this period. No allowed mix has ${profit ? 'higher profit before fixed costs' : 'lower variable cost'} under these rules.`
    : 'The best plan has zero output. No allowed mix produces higher profit under these rules.';
  const tight = rules.filter((c) => !c.minimum && !c.slack);
  const next = !units
    ? 'Check your unit margins and available capacity before scheduling work.'
    : tight.length
      ? `Review ${tight[0].name} before taking more orders. This plan uses the full allowance. Test a revised limit before buying additional capacity.`
      : profit
        ? 'Confirm demand for the recommended quantities and deduct fixed costs before committing to production.'
        : 'Confirm that each item or service can meet the same order requirement. Check any delivery or setup costs separately.';
  const limitations =
    'Whole units in one period with constant rates. Fixed costs, changing demand and any rules not entered are excluded. The proof cannot confirm the accuracy of your inputs.';
  const date = entry.date;
  return {
    custom: true,
    input,
    info,
    file,
    profit,
    us,
    items,
    rules,
    amount,
    money,
    comparable,
    start,
    delta,
    comparison,
    summary,
    next,
    limitations,
    date,
    dated: date.toLocaleDateString(info.locale, { day: 'numeric', month: 'long', year: 'numeric' }),
    selection: 'Plan ' + entry.id,
    title: 'Decision report',
    name: `TRACEPROOF-${currency}-plan-${entry.id}-${date.toISOString().slice(0, 10)}`,
  };
}
export async function checkedReport(options) {
  await options.recheck();
  const bytes = new TextEncoder().encode(JSON.stringify(options.custom.file));
  const raw = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const receipt = Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('');
  return { ...options.custom, receipt };
}
