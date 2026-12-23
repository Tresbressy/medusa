import { describe, expect, it } from 'vitest'
import { recap, recapFacts, wrap } from '../src/recap'
import type { Run, Task } from '../src/types'

const task = (id: string, agent: string, extra: Partial<Task> = {}): Task => ({
  id,
  title: 'Step ' + id,
  files: [],
  depends: [],
  check: '',
  skill: 'Backend',
  minutes: 5,
  status: 'accepted',
  attempts: 1,
  agent,
  finished: 0,
  ...extra,
})
const run = (extra: Partial<Run> = {}): Run =>
  ({
    id: 'r1',
    root: '',
    base: '',
    branch: '',
    path: '',
    goal: 'Add dark mode & a settings page <fast>',
    settings: {} as Run['settings'],
    profiles: [],
    lead: 'p1',
    leadAgent: 'Claude Code · opus · high',
    created: 0,
    status: 'ready',
    note: '',
    head: '',
    tasks: [
      task('t1', 'Claude Code · opus', { finished: 30 * 60000 }),
      task('t2', 'Codex · high', { finished: 42 * 60000, relay: 'Claude Code' }),
      task('t3', 'Codex · high', { finished: 20 * 60000 }),
      task('t4', 'Codex', { status: 'blocked' }),
    ],
    decisions: [{ text: 'ids are camelCase', by: 'Codex', task: 't3', at: 1 }],
    spent: { usd: 1.5, tokens: 1000 },
    ...extra,
  }) as Run

describe('run recap image', () => {
  it('counts what the run did, by agent', () => {
    const f = recapFacts(run())
    expect(f.done).toBe(3)
    expect(f.total).toBe(4)
    expect(f.minutes).toBe(42)
    expect(f.agents).toEqual([
      ['Codex', 2],
      ['Claude Code', 1],
    ])
    expect(f.lead).toBe('Claude Code')
    expect(f.relays).toEqual([{ from: 'Claude Code', to: 'Codex' }])
    expect(f.decisions).toBe(1)
  })
  it('is a 1080 × 1920 SVG with the goal escaped and the highlights written out', () => {
    const svg = recap(run())
    expect(svg).toMatch(/^<svg [^>]*width="1080" height="1920"/)
    expect(svg).toContain('Add dark mode &amp; a')
    expect(svg).toContain('&lt;fast&gt;')
    expect(svg).not.toContain('<fast>')
    expect(svg).toContain('3/4')
    expect(svg).toContain('Claude Code · lead')
    expect(svg).toContain("Codex picked up Claude Code&#39;s work after")
    expect(svg).toContain('1 shared decision kept the agents')
    expect(svg).toContain('$1.50 of agent usage')
    expect(svg).toContain('github.com/Tresbressy/medusa')
  })
  it('wraps a long goal into at most four lines', () => {
    const lines = wrap('word '.repeat(60), 24, 4)
    expect(lines).toHaveLength(4)
    expect(lines.every((l) => l.length <= 24)).toBe(true)
    expect(lines[3].endsWith('…')).toBe(true)
    expect(wrap('a'.repeat(50), 24, 4)).toEqual(['a'.repeat(23) + '…'])
  })
})

describe('recap strips', () => {
  it('shows one quarter of the picture per strip, so no window is taller than a screen', async () => {
    const { strip } = await import('../src/recap-image')
    const svg = recap(run())
    expect(strip(svg, 0)).toMatch(/width="1080" height="480" viewBox="0 0 1080 480"/)
    expect(strip(svg, 3)).toMatch(/viewBox="0 1440 1080 480"/)
    expect(() => strip('<svg/>', 0)).toThrow()
  })
})
