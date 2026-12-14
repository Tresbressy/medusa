import { it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { git } from '../src/work'
import { type invoke, type probe } from '../src/providers'
const task = (i: number) => ({
  id: 't' + (i + 1),
  title: 'Write file ' + i,
  files: ['file' + i + '.txt'],
  minutes: 10,
  skill: 'Backend',
  depends: [],
  check: 'Present',
})
const fake: typeof probe = async (name) => ({
  installed: true,
  identity: name,
  updated: Date.now(),
  status: 'Connected',
  limits: [{ name: 'test', left: 80 }],
  models: [],
})
async function setup(agent: (e: Engine) => typeof invoke, settings: any = {}) {
  const home = mkdtempSync(join(tmpdir(), 'medusa-core-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--allow-empty', '-m', 'init')
  let e!: Engine
  e = new Engine(new Store(join(home, 'db')), home, () => {}, (...a) => agent(e)(...a), fake)
  await e.project(dir)
  await e.refresh()
  e.start('test', { ...e.state.settings, ...settings })
  while (e.controller) await new Promise((r) => setTimeout(r, 20))
  return { e, run: e.state.runs[0] }
}
const write = (path: string, prompt: string) =>
  writeFileSync(join(path, JSON.parse(prompt.split('Allowed paths: ')[1].split('\n')[0])[0]), 'done\n')

const crashing = (message: string) => () => async (_p: any, path: string, prompt: string, read: boolean) => {
  if (read) return prompt.startsWith('Plan') ? JSON.stringify({ tasks: [task(0)] }) : '{"pass":true,"reason":"ok"}'
  throw Error(message)
}

it('R1: a worker crash whose stack trace has a line number ending in 429 is not a rate limit', async () => {
  const { e } = await setup(crashing('TypeError: x is undefined\n    at run (cli.js:2429:17)'), {
    enabled: ['Codex'],
    lead: 'Codex',
  })
  expect(e.state.probes.Codex!.status).toBe('Connected')
}, 30000)

it('R1: an HTTP 429 from the provider still marks it rate limited', async () => {
  const { e } = await setup(crashing('API Error: 429 {"type":"error"}'), { enabled: ['Codex'], lead: 'Codex' })
  expect(e.state.probes.Codex!.status).toBe('Usage limit reached')
}, 30000)

it('R3: a failed write when a run starts does not leave the engine busy forever', async () => {
  const home = mkdtempSync(join(tmpdir(), 'medusa-core-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--allow-empty', '-m', 'init')
  const store = new Store(join(home, 'db'))
  const e = new Engine(store, home, () => {}, async () => 'ok', fake)
  await e.project(dir)
  await e.refresh()
  const put = store.put.bind(store)
  let failures = 1
  store.put = (table, id, data) => {
    if (table === 'runs' && failures-- > 0) throw Error('disk I/O error')
    put(table, id, data)
  }
  const rejections: unknown[] = []
  const onRejection = (r: unknown) => rejections.push(r)
  process.on('unhandledRejection', onRejection)
  try {
    e.start('test', { ...e.state.settings, enabled: ['Codex'], lead: 'Codex' })
    for (let i = 0; i < 50 && e.controller; i++) await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 20))
    // Before the fix the engine stayed "busy" for good, so no run could start and Medusa refused to quit.
    expect(e.controller).toBeUndefined()
    expect(e.state.runs[0].status).toBe('blocked')
    expect(e.state.runs[0].note).toContain('disk I/O error')
    expect(rejections).toEqual([])
  } finally {
    process.off('unhandledRejection', onRejection)
  }
}, 30000)

it('R3b: a store that keeps failing to save neither rejects unhandled nor leaves the engine busy', async () => {
  const home = mkdtempSync(join(tmpdir(), 'medusa-core-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--allow-empty', '-m', 'init')
  const store = new Store(join(home, 'db'))
  const e = new Engine(store, home, () => {}, async () => 'ok', fake)
  await e.project(dir)
  await e.refresh()
  const put = store.put.bind(store)
  store.put = (table, id, data) => {
    if (table === 'runs') throw Error('disk full')
    put(table, id, data)
  }
  const rejections: unknown[] = []
  const onRejection = (r: unknown) => rejections.push(r)
  process.on('unhandledRejection', onRejection)
  try {
    e.start('test', { ...e.state.settings, enabled: ['Codex'], lead: 'Codex' })
    for (let i = 0; i < 50 && e.controller; i++) await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 20))
    // The save in execute()'s catch threw again: the promise nobody awaits rejected and crashed the main process.
    expect(rejections).toEqual([])
    expect(e.controller).toBeUndefined()
    expect(e.current).toBeUndefined()
    expect(e.state.runs[0].status).toBe('blocked')
    expect(e.state.runs[0].note).toContain('disk full')
  } finally {
    process.off('unhandledRejection', onRejection)
  }
}, 30000)
