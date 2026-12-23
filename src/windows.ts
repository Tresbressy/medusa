// Usage windows by kind (5-hour, weekly, others), shared by the phone snapshot (remote.ts) and the app's usage rings.
import type { Limit } from './types'

// A usage window as the phone shows it. `window` is "5h", "week" or a short name for any other limit.
export type Window = { window: string; label: string; left: number | null; reset: number | null }
const named: { window: string; label: string; match: RegExp }[] = [
  // quota() names Codex windows "… 5h" / "… 7d" from windowDurationMins; Claude's rateLimitType is five_hour / seven_day.
  { window: '5h', label: '5-hour', match: /(?:^|[\s_-])(?:5h|5[\s_-]?hours?|five[\s_-]?hours?|300m)$/i },
  { window: 'week', label: 'Weekly', match: /(?:^|[\s_-])(?:7d|7[\s_-]?days?|seven[\s_-]?days?|weekly|week|10080m)$/i },
]
const human = (name: string) => {
  const s = name
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Claude's model-specific windows: seven_day_opus reads "Opus weekly".
    .replace(/^seven day (.+)$/i, '$1 weekly')
    .replace(/^five hour (.+)$/i, '$1 5-hour')
    .slice(0, 24)
  return s ? s[0].toUpperCase() + s.slice(1) : 'Usage'
}
// Provider limits as at most four windows: 5-hour, then weekly, then the others. Several limits for one window
// (e.g. per model group) count as the tightest one. The tightest window always stays in the list, in the last place
// if the cap would drop it, so the snapshot's `left` is always the smallest `left` listed.
export function windows(limits: Limit[], most = 4): Window[] {
  const out: (Window & { order: number })[] = []
  for (const l of limits) {
    if (!l || typeof l.name !== 'string') continue
    const kind = named.findIndex((k) => k.match.test(l.name.trim()))
    const label = kind >= 0 ? named[kind].label : human(l.name)
    const w: Window & { order: number } = {
      window: kind >= 0 ? named[kind].window : label.toLowerCase().slice(0, 16),
      label,
      left: typeof l.left === 'number' && Number.isFinite(l.left) ? Math.max(0, Math.min(100, Math.floor(l.left))) : null,
      reset: typeof l.reset === 'number' && Number.isFinite(l.reset) && l.reset > 0 ? l.reset : null,
      order: kind >= 0 ? kind : named.length,
    }
    const same = out.findIndex((o) => o.window === w.window)
    if (same < 0) out.push(w)
    else if (w.left !== null && (out[same].left === null || w.left < out[same].left!)) out[same] = w
  }
  const sorted = out.sort((a, b) => a.order - b.order)
  const kept = sorted.slice(0, most)
  const low = tightest(sorted)
  if (low !== null && tightest(kept) !== low && kept.length) kept[kept.length - 1] = sorted.find((w) => w.left === low)!
  return kept.map(({ order, ...w }) => w)
}
export const tightest = (ws: Window[]) => {
  const known = ws.flatMap((w) => (w.left === null ? [] : [w.left]))
  return known.length ? Math.min(...known) : null
}

// The 5-hour window of one agent's limits, or null when the agent reports none.
export const fiveHour = (limits: Limit[] | undefined) => windows(limits ?? [], 99).find((w) => w.window === '5h') ?? null
