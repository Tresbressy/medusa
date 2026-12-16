import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RunMark, RunPanel, RunView } from '../src/run-view'
import { defaults, type Run, type State, type Task } from '../src/types'

const now = Date.now()
const profiles = [
  { id: 'p1', provider: 'Codex', label: 'Work', model: '', monitor: false, allowUnknown: false },
] as Run['profiles']
const task = (id: string, status: Task['status'], extra: Partial<Task> = {}): Task => ({
  id,
  title: 'Step ' + id,
  files: ['f' + id],
  depends: [],
  check: 'ok',
  skill: 'Backend',
  minutes: 5,
  status,
  attempts: status === 'queued' ? 0 : 1,
  ...(status === 'queued' ? {} : { worker: 'p1', agent: 'Codex · Work', started: now - 65000 }),
  ...extra,
})
const make = (status: Run['status'], tasks: Task[], extra: Partial<Run> = {}): Run => ({
  id: 'r1',
  root: 'C:/repo',
  base: 'abc',
  branch: 'medusa/r1',
  path: '',
  goal: 'Add a dark theme',
  settings: { ...defaults(profiles), test: 'npm test' },
  profiles,
  lead: 'p1',
  tasks,
  created: now - 120000,
  status,
  note: '',
  head: 'abc',
  ...extra,
})
const render = (run: Run, view: typeof RunView = RunView) => {
  const state: State = {
    root: 'C:/repo',
    profiles,
    probes: {},
    settings: run.settings,
    runs: [run],
    events: [{ at: now, message: 'Started', run: 'r1' }],
    scores: {},
    history: [],
    refreshing: false,
  }
  return renderToStaticMarkup(createElement(view, { run, state, send: async () => true, pending: '', setPending: () => {} }))
}
const count = (html: string, part: string) => html.split(part).length - 1
const reply = (html: string) => html.match(/<div class="run-reply">.*?(?=<div class="run-side">)/)![0]

describe('run view', () => {
  it('shows a working run: goal, linked step, facts, live line and timer', () => {
    const html = render(
      make('active', [task('a', 'accepted'), task('b', 'running', { step: 'Running npm test' }), task('c', 'queued')], {
        note: 'Working on 1 task',
      }),
    )
    expect(html).toMatch(/<h1 class="bubble">Add a dark theme<\/h1>/)
    const said = reply(html)
    expect(said).toMatch(/Working on it\. 1 of 3 tasks accepted\. Now on <button class="step-link">Step b<\/button>/)
    expect(said).not.toContain('Working on 1 task')
    expect(said).toContain('<dd>medusa/r1</dd>')
    expect(said).toContain('<dd>Codex · Work</dd>')
    expect(said).toContain('<dd>npm test</dd>')
    expect(said).toMatch(/class="run-live">.*Running npm test/)
    // The time changes every second, so it stays out of the announced region.
    expect(said).toMatch(/role="timer".*01:05.*role="status"/)
    expect(said.match(/role="status".*?<dl/)![0]).not.toMatch(/01:05|role="timer"/)
  })

  it('keeps one checklist, one feed and one set of actions, in reading order', () => {
    const html = render(make('active', [task('a', 'running')]))
    for (const part of ['class="checklist"', 'class="feed"', 'class="run-actions']) expect(count(html, part), part).toBe(1)
    const order = ['run-chat', 'run-plan', 'run-activity', 'run-actions'].map((c) => html.indexOf('class="' + c))
    expect(order.every((at) => at > 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('says why a blocked run stopped and offers Resume and Cancel', () => {
    const html = render(
      make('blocked', [task('a', 'blocked', { feedback: 'Review: the banner never hides' })], { note: 'Engine note' }),
    )
    const said = reply(html)
    expect(said).toMatch(/lucide-circle-alert.*Blocked\. Stopped at <button class="step-link">Step a/)
    expect(said).toContain('The lead turned it down: the banner never hides')
    expect(said).toContain('Engine note')
    expect(said).not.toMatch(/role="timer"|run-live/)
    expect(html).toContain('Resume run')
    expect(html).toContain('Cancel run')
    expect(html).not.toContain('Pause run')
  })

  it('says a blocked reason once when the engine note already carries it', () => {
    const why = 'Cursor CLI is not installed on this machine.'
    const said = reply(
      render(make('blocked', [task('a', 'blocked', { feedback: why })], { note: why + ' Install it or remove Cursor.' })),
    )
    expect(said.split('Cursor CLI is not installed').length - 1).toBe(1)
    expect(said).toContain('Install it or remove Cursor.')
  })

  it('shows the test log, the diff and Merge on a ready run, in the chat and in the review panel', () => {
    const run = make('ready', [task('a', 'accepted', { diff: '+dark' })], { testLog: '12 passed' })
    for (const view of [RunView, RunPanel]) {
      const html = render(run, view)
      expect(html).toContain('12 passed')
      expect(html).toContain('+dark')
      expect(html).toContain('Merge changes')
      expect(count(html, 'class="run-actions')).toBe(1)
    }
  })

  it('offers nothing but the editor once a run is merged or cancelled', () => {
    for (const status of ['merged', 'cancelled'] as const) {
      const html = render(make(status, [task('a', 'blocked')]))
      expect(html).toContain('Open in editor')
      expect(html).not.toMatch(/Pause run|Resume run|Cancel run|Merge changes|step-link/)
    }
  })

  it('lets only waiting steps be assigned', () => {
    const selects = (status: Task['status']) => count(render(make('active', [task('a', status)])), 'aria-label="Assign task"')
    expect([selects('queued'), selects('blocked'), selects('running'), selects('reviewing')]).toEqual([1, 1, 0, 0])
  })

  it('never counts a plan that does not exist yet', () => {
    for (const status of ['planning', 'active', 'paused', 'blocked', 'cancelled'] as const) {
      const html = render(make(status, [], { branch: '' }))
      expect(html).not.toContain('0 of 0')
      expect(html).toContain('<h4>Plan</h4>')
    }
  })

  it('gives each kind of run state its own mark', () => {
    const mark = (status: Run['status']) => renderToStaticMarkup(createElement(RunMark, { status }))
    expect(mark('blocked')).toContain('lucide-circle-alert')
    expect(mark('paused')).toContain('lucide-circle-pause')
    expect(mark('ready')).toContain('lucide-check')
    expect(mark('cancelled')).toContain('lucide-circle-x')
    expect(mark('active')).toContain('class="dot"')
  })
})
