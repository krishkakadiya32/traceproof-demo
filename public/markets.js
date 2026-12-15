export const settings = {
  us: {
    region: 'USA',
    name: 'US manufacturing',
    locale: 'en-US',
    currency: 'USD',
    base: 60,
    from: 48,
    to: 72,
    presets: [60, 64, 68],
    unit: 'cutting hours',
    title: 'Cutting hours',
    first: 'Small shelves',
    second: 'Large shelves',
    metric: 'Weekly contribution',
    label: 'Workshop line',
    verb: 'Make',
  },
  uk: {
    region: 'UK',
    name: 'UK distribution',
    locale: 'en-GB',
    currency: 'GBP',
    base: 35,
    from: 30,
    to: 48,
    presets: [35, 36, 40],
    unit: 'cases',
    title: 'Cases to dispatch',
    first: 'Standard crates',
    second: 'Large crates',
    metric: 'Weekly packing cost',
    label: 'Dispatch line',
    verb: 'Pack',
  },
};

export async function calculate(task, body, signal) {
  const r = await fetch('/' + task, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const data = await r.json();
  if (!r.ok || data.error) throw Error(data.error || 'Please try again.');
  return data;
}
