import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { join, resolve } from 'node:path';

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
