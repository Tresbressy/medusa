(() => {
  const dsn = document.currentScript.dataset.dsn;
  const target = new URL(dsn);
  const endpoint = target.origin + '/api' + target.pathname + '/envelope/';
  const key = 'medusa.website.diagnostics';
  const toggle = document.querySelector('#report-errors');
  let active = new AbortController();
  const enabled = () => {
    try { return localStorage.getItem(key) === 'yes'; }
    catch { return false; }
  };
  if (toggle) {
    toggle.checked = enabled();
    toggle.addEventListener('change', () => {
      if (!toggle.checked) active.abort();
      else active = new AbortController();
      try { localStorage.setItem(key, toggle.checked ? 'yes' : 'no'); }
      catch { toggle.checked = false; }
    });
  }
  window.addEventListener('storage', () => {
    if (!enabled()) active.abort();
    else active = new AbortController();
    if (toggle) toggle.checked = enabled();
  });
  // Never read the error, URL, DOM or event arguments.
  const sent = new Set();
  function report(message) {
    if (!enabled() || sent.has(message)) return;
    sent.add(message);
    const event_id = crypto.randomUUID().replaceAll('-', '');
    const body = [JSON.stringify({ event_id, dsn }), '{"type":"event"}',
      JSON.stringify({ event_id, platform: 'javascript', environment: ['localhost', '127.0.0.1'].includes(location.hostname) ? 'development' : 'production', level: 'error', message })].join('\n') + '\n';
    fetch(endpoint, { method: 'POST', body, credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: active.signal }).catch(() => {});
  }
  window.addEventListener('error', () => report('website-error'));
  window.addEventListener('unhandledrejection', () => report('website-rejection'));
})();
