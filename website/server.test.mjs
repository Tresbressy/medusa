import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from './server.mjs';

const windowsPath = '/downloads/Medusa-Setup.exe';
const androidPath = '/downloads/Medusa.apk';
const checksum = (body) => createHash('sha256').update(body).digest('hex');

async function setup(t, options = {}) {
  const downloadsDir = await mkdtemp(join(tmpdir(), 'medusa-website-'));
  t.after(() => rm(downloadsDir, { recursive: true, force: true }));
  const server = createApp({ downloadsDir, dsn: null, domain: null, mail: false, ...options }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    request: (path, options) => fetch(origin + path, options),
    write: (path, content) => writeFile(join(downloadsDir, path.split('/').at(-1)), content),
    dir: downloadsDir,
  };
}

async function releases(request) {
  const response = await request('/api/releases');
  assert.equal(response.status, 200);
  return (await response.json()).releases;
}

test('reports missing releases and recalculates metadata after replacement', async (t) => {
  const { request, write } = await setup(t);
  const missing = await releases(request);
  assert.equal(missing.length, 2);
  for (const platform of ['windows', 'android']) {
    const release = missing.find((entry) => entry.platform === platform);
    assert.equal(release?.available, false);
  }
  const download = await request(windowsPath);
  assert.equal(download.status, 404);
  await download.arrayBuffer();
  await write(androidPath, '');
  const empty = await request(androidPath);
  assert.equal(empty.status, 404);
  assert.deepEqual(await empty.json(), { error: 'Build unavailable' });

  const windowsBuild = Buffer.from('desktop build');
  const replacement = Buffer.from('DESKTOP BUILD');
  const androidBuild = Buffer.from('android build');
  await write(windowsPath, windowsBuild);
  await write(androidPath, androidBuild);

  const available = await releases(request);
  for (const [platform, url, body] of [
    ['windows', windowsPath, windowsBuild],
    ['android', androidPath, androidBuild],
  ]) {
    const release = available.find((entry) => entry.platform === platform);
    assert.deepEqual(release, { platform, available: true, url, bytes: body.length, sha256: checksum(body) });
  }

  await write(windowsPath, replacement);
  const updated = (await releases(request)).find((entry) => entry.platform === 'windows');
  assert.equal(updated.bytes, replacement.length);
  assert.equal(updated.sha256, checksum(replacement));
});

