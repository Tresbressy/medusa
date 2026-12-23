import express from 'express';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { filenames, getRelease } from './releases.mjs';

const websiteDir = fileURLToPath(new URL('.', import.meta.url));
export const publicFiles = [
  'motion.js', 'downloads.js', 'remote.js', 'remote.css',
  'index.html', 'privacy.html', 'terms.html', 'code-signing.html', 'site.css', 'site.js', 'desktop.css', 'desktop.js', 'phone.css', 'phone.js',
  'assets/mark.svg', 'assets/medusa.svg', 'assets/OFL.txt',
  'assets/Inter-Medium.otf', 'assets/Inter-Regular.otf', 'assets/Inter-SemiBold.otf',
  'assets/InterDisplay-Bold.otf', 'assets/InterDisplay-SemiBold.otf',
];

// Also written into _headers by pages.mjs, so Cloudflare Pages sends the same ones.
export const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

export function createApp({ downloadsDir = resolve(websiteDir, 'downloads') } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.enable('strict routing');
  app.enable('case sensitive routing');

  app.use((_req, res, next) => {
    res.set(securityHeaders);
    next();
  });

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/releases', async (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    const releases = await Promise.all(Array.from(filenames.keys(), platform => getRelease(downloadsDir, platform)));
    res.json({ releases });
  });

  app.get('/', (_req, res) => res.sendFile('index.html', { root: websiteDir }));
  // The privacy policy, terms and code signing policy, written from their .md files by legal.mjs.
  app.get('/privacy', (_req, res) => res.sendFile('privacy.html', { root: websiteDir }));
  app.get('/terms', (_req, res) => res.sendFile('terms.html', { root: websiteDir }));
  app.get('/code-signing', (_req, res) => res.sendFile('code-signing.html', { root: websiteDir }));
  app.get('/anime.js', (_req, res) => {
    res.sendFile('node_modules/animejs/dist/bundles/anime.umd.min.js', { root: websiteDir });
  });
  app.get('/sand/', (_req, res) => res.redirect('/sand'));
  app.get('/sand', async (_req, res) => {
    const html = await readFile(resolve(websiteDir, 'index.html'), 'utf8');
    res.type('html').send(html.replace('<body>', '<body class="sand-theme">'));
  });
  for (const file of publicFiles) {
    app.get(`/${file}`, (_req, res) => res.sendFile(file, { root: websiteDir }));
  }
  // Written by `npm run latest`; the API above is the live answer, this is the copy static hosts serve.
  app.get('/downloads/latest.json', (_req, res, next) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile('latest.json', { root: resolve(downloadsDir) }, error => error && next(error));
  });
  for (const [platform, file] of filenames) {
    app.get(`/downloads/${file}`, async (_req, res, next) => {
      res.set('Cache-Control', 'no-cache');
      const release = await getRelease(downloadsDir, platform);
      if (!release.available) return res.status(404).json({ error: 'Build unavailable' });
      res.download(file, file, { root: resolve(downloadsDir), cacheControl: false }, error => {
        if (error) next(error);
      });
    });
  }

  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    if (error.headers) res.set(error.headers);
    if (status === 500) console.error(error);
    res.removeHeader('Content-Disposition');
    res.status(status).json({ error: status === 500 ? 'Internal server error' : 'Not found or unavailable' });
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 4173);
  const server = createApp().listen(port, host, error => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
      return;
    }
    console.log(`Medusa website listening on http://${host}:${server.address().port}`);
  });
}
