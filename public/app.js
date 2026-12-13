const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)];
const page = $('#page'),
  home = $('#home'),
  film = $('#theatre'),
  notes = $('#notes'),
  video = $('video');
const settings = {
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
const steps = ['plan', 'compare', 'proof'];
let market = 'us',
  mode = '',
  limit = 60,
  current,
  base,
  rev = 0,
  delay,
  request,
  art,
  loadingArt = false,
  frame = 0,
  time = 4,
  last = 0,
  pointer = 0,
  yaw = 0;
const prefs = matchMedia('(prefers-reduced-motion: reduce)');
let paused = prefs.matches;
const info = () => settings[market];
const money = (n) => n.toLocaleString(info().locale, { style: 'currency', currency: info().currency });
const heading = ['The plan', 'What if?', 'Check proof'];
const nextArrow = '<span aria-hidden="true">→</span>';
const jump = (step, label, cls = 'primary') =>
  '<a class="' + cls + '" href="#' + market + '/' + step + '">' + label + ' ' + nextArrow + '</a>';
const save = (name, s, type) => {
  const a = document.createElement('a'),
    url = URL.createObjectURL(new Blob([s], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
function showNote(title, body) {
  $('#noteTitle').textContent = title;
  $('#noteBody').innerHTML = body;
  notes.showModal();
  notes.scrollTop = 0;
}
function choose(m) {
  market = m;
  limit = info().base;
  current = base = null;
  document.documentElement.lang = info().locale;
  $('#start').firstChild.nodeValue = m === 'uk' ? 'Start UK demo ' : 'Start guided demo ';
  $('#start').href = $('#afterfilm').href = '#' + m + '/plan';
  $('#brochure').href = '/brochure-' + m.toUpperCase() + '.pdf';
  $('#caseHint').textContent = info().label + ' · ' + info().region;
  if (!home.hidden && !/^#(us|uk|pilot)/.test(location.hash)) $('.still').src = '/' + m + '.webp';
  for (const b of all('.chooser button')) b.setAttribute('aria-pressed', String(b.dataset.market === m));
}
const canMove = () => !paused && !home.hidden && !document.hidden && !film.open && !notes.open;
function loop(now) {
  if (!art || !canMove()) return;
  frame = requestAnimationFrame(loop);
  if (now - last < 32) return;
  time += Math.min(0.06, (now - last) / 1000);
  last = now;
  yaw += 0.045 * (pointer - yaw);
  art.render(
    time,
    market,
    -0.885 + 0.102 * Math.sin(time * 0.22) + yaw,
    0.49 + 0.035 * Math.sin(time * 0.32),
    17.7
  );
}
function animate() {
  cancelAnimationFrame(frame);
  $('#motion').innerHTML = paused ? '&#9654;' : '<i></i><i></i>';
  $('#motion').title = paused ? 'Play scene' : 'Pause scene';
  $('#motion').setAttribute('aria-label', $('#motion').title);
  if (!canMove()) return;
  if (!art) return bootArt();
  last = performance.now();
  frame = requestAnimationFrame(loop);
}
async function bootArt() {
  if (art || loadingArt) return;
  loadingArt = true;
  try {
    const mod = await import('./line.js');
    await document.fonts.ready;
    art = mod.studio($('#scene'));
    fit();
    $('#scene').addEventListener('webglcontextlost', fallback);
    if (canMove()) animate();
  } catch {
    fallback();
  }
}
function fallback() {
  art = null;
  paused = true;
  cancelAnimationFrame(frame);
  $('#motion').hidden = true;
  home.classList.remove('moving');
}
function fit() {
  if (!art || home.hidden) return;
  const canvas = $('#scene'),
    w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(devicePixelRatio, 1.65, 1550 / w);
  art.resize(Math.round(w * scale), Math.round(h * scale));
  art.render(time, market, -0.87, 0.5, 17.7);
  home.classList.add('moving');
}
home.addEventListener('pointermove', (e) => (pointer = 0.23 * (e.clientX / innerWidth - 0.5)));
home.addEventListener('pointerleave', () => (pointer = 0));
addEventListener('resize', fit);
document.addEventListener('visibilitychange', animate);
prefs.addEventListener('change', () => {
  paused = prefs.matches;
  animate();
});
$('#motion').onclick = () => {
  paused = !paused;
  animate();
};
for (const d of [film, notes])
  d.onclose = () => {
    if (d === film) video.pause();
    animate();
  };
function showFilm() {
  $('#afterfilm').href = '#' + market + '/plan';
  film.showModal();
  animate();
  video.currentTime = 0;
  video.play().catch(() => {});
}
$('#afterfilm').onclick = () => film.close();

async function calculate(task, body, signal) {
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
function shell() {
  const step = steps.indexOf(mode);
  return (
    '<div class="route"><div class="strip"><a class="back" href="#home">← Change case</a><div class="steps" aria-label="Guide steps">' +
    steps
      .map(
        (s, i) =>
          '<a href="#' +
          market +
          '/' +
          s +
          '" ' +
          (mode === s ? 'aria-current="step"' : '') +
          '><b>0' +
          (i + 1) +
          '</b> ' +
          heading[i] +
          '</a>'
      )
      .join('') +
    '</div><span class="sample">Illustrative data</span></div><div id="work" class="work"></div><footer><span>' +
    info().name +
    ' &nbsp; / &nbsp; ' +
    info().currency +
    '</span><button data-action="details">See inputs &amp; assumptions ↗</button></footer></div>'
  );
}
function rail(title, copy, artwork = true) {
  return (
    '<section class="rail' +
    (artwork ? ' artwork' : '') +
    '"><div class="eyebrow"><i></i>' +
    info().name +
    ' &nbsp; / &nbsp; ' +
    info().currency +
    '</div><h1>' +
    title +
    '</h1><p>' +
    copy +
    '</p>' +
    (artwork ? '<img src="/' + market + '.webp" alt="">' : '')
  );
}
function controls() {
  const a = info();
  return (
    '<div class="adjust"><label for="limit">' +
    a.title +
    '</label><output id="chosen" for="limit">' +
    limit +
    '</output><input type="range" id="limit" min="' +
    a.from +
    '" max="' +
    a.to +
    '" value="' +
    limit +
    '" aria-valuetext="' +
    limit +
    ' ' +
    a.unit +
    '"><div class="range-ends"><span>' +
    a.from +
    '</span><span>' +
    a.to +
    '</span></div><div class="presets">' +
    a.presets
      .map(
        (i, j) =>
          '<button data-limit="' +
          i +
          '" aria-pressed="' +
          (i === limit) +
          '">' +
          (j === 0 ? 'Start · ' : '') +
          i +
          (market === 'us' ? ' h' : ' cases') +
          '</button>'
      )
      .join('') +
    '</div></div>'
  );
}
function metric(r) {
  const rows = r.file.summary.items;
  return (
    '<div class="headline"><div><span>' +
    info().metric +
    '</span><strong>' +
    money(r.amount) +
    '</strong></div><span class="pass">✓ Proof checked</span></div><div class="alloc">' +
    rows.map((d) => '<div><strong>' + d.quantity + '</strong><span>' + d.name + '</span></div>').join('') +
    '</div>'
  );
}
function resources(r) {
  const data = r.file.summary.resources;
  return (
    '<div class="bars">' +
    data
      .map((d, i) => {
        const row = r.file.model.constraints[i],
          used = Number(d.used);
        const min = row.operator === '>=';
        const label = min ? 'Minimum ' + row.limit : 'Limit ' + row.limit;
        return (
          '<div class="use"><div><span>' +
          d.name +
          '</span><strong>' +
          used +
          (min ? ' · ' + label : ' / ' + row.limit) +
          (row.unit === 'hours' ? ' h' : '') +
          '</strong></div><div class="track"><div style="width:' +
          Math.min(100, (used / row.limit) * 100) +
          '%" class="' +
          (used === row.limit ? 'full' : '') +
          '"></div></div></div>'
        );
      })
      .join('') +
    '</div>'
  );
}
function plain(r) {
  const remaining = +r.file.summary.resources[1].slack;
  if (market === 'uk') {
    if (limit === 35)
      return 'Four standard and nine large crates also cost £218.75, but take 30 hours. This mix requires 25.';
    return (
      'The lowest-cost mix handles ' +
      r.file.summary.resources[0].used +
      ' cases in ' +
      r.hours +
      ' hours. A second goal selects the shortest handling time at this cost.'
    );
  }
  const used = r.file.summary.resources;
  if (+used[1].slack === 0)
    return 'All 35 finishing hours are used. More cutting time alone cannot improve this plan.';
  return (
    'This mix leaves ' +
    used[0].slack +
    ' cutting hours and ' +
    remaining +
    ' finishing ' +
    (remaining === 1 ? 'hour' : 'hours') +
    '. Contribution means sales less variable costs.'
  );
}
function comparison(r) {
  const delta = Math.round(100 * (r.amount - base.amount)) / 100;
  const extra = market === 'uk' ? ' · ' + r.hours + ' handling hours' : '';
  return (
    '<div class="comparison"><div><span>Starting plan · ' +
    info().base +
    ' ' +
    info().unit +
    '</span><b>' +
    money(base.amount) +
    '</b></div><div><span>Change from start' +
    extra +
    '</span><b>' +
    (delta === 0 ? 'No change' : (delta > 0 ? '+' : '−') + money(Math.abs(delta))) +
    '</b></div></div>'
  );
}
function result() {
  const r = current;
  if (mode === 'proof') {
    const s = r.file.summary;
    $('#answer').innerHTML =
      '<div class="eyebrow">Mathematical evidence</div><h2>Can this plan be improved?</h2><div class="checks">' +
      [
        ['Original inputs', limit + ' ' + info().unit + ' and the original rates match the proof.'],
        ['Every limit met', s.resources.map((z) => z.name + ' · ' + z.used + ' ' + z.unit).join('   /   ')],
        [
          'Best allowed result',
          market === 'us'
            ? 'No allowed mix yields more than ' + money(r.amount) + '.'
            : 'No allowed mix costs less than ' +
              money(r.amount) +
              '. At that cost, none takes less than ' +
              r.hours +
              ' hours.',
        ],
      ]
        .map(([h, b]) => '<div><i aria-hidden="true">✓</i><p><b>' + h + '</b>' + b + '</p></div>')
        .join('') +
      '</div><div id="replay" role="status">The engine checked the original plan. Try a fresh check below.</div><div class="proofbuttons"><button class="solid" data-action="check">Recheck proof</button><button class="outline" data-action="alter">Test a changed total</button></div>';
    return;
  }
  $('#answer').innerHTML =
    metric(r) +
    (mode === 'plan' ? resources(r) : comparison(r)) +
    '<p class="insight">' +
    plain(r) +
    '</p><div class="foot">' +
    (mode === 'plan' ? jump('compare', 'Compare a change') : jump('proof', 'Check the proof')) +
    '<button class="quiet" data-action="save">Save evidence ↓</button></div>';
}
function errorPanel(msg) {
  const a = $('#answer');
  if (!a) return;
  a.innerHTML =
    '<h2>Calculation paused</h2><p role="alert"></p><button data-action="retry" class="solid">Try again</button>';
  a.querySelector('p').textContent = msg;
}
function solve(wait = 0) {
  const token = ++rev;
  clearTimeout(delay);
  request?.abort();
  request = new AbortController();
  current = null;
  const answer = $('#answer');
  answer.innerHTML = '<p class="pending" role="status">Checking the sample plan…</p>';
  const chosen = limit,
    region = market;
  delay = setTimeout(async () => {
    try {
      const fetchPlan = (value) => calculate('plan', { market: region, limit: value }, request.signal);
      const starting = base || (await fetchPlan(settings[region].base));
      if (rev !== token) return;
      base = starting;
      const r = chosen === settings[region].base ? base : await fetchPlan(chosen);
      if (token !== rev) return;
      current = r;
      result();
    } catch (err) {
      if (token === rev) errorPanel(err.message);
    }
  }, wait);
}
function guide() {
  const us = market === 'us',
    standard = info().base;
  if (mode === 'plan') limit = standard;
  page.innerHTML = shell();
  let left;
  if (mode === 'plan')
    left = rail(
      us ? 'What should we make?' : 'How should we pack?',
      us
        ? 'Choose small and large shelves to earn the most contribution from 60 cutting hours and 35 finishing hours. Make at least five large shelves.'
        : 'Dispatch at least 35 cases in 38 handling hours. Minimise the packing cost, then pick the quickest mix at that price.'
    );
  if (mode === 'compare') {
    left =
      rail(
        us ? 'Would more time help?' : 'One more case?',
        us
          ? 'Try 64 cutting hours, then 68. Keep finishing time fixed and watch when the value stops rising.'
          : 'Try 36 cases. Watch how the mix changes when one more case fills a large crate.',
        false
      ) + controls();
  }
  if (mode === 'proof') {
    left =
      rail(
        'Proof you can check.',
        'A separate checker reads the evidence and tests the decision against the example. It cannot confirm real demand, costs or future outcomes.',
        false
      ) +
      '<div class="prooflinks"><button data-action="save">Save decision file ↓</button><button data-action="inputs">Save original inputs ↓</button><a href="#' +
      (us ? 'uk' : 'us') +
      '/plan">Try ' +
      (us ? 'UK distribution' : 'US manufacturing') +
      ' →</a><a href="#pilot">Prepare a private pilot ↗</a></div>';
  }
  $('#work').innerHTML =
    left + '</section><section id="answer" aria-live="polite" aria-atomic="true"></section>';
  if (mode === 'compare') {
    const input = $('#limit');
    input.oninput = () => {
      limit = +input.value;
      history.replaceState(null, '', '#' + market + '/compare/' + limit);
      $('#chosen').textContent = limit;
      input.setAttribute('aria-valuetext', limit + ' ' + info().unit);
      for (const b of all('[data-limit]')) b.setAttribute('aria-pressed', String(+b.dataset.limit === limit));
      solve(160);
    };
  }
  solve();
}
async function recheck(alter) {
  if (!current || mode !== 'proof') return;
  const token = rev,
    zone = $('#replay');
  const buttons = all('.proofbuttons button');
  const variant = alter ? 'changed-total' : 'original';
  zone.textContent = 'Rechecking the decision file…';
  zone.className = '';
  buttons.forEach((b) => (b.disabled = true));
  try {
    const out = await calculate(
      'replay',
      { market, limit, receipt: current.receipt, variant },
      request.signal
    );
    if (token !== rev) return;
    const ok = out.valid && out.referenceChecked;
    zone.className = alter || !ok ? 'caution' : 'success';
    zone.textContent = alter
      ? out.valid
        ? 'Unexpected match. Stop the review.'
        : 'Changed total rejected. A copy reporting zero failed the check. The original is unchanged.'
      : ok
        ? 'Proof verified again. The inputs, quantities and totals agree.'
        : 'The proof did not pass. Stop the review.';
  } catch {
    zone.textContent = 'Check unavailable. Please retry.';
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}
function assumptions() {
  const us = market === 'us';
  const title = us ? 'US manufacturing' : 'UK distribution';
  const rows = us
    ? [
        ['Small shelf', '$18.75', '2 h', '1 h', '24'],
        ['Large shelf', '$27.50', '3 h', '2 h', '18'],
      ]
    : [
        ['Standard crate', '£12.50', '2', '3 h', '16'],
        ['Large crate', '£18.75', '3', '2 h', '14'],
      ];
  const cols = us
    ? ['Item', 'Contribution', 'Cutting', 'Finishing', 'Max']
    : ['Item', 'Cost', 'Cases', 'Handling', 'Max'];
  showNote(
    title,
    '<p>Illustrative weekly data. Each row describes one whole item.</p><div class="table" tabindex="0" role="region" aria-label="Unit rates and limits"><table><thead><tr>' +
      cols.map((k) => '<th>' + k + '</th>').join('') +
      '</tr></thead><tbody>' +
      rows.map((row) => '<tr>' + row.map((d) => '<td>' + d + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div><p>' +
      (us
        ? 'Use up to ' +
          limit +
          ' cutting hours and 35 finishing hours. Make at least five large shelves. Maximize sales less variable costs. Fixed costs and demand beyond the example are excluded.'
        : 'Pack at least ' +
          limit +
          ' cases in up to 38 handling hours. Minimise cost, then minimise handling time among equally priced mixes. Transit times and other charges are outside the example.') +
      '</p><p>The proof covers this model only. No customer data is used.</p>'
  );
}

const onboarding = { step: 0, goal: 0, ticks: new Set() };
const goals = () =>
  market === 'us'
    ? ['Choose a weekly product mix', 'Evaluate extra cutting time']
    : ['Choose a packing mix', 'Test a new dispatch requirement'];
const tasks = () => [
  'Identify one planner and one reviewer.',
  market === 'us'
    ? 'List unit contributions, order minimums and available hours.'
    : 'List packing costs, crate capacity and handling times.',
  'Keep names and personal records out of the example.',
  'Agree who may access the working files and when to delete them.',
];
function pilotText() {
  return [
    'TRACEPROOF   /   PRIVATE PILOT PREPARATION',
    info().name + ' · ' + info().currency,
    goals()[onboarding.goal],
    '',
    'Before the review',
    ...tasks().map((s, i) => (onboarding.ticks.has(i) ? '[x] ' : '[ ] ') + s),
    '',
    'During the review',
    '1. Choose one week and document which rules apply.',
    '2. Compare a de-identified example with your current method. Check each amount.',
    '3. Have a second person compare the original inputs and replay the proof.',
    '4. Stop on any unexplained difference or missing rule.',
    '',
    'Next step',
    'Agree the scope, responsibilities and data handling with your pilot lead before sharing any figures.',
    'This is a preparation brief. No invitation, booking or purchase has been made.',
  ].join('\n');
}
function pilot() {
  const { step, goal, ticks } = onboarding;
  const us = market === 'us';
  const intro = ['Prepare a private pilot.', 'Set the ground rules.', 'Your review brief.'][step];
  let fields =
    step === 0
      ? '<h2>Choose a team</h2><div class="team"><button data-pick="us" aria-pressed="' +
        us +
        '">US manufacturing</button><button data-pick="uk" aria-pressed="' +
        !us +
        '">UK distribution</button></div><h3>Pick one decision</h3>' +
        goals()
          .map(
            (s, i) =>
              '<label class="tick"><input type="radio" name="goal" value="' +
              i +
              '" ' +
              (goal === i ? 'checked' : '') +
              '>' +
              s +
              '</label>'
          )
          .join('')
      : step === 1
        ? '<h2>Before you begin</h2><p>Mark what is ready. Open items stay on your brief.</p>' +
          tasks()
            .map(
              (s, i) =>
                '<label class="tick"><input type="checkbox" value="' +
                i +
                '" ' +
                (ticks.has(i) ? 'checked' : '') +
                '>' +
                s +
                '</label>'
            )
            .join('')
        : '<h2>' +
          goals()[goal] +
          '</h2><p>' +
          info().name +
          ' · ' +
          info().currency +
          ' · ' +
          ticks.size +
          ' of 4 preparations complete</p><ol><li>Compare one week with your current method.</li><li>Ask a second person to check the inputs and proof.</li><li>Stop on any unexplained difference or missing rule.</li></ol><p>Keep this brief for your pilot lead. Agree access and scope privately before sharing figures.</p>';
  page.innerHTML =
    '<div class="route"><div class="strip"><a class="back" href="#home">← Back to demo</a><span>Private pilot &nbsp; / &nbsp; 0' +
    (step + 1) +
    ' of 03</span></div><div class="work pilot">' +
    rail(
      intro,
      'Plan a review in this tab. No documents, names or account details are needed. Nothing here is submitted or booked.',
      false
    ) +
    '<div class="privacy">Your choices stay in memory until you leave or reset. A download saves a copy on your device.</div></section><section id="answer">' +
    fields +
    '<div class="foot"><button data-action="' +
    (step === 2 ? 'brief' : 'forward') +
    '" class="primary">' +
    (step === 2 ? 'Download brief ↓' : 'Continue →') +
    '</button>' +
    (step ? '<button data-action="previous">Back</button>' : '') +
    '</div></section></div><footer><button data-action="reset">Reset choices</button><a href="#' +
    market +
    '/plan">Try the example →</a></footer></div>';
  for (const input of all('.tick input'))
    input.onchange = () => {
      if (input.type === 'radio') onboarding.goal = +input.value;
      else if (input.checked) ticks.add(+input.value);
      else ticks.delete(+input.value);
    };
}
function reset() {
  onboarding.step = onboarding.goal = 0;
  onboarding.ticks.clear();
}
async function transcript() {
  if (film.open) film.close();
  try {
    const r = await fetch('/film.vtt');
    if (!r.ok) throw Error();
    const rows = (await r.text())
      .trim()
      .split(/\r?\n\r?\n/)
      .slice(1);
    showNote('Film transcript', '<p>Instrumental score. The film uses on-screen explanations.</p>');
    for (const line of rows) {
      const [cue, ...txt] = line.split(/\r?\n/),
        el = document.createElement('p');
      el.textContent = cue.slice(3, 8) + '   ·   ' + txt.join(' ');
      $('#noteBody').append(el);
    }
  } catch {
    showNote('Transcript', '<p>Unable to load the transcript. Try opening the film again.</p>');
  }
}
function route() {
  const before = mode;
  let [m, s, preset] = location.hash.slice(1).split('/');
  if (m === 'main') {
    history.replaceState(
      null,
      '',
      '#' +
        (mode === 'pilot'
          ? 'pilot'
          : steps.includes(mode)
            ? market + '/' + mode + (mode === 'plan' ? '' : '/' + limit)
            : 'home')
    );
    if (mode) return;
    m = 'home';
  }
  clearTimeout(delay);
  rev++;
  request?.abort();
  if ((m === 'us' || m === 'uk') && m !== market) choose(m);
  mode = m === 'pilot' ? 'pilot' : (m === 'us' || m === 'uk') && steps.includes(s) ? s : 'home';
  if (mode === 'compare' || mode === 'proof') {
    const n = Number(preset);
    if (/^\d{2}$/.test(preset) && n >= info().from && n <= info().to) limit = n;
    history.replaceState(null, '', '#' + market + '/' + mode + '/' + limit);
  }
  if (before === 'pilot' && mode !== 'pilot') reset();
  for (const d of [film, notes]) if (d.open) d.close();
  home.hidden = mode !== 'home';
  page.hidden = !home.hidden;
  document.body.className = mode;
  document.title =
    'TRACEPROOF · ' +
    (mode === 'home'
      ? 'Guided demo'
      : mode === 'pilot'
        ? 'Private pilot'
        : info().name + ' · ' + heading[steps.indexOf(mode)]);
  if (mode === 'pilot') pilot();
  else if (mode !== 'home') guide();
  else {
    page.replaceChildren();
    $('.still').src = '/' + market + '.webp';
    fit();
  }
  animate();
  if (before) focusPage();
}
function focusPage() {
  window.scrollTo(0, 0);
  $('#main').focus({ preventScroll: true });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.market) {
    choose(b.dataset.market);
    fit();
    if ($('#start').getBoundingClientRect().top < 0) $('#start').scrollIntoView({ block: 'center' });
    if (location.hash !== '#home') history.replaceState(null, '', '#home');
    return;
  }
  if (b.dataset.limit) {
    const input = $('#limit');
    input.value = b.dataset.limit;
    input.oninput();
    return;
  }
  if (b.dataset.pick) {
    if (b.dataset.pick !== market) {
      reset();
      choose(b.dataset.pick);
      pilot();
    }
    return;
  }
  switch (b.dataset.action) {
    case 'film':
      showFilm();
      break;
    case 'details':
      assumptions();
      break;
    case 'transcript':
      transcript();
      break;
    case 'alter':
      recheck(true);
      break;
    case 'check':
      recheck(false);
      break;
    case 'retry':
      solve();
      break;
    case 'save':
    case 'inputs':
      if (current) {
        const data = b.dataset.action === 'inputs' ? current.file.model : current.file;
        save(
          'TRACEPROOF-' +
            market +
            '-' +
            limit +
            '-' +
            (b.dataset.action === 'inputs' ? 'inputs' : 'decision') +
            '.json',
          JSON.stringify(data, null, 2),
          'application/json'
        );
      } else showNote('No evidence yet', '<p>Wait for a checked result before saving the evidence.</p>');
      break;
    case 'reset':
      reset();
      pilot();
      focusPage();
      break;
    case 'forward':
    case 'previous':
      onboarding.step += b.dataset.action === 'forward' ? 1 : -1;
      pilot();
      focusPage();
      break;
    case 'brief':
      save('TRACEPROOF-' + market + '-pilot.txt', pilotText(), 'text/plain;charset=utf-8');
      break;
  }
});
addEventListener('hashchange', route);
choose('us');
route();
