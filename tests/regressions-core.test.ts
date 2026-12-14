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
