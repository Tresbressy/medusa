import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { UsageRings, ringLabel, rings } from '../src/usage-rings'
import { providers, type Probe, type State } from '../src/types'

const probe = (limits: Probe['limits'], extra: Partial<Probe> = {}): Probe => ({
  installed: true,
  limits,
  models: [],
  status: 'Connected',
  updated: 0,
  ...extra,
})

describe('usage rings', () => {
  const probes: State['probes'] = {
    // Codex names its windows from windowDurationMins; the weekly one is lower but isn't the one shown.
    Codex: probe([
      { name: 'codex 5h', left: 72, reset: Date.UTC(2026, 11, 21, 15, 40) },
      { name: 'codex 7d', left: 10 },
    ]),
    // Claude Code reports rateLimitType names; two 5-hour groups count as the tighter one.
    'Claude Code': probe([
      { name: 'five_hour', left: 18 },
      { name: 'five_hour opus', left: 40 },
      { name: 'seven_day', left: 90 },
    ]),
    Cursor: probe([]),
    Antigravity: probe([{ name: 'x 5h', left: 50 }], { status: 'Signed out' }),
    ChatGPT: probe([]),
  }
  it('shows each signed-in agent with only its 5-hour limit, in the app order', () => {
    expect(rings(probes, providers)).toEqual([
      { provider: 'Codex', left: 72, reset: Date.UTC(2026, 11, 21, 15, 40) },
      { provider: 'Claude Code', left: 18, reset: null },
      { provider: 'Cursor', left: null, reset: null },
    ])
  })
  it('leaves out agents that are not installed', () => {
    expect(rings({ Codex: probe([], { installed: false }) }, providers)).toEqual([])
  })
  it('says what each ring means in words', () => {
    expect(ringLabel({ provider: 'Cursor', left: null, reset: null })).toBe('Cursor: 5-hour usage not known yet')
    expect(ringLabel({ provider: 'Codex', left: 72, reset: null })).toBe('Codex: 72% of the 5-hour limit left')
  })
  it('draws a ring per agent with the percentage inside, and marks a low one', () => {
    const html = renderToStaticMarkup(createElement(UsageRings, { list: rings(probes, providers), open: () => {} }))
    expect(html.match(/class="usage-ring"/g)?.length).toBe(3)
    expect(html).toContain('<b>72%</b>')
    expect(html).toContain('<b>18%</b>')
    expect(html).toContain('<b>–</b>')
    expect(html).toMatch(/data-low="true"[^>]*title="Claude Code: 18%/)
    // A ring that is 72 % full leaves 28 % of its circumference undrawn.
    const c = 2 * Math.PI * 15
    expect(html).toContain(`stroke-dashoffset="${c * (1 - 0.72)}"`)
  })
  it('shows nothing when no agent is signed in', () => {
    expect(renderToStaticMarkup(createElement(UsageRings, { list: [], open: () => {} }))).toBe('')
  })
})
