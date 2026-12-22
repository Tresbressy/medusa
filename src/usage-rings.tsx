import React from 'react'
import { Logo } from './logo'
import { fiveHour } from './windows'
import type { Probe, Provider, State } from './types'

// What one ring shows: an agent and how much of its 5-hour limit is left. `left` is null while the agent hasn't
// reported one yet (Claude Code reports its limits during a run).
export type Ring = { provider: Provider; left: number | null; reset: number | null }

// Every signed-in agent CLI, in the app's order. ChatGPT is a manual handoff with no limit to read, and
// a shared model has a daily or monthly limit instead.
export function rings(probes: State['probes'], order: readonly Provider[]): Ring[] {
  return order.flatMap((provider) => {
    const q: Probe | undefined = probes[provider]
    if (['ChatGPT', 'Open model'].includes(provider) || !q?.installed || q.status === 'Signed out') return []
    const w = fiveHour(q.limits)
    return [{ provider, left: w?.left ?? null, reset: w?.reset ?? null }]
  })
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export function ringLabel(r: Ring) {
  if (r.left === null) return `${r.provider}: 5-hour usage not known yet`
  return `${r.provider}: ${r.left}% of the 5-hour limit left` + (r.reset ? `, resets at ${time(r.reset)}` : '')
}

const R = 15
const C = 2 * Math.PI * R
// Glanceable usage in the corner: each agent's mark next to a ring that empties as its 5-hour limit is used.
export function UsageRings({ list, open }: { list: Ring[]; open: () => void }) {
  if (!list.length) return null
  return (
    <button className="usage-rings" onClick={open} title="Open Accounts" aria-label="5-hour usage left. Open Accounts">
      {list.map((r) => {
        const low = r.left !== null && r.left <= 20
        return (
          <span key={r.provider} className="usage-ring" data-low={low || undefined} title={ringLabel(r)}>
            <Logo name={r.provider} />
            <span className="ring">
              <svg viewBox="0 0 36 36" aria-hidden>
                <circle className="ring-track" cx="18" cy="18" r={R} />
                {r.left !== null && (
                  <circle
                    className="ring-fill"
                    cx="18"
                    cy="18"
                    r={R}
                    strokeDasharray={C}
                    strokeDashoffset={C * (1 - r.left / 100)}
                    transform="rotate(-90 18 18)"
                  />
                )}
              </svg>
              <b data-full={r.left === 100 || undefined}>{r.left === null ? '–' : r.left + '%'}</b>
            </span>
            <span className="sr-only">{ringLabel(r)}</span>
          </span>
        )
      })}
    </button>
  )
}
