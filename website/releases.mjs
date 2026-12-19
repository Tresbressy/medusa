import { createHash } from 'node:crypto';
import { open, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const filenames = new Map([
  ['windows', 'Medusa-Setup.exe'],
  ['android', 'Medusa.apk'],
]);
const checksums = new Map();

function identity(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
  return hash.digest('hex');
}

export async function getRelease(downloadsDir, platform) {
  const filename = filenames.get(platform);
  if (!filename) throw new RangeError(`Unknown release platform: ${platform}`);

  const path = join(resolve(downloadsDir), filename);
  const url = `/downloads/${filename}`;
  const unavailable = { platform, available: false, url, bytes: null, sha256: null };
  const file = await open(path).catch(error => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  });
  if (!file) return unavailable;

  try {
    const stat = await file.stat({ bigint: true });
    if (!stat.isFile() || stat.size === 0n) return unavailable;

    const key = identity(stat);
    let cached = checksums.get(path);
    if (cached?.key !== key) {
      cached = { key, promise: digest(file) };
      checksums.set(path, cached);
    }
    try {
      const sha256 = await cached.promise;
      return { platform, available: true, url, bytes: Number(stat.size), sha256 };
    } catch (error) {
      if (checksums.get(path) === cached) checksums.delete(path);
      throw error;
    }
  } finally {
    await file.close();
  }
}

// The same list as /api/releases, saved beside the files as latest.json, for hosts that serve files only (checklist
// #24). Hashes come from the files themselves, so the manifest can't drift from what is downloaded. Run it after the
// build files are copied in: `npm run latest`.
export async function writeLatest(downloadsDir) {
  const releases = await Promise.all(Array.from(filenames.keys(), platform => getRelease(downloadsDir, platform)));
  const path = join(resolve(downloadsDir), 'latest.json');
  await writeFile(path + '.part', JSON.stringify({ releases }, null, 2) + '\n');
  await rename(path + '.part', path); // never a half-written manifest
  return releases;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = process.argv[2] || fileURLToPath(new URL('downloads', import.meta.url));
  for (const r of await writeLatest(dir)) console.log(r.platform, r.available ? `${r.bytes} bytes ${r.sha256}` : 'missing');
}
