import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from './server.mjs';
import { page, pages, render } from './legal.mjs';
import { existsSync, readFileSync } from 'node:fs';

const windowsPath = '/downloads/Medusa-Setup.exe';
const androidPath = '/downloads/Medusa.apk';
const checksum = (body) => createHash('sha256').update(body).digest('hex');

async function setup(t) {
  const downloadsDir = await mkdtemp(join(tmpdir(), 'medusa-website-'));
  t.after(() => rm(downloadsDir, { recursive: true, force: true }));
  const server = createApp({ downloadsDir }).listen(0, '127.0.0.1');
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

test('the privacy, terms and code signing pages are served and match the repository files', async (t) => {
  const { request } = await setup(t);
  for (const [file, title, source] of pages) {
    const markdown = readFileSync(new URL(`../${source}`, import.meta.url), 'utf8');
    // The committed page is what `node legal.mjs` writes from the .md file today.
    assert.equal(readFileSync(new URL(file, import.meta.url), 'utf8'), page(title, markdown, source), `${file} is out of date: run node website/legal.mjs`);
    const response = await request('/' + file.replace('.html', ''));
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
    const html = await response.text();
    if (source !== 'docs/CODE_SIGNING.md') assert.ok(html.includes(markdown.match(/Last updated: (.+)/)[1]), 'shows the same date as the .md file');
    assert.ok(!/<script/.test(html), 'no scripts on the legal pages');
  }
  const home = await (await request('/')).text();
  assert.match(home, /href="\/privacy"/);
  assert.match(home, /href="\/terms"/);
  assert.match(home, /href="\/code-signing">Code signing policy</);
  const signing = await (await request('/code-signing')).text();
  assert.match(signing, /<blockquote><p><strong>Status:<\/strong> draft/);
  assert.match(signing, /<ol><li>A maintainer starts the <code>release<\/code> workflow/);
  assert.match(signing, /<a href="\/privacy">privacy policy<\/a>/);
});

test('legal pages render numbered lists, quotes and links from the folder of their file', () => {
  assert.equal(render('Steps:\n1. One\n2. **Two** & <three>\n\nEnd'), '<p>Steps:</p>\n<ol><li>One</li><li><strong>Two</strong> &amp; &lt;three&gt;</li></ol>\n<p>End</p>');
  assert.equal(render('> One\n>\n> Two\n\nEnd'), '<blockquote><p>One</p>\n<p>Two</p></blockquote>\n<p>End</p>');
  const blob = 'https://github.com/Tresbressy/medusa/blob/main/';
  for (const [url, source, want] of [
    ['../PRIVACY.md', 'docs/CODE_SIGNING.md', '/privacy'],
    ['../TERMS.md', 'docs/CODE_SIGNING.md', '/terms'],
    ['../SECURITY.md', 'docs/CODE_SIGNING.md', blob + 'SECURITY.md'],
    ['BUILDING.md', 'docs/CODE_SIGNING.md', blob + 'docs/BUILDING.md'],
    ['docs/CODE_SIGNING.md', 'TERMS.md', '/code-signing'],
    ['SECURITY.md', 'PRIVACY.md', blob + 'SECURITY.md'],
    ['https://signpath.org', 'docs/CODE_SIGNING.md', 'https://signpath.org'],
  ]) assert.equal(render(`[x](${url})`, source), `<p><a href="${want}">x</a></p>`);
});

test('the Cloudflare Pages build carries the headers, pages and downloads the server would send', async (t) => {
  const { buildPages } = await import('./pages.mjs');
  const { securityHeaders } = await import('./server.mjs');
  const { readFile, truncate } = await import('node:fs/promises');
  const downloadsDir = await mkdtemp(join(tmpdir(), 'medusa-pages-dl-'));
  const outDir = await mkdtemp(join(tmpdir(), 'medusa-pages-out-'));
  t.after(() => Promise.all([rm(downloadsDir, { recursive: true, force: true }), rm(outDir, { recursive: true, force: true })]));
  await writeFile(join(downloadsDir, 'Medusa.apk'), 'android build');
  await writeFile(join(downloadsDir, 'Medusa-Setup.exe'), '');
  await truncate(join(downloadsDir, 'Medusa-Setup.exe'), 26 * 1024 * 1024); // over Pages' 25 MiB limit

  await assert.rejects(buildPages({ outDir, downloadsDir }), /25 MiB/, 'a build too big for Pages needs somewhere else to live');
  await buildPages({ outDir, downloadsDir, downloadBase: 'https://example.com/v1/' });
  const read = (p) => readFile(join(outDir, p), 'utf8');
  const headers = await read('_headers');
  for (const [k, v] of Object.entries(securityHeaders)) assert.ok(headers.includes(`  ${k}: ${v}\n`), k);
  for (const [file] of pages) assert.equal(await read(file), readFileSync(new URL(file, import.meta.url), 'utf8')); // Pages serves privacy.html at /privacy
  assert.match(await read('sand.html'), /<body class="sand-theme">/); // not sand/index.html: Pages serves that at /sand/, where the page's own files are missing
  assert.equal(await read('downloads/Medusa.apk'), 'android build');
  assert.equal(await read('_redirects'), '/downloads/Medusa-Setup.exe https://example.com/v1/Medusa-Setup.exe 302\n');
  const { releases } = JSON.parse(await read('downloads/latest.json'));
  assert.equal(releases.find((r) => r.platform === 'android').sha256, checksum('android build'));
  assert.equal(releases.find((r) => r.platform === 'windows').bytes, 26 * 1024 * 1024);
  assert.ok((await read('anime.js')).includes('Anime.js'));
});

test('before the first release the site offers no downloads, private links or placeholders', async (t) => {
  const { buildPages, beforeRelease } = await import('./pages.mjs');
  const { readFile, readdir } = await import('node:fs/promises');
  const outDir = await mkdtemp(join(tmpdir(), 'medusa-pages-out-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await buildPages({ outDir, released: false });
  const files = await readdir(outDir);
  assert.ok(!files.includes('code-signing.html') && !files.includes('downloads'));
  for (const file of ['index.html', 'sand.html', 'privacy.html', 'terms.html']) {
    const html = await readFile(join(outDir, file), 'utf8');
    assert.doesNotMatch(html, /github\.com\/Tresbressy|EMAIL\]|href="downloads\/|code-signing/, file);
    // Everything a page loads or links to on this site is there.
    for (const [, path] of html.matchAll(/(?:src|href)="\/?([^"#:]+)"/g)) assert.ok(existsSync(join(outDir, path)) || existsSync(join(outDir, path + '.html')), `${file}: ${path}`);
  }
  assert.throws(() => beforeRelease('terms.html', '<p>Rewritten</p>'), /no longer has/);
});
