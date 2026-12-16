import { describe, expect, it } from 'vitest'
import { elapsed } from '../src/feed'
import { activeIndex, filterCommands, optionId, step, type Command } from '../src/palette'
import { leftLabel, summarize } from '../src/history'
import type { Run, State } from '../src/types'

const cmd = (id: string, label: string, extra: Partial<Command> = {}): Command => ({ id, label, run: () => {}, ...extra })
const cmds = [
  cmd('a', 'New run', { hint: 'Start a plan' }),
  cmd('b', 'Open Settings', { disabled: true }),
  cmd('c', 'Toggle theme'),
  cmd('d', 'Pause run', { disabled: true }),
]

describe('palette', () => {
  it('filters label and hint case-insensitively; empty query keeps all', () => {
    expect(filterCommands(cmds, '').length).toBe(4)
    expect(filterCommands(cmds, '  ').length).toBe(4)
    expect(filterCommands(cmds, 'SETTINGS').map((c) => c.id)).toEqual(['b'])
    expect(filterCommands(cmds, 'plan').map((c) => c.id)).toEqual(['a'])
    expect(filterCommands(cmds, 'run').map((c) => c.id)).toEqual(['a', 'd'])
    expect(filterCommands(cmds, 'zzz')).toEqual([])
  })
  it('step skips disabled items and wraps', () => {
    expect(step(cmds, 0, 1)).toBe(2)
    expect(step(cmds, 2, 1)).toBe(0)
    expect(step(cmds, 0, -1)).toBe(2)
    expect(step(cmds, -1, 1)).toBe(0)
    expect(step([cmds[1]], 0, 1)).toBe(-1)
    expect(step([], -1, 1)).toBe(-1)
  })
})

describe('feed', () => {
  it('formats elapsed time', () => {
    expect(elapsed(0)).toBe('00:00')
    expect(elapsed(65_999)).toBe('01:05')
    expect(elapsed(3_725_000)).toBe('1:02:05')
    expect(elapsed(-5000)).toBe('00:00')
  })
})

const profile = (id: string, provider: any) => ({ id, provider, label: id, model: '', monitor: false, allowUnknown: false })
const task = (status: string, worker: string | undefined, attempts: number) =>
  ({ id: Math.random() + '', title: 't', files: [], depends: [], check: '', skill: 'Backend', minutes: 1, status, worker, attempts }) as any
const run = (id: string, over: Partial<Run> = {}) =>
  ({ id, root: 'C:\\proj', goal: id, created: 1000, status: 'merged', profiles: [], tasks: [], ...over }) as Run
const state = (runs: Run[], events: State['events'] = []) => ({ root: 'c:/proj/', runs, events }) as unknown as State

describe('history summarize', () => {
  it('handles zero runs', () => {
    const s = summarize(state([]))
    expect(s).toMatchObject({ rows: [], completed: 0, calls: 0, avg: null, success: [] })
  })
  it('counts calls, completion, duration and per-provider success', () => {
    const a = run('a', {
      created: 1000,
      profiles: [profile('p1', 'Codex'), profile('p2', 'Claude Code')],
      tasks: [task('accepted', 'p1', 2), task('blocked', 'p1', 3), task('accepted', 'p2', 1), task('queued', undefined, 0)],
    })
    const b = run('b', { created: 5000, status: 'active', tasks: [task('running', 'gone', 1)], ...{ finished: 9000 } })
    const s = summarize(state([a, b, run('other', { root: 'D:\\else' })], [
      { at: 4000, message: 'x', run: 'a' },
      { at: 2000, message: 'y', run: 'a' },
    ]))
    expect(s.rows.map((r) => r.run.id)).toEqual(['b', 'a'])
    expect(s.completed).toBe(1)
    expect(s.calls).toBe(7)
    expect(s.avg).toBe((3000 + 4000) / 2)
    expect(s.success).toEqual([
      { provider: 'Codex', accepted: 1, attempted: 2, rate: 0.5 },
      { provider: 'Claude Code', accepted: 1, attempted: 1, rate: 1 },
    ])
    expect(s.rows[1].providers).toEqual(['Codex', 'Claude Code'])
  })
  it('survives legacy runs and has no duration without events or finished', () => {
    const legacy = { id: 'old', root: 'C:\\proj', goal: 'old', status: 'cancelled' } as unknown as Run
    const s = summarize(state([legacy]))
    expect(s.rows[0]).toMatchObject({ calls: 0, duration: null, providers: [] })
    expect(s.avg).toBeNull()
    expect(s.success).toEqual([])
  })
})

describe('ui bugs', () => {
  it('keeps the picked command highlighted when the list changes under an open palette', () => {
    const c = (id: string, disabled = false): Command => ({ id, label: id, run: () => {}, disabled })
    const before = [c('off', true), c('new'), c('run a'), c('run b')]
    expect(activeIndex(before, '')).toBe(1)
    expect(activeIndex(before, 'run a')).toBe(2)
    expect(activeIndex([c('new'), c('pause'), c('run fresh'), c('run a')], 'run a')).toBe(3)
    expect(activeIndex([c('new'), c('run b')], 'run a')).toBe(-1)
  })
  it('BUG UI-1: palette option ids are valid single IDREFs (no spaces) and unique', () => {
    const list = [cmd('go Team workspace', 'Go to Team workspace'), cmd('run r1', 'Open run'), cmd('run r1 ', 'Open run again')]
    const ids = list.map(optionId)
    for (const id of ids) expect(id).not.toMatch(/\s/)
    expect(new Set(ids).size).toBe(ids.length)
  })
  it('BUG UI-2: usage history says "Usage unknown", never "Unknown remaining"', () => {
    expect(leftLabel([{ name: 'w', left: null }])).toBe('Usage unknown')
    expect(leftLabel([])).toBe('Usage unknown')
    expect(leftLabel([{ name: 'w', left: 72 }, { name: 'd', left: 40 }])).toBe('40% left')
  })
})
