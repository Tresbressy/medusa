// Benchmark: the same small coding tasks done once by one plain agent call and once by a Medusa run, each scored
// by hidden checks the agents never see. What it measures is real: the CLIs' own reported cost, the wall clock and
// how many checks pass. Nothing here estimates.
import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from './work'
import { reasonUnavailable, type Power, type Profile, type Spent } from './types'
import type { Bench, Side } from './savings'
export { summary } from './savings'
import { Engine } from './engine'
import { Store } from './store'


type Task = { name: string; goal: string; files: Record<string, string>; checks: string[] }
// Each check is one expression run with the project folder as cwd; it passes when it is true and does not throw.
export const tasks: Task[] = [
  {
    name: 'Write a new module',
    goal: 'Create slug.js (CommonJS) exporting slugify(text): lowercase it, turn every run of characters that are not a-z or 0-9 into one dash, and trim dashes from both ends.',
    files: {},
    checks: [
      `require('./slug.js').slugify('Hello World') === 'hello-world'`,
      `require('./slug.js').slugify('  Many   spaces  ') === 'many-spaces'`,
      `require('./slug.js').slugify('Café & Crème!') === 'caf-cr-me'`,
      `require('./slug.js').slugify('--a--b--') === 'a-b'`,
      `require('./slug.js').slugify('') === ''`,
    ],
  },
  {
    name: 'Fix a bug',
    goal: 'sum.js throws on an empty list and joins numeric strings as text. Fix it so sum(list) returns the numeric total of numbers and numeric strings, 0 for an empty list, and throws a TypeError for anything that is not a number.',
    files: { 'sum.js': 'module.exports = (xs) => xs.reduce((a, b) => a + b)\n' },
    checks: [
      `require('./sum.js')([1, 2, 3]) === 6`,
      `require('./sum.js')([]) === 0`,
      `require('./sum.js')(['2', 3]) === 5`,
      `require('./sum.js')([1.5, '0.5']) === 2`,
      `(() => { try { require('./sum.js')([1, 'x']) } catch (e) { return e instanceof TypeError } })()`,
    ],
  },
  {
    name: 'Add a feature',
    goal: 'Add remove(id) and clearDone() to the todo list in todo.js. remove returns true when it removed an item and false otherwise; clearDone removes every done item and returns how many it removed. Ids must never be reused.',
    files: {
      'todo.js': `let items = [], next = 1
exports.add = (title) => { const t = { id: next++, title, done: false }; items.push(t); return t.id }
exports.done = (id) => { const t = items.find((t) => t.id === id); if (t) t.done = true }
exports.list = () => items.map((t) => ({ ...t }))
`,
    },
    checks: [
      `(() => { const t = require('./todo.js'); const a = t.add('a'); return t.remove(a) === true && t.list().length === 0 })()`,
      `require('./todo.js').remove(999) === false`,
      `(() => { const t = require('./todo.js'); t.done(t.add('b')); t.add('c'); return t.clearDone() === 1 && t.list().length === 1 })()`,
      `(() => { const t = require('./todo.js'); const ids = t.list().map((x) => x.id); return !ids.includes(t.add('d')) && t.add('e') > 3 })()`,
      `require('./todo.js').clearDone() === 0`,
    ],
  },
]

// A fresh repository holding the task's starting files, committed.
async function repo(home: string, t: Task) {
  const dir = mkdtempSync(join(home, 'repo-'))
  await git(dir, 'init', '-b', 'main')
  for (const [name, text] of Object.entries(t.files)) writeFileSync(join(dir, name), text)
  await git(dir, 'add', '-A')
  await git(dir, '-c', 'user.name=Medusa', '-c', 'user.email=bench@localhost', 'commit', '--allow-empty', '-m', 'start')
  return dir
}

