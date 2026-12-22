import { describe, expect, it } from 'vitest'
import { wrap } from '../src/card'
import { recap, recapFacts } from '../src/recap'
import { repoUrl } from '../src/star'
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
    expect(f.pickups).toEqual([{ from: 'Claude Code', to: 'Codex', tasks: 1 }])
    expect(f.decisions).toBe(1)
  })
  it('counts only work picked up after a usage limit, not patches the review sent back', () => {
    const tasks = [
      task('t1', 'Codex · high', { relay: 'Claude Code' }),
      task('t2', 'Codex · high', { relay: 'Claude Code · Work' }),
      task('t3', 'Codex', { relay: 'Claude Code', relayFix: true }),
      task('t4', 'Codex', { relay: 'Claude Code', status: 'blocked' }),
      task('t5', 'Codex · high', { relay: 'Codex' }),
    ]
    expect(recapFacts(run({ tasks })).pickups).toEqual([{ from: 'Claude Code', to: 'Codex', tasks: 2 }])
    expect(recap(run({ tasks }))).toContain('Codex finished 2 tasks')
  })
  it('is a 1080 × 1920 SVG with the address drawn in it and the goal left out', () => {
    const svg = recap(run({ root: 'C:/acme', branch: 'medusa/acme', tasks: [...run().tasks, task('t5', 'Codex · Acme account')] }))
    expect(svg).toMatch(/^<svg [^>]*width="1080" height="1920"/)
    expect(svg).toContain('Codex finished 1 task')
    expect(svg).toContain('4/5')
    expect(svg).toContain('Claude Code · lead')
    expect(svg).toContain('1 shared decision kept the agents')
    expect(svg).toContain('$1.50 reported · 1k tokens')
    expect(svg).toContain(repoUrl.replace('https://', ''))
    expect(svg).not.toMatch(/dark mode|acme/i)
  })
  it('shows the goal only when asked, escaped and without credentials, and can leave the cost out', () => {
    const svg = recap(run(), { goal: true, cost: false })
    expect(svg).toContain('Add dark mode &amp; a')
    expect(svg).toContain('&lt;fast&gt;')
    expect(svg).not.toContain('<fast>')
    expect(svg).not.toContain('tokens')
    // The pickup moves from the headline to the list.
    expect(svg).toContain('Codex finished 1 task after Claude Code')
    expect(recap(run({ goal: 'Use API_KEY=' + ['sk', 'live', '1234567890'].join('_') }), { goal: true })).not.toContain('sk_live')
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
    const { strip } = await import('../src/card-image')
    const svg = recap(run())
    expect(strip(svg, 0)).toMatch(/width="1080" height="480" viewBox="0 0 1080 480"/)
    expect(strip(svg, 3)).toMatch(/viewBox="0 1440 1080 480"/)
    expect(() => strip('<svg/>', 0)).toThrow()
  })
})
