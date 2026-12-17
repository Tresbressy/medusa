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
