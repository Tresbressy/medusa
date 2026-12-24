import { it, expect } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { git } from '../src/work'
import { bench, exportBench, quick, shareable, slug, summary, tasks } from '../src/bench'
import { answers } from './bench-answers'
import { losses, report } from '../src/savings'
import type { invoke, probe } from '../src/providers'

const fake: typeof probe = async (name) => ({ installed: true, identity: name, updated: Date.now(), status: 'Connected', limits: [{ name: 'test', left: 80 }], models: [] })
// The right answer for the task a prompt is about: every prompt carries the goal.
const short = tasks.slice(0, quick)
const right = (prompt: string) => Object.entries(answers[tasks.find((t) => prompt.includes(t.goal))!.name])

it('scores a plain call and a Medusa run on the same tasks with real cost, time and hidden checks', async () => {
  // The plain call (the goal alone, model left to the CLI) gets it wrong; Medusa's planned worker gets it right.
  const agent: typeof invoke = async (_p, path, prompt, read, _signal, progress) => {
    const team = prompt !== tasks.find((t) => t.goal === prompt)?.goal
    progress('', undefined, { usd: team ? 0.02 : 0.05, tokens: 1000 })
    if (prompt.startsWith('Plan')) {
      const files = right(prompt).map(([f]) => f)
      return JSON.stringify({ tasks: [{ id: 't1', title: 'Do it', files, minutes: 5, skill: 'Backend', depends: [], check: 'Checks pass' }] })
    }
    if (read) return JSON.stringify({ pass: true, reason: 'Looks good' })
    for (const [file, text] of right(prompt)) writeFileSync(join(path, file), team ? text : 'module.exports = {}\n')
    return 'done'
  }
  const home = mkdtempSync(join(tmpdir(), 'medusa-bench-test-'))
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, fake)
  await e.refresh()
  const b = await bench(e, 'low')
  expect(b.running).toBe(false)
  expect(b.cases.map((c) => c.name)).toEqual(short.map((t) => t.name))
  for (const c of b.cases) {
    expect(c.medusa!.error, c.medusa!.error).toBeUndefined()
    expect(c.medusa!.passed).toBe(5)
    expect(c.plain!.passed).toBeLessThan(5)
    expect(c.medusa!.usd).toBeGreaterThan(0)
    expect(c.plain!.usd).toBeCloseTo(0.05)
    expect(c.medusa!.seconds).toBeGreaterThan(0)
  }
  const s = summary(b)
  expect(s.cases).toBe(quick)
  expect(s.passed).toMatchObject({ medusa: 5 * quick, total: 5 * quick })
  expect(s.usd.saved).toBe(Math.round((100 * (s.usd.plain - s.usd.medusa)) / s.usd.plain))
  // Kept for the apps and for the next start.
  expect(new Store(join(home, 'db')).load().bench?.cases[2].medusa?.passed).toBe(5)
}, 120000)

it('Stop ends it, keeps the tasks measured both ways and drops the half-measured one', async () => {
  let e: Engine
  const agent: typeof invoke = async (_p, path, prompt, read, signal, progress) => {
    progress('', undefined, { usd: 0.01, tokens: 10 })
    const plain = tasks.some((t) => t.goal === prompt)
    // The second task's plain call hangs until Stop reaches it.
    if (plain && prompt === tasks[1].goal) {
      setTimeout(() => e.benching!.abort(), 50)
      await new Promise((_, no) => signal!.addEventListener('abort', () => no(Error('Cancelled'))))
    }
    if (prompt.startsWith('Plan')) return JSON.stringify({ tasks: [{ id: 't1', title: 'Do it', files: right(prompt).map(([f]) => f), minutes: 5, skill: 'Backend', depends: [], check: 'Checks pass' }] })
    if (read) return JSON.stringify({ pass: true, reason: 'Looks good' })
    for (const [file, text] of right(prompt)) writeFileSync(join(path, file), text)
    return 'done'
  }
  const home = mkdtempSync(join(tmpdir(), 'medusa-bench-stop-'))
  e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, fake)
  await e.refresh()
  const b = await bench(e, 'low', tasks.length)
  expect(b).toMatchObject({ running: false, error: 'Stopped by you' })
  expect(b.cases).toHaveLength(tasks.length)
  expect(b.cases[0].plain?.passed).toBe(5)
  expect(b.cases.slice(1).every((c) => !c.plain && !c.medusa)).toBe(true)
  expect(e.benching).toBeUndefined()
  expect(summary(b).cases).toBe(1)
}, 60000)

it('counts only finished cases in the summary', () => {
  const side = { usd: 1, tokens: 10, seconds: 4, passed: 3, total: 5 }
  const s = summary({ at: 0, power: 'high', agent: 'Claude Code', running: true, cases: [{ name: 'a', plain: side, medusa: { ...side, usd: 0.5, passed: 5 } }, { name: 'b', plain: side }] })
  expect(s).toMatchObject({ cases: 1, usd: { saved: 50 }, seconds: { saved: 0 }, passed: { plain: 3, medusa: 5, total: 5 } })
})

it('a benchmark left running when Medusa closed reads as stopped', () => {
  const store = new Store(':memory:')
  store.put('projects', 'bench', { at: 1, power: 'high', agent: '', running: true, cases: [] })
  expect(store.load().bench).toMatchObject({ running: false, error: 'Stopped when Medusa closed' })
})

