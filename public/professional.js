const dialog = document.querySelector('#contact'),
  form = document.querySelector('#enquiry'),
  send = form.querySelector('button'),
  feedback = document.querySelector('#feedback'),
  fallback = document.querySelector('#fallback');
let pending;
async function post(route, body, signal) {
  const res = await fetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || 'The request could not be confirmed.');
  return data;
}
function hide() {
  pending?.abort();
  form.reset();
  if (dialog.open) dialog.close();
  if (['#sales', '#pilot'].includes(location.hash)) history.replaceState(null, '', location.pathname);
}
async function route() {
  pending?.abort();
  const type = location.hash.slice(1);
  if (!['sales', 'pilot'].includes(type)) return hide();
  const controller = (pending = new AbortController()),
    signal = controller.signal;
  document.querySelector('#topic').textContent = type === 'pilot' ? 'Request Private Pilot' : 'Contact Sales';
  form.hidden = fallback.hidden = send.disabled = true;
  form.reset();
  feedback.textContent = 'Checking availability…';
  if (!dialog.open) dialog.showModal();
  try {
    const { contact } = await (await fetch('/availability', { signal })).json();
    if (!contact.enabled) {
      feedback.textContent =
        'Online enquiries are unavailable until a delivery destination is configured. No enquiry details have been collected. You can prepare a brief privately on your device.';
      fallback.hidden = false;
      return;
    }
    const { nonce } = await post('/enquiry/start', {}, signal);
    if (signal.aborted) return;
    form.hidden = false;
    feedback.textContent = 'For US and UK businesses. Please leave confidential figures out of this enquiry.';
    document.querySelector('#privacy').textContent =
      'Your email, business name, market, interest and consent will go to ' +
      contact.recipient +
      ' for a reply. No models or proof files are included.';
    document.querySelector('#policy').href = contact.policy;
    setTimeout(() => {
      if (!signal.aborted) send.disabled = false;
    }, 2100);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (send.disabled) return;
      send.disabled = true;
      feedback.textContent = 'Waiting for delivery confirmation…';
      const body = Object.fromEntries(new FormData(form));
      try {
        const result = await post(
          '/enquiry',
          { ...body, consent: form.elements.consent.checked, type, nonce },
          signal
        );
        if (signal.aborted) return;
        if (result.accepted !== true) throw Error('Delivery could not be confirmed.');
        feedback.textContent = 'The enquiry destination confirmed receipt. No appointment has been booked.';
        form.reset();
        form.hidden = true;
      } catch (err) {
        if (!signal.aborted) {
          feedback.textContent = err.message + ' Close and reopen to retry.';
          form.hidden = true;
        }
      }
      dialog.scrollTop = 0;
    };
  } catch {
    if (!signal.aborted) {
      feedback.textContent = 'Enquiries are temporarily unavailable. Please try later.';
      fallback.hidden = false;
    }
  }
}
dialog.querySelector('.close').onclick = hide;
dialog.oncancel = (e) => {
  e.preventDefault();
  hide();
};
addEventListener('hashchange', route);
route();
addEventListener('pagehide', () => {
  pending?.abort();
  form.reset();
});
addEventListener('pageshow', (e) => {
  if (e.persisted) route();
});
