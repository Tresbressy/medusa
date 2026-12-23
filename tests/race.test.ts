import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Engine } from '../src/engine'
import { raceCard, raceText, result, rows, type Lane, type Race } from '../src/race'
import { race, takeLane } from '../src/racing'
import { Store } from '../src/store'
import { repoUrl } from '../src/star'
import type { invoke, probe } from '../src/providers'

const ready: typeof probe = async (name) => ({ installed: true, identity: name, updated: Date.now(), status: 'Connected', limits: [{ name: 'test', left: 80 }], models: [] })
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const goal = 'Make add.js return the sum'

// A repository whose own check is `node --test`, and an engine whose agents are `agent`.
async function setup(agent: typeof invoke, test = 'node --test') {
  const home = mkdtempSync(join(tmpdir(), 'medusa-race-'))
  const root = mkdtempSync(join(tmpdir(), 'medusa-race-repo-'))
  git(root, 'init', '-b', 'main')
  git(root, 'config', 'user.name', 'Ana')
  git(root, 'config', 'user.email', 'ana@example.com')
  writeFileSync(join(root, 'add.js'), 'module.exports = () => 0\n')
  // Passes before the race too: it only fails when a side breaks the module.
  writeFileSync(join(root, 'add.test.js'), "require('node:test').test('adds', () => { if (typeof require('./add.js') !== 'function') throw Error('broken') })\n")
  git(root, 'add', '-A')
  git(root, 'commit', '-m', 'start')
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, ready)
  await e.project(root)
  await e.refresh()
  e.state.settings = { ...e.state.settings, test }
  return { e, root, home }
}
const good = 'module.exports = (a, b) => a + b\n'
// Codex and Claude Code both do the goal; the judge picks the shorter patch, whichever place it is shown in.
const both: typeof invoke = async (p, path, prompt, read, _s, progress) => {
  progress('', undefined, { usd: p.provider === 'Claude Code' ? 0.2 : 0, tokens: p.provider === 'Claude Code' ? 9000 : 4000 })
  if (read) {
    const [, one, two] = prompt.split(/Patch \d[^\n]*:\n/)
    return JSON.stringify({ winner: one.length < two.length ? 1 : 2, reason: `Patch ${one.length < two.length ? 1 : 2} is smaller.` })
  }
  writeFileSync(join(path, 'add.js'), (p.provider === 'Codex' ? '' : '// adds two numbers\n// and returns them\n') + good)
  return 'done'
}
// The app finds test tools with Windows' own where.exe, so the check is run here directly.
const check = async (run: { path: string }) => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  return execFileSync(process.execPath, ['--test'], { cwd: run.path, encoding: 'utf8', env })
}
const quiet = (e: Engine) => race(e, goal, ['Codex', 'Claude Code'], check)