it('lists every task and measure where the plain call beat Medusa', () => {
  const plain = { usd: 0.1, tokens: 100, seconds: 20, passed: 5, total: 5 }
  const b = {
    at: 0,
    power: 'high' as const,
    agent: 'Claude Code',
    running: false,
    cases: [
      { name: 'Fix a bug', plain, medusa: { ...plain, usd: 0.3, seconds: 90, passed: 4 } },
      { name: 'Add a feature', plain, medusa: { ...plain, usd: 0.05, seconds: 10 } },
    ],
  }
  expect(losses(b)).toEqual([
    'Fix a bug: the plain call passed 5 of 5 checks, Medusa 4.',
    'Fix a bug: the plain call cost $0.10, Medusa $0.30.',
    'Fix a bug: the plain call took 20 s, Medusa 90 s.',
  ])
  const text = report(b, { app: '1.2.1', platform: 'win32 10.0.26100 x64', exported: 0 })
  expect(text).toContain('## Where Medusa loses\n\n- Fix a bug: the plain call passed 5 of 5 checks, Medusa 4.')
  expect(text).toContain('| Add a feature | Medusa | $0.05 | 100 | 10 s | 5 of 5 |')
  const early = { ...b, cases: [{ name: 'Fix a bug', medusa: { ...plain, error: 'No eligible lead' } }] }
  expect(losses(early)).toEqual(['Fix a bug: the Medusa run did not finish (No eligible lead).'])
  expect(report({ ...b, cases: [{ name: 'Fix a bug' }] }, { app: '', platform: '', exported: 0 })).toContain('compares nothing')
  // With no losses the section is still there and says so, instead of disappearing.
  const won = { ...b, cases: [b.cases[1]] }
  expect(losses(won)).toEqual([])
  expect(report(won, { app: '1.2.1', platform: 'linux', exported: 0 })).toMatch(/## Where Medusa loses\n\nIn this run the plain call did not beat Medusa/)
})

it('takes this computer\'s folders out of the raw records, however Windows writes them', () => {
  const home = 'C:\\Users\\Ana B\\AppData\\Local\\Temp\\medusa-bench-1'
  const folders: [string, string][] = [[home, '<bench>'], ['C:\\Users\\Ana B', '<home>']]
  const clean = (text: string) => shareable(text, folders)
  expect(clean(JSON.stringify({ cwd: home + '\\a' }))).toBe('{"cwd":"<bench>\\\\a"}')
  expect(clean(home + '\\a.js')).toBe('<bench>\\a.js')
  expect(clean('c:/users/ana b/AppData/Local/Temp/medusa-bench-1/a.js')).toBe('<bench>/a.js')
  expect(clean('/c/Users/Ana B/.claude/CLAUDE.md')).toBe('<home>/.claude/CLAUDE.md')
  expect(clean(JSON.stringify('C:\\Users\\Ana B\\.codex'))).toBe('"<home>\\\\.codex"')
  expect(shareable('/root/x /rooted', [['/root', '<home>']])).toBe('<home>/x /rooted')
})

it('exports the numbers, the report and every raw record to one folder', async () => {
  const used = new Set<string>()
  const agent: typeof invoke = async (p, path, prompt, read, _signal, progress, _full, raw) => {
    used.add(p.provider)
    // The hidden checks of the side scored before this one are gone: this folder is next to where they were.
    expect(readdirSync(dirname(path)).filter((f) => f.startsWith('checks-'))).toEqual([])
    progress('', undefined, { usd: 0.01, tokens: 10 })
    raw?.('{"type":"system","cwd":' + JSON.stringify(path) + '}')
    if (prompt.startsWith('Plan')) {
      const files = right(prompt).map(([f]) => f)
      return JSON.stringify({ tasks: [{ id: 't1', title: 'Do it', files, minutes: 5, skill: 'Backend', depends: [], check: 'Checks pass' }] })
    }
    if (read) return JSON.stringify({ pass: true, reason: 'Looks good' })
    for (const [file, text] of right(prompt)) writeFileSync(join(path, file), text)
    if (prompt === tasks[0].goal) await git(path, 'add', '-A').then(() => git(path, 'commit', '-qm', 'Done')) // the plain call may commit its work
    return 'done'
  }
  const home = mkdtempSync(join(tmpdir(), 'medusa-bench-export-'))
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, fake)
  await e.refresh()
  const b = await bench(e, 'low')
  const dir = exportBench(b, home, { app: '1.2.1', platform: 'linux', exported: 1 })
  const files = readdirSync(dir).sort()
  expect(files).toEqual(['REPORT.md', 'results.json', ...short.flatMap((t) => [slug(t.name) + '-medusa.json', slug(t.name) + '-plain.log'])].sort())
  const saved = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'))
  expect(saved.meta.app).toBe('1.2.1')
  expect(saved.bench.logs).toBeUndefined() // a path on this computer, not part of the result
  expect(saved.tasks).toHaveLength(quick)
  const log = readFileSync(join(dir, slug(tasks[0].name) + '-plain.log'), 'utf8')
  expect(log).toContain('{"type":"system","cwd":"<bench>') // every line the CLI printed, without this computer's folder
  expect(log).toContain('+exports.slugify') // and the code it left
  expect(readFileSync(join(dir, slug(tasks[0].name) + '-medusa.json'), 'utf8')).not.toContain('identity')
  expect([...used]).toEqual([b.agent]) // several agents are allowed, one does both sides
  expect(JSON.parse(readFileSync(join(dir, slug(tasks[0].name) + '-medusa.json'), 'utf8')).status).toBe('ready')
  expect(readFileSync(join(dir, 'REPORT.md'), 'utf8')).toContain('## Where Medusa loses')
  const later = exportBench({ ...b, at: 0, logs: join(home, 'cleared') }, home, { app: '', platform: '', exported: 0 })
  expect(readFileSync(join(later, 'REPORT.md'), 'utf8')).toContain('raw records are missing')
  expect(() => exportBench({ ...b, running: true }, home, { app: '', platform: '', exported: 0 })).toThrow('Wait')
}, 120000)
