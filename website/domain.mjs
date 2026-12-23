export const aliases = ['support', 'hello', 'security', 'privacy', 'business'];

export function domainName(value) {
  const domain = value.toLowerCase();
  if (domain.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain))
    throw new Error('Expected a bare domain name');
  return domain;
}

export function info(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} · Medusa</title><link rel="stylesheet" href="/site.css"></head>
    <body><main class="wrap info-page"><a href="/">← Medusa</a>
    <h1>${title}</h1>${body}</main></body></html>`;
}

export function configureSite(app, input, mail, dsn) {
  const script = dsn ? '<script src="/diagnostics.js" data-dsn="' + dsn + '" defer></script>' : '';
  const domain = input && domainName(input);
  const origin = domain && 'https://' + domain;
  if (mail && !domain) throw new Error('Contact links require SITE_DOMAIN');
  if (domain) {
    app.use((req, res, next) => {
      if (req.hostname === 'www.' + domain || req.hostname === 'download.' + domain) {
        const path = req.hostname.startsWith('download.') && req.path === '/' ? '/#download' : req.originalUrl;
        return res.redirect(308, origin + path);
      }
      next();
    });
    app.get('/robots.txt', (_, res) => res.type('text').send('User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml\n'));
    app.get('/sitemap.xml', (_, res) => res.type('application/xml').send(
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      ['/', '/privacy'].map(path => '<url><loc>' + origin + path + '</loc></url>').join('') + '</urlset>'));
  }
  app.get('/privacy', (_, res) => res.send(info('Privacy and diagnostics', `
    <p>The website previews run in this browser. The web host and network providers receive request details such as your IP address when you visit or download a file.</p>
    ${dsn ? '<p><label><input id="report-errors" type="checkbox"> Send website errors to Sentry</label></p><p>This browser remembers your choice. Only a fixed error category is sent, along with network request details. Turn this off here anytime.</p>' + script : ''}
    <p>In supported app builds, optional crash reporting is off by default. When enabled, Medusa sends a technical error category, platform and app version to Sentry. The service receives your network address. Reports exclude chat, prompts, files, credentials, screenshots and memory dumps.</p>
    <p>Turn off reporting in Settings on each device to stop future reports. This does not delete previously received reports.</p>
    ${mail ? '<p><a href="mailto:privacy@' + domain + '">Contact us about privacy</a></p>' : ''}`)));
  return html => html.replace('</head>', script + '</head>').replace('<!-- canonical -->', origin ?
    `<link rel="canonical" href="${origin}/"><meta property="og:url" content="${origin}/">` : '')
    .replace('<!-- contacts -->', mail ? '<nav class="contacts" aria-label="Contact">' +
      aliases.map(name => `<a href="mailto:${name}@${domain}">${name[0].toUpperCase() + name.slice(1)}</a>`).join('') + '</nav>' : '');
}
