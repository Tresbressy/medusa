import { configureSite, info } from './domain.mjs';
import express from 'express';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { filenames, getRelease } from './releases.mjs';

const websiteDir = fileURLToPath(new URL('.', import.meta.url));
const publicFiles = [
  'diagnostics.js', 'motion.js', 'downloads.js', 'remote.js', 'remote.css',
  'site.css', 'site.js', 'desktop.css', 'desktop.js', 'phone.css', 'phone.js',
  'assets/mark.svg', 'assets/medusa.svg', 'assets/OFL.txt',
  'assets/Inter-Medium.otf', 'assets/Inter-Regular.otf', 'assets/Inter-SemiBold.otf',
  'assets/InterDisplay-Bold.otf', 'assets/InterDisplay-SemiBold.otf',
];

export function createApp({ dsn = process.env.MEDUSA_WEBSITE_DSN ?? '', domain = process.env.SITE_DOMAIN, mail = process.env.CONTACTS_READY === 'true', downloadsDir = resolve(websiteDir, 'downloads') } = {}) {
  if (dsn && !/^https:\/\/[a-f0-9]{32}@[a-z0-9.-]+\.ingest(?:\.[a-z]+)?\.sentry\.io\/\d+$/.test(dsn))
    throw Error('Invalid website DSN');
  const connect = dsn ? "; connect-src 'self' " + new URL(dsn).origin : '';
  const app = express();
  app.disable('x-powered-by');
  app.enable('strict routing');
  app.enable('case sensitive routing');

  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'" + connect,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });

  const render = configureSite(app, domain, mail, dsn);
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/releases', async (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    const releases = await Promise.all(Array.from(filenames.keys(), platform => getRelease(downloadsDir, platform)));
    res.json({ releases });
  });

  app.get(['/', '/index.html', '/sand'], async (req, res) => {
    const html = render(await readFile(resolve(websiteDir, 'index.html'), 'utf8'));
    res.type('html').send(req.path === '/sand' ? html.replace('<body>', '<body class="sand-theme">') : html);
  });
  app.get('/anime.js', (_req, res) => {
    res.sendFile('node_modules/animejs/dist/bundles/anime.umd.min.js', { root: websiteDir });
  });
  app.get('/sand/', (_req, res) => res.redirect('/sand'));
  for (const file of publicFiles) {
    app.get(`/${file}`, (_req, res) => res.sendFile(file, { root: websiteDir, maxAge: '1h' }));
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

  app.use((req, res) => {
    res.status(404);
    if (req.get('accept')?.includes('text/html')) return res.send(info('Page not found', '<p>Check the address or return to the homepage.</p>'));
    res.json({ error: 'Not found' });
  });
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
