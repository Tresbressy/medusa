import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { git, head } from '../src/work'
import { type invoke, type probe } from '../src/providers'
import { detail, veins, type Stone } from '../src/stone'
import { added, carve, cracks, note, places, survey } from '../src/stone-guard'
import { plainReason } from '../src/checklist'
import { snapshot } from '../src/remote'
import { RunView } from '../src/run-view'
import { StonePage } from '../src/stone-page'

const who = ['-c', 'user.name=t', '-c', 'user.email=t@localhost']
const fake: typeof probe = async (name) => ({ installed: true, identity: name, updated: Date.now(), status: 'Connected', limits: [{ name: 'test', left: 80 }], models: [] })
const login = ['export function login(name) {', '  const session = open(name)', '  return session', '}', ''].join('\n')
const step = (id: string, title: string, files: string[], extra = {}) => ({ id, title, files, minutes: 10, skill: 'Backend', depends: [], check: 'Works', ...extra })

async function repo(files: Record<string, string> = { 'app.js': 'const app = 1\n' }) {
  const home = mkdtempSync(join(tmpdir(), 'medusa-stone-'))
  const dir = join(home, 'repo')
  mkdirSync(dir)
  await git(dir, 'init', '-b', 'main')
  await save(dir, files)
  return { home, dir }
}
async function save(dir: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  await git(dir, 'add', '-A')
  await git(dir, ...who, 'commit', '-m', 'work')
}
const rest = async (e: Engine) => {
  while (e.controller) await new Promise((r) => setTimeout(r, 15))
}
// An engine whose agents are plain functions: `plan` answers the planner, `work` does a worker's job in its worktree.
async function engine(work: (path: string, prompt: string, title: string) => void, plan: () => object[], files?: Record<string, string>) {
  const { home, dir } = await repo(files)
  const asked: string[] = []
  const call: typeof invoke = async (p, path, prompt, read) => {
    asked.push(prompt)
    if (prompt.startsWith('Plan')) return JSON.stringify({ tasks: plan() })
    if (read) return '{"pass":true,"reason":"ok"}'
    work(path, prompt, /\nTask: (.*)\n/.exec(prompt)![1])
    return 'Did it.'
  }
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, call, fake)
  await e.project(dir)
  await e.refresh()
  const go = async (goal: string) => {
    e.start(goal, { ...e.state.settings, enabled: ['Codex', 'Claude Code'], lead: 'Codex' })
    await rest(e)
    return e.state.runs[0]
  }
  return { e, dir, home, asked, go }
}

