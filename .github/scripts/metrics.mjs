// The launch metrics, one row per day in metrics.csv. Usage:
//   GITHUB_TOKEN=... REPO=owner/name RELEASES_REPO=owner/releases node metrics.mjs <output dir>
// What it records, all from GitHub's API, with no telemetry from the app:
// - stars and forks
// - installer downloads (all .exe assets) and update checks (downloads of latest.yml). Each running copy of
//   Medusa fetches latest.yml at start and every 4 hours, so the daily rise in update checks is a rough, private
//   stand-in for active installs.
// - over the last 30 days: issues opened, the median hours to a first reply from someone other than the author
//   (bots don't count), pull requests opened and closed, the closure ratio, contributors with a merged pull
//   request, and how many of them had never had one merged before.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const header =
  'date,stars,forks,installer_downloads,update_checks,issues_30d,median_first_reply_hours_30d,prs_opened_30d,prs_closed_30d,pr_closure_ratio_30d,contributors_30d,new_contributors_30d'

const median = (xs) => {
  if (!xs.length) return ''
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

// Turns what the API returned into one CSV row. Kept apart from the fetching so it can be tested.
export function row(date, d) {
  const assets = d.releases.flatMap((r) => r.assets)
  const count = (test) => assets.filter((a) => test(a.name)).reduce((n, a) => n + a.download_count, 0)
  const replies = d.issues.filter((i) => i.first_reply_at).map((i) => (Date.parse(i.first_reply_at) - Date.parse(i.created_at)) / 3600000)
  const hours = median(replies)
  return [
    date,
    d.repo.stargazers_count,
    d.repo.forks_count,
    count((n) => n.endsWith('.exe')),
    count((n) => n === 'latest.yml'),
    d.issues.length,
    hours === '' ? '' : hours.toFixed(1),
    d.prsOpened,
    d.prsClosed,
    d.prsOpened ? (d.prsClosed / d.prsOpened).toFixed(2) : '',
    d.contributors.length,
    d.newContributors.length,
  ].join(',')
}

// Adds or replaces today's row, keeping the rest in date order.
export function upsert(text, line) {
  const rows = new Map(
    (text || '')
      .trim()
      .split('\n')
      .slice(1)
      .filter(Boolean)
      .map((l) => [l.split(',')[0], l]),
  )
  rows.set(line.split(',')[0], line)
  return [header, ...[...rows.keys()].sort().map((k) => rows.get(k))].join('\n') + '\n'
}

async function collect(repo, releasesRepo, token, now) {
  const api = process.env.GITHUB_API_URL || 'https://api.github.com'
  const get = async (path) => {
    const r = await fetch(api + path, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    })
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`)
    return r.json()
  }
  const search = async (q, max = 300) => {
    const items = []
    for (let page = 1; items.length < max; page++) {
      const r = await get(`/search/issues?per_page=100&page=${page}&q=${encodeURIComponent(q)}`)
      items.push(...r.items)
      if (r.items.length < 100) break
    }
    return items
  }
  const since = new Date(now - 30 * 864e5).toISOString().slice(0, 10)
  const human = (u) => u && u.type !== 'Bot'
  const issues = await search(`repo:${repo} is:issue created:>=${since}`, 200)
  for (const i of issues) {
    const comments = await get(`/repos/${repo}/issues/${i.number}/comments?per_page=100`)
    i.first_reply_at = comments.find((c) => human(c.user) && c.user.login !== i.user.login)?.created_at
  }
  const merged = await search(`repo:${repo} is:pr is:merged merged:>=${since}`)
  const contributors = [...new Set(merged.filter((p) => human(p.user)).map((p) => p.user.login))]
  const newContributors = []
  for (const login of contributors) {
    const before = await get(`/search/issues?per_page=1&q=${encodeURIComponent(`repo:${repo} is:pr is:merged author:${login} merged:<${since}`)}`)
    if (before.total_count === 0) newContributors.push(login)
  }
  const total = async (q) => (await get(`/search/issues?per_page=1&q=${encodeURIComponent(q)}`)).total_count
  return {
    repo: await get(`/repos/${repo}`),
    releases: releasesRepo ? await get(`/repos/${releasesRepo}/releases?per_page=100`) : [],
    issues,
    prsOpened: await total(`repo:${repo} is:pr created:>=${since}`),
    prsClosed: await total(`repo:${repo} is:pr is:closed closed:>=${since}`),
    contributors,
    newContributors,
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] || 'metrics'
  const { REPO, RELEASES_REPO, GITHUB_TOKEN } = process.env
  if (!REPO || !GITHUB_TOKEN) {
    console.error('REPO and GITHUB_TOKEN are required')
    process.exit(2)
  }
  const now = Date.now()
  const line = row(new Date(now).toISOString().slice(0, 10), await collect(REPO, RELEASES_REPO, GITHUB_TOKEN, now))
  mkdirSync(out, { recursive: true })
  const file = join(out, 'metrics.csv')
  writeFileSync(file, upsert(existsSync(file) ? readFileSync(file, 'utf8') : '', line))
  console.log(line)
}
