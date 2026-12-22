// What a benchmark (bench.ts) found, in a form both the main process and the views can read.
import type { CallRole, Power, Spent } from './types'

// The token parts (Spent) come from the CLIs when they report them; `by` splits a Medusa run by what each call was for.
export type Side = Omit<Spent, 'usd' | 'tokens'> & {
  usd: number
  tokens: number
  seconds: number
  passed: number
  total: number
  error?: string
  by?: Partial<Record<CallRole, Spent>>
}
export type Case = { name: string; plain?: Side; medusa?: Side }
// `logs` is the folder holding each case's raw record (the plain call's output, the Medusa run as saved).
export type Bench = { at: number; power: Power; agent: string; running: boolean; cases: Case[]; error?: string; logs?: string }

// The totals the apps show: how much cheaper and faster Medusa was than the plain call (negative when it cost more),
// and how many hidden checks each passed. Only finished cases count, so the numbers are measured, never filled in.
export function summary(b: Bench) {
  const done = b.cases.filter((c) => c.plain && c.medusa)
  const sum = (side: 'plain' | 'medusa', k: keyof Side) => done.reduce((n, c) => n + (Number(c[side]![k]) || 0), 0)
  const saved = (k: 'usd' | 'tokens' | 'seconds') => {
    const a = sum('plain', k)
    return a > 0 ? Math.round((100 * (a - sum('medusa', k))) / a) : null
  }
  return {
    cases: done.length,
    usd: { plain: sum('plain', 'usd'), medusa: sum('medusa', 'usd'), saved: saved('usd') },
    tokens: { plain: sum('plain', 'tokens'), medusa: sum('medusa', 'tokens'), saved: saved('tokens') },
    seconds: { plain: sum('plain', 'seconds'), medusa: sum('medusa', 'seconds'), saved: saved('seconds') },
    passed: { plain: sum('plain', 'passed'), medusa: sum('medusa', 'passed'), total: sum('medusa', 'total') },
  }
}

// The three lines both apps show, worded once here. Cost is in dollars when the plain agent reported a price
// (Claude Code does), else in tokens (Codex reports only those).
export function lines(b: Bench) {
  const s = summary(b)
  if (!s.cases) return []
  const pct = (n: number | null, more: string, less: string) =>
    n === null ? 'Not measured' : n >= 0 ? n + '% ' + less : -n + '% ' + more
  const usd = s.usd.plain > 0
  return [
    {
      label: 'Cost',
      value: pct(usd ? s.usd.saved : s.tokens.saved, 'more', 'less'),
      detail: usd
        ? 'Medusa $' + s.usd.medusa.toFixed(2) + ', plain call $' + s.usd.plain.toFixed(2)
        : 'Medusa ' + s.tokens.medusa.toLocaleString('en-US') + ' tokens, plain call ' + s.tokens.plain.toLocaleString('en-US'),
    },
    {
      label: 'Time',
      value: pct(s.seconds.saved, 'slower', 'faster'),
      detail: 'Medusa ' + Math.round(s.seconds.medusa) + ' s, plain call ' + Math.round(s.seconds.plain) + ' s',
    },
    {
      label: 'Checks passed',
      value: s.passed.medusa + ' of ' + s.passed.total,
      detail: 'Medusa ' + s.passed.medusa + ' of ' + s.passed.total + ', plain call ' + s.passed.plain,
    },
  ]
}

// Where the plain call did better than Medusa, one sentence each, per task and per measure. A published
// benchmark always carries this list, even when it is short, so readers see the losses next to the wins.
export function losses(b: Bench) {
  const out: string[] = []
  const usd = b.cases.some((c) => (c.plain?.usd ?? 0) > 0)
  const cost = (x: Side) => (usd ? '$' + x.usd.toFixed(2) : x.tokens.toLocaleString('en-US') + ' tokens')
  for (const c of b.cases) {
    const p = c.plain
    const m = c.medusa
    if (m?.error) out.push(`${c.name}: the Medusa run did not finish (${m.error}).`)
    if (!p || !m) continue
    if (p.passed > m.passed) out.push(`${c.name}: the plain call passed ${p.passed} of ${p.total} checks, Medusa ${m.passed}.`)
    if (usd ? p.usd < m.usd : p.tokens < m.tokens) out.push(`${c.name}: the plain call cost ${cost(p)}, Medusa ${cost(m)}.`)
    if (p.seconds < m.seconds) out.push(`${c.name}: the plain call took ${Math.round(p.seconds)} s, Medusa ${Math.round(m.seconds)} s.`)
  }
  return out
}

