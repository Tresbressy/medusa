// A run as one HTML file for the people who review its work: the goal, the plan, who did what, every diff and what the
// agents decided. It opens offline, runs no script, loads nothing and asks search engines to stay away. Credentials
// and this PC's paths are taken out; the code itself is in it, so it goes only where the person sends it.
import { esc, plural, site } from './card'
import { progressLabel, progress, redact } from './checklist'
import { costLine, recapFacts } from './recap'
import { repoUrl } from './star'
import type { Run } from './types'

export function replay(run: Run): string {
  const f = recapFacts(run)
  // Longest first, so a worktree inside another folder is replaced whole. Both slash styles, as agents write either.
  const paths = [run.root, run.path, ...run.tasks.map((t) => t.path)]
    .filter((p): p is string => !!p)
    .flatMap((p) => [p, p.replaceAll('\\', '/'), p.replaceAll('/', '\\')])
    .sort((a, b) => b.length - a.length)
  const safe = (s: string) => esc(paths.reduce((out, p) => out.replaceAll(p, '[repository]'), redact(s)))
  const provider = (s = '') => esc(s.split(' · ')[0])
  const diff = (s: string) =>
    safe(s)
      .split('\n')
      .map((l) => (/^\+(?!\+\+ )/.test(l) ? `<ins>${l}</ins>` : /^-(?!-- )/.test(l) ? `<del>${l}</del>` : /^@@/.test(l) ? `<i>${l}</i>` : l))
      .join('\n')
  const tasks = run.tasks.map((t) => {
    const who = [
      t.agent && provider(t.agent),
      t.relay && (t.relayFix ? `fixed ${provider(t.relay)}'s turned-down change` : `picked up from ${provider(t.relay)}`),
      t.attempts > 1 && plural(t.attempts, 'attempt'),
    ].filter(Boolean)
    return `<li><h3>${safe(t.title)}</h3><p class="who">${[t.status === 'accepted' ? 'Accepted' : esc(t.status[0].toUpperCase() + t.status.slice(1)), ...who].join(' · ')}</p>
${t.result ? `<p>${safe(t.result)}</p>` : ''}<p class="ask">Had to: ${safe(t.check)}</p>
${t.diff ? `<details><summary>${t.files[0] === '.' ? 'Whole repository' : esc(plural(t.files.length, 'path')) + ': ' + t.files.map(safe).join(', ')}</summary><pre>${diff(t.diff)}</pre></details>` : ''}</li>`
  })
  const facts = [
    progressLabel(progress(run)),
    f.agents.map(([name]) => esc(name)).join(', '),
    f.lead && `${esc(f.lead)} planned and reviewed`,
    costLine(f),
  ].filter(Boolean)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Medusa run replay</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--card:#f0f1f0;--text:#080e0b;--muted:#535755;--line:#d7d8d8;--add:#dff5e7;--del:#f3e2e0}
@media(prefers-color-scheme:dark){:root{--bg:#080e0b;--card:#171c1a;--text:#fff;--muted:#aeb0af;--line:#303533;--add:#17352a;--del:#3a2220}}
*{box-sizing:border-box}body{margin:0 auto;max-width:860px;padding:32px 20px 64px;background:var(--bg);color:var(--text);font:16px/1.5 Inter,"Segoe UI",system-ui,sans-serif}
h1{font-size:26px;line-height:1.3;white-space:pre-wrap;overflow-wrap:anywhere}h2{margin:36px 0 12px;font-size:18px}h3{margin:0;font-size:16px;overflow-wrap:anywhere}
p{margin:6px 0;overflow-wrap:anywhere}.who,.ask,.facts,footer{color:var(--muted);font-size:14px}ol,ul{margin:0;padding:0;list-style:none}
li{margin:0 0 12px;padding:16px;border:1px solid var(--line);border-radius:14px;background:var(--card)}summary{padding:10px 0;cursor:pointer;font-size:14px;overflow-wrap:anywhere}
pre{overflow:auto;margin:0;padding:12px;border-radius:10px;background:var(--bg);font:13px/1.5 Consolas,ui-monospace,monospace;tab-size:2}
ins,del{display:inline-block;min-width:100%;text-decoration:none}ins{background:var(--add)}del{background:var(--del)}pre i{color:var(--muted);font-style:normal}
footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--line)}a{color:inherit}
</style>
</head>
<body>
<p class="facts">Medusa run replay</p>
<h1>${safe(run.goal)}</h1>
<p class="facts">${facts.join(' · ')}</p>
<h2>Plan and changes</h2>
<ol>
${tasks.join('\n')}
</ol>
${run.decisions?.length ? `<h2>What the agents decided</h2>\n<ul>\n${run.decisions.map((d) => `<li>${safe(d.text)}<p class="who">${provider(d.by)}</p></li>`).join('\n')}\n</ul>` : ''}
${run.testLog ? `<h2>Check: ${esc(run.settings.test)}</h2>\n<pre>${safe(run.testLog)}</pre>` : ''}
<footer>Made with <a href="${esc(repoUrl)}" rel="noreferrer">Medusa</a>, free and open source · ${esc(site)}</footer>
</body>
</html>
`
}
