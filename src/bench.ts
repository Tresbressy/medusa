// Benchmark: the same coding tasks (bench-tasks.ts) done once by one plain agent call and once by a Medusa run, each scored
// by hidden checks the agents never see. What it measures is real: the CLIs' own reported cost, the wall clock and
// how many checks pass. Nothing here estimates.
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from './work'
import { addSpent, reasonUnavailable, type Power, type Profile, type Spent } from './types'
import { report, type Bench, type Meta, type Side } from './savings'
export { summary } from './savings'
import { Engine } from './engine'
import { Store } from './store'


// The file name a task's raw records are kept under in the benchmark folder.
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export { tasks, quick } from './bench-tasks'
import { tasks, quick, type Task } from './bench-tasks'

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
async function medusa(engine: Engine, home: string, t: Task, power: Power, signal: AbortSignal): Promise<Side & { lead?: Profile }> {
  const dir = await repo(home, t)
  const base = mkdtempSync(join(home, 'medusa-'))
  const store = new Store(join(base, 'db'))
  for (const p of engine.state.profiles) store.put('accounts', p.id, p)
  const e = new Engine(store, base, () => {}, engine.call, engine.check)
  await e.project(dir)
  await e.refresh()
  const begin = Date.now()
  e.start(t.goal, { ...engine.state.settings, power, access: 'full', test: 'Manual review', saved: [], schedules: [] })
  while (e.controller) {
    const r = e.state.runs[0]
    if (signal.aborted && r && r.status !== 'cancelled') e.cancel(r)
    await new Promise((r) => setTimeout(r, 200))
  }
  const r = e.state.runs[0]
  const seconds = (Date.now() - begin) / 1000
  writeFileSync(join(home, slug(t.name) + '-medusa.json'), JSON.stringify(r ?? null, null, 1))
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
    lead: engine.state.profiles.find((p) => p.id === r?.lead),
  }
}

// The same task as one call to one agent, on the CLI's own default model, with full access like the Medusa run.
async function plain(engine: Engine, home: string, t: Task, p: Profile, signal: AbortSignal): Promise<Side> {
  const dir = await repo(home, t)
  let spent: Spent = { usd: 0, tokens: 0 }
  const begin = Date.now()
  const log: string[] = []
  let error: string | undefined
  try {
    const answer = await engine.call({ ...p, model: '', effort: '', fallback: undefined, power: undefined }, dir, t.goal, false, signal, (text, _l, s) => {
      if (text) log.push(text)
      if (s) spent = addSpent(spent, s)
    }, true)
    log.push('--- answer ---', String(answer))
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
    log.push('--- error ---', error)
  }
  writeFileSync(join(home, slug(t.name) + '-plain.log'), log.join('\n') + '\n')
  return { ...spent, seconds: (Date.now() - begin) / 1000, passed: await score(dir, t, home), total: t.checks.length, error }
}

// Runs the first `count` tasks both ways, one after another, and keeps the result on the engine's state as it fills
// in. `engine.benching.abort()` stops it and keeps the tasks already measured both ways.
// Throws at once (not in the promise) when it cannot start, so the caller can say why.
export function bench(engine: Engine, power: Power = engine.state.settings.power ?? 'high', count = quick) {
  if (engine.state.bench?.running) throw Error('A benchmark is already running')
  if (engine.controller) throw Error('Wait for the active run to finish')
  return measure(engine, power, tasks.slice(0, count))
}
async function measure(engine: Engine, power: Power, list: Task[]) {
  const { signal } = (engine.benching = new AbortController())
  const home = mkdtempSync(join(tmpdir(), 'medusa-bench-'))
  const b: Bench = { at: Date.now(), power, agent: '', running: true, cases: list.map((t) => ({ name: t.name })), logs: home }
  const keep = () => {
    engine.state.bench = { ...b, cases: b.cases.map((c) => ({ ...c })) }
    engine.store.put('projects', 'bench', engine.state.bench)
    engine.notify()
  }
  keep()
  try {
    for (const [i, t] of list.entries()) {
      const { lead, ...m } = await medusa(engine, home, t, power, signal)
      if (signal.aborted) break
      b.cases[i].medusa = m
      keep()
      const p =
        lead ??
        engine.state.profiles.find(
          (p) => engine.state.settings.enabled.includes(p.id) && !reasonUnavailable(p, engine.state.probes[p.provider], 0),
        )
      if (!p) throw Error('No agent is ready for the plain run')
      b.agent = p.provider
      const side = await plain(engine, home, t, p, signal)
      if (signal.aborted) {
        delete b.cases[i].medusa // half a task compares nothing
        break
      }
      b.cases[i].plain = side
      keep()
    }
    if (signal.aborted) b.error = 'Stopped by you'
  } catch (e) {
    b.error = e instanceof Error ? e.message : String(e)
  } finally {
    b.running = false
    engine.benching = undefined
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
  writeFileSync(join(dir, 'results.json'), JSON.stringify({ meta, bench, tasks: tasks.filter((t) => b.cases.some((c) => c.name === t.name)) }, null, 1) + '\n')
  writeFileSync(join(dir, 'REPORT.md'), report(b, meta))
  if (logs && existsSync(logs))
    for (const f of readdirSync(logs).filter((f) => /-(plain\.log|medusa\.json)$/.test(f))) copyFileSync(join(logs, f), join(dir, f))
  return dir
}
