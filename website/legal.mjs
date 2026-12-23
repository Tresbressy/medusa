// Writes privacy.html, terms.html and code-signing.html from the repository's PRIVACY.md, TERMS.md and
// docs/CODE_SIGNING.md, so the website and the repository always say the same thing. `node legal.mjs` regenerates
// them; `node legal.mjs --check` fails when a page is out of date. Handles only what those files use: headings,
// paragraphs, lists, numbered lists that start at 1, quotes, tables, bold, inline code and links.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const websiteDir = fileURLToPath(new URL('.', import.meta.url));
const repo = join(websiteDir, '..');
const github = 'https://github.com/Tresbressy/medusa/blob/main/';

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Relative links start from the folder of the file they are in (source). Links to other repository files go to
// GitHub, since only the files in `pages` are on the website.
const href = (url, source) => {
  if (/^https:\/\//.test(url)) return url;
  const path = posix.join(posix.dirname(source), url);
  const own = pages.find(([, , file]) => file === path);
  return own ? '/' + own[0].replace('.html', '') : github + path;
};

export function inline(text, source = '') {
  const parts = [];
  const out = escape(text)
    .replace(/`([^`]+)`/g, (_m, code) => `\u0000${parts.push(`<code>${code}</code>`) - 1}\u0000`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, url) => `<a href="${escape(href(url.replace(/&amp;/g, '&'), source))}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i) => parts[i]);
}

export function render(markdown, source = '') {
  const html = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
    } else if (/^#{1,3} /.test(line)) {
      const level = line.match(/^#+/)[0].length;
      html.push(`<h${level}>${inline(line.slice(level + 1), source)}</h${level}>`);
      i++;
    } else if (line.startsWith('- ')) {
      const items = [];
      while (i < lines.length && lines[i].startsWith('- ')) items.push(`<li>${inline(lines[i++].slice(2), source)}</li>`);
      html.push(`<ul>${items.join('')}</ul>`);
    } else if (/^\d+\. /.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) items.push(`<li>${inline(lines[i++].replace(/^\d+\. /, ''), source)}</li>`);
      html.push(`<ol>${items.join('')}</ol>`);
    } else if (line.startsWith('>')) {
      const quote = [];
      while (i < lines.length && lines[i].startsWith('>')) quote.push(lines[i++].replace(/^> ?/, ''));
      html.push(`<blockquote>${render(quote.join('\n'), source)}</blockquote>`);
    } else if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const cells = (row) => row.slice(1, -1).split(' | ').map((c) => c.trim());
      const head = cells(rows[0]).map((c) => `<th>${inline(c, source)}</th>`).join('');
      const body = rows.slice(2).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c, source)}</td>`).join('')}</tr>`).join('');
      html.push(`<div class="legal-table"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`);
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#|- |\d+\. |>|\|)/.test(lines[i])) para.push(lines[i++]);
      html.push(`<p>${inline(para.join(' '), source)}</p>`);
    }
  }
  return html.join('\n');
}

export function page(title, markdown, source = '') {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#080e0b">
  <title>${escape(title)} — Medusa</title>
  <link rel="icon" href="assets/medusa.svg">
  <link rel="stylesheet" href="site.css">
</head>
<body class="legal">
  <header class="wrap legal-head"><a class="brand" href="/"><img src="assets/medusa.svg" width="30" height="30" alt="">Medusa</a></header>
  <main class="wrap legal-body">
<!-- Generated from the repository by website/legal.mjs. Edit the .md file, not this page. -->
${render(markdown, source)}
  </main>
  <footer class="site-foot wrap"><nav aria-label="Footer navigation"><a href="/">Home</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/code-signing">Code signing policy</a></nav></footer>
</body>
</html>
`;
}

export const pages = [
  ['privacy.html', 'Privacy policy', 'PRIVACY.md'],
  ['terms.html', 'Terms of use', 'TERMS.md'],
  ['code-signing.html', 'Code signing policy', 'docs/CODE_SIGNING.md'],
];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const [file, title, source] of pages) {
    const want = page(title, readFileSync(join(repo, source), 'utf8'), source);
    const path = join(websiteDir, file);
    if (!check) writeFileSync(path, want);
    else if (readFileSync(path, 'utf8') !== want) {
      console.error(`website/${file} is out of date: run \`node website/legal.mjs\` and commit it.`);
      stale++;
    }
  }
  if (stale) process.exit(1);
  console.log(check ? 'Legal pages are current.' : `Wrote ${pages.map(([file]) => file).join(', ')}.`);
}
