(() => {
  const PLATFORM_NAMES = {
    windows: 'Windows',
    android: 'Android',
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function platformName(platform) {
    return PLATFORM_NAMES[platform] || (platform ? platform[0].toUpperCase() + platform.slice(1) : 'Release');
  }

  function unavailableLabel(platform) {
    return platform === 'android' ? 'Android APK unavailable' : `${platformName(platform)} unavailable`;
  }

  function resolvePath(href) {
    if (!href) return '';
    try {
      return new URL(href, window.location.href).pathname;
    } catch {
      return '';
    }
  }

  function releaseFilename(release) {
    const path = resolvePath(release.url);
    return path.split('/').filter(Boolean).pop() || release.platform;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
    if (bytes < 1024) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = bytes / 1024;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex += 1;
    }
    const digits = value >= 100 ? 0 : 1;
    return `${value.toFixed(digits).replace(/\.0$/, '')} ${units[unitIndex]}`;
  }

  function setAnchorText(anchor, text) {
    const svg = anchor.querySelector('svg');
    anchor.replaceChildren(...(svg ? [svg, document.createTextNode(` ${text}`)] : [document.createTextNode(text)]));
  }

  function disableLinks(release) {
    const targetPath = resolvePath(release.url);
    const label = unavailableLabel(release.platform);
    const name = platformName(release.platform);

    for (const anchor of document.querySelectorAll('a[href]')) {
      const linkPath = resolvePath(anchor.getAttribute('href'));
      const isMatch = (targetPath && linkPath === targetPath)
        || (release.platform === 'android' && anchor.hasAttribute('data-apk'));
      if (!isMatch) continue;

      anchor.removeAttribute('href');
      anchor.removeAttribute('download');
      anchor.setAttribute('role', 'link');
      anchor.setAttribute('aria-disabled', 'true');
      anchor.classList.add('is-unavailable');
      anchor.title = `${name} build is currently unavailable`;
      setAnchorText(anchor, label);
      anchor.addEventListener('click', event => event.preventDefault());
    }
  }

  async function copyWithFallback(text, codeEl, focusTarget) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to legacy selection copy.
      }
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.readOnly = true;
    textarea.setAttribute('aria-hidden', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.append(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);

    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    textarea.remove();
    focusTarget?.focus({ preventScroll: true });

    if (!copied && codeEl && window.getSelection) {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(codeEl);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return copied;
  }

  function buildChecksumDetails(name, sha256) {
    const details = el('details', 'release-checksum');
    const summary = el('summary', 'release-summary', 'SHA-256');
    const body = el('div', 'release-checksum-body');
    const code = el('code', 'release-hash', sha256);
    const copyBtn = el('button', 'release-copy', 'Copy');
    copyBtn.type = 'button';
    copyBtn.setAttribute('aria-label', `Copy ${name} SHA-256 checksum`);

    const status = el('span', 'release-copy-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    let resetTimer = 0;
    copyBtn.addEventListener('click', async () => {
      clearTimeout(resetTimer);
      const copied = await copyWithFallback(sha256, code, copyBtn);
      if (copied) {
        copyBtn.textContent = 'Copied';
        status.textContent = `${name} SHA-256 copied`;
        resetTimer = setTimeout(() => {
          copyBtn.textContent = 'Copy';
          status.textContent = '';
        }, 2000);
      } else {
        status.textContent = 'Selected — press Ctrl+C to copy';
      }
    });

    body.append(code, copyBtn, status);
    details.append(summary, body);
    return details;
  }

  function buildReleaseCard(release) {
    const name = platformName(release.platform);
    const card = el('div', 'release-item');
    card.dataset.platform = release.platform;
    if (!release.available) card.classList.add('is-unavailable');

    const meta = el('div', 'release-meta');
    meta.append(
      el('span', 'release-platform', name),
      el('span', 'release-file', releaseFilename(release)),
      el('span', 'release-size', release.available ? formatBytes(release.bytes) : 'Unavailable'),
    );
    card.append(meta);

    if (release.available && release.sha256) {
      card.append(buildChecksumDetails(name, release.sha256));
    }
    return card;
  }

  function buildReleaseInfo(releases) {
    const container = el('div', 'release-info');
    container.id = 'release-info';
    container.setAttribute('role', 'region');
    container.setAttribute('aria-label', 'Release details');

    for (const release of releases) {
      if (!release?.platform) continue;
      container.append(buildReleaseCard(release));
    }
    return container;
  }

  async function init() {
    // The server's live list, or latest.json where the site is hosted as plain files.
    let data;
    for (const path of ['/api/releases', '/downloads/latest.json']) {
      try {
        const response = await fetch(path, { headers: { Accept: 'application/json' }, cache: 'no-cache' });
        if (!response.ok) continue;
        data = await response.json();
        break;
      } catch {}
    }

    if (!Array.isArray(data?.releases) || data.releases.length === 0) return;

    for (const release of data.releases) {
      if (release && !release.available) disableLinks(release);
    }

    const downloadSection = document.querySelector('#download');
    if (!downloadSection) return;

    const info = buildReleaseInfo(data.releases);
    const existing = downloadSection.querySelector('#release-info');
    const note = downloadSection.querySelector('.download-note');
    if (existing) existing.replaceWith(info);
    else if (note) note.before(info);
    else downloadSection.append(info);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
