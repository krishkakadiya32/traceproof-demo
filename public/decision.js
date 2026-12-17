import { openReport } from './reports.js';
import { describe } from './custom-report.js';

const $ = (s) => document.querySelector(s);
const all = (s) => [...document.querySelectorAll(s)];
const plans = [];
let key = '',
  used = 0,
  active = 0,
  busy = false;
const field = (label, attrs) => `<label>${label}<input required ${attrs}></label>`;
const decimal = 'type="number" min="0" max="99999" step=".01"';
const nameField = 'title="Start with a letter or number and use a short English label"';
const price = (label) => field(label, decimal + ' placeholder="0.00"');
function item() {
  const el = document.createElement('div');
  el.className = 'part';
  el.innerHTML = `<div class="row name">${field('Product or service', nameField + ' maxlength="22" placeholder="Item name"')}<button class="remove" type="button">Remove</button></div>
    <div class="row four">${price('Selling price')}${price('Unit cost')}${field('Min units', 'type="number" min="0" max="500" step="1" value="0"')}${field('Max units', 'type="number" min="1" max="500" step="1" placeholder="1–500"')}</div>`;
  $('#items').append(el);
  el.querySelector('button').onclick = () => {
    const index = all('#items .part').indexOf(el);
    for (const usage of all('.usage')) usage.children[index].remove();
    el.remove();
    sync();
  };
  el.querySelector('input').oninput = sync;
  sync();
  return el;
}
function resource() {
  const el = document.createElement('div');
  el.className = 'part';
  el.innerHTML = `<div class="row name">${field('Resource', nameField + ' maxlength="18" placeholder="Assembly"')}<button type="button" class="remove">Remove</button></div>
    <div class="row two">${field('Unit', nameField + ' maxlength="8" placeholder="Hours"')}${field('Total capacity', 'type="number" min="0" max="99999999" step=".01" placeholder="0"')}</div>
    <div class="hint">Usage per unit</div><div class="row usage"></div>`;
  el.querySelector('button').onclick = () => {
    el.remove();
    sync();
  };
  $('#resources').append(el);
  sync();
  return el;
}
function sync() {
  const items = all('#items .part');
  $('#add-item').disabled = items.length >= 4;
  $('#add-resource').disabled = all('#resources .part').length >= 3;
  items.forEach((el, i) => {
    el.querySelector('button').hidden = items.length === 1;
    el.querySelector('button').setAttribute('aria-label', 'Remove item ' + (i + 1));
    el.querySelector('input').placeholder = 'Item ' + (i + 1);
    for (const group of all('.usage')) {
      if (!group.children[i]) group.insertAdjacentHTML('beforeend', price('<span></span>'));
      group.children[i].querySelector('span').textContent =
        el.querySelector('input').value || 'Item ' + (i + 1);
    }
  });
  $('.ccy').textContent = $('#currency').value;
  $('#explain').textContent =
    $('#goal').value === 'profit'
      ? 'Maximize selling price less variable cost across all units. Fixed costs are excluded.'
      : 'Minimize variable cost for a required output. Enter a positive minimum. Selling prices do not affect this goal.';
}
function input() {
  const decimalText = (s) => s.replace(/^0+(?=\d)/, '').replace(/^\./, '0.');
  const read = (el) =>
    [...el.querySelectorAll('input')].map((e) =>
      e.type === 'number' ? decimalText(e.value) : e.value.trim()
    );
  const items = all('#items .part').map((el) => {
    const [name, price, cost, min, max] = read(el);
    return { name, price, cost, min: +min, max: +max };
  });
  const resources = all('#resources .part').map((el) => {
    const [name, unit, limit, ...use] = read(el);
    return { name, unit, limit, use };
  });
  return {
    goal: $('#goal').value,
    currency: $('#currency').value,
    minimum: +$('#minimum').value,
    budget: decimalText($('#budget').value) || null,
    items,
    resources,
  };
}
function restore(data) {
  $('#goal').value = data.goal;
  $('#currency').value = data.currency;
  $('#budget').value = data.budget ?? '';
  $('#minimum').value = data.minimum;
  $('#items').replaceChildren();
  $('#resources').replaceChildren();
  function set(el, values) {
    el.querySelectorAll('input').forEach((e, i) => (e.value = values[i]));
  }
  for (const v of data.items) set(item(), [v.name, v.price, v.cost, v.min, v.max]);
  for (const row of data.resources) set(resource(), [row.name, row.unit, row.limit, ...row.use]);
  sync();
}
function renderBalance() {
  if (key) {
    const note = $('#access-note');
    const message = used >= 5
      ? 'All five calculations used. You can still reopen a saved plan or recheck its proof.'
      : 'Trial unlocked. Keep your invitation to resume on another device.';
    if (note.textContent !== message) note.textContent = message;
  }
  $('#balance').textContent = key ? `${5 - used} of 5 remaining` : 'Five calculations';
  $('#segments').replaceChildren(
    ...Array.from({ length: 5 }, (_, i) => {
      const line = document.createElement('i');
      if (key && i < 5 - used) line.className = 'lit';
      return line;
    })
  );
  $('#terms').textContent = key
    ? 'Lifetime allowance · Proof checks are free'
    : 'One allowance per invited customer. No daily reset.';
  $('#unlock').hidden = Boolean(key);
  $('#reopen').hidden = !key;
  $('#import').disabled = busy;
  $('#refresh').hidden = !key;
  $('#finished').hidden = used < 5;
  $('#next-options').hidden = used < 5;
  $('#run-area').hidden = used >= 5;
  $('#solve').disabled = !key || busy || used >= 5;
  $('#editor').disabled = busy || used >= 5;
  $('#clear').disabled = busy;
  $('#refresh').disabled = busy;
  if ($('#reuse')) $('#reuse').hidden = busy || used >= 5;
  $('#solve').textContent = busy
    ? 'Solving and checking…'
    : plans.length
      ? 'Calculate scenario →'
      : 'Calculate decision →';
}

