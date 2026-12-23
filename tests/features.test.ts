// Saved goals, scheduled runs, the phone's view of a task's changes and Run again.
import { it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { Remote, snapshot } from '../src/remote'
import { recap, recapText, type RecapShow } from '../src/recap'
import { git } from '../src/work'
import { defaults, type Run, type State } from '../src/types'
import type { probe } from '../src/providers'

const fake: typeof probe = async (name) => ({
  installed: true,
  identity: name,
  updated: Date.now(),
  status: 'Connected',
  limits: [{ name: 'test', left: 80 }],
  models: [],
})
const plan = JSON.stringify({
  tasks: [{ id: 't1', title: 'Write notes', files: ['notes.md'], minutes: 5, skill: 'Backend', depends: [], check: 'Present' }],
})
async function engine() {
  const home = mkdtempSync(join(tmpdir(), 'medusa-features-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--allow-empty', '-m', 'init')
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, async (p, path, prompt, read) =>
    read ? (prompt.startsWith('Plan') ? plan : '{"pass":true,"reason":"ok"}') : (writeFileSync(join(path, 'notes.md'), 'x\n'), 'Wrote notes'),
  fake)
  await e.project(dir)
  await e.refresh()
  e.settings({ ...e.state.settings, enabled: ['Codex'], lead: 'Codex' }, true)
  const idle = async () => {
    while (e.controller) await new Promise((r) => setTimeout(r, 20))
  }
  return { e, home, dir, idle }
}

it('saved goals are kept per repository, newest first, without repeats, and survive a restart', async () => {
  const { e, home } = await engine()
  e.keep('Run the tests and fix failures', true)
  e.keep('  Update the changelog ', true)
  e.keep('Run the tests and fix failures', true)
  expect(e.state.settings.saved).toEqual(['Run the tests and fix failures', 'Update the changelog'])
  e.keep('Update the changelog', false)
  expect(e.state.settings.saved).toEqual(['Run the tests and fix failures'])
  expect(() => e.keep('   ', true)).toThrow()
  const again = new Engine(new Store(join(home, 'db')), home, () => {})
  expect(again.state.settings.saved).toEqual(['Run the tests and fix failures'])
  for (let i = 0; i < 11; i++) e.keep('goal ' + i, true)
  expect(() => e.keep('one too many', true)).toThrow('12 saved goals')
}, 30000)

it('a scheduled goal starts once it is due and the app is idle; a daily one moves to the next day', async () => {
  const { e, idle } = await engine()
  const now = Date.now()
  e.schedule('Nightly lint', now + 60_000, true)
  e.schedule('One-off docs', now - 1000, false)
  expect(() => e.schedule('', now, false)).toThrow()
  expect(() => e.schedule('x', Number.NaN, false)).toThrow()
  e.due(now)
  expect(e.state.runs[0].goal).toBe('One-off docs')
  expect(e.state.settings.schedules!.map((s) => s.goal)).toEqual(['Nightly lint'])
  // busy: nothing else starts until the run is done
  e.due(now + 120_000)
  expect(e.state.runs).toHaveLength(1)
  await idle()
  e.due(now + 120_000)
  expect(e.state.runs[0].goal).toBe('Nightly lint')
  const [daily] = e.state.settings.schedules!
  expect(daily.at).toBe(now + 60_000 + 86_400_000)
  // the run itself keeps neither list
  expect(e.state.runs[0].settings.schedules).toBeUndefined()
  expect(e.state.runs[0].settings.saved).toBeUndefined()
  await idle()
  e.unschedule(daily.id)
  expect(e.state.settings.schedules).toEqual([])
}, 60000)

it('saved goals and schedules are checked like any other setting', async () => {
  const { e } = await engine()
  e.keep('Keep me', true)
  for (const bad of [{ saved: 'x' }, { saved: [42] }, { schedules: [{ id: 's', goal: 'g', at: 'soon', daily: false }] }])
    expect(() => e.settings({ ...e.state.settings, ...(bad as any) }, true)).toThrow('Invalid settings')
  expect(e.state.settings.saved).toEqual(['Keep me'])
}, 30000)

const run = (diff: string): Run =>
  ({
    id: 'r1',
    root: 'C:/repo',
    goal: 'g',
    status: 'ready',
    note: '',
    created: 1,
    branch: 'medusa/r1',
    profiles: [],
    tasks: [{ id: 't1', title: 'T', files: [], depends: [], check: '', skill: 'Backend', minutes: 1, status: 'accepted', attempts: 1, diff }],
  }) as unknown as Run
const state = (runs: Run[]): State => ({
  profiles: [],
  runs,
  root: 'C:/repo',
  settings: { ...defaults([]), saved: ['Fix lint'], schedules: [{ id: 's1', goal: 'Nightly', at: 5, daily: true }] },
  scores: {},
  probes: {},
  refreshing: false,
  events: [],
  history: [],
})

it('the snapshot lists saved goals and schedules, and never carries diffs', () => {
  const s = snapshot(state([run('+secret line')]))
  expect(s.saved).toEqual(['Fix lint'])
  expect(s.schedules).toEqual([{ id: 's1', goal: 'Nightly', at: 5, daily: true }])
  expect(JSON.stringify(s)).not.toContain('+secret line')
})

it('GET /api/diff gives one task of the project its changes, cut at 60,000 characters', async () => {
  const big = 'x'.repeat(70_000)
  const r = new Remote(() => state([run(big)]), async () => {}, 'tok')
  await r.start(0)
  const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
  const auth = { authorization: 'Bearer tok' }
  try {
    const ok = await fetch(base + '/api/diff?run=r1&task=t1', { headers: auth })
    expect(ok.status).toBe(200)
    const body = await ok.json()
    expect(body.diff).toHaveLength(60_000)
    expect(body.cut).toBe(true)
    expect((await fetch(base + '/api/diff?run=r1&task=nope', { headers: auth })).status).toBe(404)
    expect((await fetch(base + '/api/diff?run=r1&task=t1')).status).toBe(401)
  } finally {
    r.stop()
  }
})

it('GET /api/recap draws a finished run, with the goal only when the phone asks for it', async () => {
  const finished = { ...run('+x'), goal: 'Bill Acme monthly' }
  const working = { ...run('+x'), id: 'r2', status: 'active' } as Run
  const r = new Remote(() => state([finished, working]), async () => {}, 'tok')
  const drawn: RecapShow[] = []
  let now = 0
  let most = 0
  r.picture = async (of, show) => {
    drawn.push(show)
    most = Math.max(most, ++now)
    await new Promise((done) => setTimeout(done, 20))
    now--
    return { png: Buffer.from(recap(of, show)), text: recapText(of) }
  }
  await r.start(0)
  const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
  const get = (query: string, headers: Record<string, string> = { authorization: 'Bearer tok' }) => fetch(base + '/api/recap?' + query, { headers })
  const picture = async (query: string) => {
    const res = await get(query)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const { png, text } = await res.json()
    expect(text).not.toContain(finished.goal)
    return Buffer.from(png, 'base64').toString()
  }
  try {
    // Asked for at once, they are still drawn one at a time.
    const [plain, loose, goal] = await Promise.all([picture('run=r1'), picture('run=r1&goal=true&cost=0'), picture('run=r1&goal=1&cost=1')])
    expect(plain).not.toContain(finished.goal)
    expect(loose).not.toContain(finished.goal)
    expect(goal).toContain(finished.goal)
    expect(drawn).toContainEqual({ goal: false, cost: true })
    expect(drawn).toContainEqual({ goal: false, cost: false })
    expect(most).toBe(1)
    expect((await get('run=r2')).status).toBe(409)
    expect((await get('run=nope')).status).toBe(404)
    expect((await get('run=r1', {})).status).toBe(401)
    // A picture that fails says why, and the next one is still drawn.
    const draw = r.picture
    r.picture = async () => {
      throw Error('No window')
    }
    const failed = await get('run=r1')
    expect([failed.status, await failed.json()]).toEqual([500, { error: 'No window' }])
    r.picture = draw
    await picture('run=r1')
  } finally {
    await r.stop()
  }
})