describe('what a stone holds', () => {
  it('reads the lines a patch added, file by file, joining neighbours', () => {
    const diff = ['diff --git a/a.js b/a.js', '--- a/a.js', '+++ b/a.js', '@@ -1,3 +1,5 @@', ' one', '+two', ' three', '+++ four', '@@ -20 +22 @@', '-old', '+new', 'diff --git a/b.js b/b.js', '--- a/b.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-gone', ''].join('\n')
    expect([...added(diff)]).toEqual([['a.js', [{ start: 1, end: 3 }, { start: 21, end: 21 }]]])
  })
  it('finds a block wherever it stands', () => {
    expect(places(['a', 'b', 'a', 'b'], ['a', 'b'])).toEqual([0, 2])
    expect(places(['a'], ['a', 'b'])).toEqual([])
  })
  it('holds the lines written, widens one that could be anywhere, and skips bare brackets', async () => {
    const { dir } = await repo({ 'a.js': 'function a() {\n  go()\n}\nfunction b() {\n  stop()\n}\n' })
    const base = await head(dir)
    writeFileSync(join(dir, 'a.js'), 'function a() {\n  go()\n  return true\n}\nfunction b() {\n  stop()\n  return true\n}\n')
    const diff = await git(dir, 'diff', base)
    await git(dir, ...who, 'commit', '-am', 'two')
    const [held] = await carve(dir, 'HEAD', { diff })
    expect(held.path).toBe('a.js')
    expect(held.blocks).toEqual(['  go()\n  return true\n}', '  stop()\n  return true\n}'])
    await save(dir, { 'a.js': 'function a() {\n}\n' })
    expect(await carve(dir, 'HEAD', { diff })).toEqual([])
  })
  it('lets agents work around the lines, and catches every way of changing them', async () => {
    const { dir } = await repo({ 'login.js': login, 'other.js': 'x\n' })
    const base = await head(dir)
    const stone: Stone = { id: 's', title: 'Sign in', at: 1, lines: 4, held: 0, files: [{ path: 'login.js', blocks: [login.trimEnd()] }] }
    const tries = async (text: string | undefined, file = 'login.js') => {
      if (text === undefined) rmSync(join(dir, file))
      else writeFileSync(join(dir, file), text)
      await git(dir, 'add', '-A')
      const found = await cracks(dir, [stone], base)
      await git(dir, 'reset', '--hard', base)
      return found.length
    }
    expect(await tries('// top\n' + login)).toBe(0) // above
    expect(await tries(login + '\nexport const more = 1\n')).toBe(0) // below
    expect(await tries(login.trimEnd())).toBe(0) // only the last line break
    expect(await tries('y\n', 'other.js')).toBe(0) // another file
    expect(await tries(login.replace('open(name)', 'open(name.trim())'))).toBe(1) // one word
    expect(await tries(login.replace('  return', '    return'))).toBe(1) // spacing
    expect(await tries(login.replace('  return', '  log()\n  return'))).toBe(1) // a line put inside
    expect(await tries(undefined)).toBe(1) // the file deleted
    await git(dir, 'mv', 'login.js', 'signin.js')
    expect((await cracks(dir, [stone], base)).length).toBe(1) // renamed away
    await git(dir, 'reset', '--hard', base)
    const whole: Stone = { ...stone, files: [{ path: 'login.js' }] }
    writeFileSync(join(dir, 'login.js'), login + '//\n')
    await git(dir, 'add', '-A')
    expect((await cracks(dir, [whole], base)).length).toBe(1) // a whole file, even below
  })
  it('tells an agent only about the paths it may touch, and nothing when there are no stones', async () => {
    const { dir } = await repo({ 'login.js': '// hi\n' + login })
    const stone: Stone = { id: 's', title: 'Sign in', at: 1, lines: 4, held: 0, files: [{ path: 'login.js', blocks: [login.trimEnd()] }] }
    const where = await survey(dir, 'HEAD', [stone])
    expect(note(where)).toContain('- login.js lines 2-5 (Sign in)')
    expect(note(where, ['src'])).toBe('')
    expect(note(await survey(dir, 'HEAD', []))).toBe('')
  })
})

