// A finished run as one vertical picture (card.ts), so people can show what their agents did together. Every number is
// the run's own. What could be private stays out: the goal is drawn only when the person turns it on, and the names of
// repositories, branches, files and accounts are never drawn.
import { redact } from './checklist'
import { box, card, compact, duration, ink, plural, text, wrap } from './card'
import { repoUrl } from './star'
import type { Run } from './types'

export type RecapShow = { goal?: boolean; cost?: boolean }
// A run has a recap once it is finished and something in it was done.
export const hasRecap = (run: Run) => ['ready', 'merged'].includes(run.status) && run.tasks.some((t) => t.status === 'accepted')

// "Codex · Work · high" is an agent, the person's own name for the account and its settings: only the first is shown.
const provider = (agent: string) => agent.split(' · ')[0]

// The plain facts the picture shows, also used by tests.
export function recapFacts(run: Run, now = Date.now()) {
  const done = run.tasks.filter((t) => t.status === 'accepted')
  const name = (t: Run['tasks'][number]) => provider(t.agent ?? run.profiles.find((p) => p.id === t.worker)?.provider ?? 'Agent')
  const byAgent = new Map<string, number>()
  for (const t of done) byAgent.set(name(t), (byAgent.get(name(t)) ?? 0) + 1)
  // Tasks one agent finished after another ran out of usage partway: one entry per pair, the biggest first.
  const pickups: { from: string; to: string; tasks: number }[] = []
  for (const t of done) {
    if (!t.relay || t.relayFix) continue
    const from = provider(t.relay), to = name(t)
    if (from === to) continue
    const pair = pickups.find((p) => p.from === from && p.to === to)
    if (pair) pair.tasks++
    else pickups.push({ from, to, tasks: 1 })
  }
  const end = Math.max(run.created, ...done.map((t) => t.finished ?? 0)) || now
  return {
    goal: run.goal,
    done: done.length,
    total: run.tasks.length,
    minutes: Math.max(1, Math.round(((done.length ? end : now) - run.created) / 60000)),
    agents: [...byAgent.entries()].sort((a, b) => b[1] - a[1]),
    lead: run.leadAgent && provider(run.leadAgent),
    pickups: pickups.sort((a, b) => b.tasks - a.tasks),
    decisions: run.decisions?.length ?? 0,
    usd: run.spent?.usd ?? 0,
    tokens: run.spent?.tokens ?? 0,
    cached: run.spent?.cacheRead ?? 0,
  }
}
type Facts = ReturnType<typeof recapFacts>

const pickup = (p: Facts['pickups'][number]) => `${p.to} finished ${plural(p.tasks, 'task')} after ${p.from} hit its usage limit`
// What happened in one line that gives nothing away, for a picture without the goal and for the post beside it.
export function headline(f: Facts) {
  if (f.pickups.length) return pickup(f.pickups[0])
  const names = f.agents.map(([name]) => name)
  if (names.length > 2) return `${names.length} AI agents worked on one goal`
  if (names.length === 2) return `${names[0]} and ${names[1]} worked on one goal`
  return `${names[0] ?? 'An AI agent'} finished ${plural(f.done, 'task')}`
}
export function costLine(f: Pick<Facts, 'usd' | 'tokens' | 'cached'>) {
  const cached = f.tokens ? Math.round((100 * f.cached) / f.tokens) : 0
  return [f.usd > 0 && '$' + f.usd.toFixed(2) + ' reported', f.tokens > 0 && compact(f.tokens) + ' tokens' + (cached ? `, ${cached}% from cache` : '')]
    .filter(Boolean)
    .join(' · ')
}

export function recap(run: Run, { goal = false, cost = true }: RecapShow = {}, mark = '', now = Date.now()): string {
  const f = recapFacts(run, now)
  const parts: string[] = []
  let y = 330
  for (const line of wrap(goal ? redact(f.goal) : headline(f), 24, 4)) {
    parts.push(text(96, y, line, { size: 70, weight: 700 }))
    y += 86
  }
  y += 24
  const stats: [string, string][] = [
    [`${f.done}/${f.total}`, 'tasks done'],
    [String(f.agents.length), f.agents.length === 1 ? 'agent' : 'agents'],
    [duration(f.minutes), 'start to finish'],
  ]
  stats.forEach(([value, label], i) => {
    const x = 96 + i * 304
    parts.push(
      box(x, y, 280, 196),
      text(x + 32, y + 98, value, { size: value.length > 7 ? 44 : 58, weight: 700, fill: ink.mint }),
      text(x + 32, y + 150, label, { size: 32, fill: ink.faint }),
    )
  })
  y += 280
  parts.push(text(96, y, 'The team', { size: 36, weight: 600, fill: ink.faint }))
  y += 32
  for (const [name, count] of f.agents.slice(0, 5)) {
    parts.push(
      box(96, y, 888, 104),
      text(132, y + 66, name + (name === f.lead ? ' · lead' : ''), { size: 42, weight: 600 }),
      text(948, y + 66, plural(count, 'task'), { size: 38, fill: ink.mint, anchor: 'end' }),
    )
    y += 122
  }
  const highlights = [
    // Without the goal, the biggest pickup is already the headline.
    ...f.pickups.slice(goal ? 0 : 1, 2).map(pickup),
    ...(f.decisions ? [`${plural(f.decisions, 'shared decision')} kept the agents in step`] : []),
    ...(cost && costLine(f) ? [costLine(f)] : []),
  ]
  y += 64
  for (const h of highlights) {
    const lines = wrap(h, 46, 2)
    // Kept clear of the address: a run with many agents shows fewer highlights.
    if (y + lines.length * 50 > 1716) break
    for (const line of lines) {
      parts.push(text(96, y, line, { size: 38, fill: ink.muted }))
      y += 50
    }
    y += 16
  }
  return card('Run recap', parts, mark)
}

// The post that goes with the picture. It never holds the goal, whatever the picture shows.
export function recapText(run: Run) {
  const f = recapFacts(run)
  return `${headline(f)}. ${f.done} of ${plural(f.total, 'task')} done in ${duration(f.minutes)}.\n\nMade with Medusa, free and open source:\n${repoUrl}`
}
