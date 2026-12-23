// A race: the same goal given to two agents side by side (racing.ts runs it), and the vertical picture (card.ts) that
// shows how it went. Pure, so the main process, the page and the tests share one set of facts and words.
import { redact } from './checklist'
import { box, card, compact, ink, text, wrap } from './card'
import { repoUrl } from './star'
import type { Spent } from './types'

export type Lane = {
  profile: string
  agent: string // "Claude Code · sonnet · high": never the person's own name for the account
  status: 'running' | 'done' | 'failed'
  started: number
  step?: string // the live line while it works
  seconds?: number // the agent's own time: checks and judging come after
  spent?: Spent
  files?: number
  added?: number
  removed?: number
  check?: 'passed' | 'failed' // unset when no check is chosen, or when it fails before anyone changed anything
  log?: string
  error?: string
  path?: string
  commit?: string
  run?: string // the run it became, once taken to Outputs
}
export type Race = {
  id: string
  root: string
  base: string
  branch: string
  goal: string
  test: string
  at: number
  running: boolean
  stage: 'working' | 'checking' | 'judging' | 'done'
  lanes: [Lane, Lane]
  note?: string // why the check does not count, when it does not
  judge?: string // the agent that compared the two changes without knowing whose they were
  winner?: 0 | 1 | 'tie'
  reason?: string
  error?: string
}
export type RaceShow = { goal?: boolean; reason?: boolean }

export const clock = (s: number) => (s < 60 ? Math.round(s) + ' s' : Math.floor(Math.round(s) / 60) + ' min ' + (Math.round(s) % 60) + ' s')
const provider = (agent: string) => agent.split(' · ')[0]
// The provider alone, unless both are the same one: then the model tells them apart.
export function names(r: Pick<Race, 'lanes'>): [string, string] {
  const [a, b] = r.lanes.map((l) => provider(l.agent))
  return a === b ? [r.lanes[0].agent, r.lanes[1].agent] : [a, b]
}

export type Row = { label: string; values: [string, string]; best?: 0 | 1 }
// One row per measure both sides can be compared on. `best` marks the better side; a failed side never has one.
export function rows(r: Race): Row[] {
  const [a, b] = r.lanes
  const over = r.lanes.every((l) => l.status === 'done')
  const least = (x?: number, y?: number): Row['best'] => (over && x !== undefined && y !== undefined && x !== y ? (x < y ? 0 : 1) : undefined)
  const both = (f: (l: Lane) => string): [string, string] => [f(a), f(b)]
  const out: Row[] = [
    { label: 'Time', values: both((l) => (l.status === 'failed' ? 'Did not finish' : l.seconds === undefined ? '…' : clock(l.seconds))), best: least(a.seconds, b.seconds) },
  ]
  const tokens = r.lanes.map((l) => l.spent?.tokens || undefined)
  if (tokens.some(Boolean)) out.push({ label: 'Tokens', values: both((l) => (l.spent?.tokens ? compact(l.spent.tokens) : 'Not reported')), best: least(tokens[0], tokens[1]) })
  // Only Claude Code prices its calls. One price beside a blank would read as "the other was free".
  if (a.spent?.usd && b.spent?.usd) out.push({ label: 'Cost', values: both((l) => '$' + l.spent!.usd.toFixed(2)), best: least(a.spent.usd, b.spent.usd) })
  if (a.check || b.check)
    out.push({
      label: 'Tests',
      values: both((l) => (l.check === 'passed' ? 'Pass' : l.check === 'failed' ? 'Fail' : 'Not run')),
      best: over && a.check !== b.check ? (a.check === 'passed' ? 0 : b.check === 'passed' ? 1 : undefined) : undefined,
    })
  if (r.lanes.some((l) => l.files)) out.push({ label: 'Lines changed', values: both((l) => (l.files ? `+${l.added} −${l.removed}` : '0')) })
  return out
}

export function result(r: Race) {
  const n = names(r)
  if (r.running) return 'Racing'
  if (r.winner === 'tie') return 'Too close to call'
  if (r.winner === undefined) return r.lanes.some((l) => l.status === 'done') ? 'No verdict' : 'Neither finished'
  return r.lanes[1 - r.winner].status === 'failed' ? `Only ${n[r.winner]} finished` : `${n[r.winner]} wins`
}
const judged = (r: Race) => (r.judge ? `Judged by ${provider(r.judge)}, which didn't know whose work it read. ` : '')

export function raceCard(r: Race, { goal = false, reason = false }: RaceShow = {}, mark = ''): string {
  const n = names(r)
  const parts: string[] = []
  let y = 320
  n.forEach((name, i) => {
    const size = name.length > 22 ? 44 : 76
    if (i) {
      parts.push(text(96, y, 'vs', { size: 44, fill: ink.faint }))
      y += 84
    }
    parts.push(text(96, y, name.length > 38 ? name.slice(0, 37) + '…' : name, { size, weight: 700 }))
    y += 70
  })
  y += 20
  for (const line of wrap(goal ? redact(r.goal) : 'Same goal, same repository, one try each.', 44, 3)) {
    parts.push(text(96, y, line, { size: 38, fill: ink.muted }))
    y += 50
  }
  y += 20
  const won = r.winner === 0 || r.winner === 1
  parts.push(box(96, y, 888, 132, won ? ink.mint : ink.surface, won ? ink.mint : ink.line))
  const said = result(r)
  parts.push(text(540, y + 84, said, { size: said.length > 30 ? 38 : 54, weight: 700, fill: won ? ink.bg : ink.text, anchor: 'middle' }))
  y += 200
  const columns = [660, 984]
  const heads = provider(r.lanes[0].agent) === provider(r.lanes[1].agent) ? ['First', 'Second'] : n
  heads.forEach((h, i) => parts.push(text(columns[i], y, h, { size: 32, weight: 600, fill: ink.faint, anchor: 'end' })))
  y += 28
  for (const row of rows(r)) {
    parts.push(`<rect x="96" y="${y}" width="888" height="2" fill="${ink.line}"/>`, text(96, y + 64, row.label, { size: 38, fill: ink.muted }))
    row.values.forEach((v, i) =>
      parts.push(text(columns[i], y + 64, v, { size: v.length > 12 ? 32 : 42, weight: row.best === i ? 700 : 400, fill: row.best === i ? ink.mint : ink.text, anchor: 'end' })),
    )
    y += 98
  }
  y += 70
  // The judge's words give way first on a full card; how it was judged always stays.
  const small = wrap(judged(r) + 'One race on one goal, not a benchmark.', 54, 3)
  const room = Math.floor((1690 - y - small.length * 42) / 50)
  for (const line of reason && r.reason ? wrap(redact(r.reason), 46, 3).slice(0, Math.max(0, room)) : []) {
    parts.push(text(96, y, line, { size: 38, fill: ink.muted }))
    y += 50
  }
  y += 14
  for (const line of small) {
    parts.push(text(96, y, line, { size: 32, fill: ink.faint }))
    y += 42
  }
  return card('Agent race', parts, mark)
}

// The post that goes with the picture: never the goal or the judge's words.
export function raceText(r: Race) {
  const lines = rows(r).slice(0, 2).map((x) => `${x.label}: ${x.values[0]} vs ${x.values[1]}`)
  return `${names(r).join(' vs ')} on the same goal.\n${lines.join('\n')}\n${result(r)}. One race, not a benchmark.\n\nRaced in Medusa, free and open source:\n${repoUrl}`
}