describe('a race between two agents', () => {
  it('gives both the same goal in their own worktrees, checks both and has the patches compared without names', async () => {
    const seen: { prompt: string; path: string; read: boolean }[] = []
    const { e, root } = await setup(async (p, path, prompt, read, s, progress, full) => {
      seen.push({ prompt, path, read })
      return both(p, path, prompt, read, s, progress, full)
    })
    const browsers: string[] = []
    e.browser = (agent) => (browsers.push(agent), 'http://127.0.0.1:1')
    const r = await quiet(e)
    expect(r.error, r.error).toBeUndefined()
    expect(r).toMatchObject({ running: false, stage: 'done', winner: 0, reason: 'Codex is smaller.' })
    expect(r.lanes.map((l) => [l.status, l.check, l.files, l.spent?.tokens])).toEqual([['done', 'passed', 1, 4000], ['done', 'passed', 1, 9000]])
    const [a, b, judge] = seen
    expect(a.prompt).toBe(b.prompt)
    expect(a.path).not.toBe(b.path)
    expect(judge.read).toBe(true)
    expect(judge.prompt).not.toMatch(/Codex|Claude/)
    // One shared page would let them read each other's work.
    expect(browsers).toEqual([])
    // The project itself is untouched, and the untouched copy is gone.
    expect(readFileSync(join(root, 'add.js'), 'utf8')).toBe('module.exports = () => 0\n')
    expect(git(root, 'log', '--oneline').split('\n')).toHaveLength(1)
    expect(existsSync(join(e.home, 'work', 'race-' + r.id, 'start'))).toBe(false)
    // Kept for the next start.
    expect(e.store.load().race).toMatchObject({ id: r.id, winner: 0 })
  }, 60000)

  it('takes one side to Outputs, where it merges like any run', async () => {
    const { e, root } = await setup(both)
    await quiet(e)
    const id = await takeLane(e, 0)
    expect(await takeLane(e, 0)).toBe(id)
    const run = e.state.runs.find((x) => x.id === id)!
    expect(run).toMatchObject({ status: 'ready', branchBase: 'main', goal })
    await e.merge(run)
    expect(readFileSync(join(root, 'add.js'), 'utf8')).toBe(good)
  }, 60000)

  it('names the only side that finished without asking a judge', async () => {
    let judged = 0
    const { e } = await setup(async (p, path, prompt, read, s, progress) => {
      if (read) judged++
      if (p.provider === 'Codex') throw Error('usage limit reached')
      return both(p, path, prompt, read, s, progress)
    })
    const r = await quiet(e)
    expect(r.winner).toBe(1)
    expect(r.lanes[0]).toMatchObject({ status: 'failed', error: 'usage limit reached' })
    expect(judged).toBe(0)
    expect(result(r)).toBe('Only Claude Code finished')
    await expect(takeLane(e, 0)).rejects.toThrow('Nothing to review')
  }, 60000)

  it('reports a failed check, and keeps that change out of Outputs', async () => {
    const { e } = await setup(async (p, path, prompt, read, s, progress) => {
      const said = await both(p, path, prompt, read, s, progress)
      if (!read && p.provider === 'Codex') writeFileSync(join(path, 'add.js'), 'module.exports = 1\n')
      return said
    })
    const r = await quiet(e)
    expect(r.lanes.map((l) => l.check)).toEqual(['failed', 'passed'])
    expect(rows(r).find((x) => x.label === 'Tests')).toEqual({ label: 'Tests', values: ['Fail', 'Pass'], best: 1 })
    await expect(takeLane(e, 0)).rejects.toThrow('tests failed')
  }, 60000)

  it('does not count a check that fails before anyone changed anything', async () => {
    const { e, root } = await setup(both)
    writeFileSync(join(root, 'add.test.js'), "throw Error('already broken')\n")
    git(root, 'commit', '-am', 'break the check')
    const r = await quiet(e)
    expect(r.lanes.map((l) => l.check)).toEqual([undefined, undefined])
    expect(r.note).toContain("isn't counted")
    expect(rows(r).some((x) => x.label === 'Tests')).toBe(false)
  }, 60000)

  it('stops both sides at once, and says so', async () => {
    const { e } = await setup((_p, _path, _prompt, _read, signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(Error('killed')))), 'Manual review')
    const going = quiet(e)
    expect(() => quiet(e)).toThrow('already running')
    while (e.state.race!.lanes.some((l) => l.step !== 'Starting work')) await new Promise((ok) => setTimeout(ok, 20))
    e.racing!.abort()
    const r = await going
    expect(r).toMatchObject({ running: false, error: 'Stopped' })
    expect(r.lanes.map((l) => l.status)).toEqual(['failed', 'failed'])
    expect(e.racing).toBeUndefined()
  }, 60000)

  it('refuses the same agent twice, an agent that is not ready and an empty goal', async () => {
    const { e } = await setup(both)
    expect(() => race(e, goal, ['Codex', 'Codex'])).toThrow('Pick two agents')
    expect(() => race(e, goal, ['Codex', 'ChatGPT'])).toThrow('Monitor only')
    expect(() => race(e, ' ', ['Codex', 'Claude Code'])).toThrow('Write a goal')
    expect(e.state.race).toBeUndefined()
  }, 60000)

  it('a race left running when Medusa closed reads as stopped', () => {
    const store = new Store(':memory:')
    store.put('projects', 'race', { ...made(), running: true, stage: 'working', lanes: [lane('Codex', { status: 'running' }), lane('Claude Code')] })
    expect(store.load().race).toMatchObject({ running: false, error: 'Stopped when Medusa closed', lanes: [{ status: 'failed' }, { status: 'done' }] })
  })
})

const lane = (agent: string, extra: Partial<Lane> = {}): Lane => ({ profile: agent, agent, status: 'done', started: 0, seconds: 65, files: 2, added: 10, removed: 3, spent: { usd: 0, tokens: 12000 }, ...extra })
const made = (extra: Partial<Race> = {}): Race => ({
  id: 'x', root: 'C:/secret-client', base: '', branch: 'secret-branch', goal: 'Fix <billing> for Acme', test: 'npm test', at: 0, running: false, stage: 'done',
  lanes: [lane('Claude Code · opus · high', { seconds: 125, spent: { usd: 0.5, tokens: 40000 } }), lane('Codex · high')],
  judge: 'Claude Code · opus', winner: 1, reason: 'It touches src/billing.ts only.', ...extra,
})

describe('the race card', () => {
  it('marks the better side of each row, and never prices one side alone', () => {
    expect(rows(made())).toEqual([
      { label: 'Time', values: ['2 min 5 s', '1 min 5 s'], best: 1 },
      { label: 'Tokens', values: ['40k', '12k'], best: 1 },
      { label: 'Lines changed', values: ['+10 −3', '+10 −3'] },
    ])
    const failed = rows(made({ lanes: [lane('Codex', { status: 'failed', seconds: 3 }), lane('Cursor')] }))
    expect(failed[0]).toEqual({ label: 'Time', values: ['Did not finish', '1 min 5 s'], best: undefined })
  })
  it('hides the goal and the reason until they are switched on, and never shows the repository', () => {
    const plain = raceCard(made())
    expect(plain).toMatch(/^<svg [^>]*width="1080" height="1920"/)
    expect(plain).toContain('Codex wins')
    expect(plain).toContain('not a benchmark')
    expect(plain).toContain(repoUrl.replace('https://', ''))
    expect(plain).not.toMatch(/billing|Acme|secret/)
    const open = raceCard(made(), { goal: true, reason: true })
    expect(open).toContain('Fix &lt;billing&gt; for Acme')
    expect(open).toContain('src/billing.ts')
    expect(open).not.toMatch(/secret/)
    expect(raceText(made())).not.toMatch(/billing|Acme|secret/)
  })
  it('tells two models of one provider apart by their full names', () => {
    const svg = raceCard(made({ lanes: [lane('Claude Code · opus · high'), lane('Claude Code · haiku')], winner: 'tie' }))
    expect(svg).toContain('Claude Code · haiku')
    expect(svg).toContain('Too close to call')
  })
})
