// What a benchmark (bench.ts) found, in a form both the main process and the views can read.
import type { Power } from './types'

export type Side = { usd: number; tokens: number; seconds: number; passed: number; total: number; error?: string }
export type Case = { name: string; plain?: Side; medusa?: Side }
export type Bench = { at: number; power: Power; agent: string; running: boolean; cases: Case[]; error?: string }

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
