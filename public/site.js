import { openReport } from './reports.js';
import { terrain } from './terrain.js';
const $ = (s) => document.querySelector(s);
const stage = $('#stage'),
  menu = $('#menu'),
  links = $('#links'),
  motion = $('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduced.matches,
  renderer,
  scene = 0;
try {
  paused ||= localStorage.getItem('traceproof.motion') === 'off';
} catch {}
function pause(value) {
  paused = value;
  document.documentElement.dataset.motion = paused ? 'off' : 'on';
  motion.setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation');
  motion.classList.toggle('paused', paused);
  renderer?.pause(paused);
}
pause(paused);
try {
  renderer = terrain(stage, paused);
} catch (error) {
  console.warn(error.message);
  stage.classList.add('still');
  $('.scene-tools').hidden = true;
}
// Use the local poster if the first WebGL frame is slow.
setTimeout(() => {
  if (!stage.classList.contains('rendered')) stage.classList.add('loading');
}, 900);
motion.onclick = () => {
  pause(!paused);
  try {
    localStorage.setItem('traceproof.motion', paused ? 'off' : 'on');
  } catch {}
};
reduced.onchange = (e) => pause(e.matches);
function change(n) {
  scene = (n + 3) % 3;
  $('#number').textContent = '0' + (scene + 1);
  $('#caption').textContent = ['Decision landscape', 'Constraint grid', 'Optimal path'][scene];
  $('.track').style.setProperty('--progress', ((scene + 1) * 100) / 3 + '%');
  renderer?.scene(scene);
}
$('#previous').onclick = () => change(scene - 1);
$('#next').onclick = () => change(scene + 1);
function toggleMenu(value) {
  menu.setAttribute('aria-expanded', value);
  links.classList.toggle('shown', value);
}
menu.onclick = () => toggleMenu(!links.classList.contains('shown'));
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target)) toggleMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && links.classList.contains('shown')) {
    toggleMenu(false);
    menu.focus();
  }
});
const chapters = [...links.children].filter((a) => a.hash).map((a) => $(a.hash));
const articles = [...document.querySelectorAll('article')];
function scroll() {
  $('header').classList.toggle('scrolled', scrollY > 30);
  const active = chapters.findLastIndex((el) => el.getBoundingClientRect().top <= innerHeight * 0.45);
  Array.from(links.children).forEach((a, i) =>
    i === active ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current')
  );
  const offset = -chapters[1].getBoundingClientRect().top / articles[0].offsetHeight;
  if (offset > -0.65) {
    const progress = paused ? Math.round(offset) : offset;
    // Unstructured inputs condense into the grid before the optimal path is highlighted.
    const phase =
      progress < 0
        ? Math.max(-1, -1 - progress * 1.65)
        : progress < 1
          ? 2 * progress - 1
          : Math.min(2, progress);
    renderer?.scene(phase);
  } else renderer?.scene(scene);
  if (!paused) {
    for (const a of articles) {
      const y = Math.abs(a.getBoundingClientRect().top / a.offsetHeight);
      a.style.opacity = Math.min(1, Math.max(0, 1.55 - y * 2.05));
    }
  } else articles.forEach((a) => (a.style.opacity = 1));
}
addEventListener('scroll', scroll, { passive: true });
addEventListener('resize', scroll);
scroll();

const panel = $('#output'),
  input = $('#hours');
let timer, current;
async function calculate() {
  current?.abort();
  const request = (current = new AbortController());
  const limit = Number(input.value);
  panel.setAttribute('aria-busy', 'true');
  panel.style.opacity = '.5';
  try {
    const response = await fetch('/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ market: 'us', limit }),
      signal: request.signal,
    });
    const r = await response.json();
    if (request !== current) return;
    if (!response.ok || !r.receipt) throw Error(r.error || 'Calculation unavailable.');
    panel.innerHTML =
      '<div class="small">Modeled weekly contribution</div><strong></strong><div class="bars"></div><div class="proof"></div>';
    panel.querySelector('strong').textContent = r.amount.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
    });
    for (const [i, d] of r.file.summary.items.entries()) {
      const row = document.createElement('div');
      row.innerHTML =
        '<div class="split"><span></span><b></b></div><div class="bar"><i style="width:0"></i></div>';
      row.querySelector('span').textContent = d.name;
      row.querySelector('b').textContent = d.quantity + ' of ' + r.file.model.variables[i].max;
      panel.querySelector('.bars').append(row);
      requestAnimationFrame(() =>
        requestAnimationFrame(
          () =>
            (row.querySelector('i').style.width =
              (Number(d.quantity) / r.file.model.variables[i].max) * 100 + '%')
        )
      );
    }
    panel.querySelector('.proof').textContent =
      '✓  Proof verified · ' +
      r.file.summary.resources[1].used +
      ' of ' +
      r.file.model.constraints[1].limit +
      ' finishing hours used';
    const report = document.createElement('button');
    report.className = 'text-link';
    report.id = 'live-report';
    report.textContent = 'Preview report ↗';
    report.onclick = () => openReport({ market: 'us', limit, current: r });
    panel.append(report);
  } catch (error) {
    if (request === current) {
      panel.textContent = 'Calculation unavailable. ';
      const retry = document.createElement('button');
      retry.className = 'text-link';
      retry.textContent = 'Try again';
      retry.onclick = calculate;
      panel.append(retry);
    }
  } finally {
    if (request === current) {
      panel.removeAttribute('aria-busy');
      panel.style.opacity = 1;
    }
  }
}
function linksForPlan() {
  $('output').textContent = input.value + ' hrs';
  $('#model').href = '/demo#us/compare/' + input.value;
  $('#proof').href = '/demo#us/proof/' + input.value;
}
linksForPlan();
input.oninput = () => {
  current?.abort();
  current = null;
  $('#live-report')?.remove();
  linksForPlan();
  panel.style.opacity = '.5';
  clearTimeout(timer);
  timer = setTimeout(calculate, 180);
};
new IntersectionObserver(
  ([entry], observer) => {
    if (entry.isIntersecting) {
      observer.disconnect();
      if (!current && !timer) calculate();
    }
  },
  { rootMargin: '160px' }
).observe(panel);

const film = $('#film'),
  video = $('#film video'),
  words = $('#words');
$('#watch').onclick = () => {
  film.showModal();
  renderer?.pause(true);
  video.currentTime = 0;
  video.play().catch(() => {});
};
film.querySelector('[aria-label="Close film"]').onclick = () => film.close();
film.onclose = () => {
  video.pause();
  renderer?.pause(paused);
  words.hidden = true;
  $('#transcript').setAttribute('aria-expanded', 'false');
};
$('#transcript').onclick = async () => {
  words.hidden = !words.hidden;
  $('#transcript').setAttribute('aria-expanded', String(!words.hidden));
  if (words.hidden || words.children.length) return;
  try {
    const response = await fetch('/film.vtt');
    if (!response.ok) throw Error();
    for (const row of (await response.text())
      .trim()
      .split(/\r?\n\r?\n/)
      .slice(1)) {
      const [time, ...text] = row.split(/\r?\n/);
      const line = document.createElement('p');
      line.textContent = time.slice(3, 8) + '   ·   ' + text.join(' ');
      words.append(line);
    }
  } catch {
    words.textContent = 'Transcript unavailable. Please retry.';
  }
};
window.addEventListener('pagehide', () => film.close());