// What a benchmark run is published as: the totals, every task's raw numbers, where Medusa loses, and how it
// was run. `meta` is filled in by the app at export time (versions, platform) so anyone can repeat it.
export type Meta = { app: string; platform: string; exported: number }
const roles: Record<CallRole, string> = { plan: 'planning', work: 'workers', review: 'reviews' }
const num = (n?: number) => (n === undefined ? '-' : n.toLocaleString('en-US'))
const parts = (x: Omit<Spent, 'usd'>) => [x.input, x.cacheWrite, x.cacheRead, x.output, x.calls].map(num).join(' | ')
export function report(b: Bench, meta: Meta) {
  const day = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
  const side = (x?: Side) =>
    x
      ? `$${x.usd.toFixed(2)} | ${x.tokens.toLocaleString('en-US')} | ${Math.round(x.seconds)} s | ${x.passed} of ${x.total}${x.error ? ' (' + x.error.replace(/\|/g, '/') + ')' : ''}`
      : 'not run | | |'
  const lost = losses(b)
  const out = [
    '# Medusa benchmark',
    '',
    `Run on ${day(b.at)} with ${b.agent || 'no agent'} at ${b.power} power, on Medusa ${meta.app} (${meta.platform}). Exported ${day(meta.exported)}.`,
    '',
  ]
  if (b.error) out.push(`The run stopped early: ${b.error}`, '')
  out.push(
    '## Totals',
    '',
    ...lines(b).map((l) => `- **${l.label}:** ${l.value}. ${l.detail}.`),
    '',
    '## Every task',
    '',
    '| Task | Side | Cost | Tokens | Time | Checks passed |',
    '| --- | --- | --- | --- | --- | --- |',
    ...b.cases.flatMap((c) => [`| ${c.name} | Plain call | ${side(c.plain)} |`, `| ${c.name} | Medusa | ${side(c.medusa)} |`]),
    '',
    '## Where the tokens went',
    '',
    'Full-price input, cache writes, cache reads (cheap) and output, as each CLI reported them. A dash: the CLI did not report it.',
    '',
    '| Task | Side | Input | Cache write | Cache read | Output | Calls |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...b.cases.flatMap((c) => [
      ...(c.plain ? [`| ${c.name} | Plain call | ${parts(c.plain)} |`] : []),
      ...(c.medusa ? [`| ${c.name} | Medusa | ${parts(c.medusa)} |`] : []),
      ...Object.entries(c.medusa?.by ?? {}).map(([role, x]) => `| ${c.name} | Medusa · ${roles[role as CallRole]} | ${parts(x!)} |`),
    ]),
    '',
    '## Where Medusa loses',
    '',
    ...(lost.length
      ? lost.map((l) => '- ' + l)
      : !b.cases.some((c) => c.plain && c.medusa)
        ? ['No task finished on both sides, so this run compares nothing.']
        : ['In this run the plain call did not beat Medusa on any task or measure. One run is a small sample, so repeat it before relying on that.']),
    '',
    '## How to repeat it',
    '',
    "In Medusa, open Intelligence, choose Run benchmark, then Export results. The tasks and their hidden checks are in `src/bench-tasks.ts`, and the method is in `docs/BENCHMARK.md`. The files next to this report are each task's raw record: the plain call's output (`*-plain.log`) and the Medusa run as it was saved (`*-medusa.json`).",
    '',
  )
  return out.join('\n')
}
