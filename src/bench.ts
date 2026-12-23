// Benchmark: the same small coding tasks done once by one plain agent call and once by a Medusa run, each scored
// by hidden checks the agents never see. What it measures is real: the CLIs' own reported cost, the wall clock and
// how many checks pass. Nothing here estimates.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, head } from './work'
import { redact } from './checklist'
import { addSpent, reasonUnavailable, type Power, type Profile, type Spent } from './types'
import { report, type Bench, type Meta, type Side } from './savings'
export { summary } from './savings'
import { Engine } from './engine'
import { Store } from './store'


// The file name a task's raw records are kept under in the benchmark folder.
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// Raw records are made to be published: no credentials, no masked account, no folder of this computer. Windows prints
// one folder several ways: C:\a, C:\\a inside JSON, C:/a, and /c/a from Git Bash, in any letter case.
export function shareable(text: string, folders: [string, string][]) {
  for (const [path, name] of folders) {
    const slashes = path.replaceAll('\\', '/')
    const forms = [JSON.stringify(path).slice(1, -1), path, slashes, slashes.replace(/^([a-z]):/i, '/$1')]
    for (const f of forms) text = text.replace(RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])', /^[a-z]:/i.test(path) ? 'gi' : 'g'), () => name)
  }
  return redact(text)
}
// The benchmark's own folder first, because it is inside the home folder on Windows.
const hide = (home: string, text: string) => shareable(text, [[home, '<bench>'], [homedir(), '<home>']])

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
  {
    // Touches several files, so planning, review and retries cost what they cost on real work.
    name: 'Change several files',
    goal: 'price.js and cart.js round money with Math.round(x * 100) / 100, which rounds 1.005 down to 1. Add money.js exporting round2(x), which rounds half away from zero to two decimals (1.005 to 1.01, -1.005 to -1.01), and make price.js and cart.js use it.',
    files: {
      'price.js': 'exports.withTax = (price, rate) => Math.round(price * (1 + rate) * 100) / 100\n',
      'cart.js': 'exports.total = (items) => Math.round(items.reduce((sum, i) => sum + i.price * i.qty, 0) * 100) / 100\n',
    },
    checks: [
      `require('./money.js').round2(1.005) === 1.01`,
      `require('./money.js').round2(-1.005) === -1.01`,
      `require('./price.js').withTax(1, 0.005) === 1.01`,
      `require('./cart.js').total([{ price: 1.005, qty: 1 }]) === 1.01`,
      `require('fs').readFileSync('./price.js', 'utf8').includes('money') && require('fs').readFileSync('./cart.js', 'utf8').includes('money')`,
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
  const file = join(home, 'checks-' + randomUUID() + '.js')
  const mark = randomUUID() // the agent's code may print too, so only marked lines count
  writeFileSync(
    file,
    // require('./x') inside the checks reads the project folder, not this file's.
    "require = require('node:module').createRequire(process.cwd() + '/')\n" +
      t.checks.map((c) => `try { console.log((${c}) === true ? '${mark}' : 'no') } catch { console.log('no') }`).join('\n'),
  )
  return new Promise((done) =>
    // In the packaged app process.execPath is Electron; this makes it run the file as plain node.
    execFile(process.execPath, [file], { cwd: dir, timeout: 60000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, (_e, out) => {
      rmSync(file, { force: true }) // the plain call works next to this folder and must not find the checks
      done(String(out ?? '').split('\n').filter((l) => l === mark).length)
    }),
  )
}

// One task through a whole Medusa run, on its own engine and store so it never mixes with the person's projects.
async function medusa(engine: Engine, home: string, t: Task, power: Power, p: Profile): Promise<Side> {
  const dir = await repo(home, t)
  const base = mkdtempSync(join(home, 'medusa-'))
  const store = new Store(join(base, 'db'))
  for (const a of engine.state.profiles) store.put('accounts', a.id, a)
  const e = new Engine(store, base, () => {}, engine.call, engine.check)
  await e.project(dir)
  await e.refresh()
  const begin = Date.now()
  e.start(t.goal, { ...engine.state.settings, enabled: [p.id], lead: p.id, power, access: 'full', test: 'Manual review', saved: [], schedules: [] })
  while (e.controller) await new Promise((r) => setTimeout(r, 200))
  const r = e.state.runs[0]
  const seconds = (Date.now() - begin) / 1000
  writeFileSync(join(home, slug(t.name) + '-medusa.json'), JSON.stringify(r ?? null, (k, v) => (k === 'identity' ? undefined : typeof v === 'string' ? hide(home, v) : v), 1))
  const ok = r && r.status === 'ready'
  return {
    ...(r?.spent ?? {}),
    usd: r?.spent?.usd ?? 0,
    tokens: r?.spent?.tokens ?? 0,
    by: r?.spentBy,
    seconds,
    passed: r?.path ? await score(r.path, t, home) : 0,
    total: t.checks.length,
    error: ok ? undefined : r?.note || 'The run did not finish',
  }
}

// The same task as one call to one agent, on the CLI's own default model, with full access like the Medusa run.
async function plain(engine: Engine, home: string, t: Task, p: Profile): Promise<Side> {
  const dir = await repo(home, t)
  const start = await head(dir)
  let spent: Spent = { usd: 0, tokens: 0 }
  const begin = Date.now()
  const log: string[] = []
  let error: string | undefined
  try {
    const answer = await engine.call({ ...p, model: '', effort: '', fallback: undefined, power: undefined }, dir, t.goal, false, new AbortController().signal, (text, _l, s) => {
      if (s) spent = addSpent(spent, s)
    }, true, (line) => log.push(line))
    log.push('--- answer ---', String(answer))
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
    log.push('--- error ---', error)
  }
  const seconds = (Date.now() - begin) / 1000
  // The code it left, committed or not, so a reader can score this side again.
  await git(dir, 'add', '-A').catch(() => {})
  log.push('--- change ---', await git(dir, 'diff', '--cached', '--binary', start).catch((e) => String(e)))
  writeFileSync(join(home, slug(t.name) + '-plain.log'), hide(home, log.join('\n') + '\n'))
  return { ...spent, seconds, passed: await score(dir, t, home), total: t.checks.length, error }
}

// Runs every task both ways, one after another, and keeps the result on the engine's state as it fills in.
// Throws at once (not in the promise) when it cannot start, so the caller can say why.
export function bench(engine: Engine, power: Power = engine.state.settings.power ?? 'high') {
  if (engine.state.bench?.running) throw Error('A benchmark is already running')
  if (engine.controller) throw Error('Wait for the active run to finish')
  return measure(engine, power)
}
async function measure(engine: Engine, power: Power) {
  // Windows may give the temporary folder a short name (SHAURY~1), while the CLIs print the full one.
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'medusa-bench-')))
  const b: Bench = { at: Date.now(), power, agent: '', running: true, cases: tasks.map((t) => ({ name: t.name })), logs: home }
  const keep = () => {
    engine.state.bench = { ...b, cases: b.cases.map((c) => ({ ...c })) }
    engine.store.put('projects', 'bench', engine.state.bench)
    engine.notify()
  }
  keep()
  try {
    // One agent does both sides of every task: with two, a worker whose CLI reports no price would look free.
    await engine.refresh()
    const s = engine.state.settings
    const p = engine.state.profiles.find(
      (p) => s.enabled.includes(p.id) && (!s.lead || p.id === s.lead) && !reasonUnavailable(p, engine.state.probes[p.provider], s.reserve),
    )
    if (!p) throw Error('No agent is ready for the benchmark')
    b.agent = p.provider
    for (const [i, t] of tasks.entries()) {
      b.cases[i].medusa = await medusa(engine, home, t, power, p)
      keep()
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

// Writes a finished benchmark into a new folder under `into`: results.json (the numbers and how it was run),
// REPORT.md (totals, every task, where Medusa loses) and each task's raw record. Returns the folder.
export function exportBench(b: Bench, into: string, meta: Meta) {
  if (b.running) throw Error('Wait for the benchmark to finish')
  if (!b.cases.some((c) => c.plain || c.medusa)) throw Error('There are no results to export yet')
  const stamp = new Date(b.at).toISOString().slice(0, 16).replace(/[-:T]/g, '')
  const dir = join(into, 'medusa-bench-' + stamp)
  mkdirSync(dir, { recursive: true })
  const { logs, ...bench } = b
  writeFileSync(join(dir, 'results.json'), JSON.stringify({ meta, bench, tasks }, null, 1) + '\n')
  const raw = logs && existsSync(logs) ? readdirSync(logs).filter((f) => /-(plain\.log|medusa\.json)$/.test(f)) : []
  for (const f of raw) copyFileSync(join(logs!, f), join(dir, f))
  const gone = raw.length ? '' : '\n**The raw records are missing:** the temporary folder they were in was cleared before this export. Run the benchmark again before you publish it.\n'
  writeFileSync(join(dir, 'REPORT.md'), report(b, meta) + gone)
  return dir
}