// Runs the hidden checks in their own process (agent code can hang or exit), outside the folder the agent saw.
export function score(dir: string, t: Task, home: string): Promise<number> {
  const file = join(home, 'checks-' + Math.random().toString(36).slice(2) + '.js')
  writeFileSync(
    file,
    // require('./x') inside the checks reads the project folder, not this file's.
    "require = require('node:module').createRequire(process.cwd() + '/')\n" +
      t.checks.map((c) => `try { console.log((${c}) === true ? 'ok' : 'no') } catch { console.log('no') }`).join('\n'),
  )
  return new Promise((done) =>
    // In the packaged app process.execPath is Electron; this makes it run the file as plain node.
    execFile(process.execPath, [file], { cwd: dir, timeout: 60000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, (_e, out) =>
      done(String(out ?? '').split('\n').filter((l) => l === 'ok').length),
    ),
  )
}

// One task through a whole Medusa run, on its own engine and store so it never mixes with the person's projects.
async function medusa(engine: Engine, home: string, t: Task, power: Power): Promise<Side & { lead?: Profile }> {
  const dir = await repo(home, t)
  const base = mkdtempSync(join(home, 'medusa-'))
  const store = new Store(join(base, 'db'))
  for (const p of engine.state.profiles) store.put('accounts', p.id, p)
  const e = new Engine(store, base, () => {}, engine.call, engine.check)
  await e.project(dir)
  await e.refresh()
  const begin = Date.now()
  e.start(t.goal, { ...engine.state.settings, power, access: 'full', test: 'Manual review', saved: [], schedules: [] })
  while (e.controller) await new Promise((r) => setTimeout(r, 200))
  const r = e.state.runs[0]
  const seconds = (Date.now() - begin) / 1000
  const ok = r && r.status === 'ready'
  return {
    usd: r?.spent?.usd ?? 0,
    tokens: r?.spent?.tokens ?? 0,
    seconds,
    passed: r?.path ? await score(r.path, t, home) : 0,
    total: t.checks.length,
    error: ok ? undefined : r?.note || 'The run did not finish',
    lead: engine.state.profiles.find((p) => p.id === r?.lead),
  }
}

// The same task as one call to one agent, on the CLI's own default model, with full access like the Medusa run.
async function plain(engine: Engine, home: string, t: Task, p: Profile): Promise<Side> {
  const dir = await repo(home, t)
  const spent: Spent = { usd: 0, tokens: 0 }
  const begin = Date.now()
  let error: string | undefined
  try {
    await engine.call({ ...p, model: '', effort: '', fallback: undefined, power: undefined }, dir, t.goal, false, new AbortController().signal, (_s, _l, s) => {
      if (s) (spent.usd += s.usd), (spent.tokens += s.tokens)
    }, true)
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  return { ...spent, seconds: (Date.now() - begin) / 1000, passed: await score(dir, t, home), total: t.checks.length, error }
}

// Runs every task both ways, one after another, and keeps the result on the engine's state as it fills in.
// Throws at once (not in the promise) when it cannot start, so the caller can say why.
export function bench(engine: Engine, power: Power = engine.state.settings.power ?? 'high') {
  if (engine.state.bench?.running) throw Error('A benchmark is already running')
  if (engine.controller) throw Error('Wait for the active run to finish')
  return measure(engine, power)
}
async function measure(engine: Engine, power: Power) {
  const home = mkdtempSync(join(tmpdir(), 'medusa-bench-'))
  const b: Bench = { at: Date.now(), power, agent: '', running: true, cases: tasks.map((t) => ({ name: t.name })) }
  const keep = () => {
    engine.state.bench = { ...b, cases: b.cases.map((c) => ({ ...c })) }
    engine.store.put('projects', 'bench', engine.state.bench)
    engine.notify()
  }
  keep()
  try {
    for (const [i, t] of tasks.entries()) {
      const { lead, ...m } = await medusa(engine, home, t, power)
      b.cases[i].medusa = m
      keep()
      const p =
        lead ??
        engine.state.profiles.find(
          (p) => engine.state.settings.enabled.includes(p.id) && !reasonUnavailable(p, engine.state.probes[p.provider], 0),
        )
      if (!p) throw Error('No agent is ready for the plain run')
      b.agent = p.provider
      b.cases[i].plain = await plain(engine, home, t, p)
      keep()
    }
  } catch (e) {
    b.error = e instanceof Error ? e.message : String(e)
  } finally {
    b.running = false
    keep()
  }
  return engine.state.bench!
}
