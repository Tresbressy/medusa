import { it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { git } from '../src/work'
import { type invoke, type probe } from '../src/providers'
const task = (i: number, extra = {}) => ({
  id: 't' + (i + 1),
  title: 'Write file ' + i,
  files: ['file' + i + '.txt'],
  minutes: 10,
  skill: 'Backend',
  depends: [],
  check: 'Present',
  ...extra,
})
const fake: typeof probe = async (name) => ({
  installed: true,
  identity: name,
  updated: Date.now(),
  status: 'Connected',
  limits: [{ name: 'test', left: 80 }],
  models: [],
})
async function setup(
  agent: (e: Engine) => typeof invoke,
  settings: any = {},
  after?: (e: Engine) => void,
) {
  const home = mkdtempSync(join(tmpdir(), 'medusa-repro-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  await git(
    dir,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@localhost',
    'commit',
    '--allow-empty',
    '-m',
    'init',
  )
  let e!: Engine
  e = new Engine(
    new Store(join(home, 'db')),
    home,
    () => {},
    (...a) => agent(e)(...a),
    fake,
  )
  await e.project(dir)
  await e.refresh()
  e.start('test', { ...e.state.settings, ...settings })
  after?.(e)
  while (e.controller) await new Promise((r) => setTimeout(r, 20))
  return { e, run: e.state.runs[0] }
}
const write = (path: string, prompt: string) =>
  writeFileSync(
    join(path, JSON.parse(prompt.split('Allowed paths: ')[1].split('\n')[0])[0]),
    'done\n',
  )

it('BUG A: a rate limit hit during a long call is forgotten if usage refreshed meanwhile', async () => {
  let workerCalls = 0
  const { e, run } = await setup(
    (e) => async (p, path, prompt, read) => {
      if (read)
        return prompt.startsWith('Plan')
          ? JSON.stringify({ tasks: [task(0)] })
          : '{"pass":true,"reason":"ok"}'
      workerCalls++
      await e.refresh() // the app's 2-minute timer firing during a long worker call
      throw Error('429 Too Many Requests: rate limit reached')
    },
    { enabled: ['Codex'], lead: 'Codex' },
  )
  // Expected: Codex is marked as rate limited and not called again.
  expect(e.state.probes.Codex!.status, 'Codex probe status').toBe('Usage limit reached')
  expect(workerCalls, 'worker calls to a rate-limited provider').toBe(1)
}, 30000)

it('BUG B: a malformed review from the lead is scored against the worker and burns its attempts', async () => {
  const { e, run } = await setup(
    () => async (p, path, prompt, read) => {
      if (read)
        return prompt.startsWith('Plan')
          ? JSON.stringify({ tasks: [task(0)] })
          : 'Looks good to me!' // not JSON
      write(path, prompt)
      return 'ok'
    },
    { enabled: ['Codex', 'Claude Code'], lead: 'Codex', parallel: 1 },
  )
  const worker = Object.entries(e.state.scores).filter(([k]) => k.endsWith('/ Backend'))
  const leadReview = Object.entries(e.state.scores).filter(([k]) => k.endsWith('/ Review'))
  // Expected: the lead's Review score records the failures; the worker's Backend score is untouched.
  expect(
    leadReview.reduce((n, [, s]) => n + s.total, 0),
    'lead review failures recorded',
  ).toBe(2)
  expect(
    worker.reduce((n, [, s]) => n + s.total - s.passed, 0),
    'worker failures recorded',
  ).toBe(0)
}, 30000)

it('BUG C: pausing during the last batch is ignored and the run goes on to testing', async () => {
  const { run } = await setup(
    (e) => async (p, path, prompt, read) => {
      if (read)
        return prompt.startsWith('Plan')
          ? JSON.stringify({ tasks: [task(0)] })
          : '{"pass":true,"reason":"ok"}'
      e.pause(e.current!)
      write(path, prompt)
      return 'ok'
    },
    { enabled: ['Codex'], lead: 'Codex' },
  )
  expect(run.status, run.note).toBe('paused')
}, 30000)
