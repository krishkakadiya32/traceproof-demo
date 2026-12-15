import { settings, calculate } from './markets.js';

// The replay service checks its own cached copy. Bind that copy to the exact
// decision bytes in this tab before trusting anything for a download.
async function verifiedPlan(market, limit, plan, api, signal) {
  const { file, receipt } = structuredClone(plan);
  const bytes = new TextEncoder().encode(JSON.stringify(file));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const localReceipt = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  if (localReceipt !== receipt) throw Error('Decision receipt mismatch.');
  const checked = await api('replay', { market, limit, receipt, variant: 'original' }, signal);
  if (checked.valid !== true || checked.referenceChecked !== true || file.summary.status !== 'OPTIMAL')
    throw Error('Unverified decision.');
  const { model, summary } = file;
  const items = model.variables.map((v) => {
    const quantity = Number(summary.items.find((item) => item.id === v.id).quantity);
    return { ...v, quantity, impact: quantity * v.coeff };
  });
  const rules = model.constraints.map((rule) => {
    const result = summary.resources.find((r) => r.id === rule.id);
    return {
      ...rule,
      used: Number(result.used),
      slack: Number(result.slack),
      minimum: rule.operator === '>=',
    };
  });
  const amount = items.reduce((a, i) => a + i.impact, 0);
  const hours = market === 'uk' ? Number(summary.secondaryValue) : null;
  if (rules[0].limit !== limit || amount !== plan.amount || hours !== plan.hours)
    throw Error('Displayed plan differs from certificate.');
  return { file, receipt, items, rules, amount, hours, limit };
}

function recommendation({ us, rules, delta, money, limit, info, hours }) {
  const [first, second] = rules;
  if (!us)
    return `Reserve ${hours} handling hours for ${first.used} cases. ${second.slack ? `The schedule leaves ${second.slack} ${second.slack === 1 ? 'hour' : 'hours'} for other work.` : 'The handling schedule is full.'} Confirm the dispatch requirement before booking capacity.`;
  if (first.slack > 0 && second.slack === 0)
    return `Schedule only the ${first.used} cutting hours needed. Finishing is at capacity. Compare the cost of extra time with the ${money(delta)} increase over the starting plan.`;
  if (limit > info.base && delta > 0)
    return `Compare the extra staffing cost with the ${money(delta)} increase in weekly contribution before adding hours. ${second.slack === 0 ? 'Finishing is already at capacity.' : 'Check that finishing time is available.'}`;
  if (limit < info.base)
    return `Confirm the revised order mix with sales. Restoring the starting schedule would add ${money(-delta)} in weekly contribution before any costs for extra time.`;
  return `Reserve ${first.used} cutting hours and ${second.used} finishing hours. Check demand and the cost of extra shifts before increasing capacity.`;
}

export async function snapshot(options, signal, api = calculate) {
  const { market, pilot } = options;
  const info = settings[market],
    us = market === 'us';
  const limit = pilot ? info.base : options.limit;
  const selected = pilot || !options.current ? await api('plan', { market, limit }, signal) : options.current;
  const result = await verifiedPlan(market, limit, selected, api, signal);
  let start = result;
  if (limit !== info.base) {
    const original = options.base || (await api('plan', { market, limit: info.base }, signal));
    start = await verifiedPlan(market, info.base, original, api, signal);
  }
  const date = new Date();
  const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
  const formatter = new Intl.NumberFormat(info.locale, { style: 'currency', currency: info.currency });
  const money = (n) => formatter.format(n);
  const { items, rules, amount, hours } = result;
  const delta = amount - start.amount;
  const mix = items
    .filter((i) => i.quantity > 0)
    .map(
      (i) =>
        i.quantity +
        ' ' +
        (i.quantity === 1
          ? i.name.replace(/shelves$/, 'shelf').replace(/crates$/, 'crate')
          : i.name
        ).toLowerCase()
    )
    .join(' and ');
  const summary = us
    ? `Make ${mix}. This mix gives the highest weekly contribution within ${limit} cutting hours and ${rules[1].limit} finishing hours.`
    : `Use ${mix} to dispatch ${rules[0].used} cases. This mix has the lowest weekly cost and uses the fewest handling hours at that cost.`;
  const limitations = us
    ? 'Contribution is sales less variable costs. Fixed costs, the cost of extra shifts and changes in demand are excluded.'
    : 'Costs cover packing only. Freight, transit times, different crate sizes and changes in demand are excluded.';
  const next = recommendation({ us, info, rules, delta, money, limit, hours });
  const progress = pilot?.tasks.filter((t) => t.done).length;
  return {
    ...result,
    info,
    us,
    start,
    delta,
    money,
    summary,
    limitations,
    next,
    pilot,
    progress,
    date,
    stamp,
    dated: date.toLocaleDateString(info.locale, { day: 'numeric', month: 'long', year: 'numeric' }),
    name: `TRACEPROOF-${market.toUpperCase()}-${limit}-${stamp}`,
    selection: `${limit} ${info.unit}`,
    title: pilot ? 'Private pilot brief' : 'Decision report',
    verification: us
      ? 'No allowed mix yields a higher contribution.'
      : 'No allowed mix costs less or takes less time at the same cost.',
  };
}
