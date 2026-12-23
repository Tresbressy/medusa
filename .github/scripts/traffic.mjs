// Saves GitHub's traffic numbers before they expire (GitHub keeps only the last 14 days).
// Usage: GITHUB_TOKEN=... REPO=owner/name node traffic.mjs <output dir>
// Writes views.csv and clones.csv (one row per day, updated in place) and referrers.csv and paths.csv
// (one row per source per day this script ran).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const out = process.argv[2] || 'traffic'
const repo = process.env.REPO
const token = process.env.GITHUB_TOKEN
if (!repo || !token) {
  console.error('REPO and GITHUB_TOKEN are required')
  process.exit(2)
}
const get = async (path) => {
  const r = await fetch(`${process.env.GITHUB_API_URL || 'https://api.github.com'}/repos/${repo}/traffic/${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  })
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`)
  return r.json()
}
const csv = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v))
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').slice(1) : [])
const write = (file, header, rows) => writeFileSync(file, [header, ...rows].join('\n') + '\n')

// Daily series: replace any day already saved, since today's numbers grow until the day ends.
const daily = (file, items) => {
  const rows = new Map(read(file).map((line) => [line.split(',')[0], line]))
  for (const d of items) rows.set(d.timestamp.slice(0, 10), [d.timestamp.slice(0, 10), d.count, d.uniques].join(','))
  write(file, 'date,count,uniques', [...rows.keys()].sort().map((k) => rows.get(k)))
}
// Snapshots: GitHub only gives 14-day totals here, so keep one row per item per run day.
const snapshot = (file, header, items, cols) => {
  const today = new Date().toISOString().slice(0, 10)
  const rows = read(file).filter((line) => !line.startsWith(today + ','))
  for (const item of items) rows.push([today, ...cols.map((c) => csv(item[c]))].join(','))
  write(file, header, rows)
}

mkdirSync(out, { recursive: true })
const [views, clones, referrers, paths] = await Promise.all([get('views'), get('clones'), get('popular/referrers'), get('popular/paths')])
daily(join(out, 'views.csv'), views.views)
daily(join(out, 'clones.csv'), clones.clones)
snapshot(join(out, 'referrers.csv'), 'date,referrer,count,uniques', referrers, ['referrer', 'count', 'uniques'])
snapshot(join(out, 'paths.csv'), 'date,path,count,uniques', paths, ['path', 'count', 'uniques'])
console.log(`Saved ${views.views.length} days of views, ${clones.clones.length} of clones, ${referrers.length} referrers, ${paths.length} paths.`)
