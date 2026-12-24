import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { filenames, getRelease } from './releases.mjs';
import { publicFiles, securityHeaders } from './server.mjs';

// The site as plain files for Cloudflare Pages (checklist #23): `npm run pages`, then `npx wrangler pages deploy dist`.
// `npm run pages:before-release` builds the version for before the first public release.
// Pages runs no server, so this writes what server.mjs works out per request: the security headers (_headers), the
// sand page, anime.js, and downloads/latest.json, which downloads.js reads when /api/releases isn't there.
const websiteDir = fileURLToPath(new URL('.', import.meta.url));
export const PAGES_FILE_LIMIT = 25 * 1024 * 1024; // Cloudflare Pages refuses bigger files

// What the pages say until the first public release: no download buttons, no links to the repository while it is
// private, no contact placeholder, and no code signing policy, which is still a draft. Every edit has to find its text,
// so a page that changes can't go out half edited.
export function beforeRelease(file, html) {
  const edit = (from, to) => {
    if (typeof from === 'string' ? !html.includes(from) : !from.test(html)) throw Error(`${file} no longer has ${from}: update beforeRelease in website/pages.mjs`);
    if (from.global) from.lastIndex = 0; // test() moved it
    html = html.replace(from, to);
  };
  if (file === 'index.html') {
    edit('  <script src="downloads.js" defer></script>\n', '');
    edit('<a href="downloads/Medusa.apk" data-apk download>Android APK</a>', '');
    edit(/(<a class="pill primary head-download" href="#download">)Download /, '$1Coming soon ');
    edit(/<a class="(pill \w+)" href="downloads\/Medusa-Setup\.exe" download>(<svg.*?<\/svg>) [^<]+<\/a>/g, '<span class="$1" role="link" aria-disabled="true">$2 Windows app coming soon</span>');
    edit(/<a class="(pill \w+)" href="downloads\/Medusa\.apk" data-apk download>(<svg.*?<\/svg>) [^<]+<\/a>/g, '<span class="$1" role="link" aria-disabled="true">$2 Android app coming soon</span>');
    edit('<h2>Get Medusa.</h2>', '<h2>Medusa is coming soon.</h2>');
    edit('Install the desktop app, then pair your Android phone.', 'Both apps will be here to download when the first public version is out.');
    edit(/ *<p class="download-note">.*<\/p>\n/, '');
  } else {
    edit(/<p>(?=(This policy covers|These terms cover) )/, '<p><strong>Medusa isn’t released yet.</strong> Its source code and the files named on this page will be public with the first release.</p>\n<p>');
    edit(' Contact: [PRIVACY CONTACT EMAIL].', ' A contact address will be listed here before the first release.');
    html = html.replace('Write to [PRIVACY CONTACT EMAIL], and', 'Write to the contact address, once it is listed above, and');
    html = html.replace(/<a href="https:\/\/github\.com\/Tresbressy\/medusa\/[^"]*">(.*?)<\/a>/g, '$1');
  }
  edit('<a href="/code-signing">Code signing policy</a>', '');
  const left = html.match(/\[[A-Z ]*EMAIL\]|href="(?:downloads\/|https:\/\/github\.com\/Tresbressy)[^"]*/);
  if (left) throw Error(`${file} still has ${left[0]}`);
  return html;
}

// downloadBase: where builds over the limit live, such as a GitHub release; /downloads/<file> redirects there.
export async function buildPages({ outDir, downloadsDir = resolve(websiteDir, 'downloads'), downloadBase = '', released = true } = {}) {
  await rm(outDir, { recursive: true, force: true });
  const put = async (name, from) => {
    await mkdir(dirname(join(outDir, name)), { recursive: true });
    await copyFile(from, join(outDir, name));
  };
  for (const file of publicFiles) {
    if (released) await put(file, join(websiteDir, file));
    else if (['index.html', 'privacy.html', 'terms.html'].includes(file)) await writeFile(join(outDir, file), beforeRelease(file, await readFile(join(websiteDir, file), 'utf8')));
    else if (!['code-signing.html', 'downloads.js'].includes(file)) await put(file, join(websiteDir, file));
  }
  await put('anime.js', join(websiteDir, 'node_modules/animejs/dist/bundles/anime.umd.min.js'));
  const html = await readFile(join(outDir, 'index.html'), 'utf8');
  await writeFile(join(outDir, 'sand.html'), html.replace('<body>', '<body class="sand-theme">'));
  await writeFile(join(outDir, '404.html'), '<!doctype html><title>Not found</title><p>Not found</p>\n'); // or Pages serves index.html for every path

  const redirects = [];
  const releases = [];
  for (const [platform, file] of released ? filenames : []) {
    const release = await getRelease(downloadsDir, platform);
    releases.push(release);
    if (!release.available) continue;
    if ((await stat(join(downloadsDir, file))).size <= PAGES_FILE_LIMIT) await put(`downloads/${file}`, join(downloadsDir, file));
    else if (downloadBase) redirects.push(`/downloads/${file} ${downloadBase.replace(/\/$/, '')}/${file} 302`);
    else throw Error(`${file} is over Cloudflare Pages' 25 MiB limit: pass the release URL that holds it (PAGES_DOWNLOAD_BASE)`);
  }
  if (released) {
    await mkdir(join(outDir, 'downloads'), { recursive: true });
    await writeFile(join(outDir, 'downloads/latest.json'), JSON.stringify({ releases }, null, 2) + '\n');
  }
  const headers = Object.entries(securityHeaders).map(([k, v]) => `  ${k}: ${v}`).join('\n');
  await writeFile(join(outDir, '_headers'), `/*\n${headers}\n/downloads/*\n  Cache-Control: no-cache\n`);
  if (redirects.length) await writeFile(join(outDir, '_redirects'), redirects.join('\n') + '\n');
  return releases;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const outDir = resolve(websiteDir, 'dist');
  for (const r of await buildPages({ outDir, downloadBase: process.env.PAGES_DOWNLOAD_BASE, released: !process.argv.includes('--before-release') }))
    console.log(r.platform, r.available ? `${r.bytes} bytes` : 'missing');
  console.log('Wrote', outDir);
}
