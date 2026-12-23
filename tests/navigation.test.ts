import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Desktop, Home, Outputs, Tasks, when } from '../src/pages'
import {
  destinations,
  desktopPages,
  greeting,
  importantRuns,
  matchesRun,
  outputRuns,
  placeFor,
  projectStatus,
  statusWords,
} from '../src/navigation'
import { defaults, type Run, type Task } from '../src/types'

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id,
  title: 'Step ' + id,
  files: [],
  depends: [],
  check: '',
  skill: 'Frontend',
  minutes: 5,
  status: 'queued',
  attempts: 0,
  ...extra,
})
const run = (id: string, status: Run['status'], created: number, extra: Partial<Run> = {}): Run => ({
  id,
  root: 'C:\\repo',
  base: 'main',
  branch: 'medusa/' + id,
  path: '',
  goal: 'Goal ' + id,
  settings: defaults([]),
  profiles: [],
  lead: '',
  tasks: [],
  created,
  status,
  note: '',
  head: '',
  ...extra,
})
const ids = (runs: Run[]) => runs.map((r) => r.id)

describe('important runs', () => {
  const runs = [
    run('working-old', 'active', 1),
    run('ready-old', 'ready', 2),
    run('paused', 'paused', 3),
    run('blocked-old', 'blocked', 4),
    run('working-new', 'planning', 5),
    run('ready-new', 'ready', 6),
    run('blocked-new', 'blocked', 7),
    run('testing', 'testing', 0),
  ]
  it('ranks blocked, ready, paused, then working, newest first within each', () => {
    expect(ids(importantRuns(runs))).toEqual([
      'blocked-new',
      'blocked-old',
      'ready-new',
      'ready-old',
      'paused',
      'working-new',
      'working-old',
      'testing',
    ])
  })
  it('leaves out merged and cancelled runs', () => {
    expect(ids(importantRuns([run('m', 'merged', 1), run('c', 'cancelled', 2), run('b', 'blocked', 3)]))).toEqual(['b'])
  })
})

describe('output runs', () => {
  it('puts ready first and keeps older ready, merged, partial results and desktop diffs', () => {
    const runs = [
      run('merged', 'merged', 9),
      run('ready-old', 'ready', 1),
      run('partial', 'active', 8, { tasks: [task('a', { result: 'Added the toggle.' })] }),
      run('diff', 'paused', 7, { tasks: [task('a', { diff: 'diff --git a b' })] }),
      run('log', 'blocked', 6, { testLog: 'ok' }),
      run('nothing', 'active', 5, { tasks: [task('a')] }),
      run('cancelled', 'cancelled', 4, { tasks: [task('a', { result: 'Done.' })] }),
      run('ready-new', 'ready', 2),
    ]
    expect(ids(outputRuns(runs))).toEqual(['ready-new', 'ready-old', 'merged', 'partial', 'diff', 'log'])
  })
})

describe('search', () => {
  const r = run('x', 'blocked', 1, {
    goal: 'Add a dark mode toggle',
    branch: 'medusa/dark-mode',
    tasks: [task('a', { title: 'Wire the store', result: 'Persisted the choice.' })],
  })
  it('needs every word, anywhere in the goal, branch, status, step titles or results', () => {
    expect(matchesRun(r, 'dark toggle')).toBe(true)
    expect(matchesRun(r, 'MEDUSA/DARK blocked')).toBe(true)
    expect(matchesRun(r, 'wire persisted')).toBe(true)
    expect(matchesRun(r, 'dark light')).toBe(false)
  })
  it('matches everything when blank', () => {
    expect(matchesRun(r, '')).toBe(true)
    expect(matchesRun(r, '   ')).toBe(true)
    expect([run('a', 'ready', 1), run('b', 'merged', 2)].filter((x) => matchesRun(x, ' '))).toHaveLength(2)
  })
})

describe('destinations', () => {
  it('lists the four places then the eight Desktop pages', () => {
    expect(destinations.map((d) => d.name)).toEqual([
      'Chat',
      'Tasks',
      'Outputs',
      'Desktop',
      'Agents',
      'Accounts',
      'Connections',
      'Browser',
      'Set in stone',
      'History',
      'Intelligence',
      'Team settings',
      'Team workspace',
    ])
    expect(destinations.every((d) => !!d.icon && !!d.blurb)).toBe(true)
  })
  it('puts every Desktop page under Desktop and keeps places as themselves', () => {
    for (const p of desktopPages(true)) expect(placeFor(p)).toBe('Desktop')
    expect(destinations.slice(0, 4).map((d) => placeFor(d.name))).toEqual(['Chat', 'Tasks', 'Outputs', 'Desktop'])
  })
  it('offers Team settings and Team workspace only when the plan has it', () => {
    expect(desktopPages(false)).toEqual(['Agents', 'Accounts', 'Connections', 'Browser', 'Set in stone', 'History', 'Intelligence'])
    expect(desktopPages(true)).toEqual([
      'Agents',
      'Accounts',
      'Connections',
      'Browser',
      'Set in stone',
      'History',
      'Intelligence',
      'Team settings',
      'Team workspace',
    ])
  })
})

describe('status words and greeting', () => {
  it('has a word for every run state', () => {
    const states: Run['status'][] = ['planning', 'active', 'paused', 'blocked', 'testing', 'ready', 'cancelled', 'merged']
    for (const s of states) expect(statusWords[s]).toBeTruthy()
  })
  it('follows the phone: morning from 05:00, afternoon from 12:00, evening from 17:00', () => {
    expect([0, 4, 5, 11, 12, 16, 17, 23].map(greeting)).toEqual([
      'Good evening',
      'Good evening',
      'Good morning',
      'Good morning',
      'Good afternoon',
      'Good afternoon',
      'Good evening',
      'Good evening',
    ])
  })
})