async function request(task, body, token = key) {
  const response = await fetch('/trial/' + task, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'Request unavailable.');
  if (token === key) {
    used = Math.max(used, data.used);
    renderBalance();
  }
  return data;
}
async function unlock(token) {
  $('#unlock button').disabled = true;
  try {
    const data = await request('status', {}, token);
    key = token;
    used = Math.max(used, data.used);
    $('#invite').value = '';
    renderBalance();
  } catch (err) {
    $('#access-note').textContent = err.message;
  } finally {
    $('#unlock button').disabled = false;
  }
}
$('#unlock').onsubmit = (e) => {
  e.preventDefault();
  unlock($('#invite').value.trim());
};
$('#refresh').onclick = () => unlock(key);
$('#clear').onclick = () => {
  if (
    confirm('Clear all figures, reports and the invitation from this tab? Your allowance will stay the same.')
  ) {
    key = '';
    plans.length = 0;
    $('#model').reset();
    location.reload();
  }
};
const check = async (entry) => {
  const result = await request('check', entry.evidence);
  if (!result.valid) throw Error('Proof did not pass. Do not use this result.');
};

function show(compareId) {
  const box = $('#results');
  if (!plans.length) {
    box.innerHTML = `<div class="kicker">Decision review</div><div class="ribbon"></div><h2>Your plan will appear here.</h2>
      <p>Enter up to four items and three resources. After a successful calculation, compare another scenario or download a verified report.</p>
      <a href="/demo#us/plan" target="_blank" rel="noopener">View a worked example ↗</a>`;
    return;
  }
  const entry = plans[active];
  const prior = plans.filter(
    (p) =>
      p !== entry &&
      p.evidence.input.goal === entry.evidence.input.goal &&
      p.evidence.input.currency === entry.evidence.input.currency
  );
  const first = prior.find((p) => p.id === compareId) || prior[0] || plans[0];
  const r = describe(entry, first);
  box.innerHTML = `<div class="kicker">Decision review &nbsp; / &nbsp; ${r.info.currency}</div>
    <label>Saved in this tab<select id="pick">${plans.map(({ id }, i) => `<option value="${i}">Plan ${id}${i === 0 ? ' · Starting plan' : ''}</option>`).join('')}</select></label>
    <div class="metric">${r.money(r.amount)}</div><div>${r.info.metric}</div>
    <div class="verified">✓ &nbsp; Mathematical proof verified</div>
    <div class="allocations"></div>
    <div id="difference"></div>
    <div class="limits"></div>
    <p id="insight"></p>
    <button class="orange" id="export">Preview report &amp; exports ↗</button>
    <div class="tools"><button id="recheck">Recheck proof</button><button id="reuse">Edit this plan</button></div>
    <div id="checked" role="status"></div>
    <p>Proof covers these inputs. Check real demand, rates and capacity before acting.</p>`;
  $('#pick').value = String(active);
  $('#pick').onchange = (e) => {
    active = Number(e.target.value);
    show();
  };
  for (const i of r.items) {
    const row = document.createElement('div');
    row.innerHTML = '<div class="stat"><span></span><b></b></div><div class="track"><i></i></div>';
    row.querySelector('span').textContent = i.name;
    row.querySelector('b').textContent = i.quantity + ' / ' + i.max;
    row.querySelector('i').style.width = (100 * i.quantity) / i.max + '%';
    $('.allocations').append(row);
  }
  if (prior.length) {
    const label = document.createElement('label');
    label.textContent = 'Compare with';
    const list = document.createElement('select');
    list.id = 'compare-with';
    prior.forEach((p) =>
      list.add(new Option('Plan ' + p.id + ' · ' + r.money(describe(p, p).amount), String(p.id)))
    );
    list.value = String(first.id);
    list.onchange = () => {
      show(Number(list.value));
      $('#compare-with').focus({ preventScroll: true });
    };
    label.append(list);
    $('#difference').append(label, document.createTextNode(r.comparison));
  } else if (plans.length > 1) $('#difference').textContent = r.comparison;
  for (const c of r.rules) {
    const row = document.createElement('div');
    row.className = 'stat';
    const title = document.createElement('span');
    title.textContent = c.name;
    const val = document.createElement('b');
    val.textContent = c.used + ' / ' + c.limit + ' ' + c.unit + (c.minimum ? ' min' : '');
    row.append(title, val);
    $('.limits').append(row);
  }
  $('#insight').textContent = r.next;
  $('#recheck').onclick = async (e) => {
    const zone = $('#checked'),
      b = e.target;
    b.disabled = true;
    zone.textContent = 'Checking the original decision…';
    try {
      await check(entry);
      zone.textContent = 'Proof verified again. No calculation used.';
    } catch (err) {
      zone.textContent = err.message;
    } finally {
      b.disabled = false;
    }
  };
  $('#export').onclick = () =>
    openReport({
      custom: r,
      evidence: entry.evidence,
      recheck: async () => {
        await check(entry);
        if (r.comparable) await check(first);
      },
    });
  $('#reuse').hidden = used >= 5;
  $('#reuse').onclick = () => {
    restore(entry.evidence.input);
    $('#goal').focus();
    $('#message').textContent = 'Edit the figures, then calculate a new scenario.';
  };
}
$('#import').onchange = async (e) => {
  const chosen = e.target.files[0];
  if (!chosen || busy || !key) return;
  const message = $('#import-status');
  busy = true;
  renderBalance();
  try {
    if (chosen.size > 200000) throw Error();
    const evidence = JSON.parse(await chosen.text());
    const entry = { id: evidence.id, evidence, date: new Date(evidence.issued) };
    await check(entry);
    let index = plans.findIndex((plan) => plan.id === entry.id);
    if (index < 0) {
      plans.push(entry);
      index = plans.length - 1;
    }
    active = index;
    show();
    message.textContent = 'Original plan verified. No calculation used.';
    $('#results').scrollIntoView({ block: 'nearest' });
  } catch {
    message.textContent =
      'Could not verify this file. Choose an unmodified replay bundle for the same invitation.';
  } finally {
    busy = false;
    renderBalance();
    e.target.value = '';
  }
};
$('#model').onsubmit = async (e) => {
  e.preventDefault();
  if (busy || !key || used >= 5) return;
  const data = input();
  busy = true;
  renderBalance();
  $('#message').textContent = 'Checking your limits and calculating the best mix…';
  try {
    const { file, signature, issued, used: id } = await request('solve', { input: data, expected: used });
    plans.push({ id, evidence: { input: data, file, signature, issued, id }, date: new Date(issued) });
    active = plans.length - 1;
    show();
    $('#message').textContent = 'Plan ' + id + ' verified. Changing the inputs leaves saved plans intact.';
    $('#results').focus({ preventScroll: true });
    $('#results').scrollIntoView({ block: 'nearest' });
  } catch (err) {
    $('#message').textContent = err.message;
    try {
      await request('status', {});
    } catch {}
  } finally {
    busy = false;
    renderBalance();
  }
};
$('#add-item').onclick = () => item().querySelector('input').focus();
$('#add-resource').onclick = () => resource().querySelector('input').focus();
$('#goal').onchange = $('#currency').onchange = sync;
item();
item();
show();
renderBalance();
async function init() {
  try {
    const response = await fetch('/availability');
    if ((await response.json()).trial) {
      $('#unlock button').disabled = false;
      $('#access-note').textContent = 'Need an invitation?';
      return;
    }
  } catch {}
  $('#unlock').hidden = true;
  $('#access-note').textContent =
    'Trial calculations are unavailable here. Explore the editor or try the free guided examples.';
}
addEventListener('pagehide', () => {
  key = '';
  plans.length = 0;
  $('#model').reset();
  $('#unlock').reset();
  $('#results').replaceChildren();
});
addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
init();