describe('a run against a stone', () => {
  it('stops the agent, tells the next try what to leave, and lets the work around it through', async () => {
    let breaks = 1
    let round = 0
    const { e, dir, asked, go } = await engine(
      (path, _, title) => {
        const file = join(path, 'login.js')
        if (title === 'Sign in') return writeFileSync(file, login)
        const now = readFileSync(file, 'utf8')
        writeFileSync(file, (breaks-- > 0 ? now.replace('open(name)', 'open()') : login) + '\nexport const logout = close\n')
      },
      () => (round++ ? [step('t1', 'Sign out', ['login.js'])] : [step('t1', 'Sign in', ['login.js'])]),
    )
    const first = await go('sign in')
    expect(first.status).toBe('ready')
    expect(asked.join('')).not.toContain('Set in stone')
    await e.merge(first)
    await e.setInStone(first, 't1')
    await e.setInStone(first, 't1') // twice is once
    expect(e.state.stones).toMatchObject([{ title: 'Sign in', lines: 4, held: 0, files: [{ path: 'login.js' }] }])
    expect(detail(e.state.stones![0])).toBe('login.js · 4 lines')

    asked.length = 0
    const second = await go('sign out')
    expect(second.status).toBe('ready')
    expect(second.tasks[0]).toMatchObject({ status: 'accepted', attempts: 2 })
    expect(second.tasks[0].stopped).toBeUndefined()
    const [plan, one, two, review] = asked
    expect(plan).toContain('- login.js lines 1-4 (Sign in)')
    expect(one).toContain('work around them')
    expect(two).toContain('Previous feedback: Set in stone: Sign in\nLeave these exactly as they were')
    expect(two).toContain('already in your worktree') // the patch is fixed, not started over
    expect(review).toMatch(/^Independently review/) // and the refused patch never cost a review
    expect(asked.length).toBe(4)
    expect(e.state.stones![0]).toMatchObject({ held: 1, last: { by: expect.stringMatching(/Codex|Claude Code/) } })
    expect(e.state.events.some((x) => /tried to change "Sign in". The stone held./.test(x.message))).toBe(true)
    await e.merge(second)
    expect(readFileSync(join(dir, 'login.js'), 'utf8')).toBe(login + '\nexport const logout = close\n')
    // kept with the repository, across a restart
    expect(new Engine(e.store, e.home, () => {}, undefined, fake).state.stones).toMatchObject([{ title: 'Sign in', held: 1 }])
  }, 60000)

  it('tells the worker of a small goal, which skips the plan and owns no paths', async () => {
    const { e, asked, go } = await engine((path) => writeFileSync(join(path, 'login.js'), login + '\nexport const logout = close\n'), () => [], { 'login.js': login })
    await e.setFilesInStone(['login.js'])
    const run = await go('Add a logout export to login.js')
    expect(asked[0]).toMatch(/^Implement only your task/)
    expect(asked[0]).toContain('- login.js the whole file (login.js)')
    expect(asked[1]).toContain('Previous feedback: Set in stone: login.js\nLeave these exactly as they were')
    expect(run.status).toBe('blocked')
    expect(e.state.stones![0].held).toBe(2)
  }, 60000)

  it('stops for the person when the agents keep trying, and goes on once the stone is released', async () => {
    let round = 0
    const { e, go } = await engine(
      (path, _, title) => writeFileSync(join(path, 'login.js'), title === 'Sign in' ? login : login.replace('open(name)', 'open()')),
      () => (round++ ? [step('t1', 'Drop the name', ['login.js'])] : [step('t1', 'Sign in', ['login.js'])]),
    )
    const first = await go('sign in')
    await e.merge(first)
    await e.setInStone(first, 't1')
    const run = await go('drop the name')
    expect(run.status).toBe('blocked')
    const stone = e.state.stones![0]
    expect(stone.held).toBe(2)
    expect(run.tasks[0]).toMatchObject({ status: 'blocked', stopped: [stone.id] })
    expect(plainReason(run.tasks[0].feedback)).toBe('It tried to change work you set in stone: Sign in')
    // what the phone sees: words and counts, never the lines
    const snap = snapshot(e.state)
    expect(snap.stones).toMatchObject([{ id: stone.id, title: 'Sign in', detail: 'login.js · 4 lines', held: 2, note: 'Held 2 times' }])
    expect(JSON.stringify(snap.stones)).not.toContain('session')
    expect(snap.runs[0].tasks[0]).toMatchObject({ stopped: [stone.id], stone: null, settable: false })
    expect(snap.runs[1].tasks[0]).toMatchObject({ stone: stone.id, settable: true })
    e.release(stone.id)
    e.resume(run)
    await rest(e)
    expect(run.status).toBe('ready')
  }, 60000)

  it('shows on the run and on its page, with a button beside the hold', async () => {
    const { e, go } = await engine((path) => writeFileSync(join(path, 'login.js'), login), () => [step('t1', 'Sign in', ['login.js'])])
    const run = await go('sign in')
    const view = () => renderToStaticMarkup(createElement(RunView, { run, state: e.state, send: async () => true, pending: '', setPending: () => {} }))
    const page = () => renderToStaticMarkup(createElement(StonePage, { state: e.state, send: async () => true, open: () => {} }))
    expect(view()).toContain('Press and hold a finished step to set it in stone.')
    expect(view()).toMatch(/Set in stone<\/button>/)
    expect(view()).not.toContain('stone-face')
    expect(page()).toContain('Nothing is set in stone yet')
    await e.setInStone(run, 't1')
    expect(view()).toContain('data-stone=""')
    expect(view()).toContain('<b>Set in stone</b>')
    expect(view()).toContain('Release from stone')
    expect(view()).not.toContain('Press and hold')
    expect(page()).toContain('login.js · 4 lines')
    expect(page()).toContain('aria-label="Release Sign in"')
  }, 60000)

  it('is checked once more at the merge, whatever made the change', async () => {
    let round = 0
    const { e, dir, go } = await engine(
      (path, _, title) => writeFileSync(join(path, 'login.js'), title === 'Sign in' ? login : login.replace('open(name)', 'open()')),
      () => (round++ ? [step('t1', 'Drop the name', ['login.js'])] : [step('t1', 'Sign in', ['login.js'])]),
    )
    const first = await go('sign in')
    await e.merge(first)
    const second = await go('drop the name') // ready before anything is set in stone
    expect(second.status).toBe('ready')
    await e.setInStone(first, 't1')
    await expect(e.merge(second)).rejects.toThrow('Set in stone: this run changes "Sign in". Release it to merge.')
    expect(second.status).toBe('ready')
    expect(readFileSync(join(dir, 'login.js'), 'utf8')).toBe(login)
    e.release(e.state.stones![0].id)
    expect(second.note).toBe('Awaiting your merge approval')
    await e.merge(second)
    expect(second.status).toBe('merged')
  }, 60000)

  it('catches a stone set while the lead is reviewing', async () => {
    let round = 0
    let e!: Engine
    let set: (() => Promise<void>) | undefined
    const made = await engine(
      (path, _, title) => writeFileSync(join(path, 'login.js'), title === 'Sign in' ? login : login.replace('open(name)', 'open()')),
      () => (round++ ? [step('t1', 'Drop the name', ['login.js'])] : [step('t1', 'Sign in', ['login.js'])]),
    )
    e = made.e
    const inner = e.call
    e.call = async (...a) => {
      if (/^Independently review/.test(a[2])) await set?.()
      return inner(...a)
    }
    const first = await made.go('sign in')
    await e.merge(first)
    set = () => e.setInStone(first, 't1')
    const run = await made.go('drop the name')
    expect(run.status).toBe('blocked')
    expect(run.tasks[0].stopped).toHaveLength(1)
  }, 60000)

  it('binds the agents, never the person', async () => {
    const { e, dir, go } = await engine((path) => writeFileSync(join(path, 'login.js'), login), () => [step('t1', 'Sign in', ['login.js'])])
    const run = await go('sign in')
    // work still in the run's branch can be set too, and is not called worn for not being in the project yet
    await e.setInStone(run, 't1')
    await e.weather()
    expect(e.state.stones![0].worn).toBeUndefined()
    await e.merge(run)
    await save(dir, { 'login.js': 'export const login = mine\n' })
    await e.weather()
    expect(e.state.stones![0].worn).toBe(true)
    await save(dir, { 'login.js': login })
    await e.weather()
    expect(e.state.stones![0].worn).toBeUndefined()
  }, 60000)

  it('refuses unfinished work, forgets a cancelled run, and freezes whole files', async () => {
    const { e, go } = await engine((path) => writeFileSync(join(path, 'login.js'), login), () => [step('t1', 'Sign in', ['login.js'])])
    const run = await go('sign in')
    await expect(e.setInStone(run, 't9')).rejects.toThrow('Only finished work')
    await e.setInStone(run, 't1')
    e.cancel(run)
    expect(e.state.stones).toEqual([])
    await expect(e.setInStone(run, 't1')).rejects.toThrow('Only finished work')
    await expect(e.setFilesInStone(['nope.js'])).rejects.toThrow('nope.js is not in your last commit')
    await e.setFilesInStone(['app.js', 'app.js'])
    expect(e.state.stones).toMatchObject([{ title: 'app.js', lines: 0, files: [{ path: 'app.js' }] }])
    expect(() => e.release('gone')).toThrow('Already released')
  }, 60000)
})

// mobile/src/stone.rs holds the phone to the same numbers.
it('draws each stone its own veins, the same on both apps', () => {
  const v = veins('a1b2c3d4')
  expect(v).toEqual(veins('a1b2c3d4'))
  expect(v).not.toEqual(veins('a1b2c3d5'))
  expect(v.lines).toHaveLength(4)
  const close = (a: number[], b: number[]) => a.forEach((n, i) => expect(n).toBeCloseTo(b[i], 5))
  close(v.lines[0].map(([x]) => x), [0.046785, 0.010175, 0.011597, -0.013152, -0.0334, -0.038385])
  close(v.lines[3][5], [0.863089, 1])
  close(v.grains[69], [0.992496, 0.223538, 0.392629])
})