describe('project status', () => {
  it('says how far an open working run is, and the state of any other', () => {
    const tasks = [task('a', { status: 'accepted' }), task('b', { status: 'running' }), task('c')]
    expect(projectStatus([], run('r', 'active', 1, { tasks }))).toBe('1 of 3 done')
    expect(projectStatus([], run('r', 'active', 1))).toBe('No steps yet')
    expect(projectStatus([], run('r', 'ready', 1))).toBe('Ready to merge')
    expect(projectStatus([], run('r', 'blocked', 1))).toBe('Blocked')
  })
  it('counts working runs outside a run, and is Idle with none', () => {
    expect(projectStatus([run('a', 'active', 1), run('b', 'ready', 2)])).toBe('1 run working')
    expect(projectStatus([run('a', 'active', 1), run('b', 'testing', 2)])).toBe('2 runs working')
    expect(projectStatus([run('a', 'merged', 1)])).toBe('Idle')
    expect(projectStatus([])).toBe('Idle')
  })
})

describe('pages', () => {
  const noop = () => {}
  const runs = [
    run('a', 'blocked', 3, { goal: 'x'.repeat(300), branch: 'medusa/' + 'y'.repeat(120) }),
    run('b', 'active', 2),
    run('c', 'ready', 1, { tasks: [task('t', { status: 'accepted', result: 'Added the toggle.' })] }),
    run('d', 'merged', 0),
    run('e', 'paused', 4),
    run('f', 'planning', 5),
  ]
  const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
  const none = { saved: [], schedules: [], startSaved: noop, forget: noop, unschedule: noop }
  const count = (s: string, re: RegExp) => (s.match(re) ?? []).length

  it('Home picks up at most three unfinished runs, each opening itself, and keeps starters', () => {
    const out = html(createElement(Home, { runs, suggestions: true, openRun: noop, append: noop, ...none }))
    expect(out).toContain('What should your agents work on?')
    expect(out).toContain('Pick up where you left off')
    expect(count(out, /data-run-id="/g)).toBe(3)
    expect(out).not.toContain('data-run-id="d"')
    expect(count(out, /<button[^>]*><svg[^>]*lucide/g)).toBeGreaterThanOrEqual(3)
    expect(out).toContain('More suggestions')
  })
  it('Home lists saved goals and schedules, each with its own remove button', () => {
    const at = new Date(2026, 11, 18, 21, 0).getTime()
    const props = { runs: [], suggestions: false, openRun: noop, append: noop, ...none }
    const out = html(createElement(Home, { ...props, saved: ['Run the tests'], schedules: [{ id: 's', goal: 'Nightly lint', at, daily: true }] }))
    expect(out).toContain('Saved goals')
    expect(out).toContain('aria-label="Remove saved goal: Run the tests"')
    expect(out).toContain('Scheduled')
    expect(out).toContain(when(at, true))
    expect(when(at, true)).toMatch(/^Every day at /)
    expect(html(createElement(Home, props))).not.toContain('Saved goals')
  })
  it('Home has no pickup section without unfinished runs', () => {
    const out = html(createElement(Home, { runs: [runs[3]], suggestions: false, openRun: noop, append: noop, ...none }))
    expect(out).not.toContain('Pick up')
    expect(out).not.toContain('class="suggestions"')
  })
  it('Tasks folds Important and lists every run; a search lists only matches', () => {
    const props = { runs, query: '', setQuery: noop, expanded: true, setExpanded: noop, openRun: noop }
    const all = html(createElement(Tasks, props))
    expect(all).toContain('Important · 5')
    expect(all).toContain('All runs · 6')
    expect(count(all, /data-run-id="e"/g)).toBe(2)
    expect(html(createElement(Tasks, { ...props, expanded: false }))).not.toContain('id="important"')
    const found = html(createElement(Tasks, { ...props, query: 'toggle' }))
    expect(found).toContain('1 of 6 runs')
    expect(count(found, /data-run-id=/g)).toBe(1)
    expect(html(createElement(Tasks, { ...props, query: 'zzz' }))).toContain('No runs match')
  })
  it('Outputs shows ready first, marks one selected and shows the panel prop', () => {
    const out = html(
      createElement(Outputs, { runs: outputRuns(runs), selected: runs[2], select: noop, openRun: noop, panel: 'PANEL' }),
    )
    expect(out.indexOf('Added the toggle.')).toBeGreaterThan(-1)
    expect(out).toContain('aria-current="true"')
    expect(out).toContain('PANEL')
    expect(count(out, /data-run-id="c"/g)).toBe(1)
    expect(html(createElement(Outputs, { runs: [], select: noop, openRun: noop, panel: null }))).toContain(
      'Nothing made yet',
    )
  })
  it('Desktop groups its rows, with Team only when the plan has it', () => {
    const props = { team: false, navigate: noop, phone: noop, settings: noop }
    const off = html(createElement(Desktop, props))
    for (const name of ['Agents', 'Accounts', 'History', 'Intelligence', 'Phone remote', 'Settings'])
      expect(off).toContain(name)
    expect(off).not.toContain('Team settings')
    expect(off).not.toContain('Team workspace')
    expect(count(off, /class="group card"/g)).toBe(3)
    const on = html(createElement(Desktop, { ...props, team: true }))
    expect(on).toContain('Team settings')
    expect(on).toContain('Team workspace')
    expect(on).toContain('data-go="Team workspace"')
    expect(on).toContain('data-go="Accounts"')
    expect(on.indexOf('data-go="Accounts"')).toBeLessThan(on.indexOf('data-go="Team workspace"'))
    expect(on.indexOf('data-go="Team workspace"')).toBeLessThan(on.indexOf('data-go="Team settings"'))
  })
})
