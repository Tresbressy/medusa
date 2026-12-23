import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { filenames, getRelease } from './releases.mjs';
import { publicFiles, securityHeaders } from './server.mjs';

// The site as plain files for Cloudflare Pages (checklist #23): `npm run pages`, then `npx wrangler pages deploy dist`.
// Pages runs no server, so this writes what server.mjs works out per request: the security headers (_headers), the
// sand page, anime.js, and downloads/latest.json, which downloads.js reads when /api/releases isn't there.
const websiteDir = fileURLToPath(new URL('.', import.meta.url));
export const PAGES_FILE_LIMIT = 25 * 1024 * 1024; // Cloudflare Pages refuses bigger files

// downloadBase: where builds over the limit live, such as a GitHub release; /downloads/<file> redirects there.
export async function buildPages({ outDir, downloadsDir = resolve(websiteDir, 'downloads'), downloadBase = '' } = {}) {
  await rm(outDir, { recursive: true, force: true });
  const put = async (name, from) => {
    await mkdir(dirname(join(outDir, name)), { recursive: true });
    await copyFile(from, join(outDir, name));
  };
  for (const file of publicFiles) await put(file, join(websiteDir, file));
  await put('anime.js', join(websiteDir, 'node_modules/animejs/dist/bundles/anime.umd.min.js'));
  const html = await readFile(join(websiteDir, 'index.html'), 'utf8');
  await mkdir(join(outDir, 'sand'), { recursive: true });
  await writeFile(join(outDir, 'sand/index.html'), html.replace('<body>', '<body class="sand-theme">'));
  await writeFile(join(outDir, '404.html'), '<!doctype html><title>Not found</title><p>Not found</p>\n'); // or Pages serves index.html for every path

  const redirects = [];
  const releases = [];
  for (const [platform, file] of filenames) {
    const release = await getRelease(downloadsDir, platform);
    releases.push(release);
    if (!release.available) continue;
    if ((await stat(join(downloadsDir, file))).size <= PAGES_FILE_LIMIT) await put(`downloads/${file}`, join(downloadsDir, file));
    else if (downloadBase) redirects.push(`/downloads/${file} ${downloadBase.replace(/\/$/, '')}/${file} 302`);
    else throw Error(`${file} is over Cloudflare Pages' 25 MiB limit: pass the release URL that holds it (PAGES_DOWNLOAD_BASE)`);
  }
  await mkdir(join(outDir, 'downloads'), { recursive: true });
  await writeFile(join(outDir, 'downloads/latest.json'), JSON.stringify({ releases }, null, 2) + '\n');
  const headers = Object.entries(securityHeaders).map(([k, v]) => `  ${k}: ${v}`).join('\n');
  await writeFile(join(outDir, '_headers'), `/*\n${headers}\n/downloads/*\n  Cache-Control: no-cache\n`);
  if (redirects.length) await writeFile(join(outDir, '_redirects'), redirects.join('\n') + '\n');
  return releases;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const outDir = resolve(websiteDir, 'dist');
  for (const r of await buildPages({ outDir, downloadBase: process.env.PAGES_DOWNLOAD_BASE }))
    console.log(r.platform, r.available ? `${r.bytes} bytes` : 'missing');
  console.log('Wrote', outDir);
}
