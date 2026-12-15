import { snapshot } from './snapshot.js';

const mime = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  json: 'application/json',
};

export function openReport(options) {
  if (document.querySelector('#publication')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'publication';
  dialog.setAttribute('aria-labelledby', 'report-title');
  dialog.innerHTML = `
    <div class="pub-head">
      <div><img src="/favicon.svg" alt="" width="26" height="24"> TRACEPROOF <span>/</span> <span>Report preview</span></div>
      <button type="button" class="pub-close" aria-label="Close report preview" autofocus>×</button>
    </div>
    <div class="pub-layout">
      <div class="pub-view">
        <div class="pub-paper" tabindex="0" role="region" aria-label="Page preview"></div>
        <div class="pub-pager" hidden>
          <button aria-label="Previous page">←</button>
          <span aria-live="polite"></span>
          <button aria-label="Next page">→</button>
          <button aria-label="Enlarge preview" aria-pressed="false">+</button>
        </div>
      </div>
      <div class="pub-side">
        <div class="pub-meta"></div>
        <h2 id="report-title">${options.pilot ? 'Private pilot brief' : 'Decision report'}</h2>
        <div role="status" class="pub-status">Checking the plan and its proof…</div>
        <button class="pub-retry" hidden>Try again ↗</button>
        <div class="pub-files" hidden>
          <p class="pub-summary"></p>
          <a data-file="pdf"><span>Download PDF</span><span aria-hidden="true">↓</span></a>
          <div class="pub-size"></div>
          <a data-file="xlsx"><span>Excel workbook</span><span aria-hidden="true">↓</span></a>
          <div class="pub-caption">Business data and decision tables · XLSX</div>
          <details>
            <summary>Advanced Technical Downloads</summary>
            <p>Check the original decision against its inputs. The certificate includes the mathematical proof.</p>
            <a data-file="decision">Decision certificate · JSON ↓</a>
            <a data-file="inputs">Original inputs · JSON ↓</a>
            <a data-file="bundle" hidden>Reopen later · Replay bundle · JSON ↓</a>
          </details>
        </div>
      </div>
    </div>`;
  const get = (s) => dialog.querySelector(s);
  const close = () => dialog.close();
  const request = new AbortController();
  const urls = [];
  const paper = get('.pub-paper'),
    pager = get('.pub-pager'),
    status = get('.pub-status'),
    retry = get('.pub-retry');
  get('.pub-close').onclick = close;
  dialog.onclick = (e) => {
    if (e.target === dialog) {
      const { top, bottom, left, right } = dialog.getBoundingClientRect();
      if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) close();
    }
  };
  window.addEventListener('hashchange', close, { once: true, signal: request.signal });
  dialog.onclose = () => {
    request.abort();
    dialog.remove();
    for (const url of urls) URL.revokeObjectURL(url);
  };
  function download(kind, filename, data, type) {
    const link = get(`[data-file="${kind}"]`);
    const url = URL.createObjectURL(new Blob([data], { type: mime[type] }));
    urls.push(url);
    link.href = url;
    link.download = filename + '.' + type;
  }
  function showPages(pages, preview) {
    let index = 0;
    const [prev, next, zoom] = pager.querySelectorAll('button');
    function turn(to) {
      index = to;
      paper.replaceChildren(preview(pages[to]));
      paper.scrollTo(0, 0);
      get('.pub-pager span').textContent = `${to + 1} / ${pages.length}   ·   ${pages[to].title}`;
      prev.disabled = to === 0;
      next.disabled = to === pages.length - 1;
    }
    prev.onclick = () => turn(index - 1);
    next.onclick = () => turn(index + 1);
    zoom.onclick = () => {
      const big = paper.classList.toggle('enlarged');
      zoom.setAttribute('aria-pressed', String(big));
      zoom.setAttribute('aria-label', big ? 'Fit preview' : 'Enlarge preview');
      zoom.textContent = big ? '−' : '+';
      get('.pub-layout').scrollTo(0, 0);
      paper.scrollTo(0, 0);
    };
    pager.hidden = false;
    turn(0);
  }

  async function load() {
    retry.hidden = true;
    status.textContent = 'Checking the plan and its proof…';
    if (!globalThis.crypto?.subtle) {
      status.textContent = 'Open the demo over HTTPS or on localhost so your browser can verify this report.';
      return;
    }
    try {
      const [r, { publication, preview }, { workbook }] = await Promise.all([
        options.custom
          ? import('./custom-report.js').then((m) => m.checkedReport(options))
          : snapshot(options, request.signal),
        import('./publication.js'),
        import('./workbook.js'),
      ]);
      if (!dialog.open) return;
      const { pages, bytes } = await publication(r);
      const book = workbook(r);
      if (!dialog.open) return;
      showPages(pages, preview);
      get('.pub-meta').textContent = r.info.name + '   /   ' + r.info.currency;
      get('.pub-summary').textContent = r.pilot
        ? `${r.pilot.goal}. ${r.progress} of ${r.pilot.tasks.length} preparations complete. The proof and workbook cover the sample plan only.`
        : `${r.selection} · ${r.money(r.amount)} ${r.info.metric.toLowerCase()}. ${r.summary}`;
      get('.pub-size').textContent = `${pages.length} pages  ·  ${r.us ? 'US Letter' : 'A4'}  ·  ${r.dated}`;
      download('pdf', r.name + (r.pilot ? '-pilot-brief' : '-decision-report'), bytes, 'pdf');
      download('xlsx', r.name + '-business-data', book, 'xlsx');
      download('decision', r.name + '-decision', JSON.stringify(r.file), 'json');
      download('inputs', r.name + '-inputs', JSON.stringify(r.file.model), 'json');
      if (r.custom) {
        download('bundle', r.name + '-replay', JSON.stringify(options.evidence), 'json');
        get('[data-file=bundle]').hidden = false;
        get('details p').textContent =
          'The certificate and original inputs support independent verification. Save the replay bundle to reopen this plan with your invitation. These files include business data.';
      }
      get('.pub-files').hidden = false;
      status.textContent = r.custom
        ? '✓  Proof verified · Your business data'
        : '✓  Proof verified · Illustrative data';
      status.classList.add('pub-ok');
    } catch {
      if (!dialog.open) return;
      status.textContent =
        'The report could not be prepared or verified. Please retry. If this continues, reload the page.';
      retry.hidden = false;
    }
  }
  retry.onclick = load;
  document.body.append(dialog);
  dialog.showModal();
  load();
}