test('serves static assets and downloadable files without exposing server code', async (t) => {
  const { request, write } = await setup(t);
  const content = '0123456789';
  await write(windowsPath, content);

  const health = await request('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });

  const homepage = await request('/');
  assert.equal(homepage.status, 200);
  assert.match(homepage.headers.get('content-type'), /^text\/html/);
  assert.match(await homepage.text(), /Medusa/);
  const logo = await request('/assets/medusa.svg');
  assert.equal(logo.status, 200);
  assert.match(await logo.text(), /<svg\b/);

  const head = await request(windowsPath, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-disposition').replaceAll('"', ''), 'attachment; filename=Medusa-Setup.exe');
  assert.equal(head.headers.get('content-length'), String(content.length));
  assert.equal(await head.text(), '');

  const range = await request(windowsPath, { headers: { Range: 'bytes=2-5' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), `bytes 2-5/${content.length}`);
  assert.equal(await range.text(), '2345');

  for (const path of ['/server.mjs', '/server.test.mjs']) {
    const response = await request(path);
    assert.equal(response.status, 404);
    await response.arrayBuffer();
  }
});

test('latest.json is written from the files themselves and matches the live list', async (t) => {
  const { writeLatest } = await import('./releases.mjs');
  const { request, write, dir } = await setup(t);
  assert.equal((await request('/downloads/latest.json')).status, 404, 'not generated yet');
  await write(windowsPath, 'windows build');
  const saved = await writeLatest(dir);
  const response = await request('/downloads/latest.json');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  const latest = await response.json();
  assert.deepEqual(latest.releases, saved);
  assert.deepEqual(latest.releases, await releases(request));
  const windows = latest.releases.find((r) => r.platform === 'windows');
  assert.equal(windows.sha256, checksum('windows build'));
  assert.equal(windows.bytes, 'windows build'.length);
  assert.equal(latest.releases.find((r) => r.platform === 'android').available, false);
});

test('the download buttons fall back to latest.json when there is no release API', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const asked = [];
  let linksChecked = 0;
  const document = { readyState: 'complete', querySelectorAll: () => (linksChecked++, []), querySelector: () => null };
  const fetch = async (path) => {
    asked.push(path);
    if (path === '/api/releases') return { ok: false };
    return { ok: true, json: async () => ({ releases: [{ platform: 'android', available: false, url: '/downloads/Medusa.apk' }] }) };
  };
  runInNewContext(await readFile(new URL('downloads.js', import.meta.url), 'utf8'), { document, fetch, window: { location: { href: 'https://medusa.test/' } }, URL });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(asked, ['/api/releases', '/downloads/latest.json']);
  assert.equal(linksChecked, 1, 'the missing Android build disabled its links');
});

test('production identity, contacts and redirects use only the configured domain', async t => {
  assert.throws(() => createApp({ domain: 'bad"><script>' }));
  const { request } = await setup(t, { domain: 'medusa.test', mail: true });
  for (const path of ['/', '/index.html', '/sand']) {
    const html = await (await request(path)).text();
    assert.ok(html.includes('rel="canonical" href="https://medusa.test/"'));
    assert.equal(html.match(/mailto:/g).length, 5);
    assert.equal(html.includes('class="sand-theme"'), path === '/sand');
  }
  assert.match(await (await request('/privacy')).text(), /off by default/);
  assert.match(await (await request('/robots.txt')).text(), /sitemap.xml/);
  assert.match(await (await request('/sitemap.xml')).text(), /medusa.test\/privacy/);
  const missing = await request('/missing', { headers: { accept: 'text/html' } });
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Page not found/);
  const { get } = await import('node:http');
  for (const [host, path, expected] of [['www','/sand?a=1','/sand?a=1'], ['download','/','/#download']]) {
    const response = await new Promise((resolve, reject) =>
      get((new URL(path, missing.url)), { headers: { host: host + '.medusa.test' } }, resolve).on('error', reject));
    response.resume();
    assert.equal(response.statusCode, 308);
    assert.equal(response.headers.location, 'https://medusa.test' + expected);
  }
});

test('Cloudflare preflights all changes and preserves conflicting records', async () => {
  const { provision } = await import('./cloudflare.mjs');
  const env = { SITE_DOMAIN: 'medusa.test', ORIGIN_HOST: 'app.host.test', CF_ZONE_ID: 'a'.repeat(32),
    MAIL_DESTINATION: 'test@inbox.test', CF_API_TOKEN: 'test' };
  const writes = [];
  let conflict = false;
  const request = async (url, opts) => {
    if (opts.method === 'POST') writes.push(JSON.parse(opts.body));
    const result = url.includes('/dns_records') ? (conflict ? [{ type: 'A' }] : []) :
      url.includes('/rules') ? [] : url.includes('/addresses') ? [{ email: env.MAIL_DESTINATION, verified: true }] :
      url.endsWith('/routing') ? { enabled: true } : url.includes('/settings/') ? { value: url.endsWith('/ssl') ? 'strict' : 'on' } :
      { name: env.SITE_DOMAIN, status: 'active', account: { id: 'test' } };
    return Response.json({ success: true, result });
  };
  assert.equal((await provision(env, false, request)).length, 8);
  assert.equal(writes.length, 0);
  conflict = true;
  await assert.rejects(provision(env, true, request), /conflict/);
  assert.equal(writes.length, 0);
  conflict = false;
  await provision(env, true, request);
  assert.equal(writes.filter(r => r.proxied).length, 3);
  assert.equal(writes.filter(r => r.actions).length, 5);
});

test('website reporting requires consent and never forwards event contents', async t => {
  const { runInNewContext } = await import('node:vm');
  const dsn = 'https://' + 'a'.repeat(32) + '@o1.ingest.us.sentry.io/123';
  assert.throws(() => createApp({ dsn: 'https://example.com' }));
  const { request } = await setup(t, { dsn });
  const privacy = await request('/privacy');
  assert.match(await privacy.text(), /report-errors/);
  assert.ok(privacy.headers.get('content-security-policy').includes('https://o1.ingest.us.sentry.io'));
  const calls = [], events = {};
  let preference;
  const toggle = { addEventListener: (name, fn) => events[name] = fn };
  runInNewContext(await (await request('/diagnostics.js')).text(), {
    window: toggle, document: { currentScript: { dataset: { dsn } }, querySelector: () => toggle },
    localStorage: { getItem: () => preference, setItem: (_, value) => preference = value },
    URL, location: { hostname: 'localhost' }, AbortController, crypto, fetch: async (url, opts) => calls.push({ url, opts }),
  });
  events.error('secret');
  assert.equal(calls.length, 0);
  toggle.checked = true;
  events.change();
  events.error('secret');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://o1.ingest.us.sentry.io/api/123/envelope/');
  assert.ok(!calls[0].opts.body.includes('secret'));
  assert.equal(JSON.parse(calls[0].opts.body.split('\n')[2]).environment, 'development');
  toggle.checked = false;
  events.change();
  events.unhandledrejection('secret');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].opts.signal.aborted);
});
