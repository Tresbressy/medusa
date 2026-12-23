import { it, expect } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { git } from '../src/work'
import { type invoke, type probe } from '../src/providers'
import type { Probe, Run } from '../src/types'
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
  check: typeof probe = fake,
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
    check,
  )
  await e.project(dir)
  await e.refresh()
  const id = e.start('test', { ...e.state.settings, ...settings })
  after?.(e)
  while (e.controller) await new Promise((r) => setTimeout(r, 20))
  return { e, run: e.state.runs[0], id }
}
const write = (path: string, prompt: string) =>
  writeFileSync(
    join(path, JSON.parse(prompt.split('Allowed paths: ')[1].split('\n')[0])[0]),
    'done\n',
  )

it('BUG A: a rate limit hit during a long call is forgotten if usage refreshed meanwhile', async () => {
  let workerCalls = 0
  const { e } = await setup(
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
  ).toBe(1)
  expect(
    worker.reduce((n, [, s]) => n + s.total - s.passed, 0),
    'worker failures recorded',
  ).toBe(0)
  // The run stops for the lead, and the worker keeps its attempt for the retry.
  expect(run.status).toBe('blocked')
  expect(run.note).toMatch(/lead could not review/)
  expect(run.tasks[0]).toMatchObject({ status: 'queued', attempts: 0 })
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

it('O: a rate-limited lead is not scored as a failed review', async () => {
  const { e } = await setup(
    () => async (p, path, prompt, read) => {
      if (read && prompt.startsWith('Plan')) return JSON.stringify({ tasks: [task(0)] })
      if (read) throw Error('429 Too Many Requests')
      write(path, prompt)
      return 'ok'
    },
    { enabled: ['Codex', 'Claude Code'], lead: 'Codex', parallel: 1 },
  )
  const review = Object.entries(e.state.scores).filter(([k]) => k.endsWith('/ Review'))
  expect(review.reduce((n, [, s]) => n + s.total, 0)).toBe(0)
}, 30000)

it('P: a run paused before verification can finish when no lead is free', async () => {
  const { e, run } = await setup(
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
  expect(run.status).toBe('paused')
  Object.assign(e.state.probes.Codex!, { status: 'Usage limit reached', updated: Date.now() })
  e.resume(run)
  while (e.controller) await new Promise((r) => setTimeout(r, 20))
  expect(run.status, run.note).toBe('ready')
}, 30000)

const pass = () => async (p: any, path: string, prompt: string, read: boolean) => {
  if (read)
    return prompt.startsWith('Plan')
      ? JSON.stringify({ tasks: [task(0)] })
      : '{"pass":true,"reason":"ok"}'
  write(path, prompt)
  return 'ok'
}

it('B01: a merge holds the engine until it finishes; start returns the run id', async () => {
  const { e, run, id } = await setup(pass, { enabled: ['Codex'], lead: 'Codex' })
  expect(id).toBe(run.id)
  expect(run.status, run.note).toBe('ready')
  const merging = e.merge(run)
  await expect(e.merge(run)).rejects.toThrow('not ready')
  expect(() => e.cancel(run)).toThrow('Merge in progress')
  expect(() => e.start('again', e.state.settings)).toThrow('while idle')
  await merging
  expect(run.status).toBe('merged')
  expect(e.merging).toBe(false)
}, 30000)

it('B03: a run cancelled while the patch is inspected does not go on to review', async () => {
  const { e, run } = await setup(
    (e) => async (p, path, prompt, read) => {
      if (read) return JSON.stringify({ tasks: [task(0)] })
      write(path, prompt)
      setTimeout(() => e.cancel(e.current!)) // lands while inspect() runs git
      return 'ok'
    },
    { enabled: ['Codex'], lead: 'Codex' },
  )
  expect(run.status).toBe('cancelled')
  expect(e.state.events.some((v) => v.message.startsWith('Review requested'))).toBe(false)
  expect(run.tasks[0].status).toBe('blocked')
}, 30000)

it('B05: a streamed usage reading is recorded and an older probe cannot replace it', async () => {
  let stale: Probe | undefined
  const e = new Engine(
    new Store(':memory:'),
    mkdtempSync(join(tmpdir(), 'medusa-usage-')),
    () => {},
    async (p, path, prompt, read, signal, progress) => {
      progress('Usage updated', { name: 'test', left: 40 })
      return 'ok'
    },
    async (name, cwd, old) => (name === 'Claude Code' && stale) || fake(name, cwd, old),
  )
  await e.refresh()
  const p = e.state.profiles.find((x) => x.id === 'Claude Code')!
  // A probe that started before the stream reported new limits.
  stale = { ...e.state.probes['Claude Code']!, updated: Date.now() - 1000 }
  await e.ask({ id: 'r', settings: { reserve: 10 } } as Run, p, '', 'x', true, new AbortController().signal)
  expect(e.state.history[0]).toMatchObject({ provider: 'Claude Code', limits: [{ name: 'test', left: 40 }] })
  await e.refresh()
  expect(e.state.probes['Claude Code']!.limits).toEqual([{ name: 'test', left: 40 }])
})

it('B06: the same limits on another account are a new usage reading', async () => {
  let who = 'a'
  const e = new Engine(
    new Store(':memory:'),
    mkdtempSync(join(tmpdir(), 'medusa-usage-')),
    () => {},
    async () => 'ok',
    async (name, cwd, old) => ({ ...(await fake(name, cwd, old)), identity: who }),
  )
  await e.refresh()
  who = 'b'
  await e.refresh()
  expect(e.state.history.filter((h) => h.provider === 'Codex').map((h) => h.identity)).toEqual(['b', 'a'])
})

it('B07: a lead is ranked by the model and effort it runs at the run\'s thinking power', async () => {
  const planners: string[] = []
  await setup(
    () => async (p, path, prompt, read) => {
      if (read && prompt.startsWith('Plan')) planners.push(p.provider + ' ' + p.model)
      return pass()(p, path, prompt, read)
    },
    { lead: '', power: 'low' },
    (e) => {
      e.state.scores['Codex · Default · low / Architecture'] = { passed: 0, total: 10, minutes: 10 }
    },
    async (name, cwd, old) => ({ ...(await fake(name, cwd, old)), models: ['gpt-6.3-astra'] }),
  )
  // at Low the Codex lead keeps its default model (never the light Astra) at low effort, which scored badly
  expect(planners).toEqual(['Claude Code opus'])
}, 30000)

it('B02: a cherry-pick whose save was lost in a crash is accepted on resume', async () => {
  let workers = 0,
    crashed = false
  const agent = () => async (p: any, path: string, prompt: string, read: boolean) => {
    if (!read) workers++
    return pass()(p, path, prompt, read)
  }
  const { e, run } = await setup(agent, { enabled: ['Codex'], lead: 'Codex' }, (e) => {
    const save = e.save.bind(e)
    // The app dies right after the cherry-pick: nothing from then on reaches the store.
    e.save = (r, m) => {
      if (m?.startsWith('Accepted')) crashed = true
      if (!crashed) save(r, m)
    }
  })
  expect(crashed).toBe(true)
  const again = new Engine(new Store(join(e.home, 'db')), e.home, () => {}, agent(), fake)
  const r = again.state.runs[0]
  expect(r.status).toBe('paused')
  again.resume(r)
  while (again.controller) await new Promise((res) => setTimeout(res, 20))
  expect(r.status, r.note).toBe('ready')
  expect(r.tasks[0].status).toBe('accepted')
  expect(r.head).toBe((await git(r.path, 'rev-parse', 'HEAD')).trim())
  expect(r.pending).toBeUndefined()
  expect(workers).toBe(1)
}, 30000)

it('B08: a failed review is retried without running the worker again', async () => {
  let workers = 0,
    reviews = 0
  const { e, run } = await setup(
    () => async (p, path, prompt, read) => {
      if (read && !prompt.startsWith('Plan') && ++reviews === 1) return 'Looks good to me!'
      if (!read) workers++
      return pass()(p, path, prompt, read)
    },
    { enabled: ['Codex', 'Claude Code'], lead: 'Codex', parallel: 1 },
  )
  expect(run.note).toMatch(/lead could not review/)
  e.resume(run)
  while (e.controller) await new Promise((r) => setTimeout(r, 20))
  expect(run.status, run.note).toBe('ready')
  expect(run.tasks[0].status).toBe('accepted')
  expect(reviews).toBe(2)
  expect(workers).toBe(1)
}, 30000)

it('B09: runs of another repository cannot be changed', async () => {
  const { e, run } = await setup(pass, { enabled: ['Codex'], lead: 'Codex' })
  e.state.root = run.root + '-other'
  expect(() => e.cancel(run)).toThrow('another repository')
  expect(() => e.resume(run)).toThrow('another repository')
  expect(() => e.pause(run)).toThrow('another repository')
  await expect(e.merge(run)).rejects.toThrow('another repository')
  expect(run.status).toBe('ready')
}, 30000)

it('B10: settings keep only known profiles and drop a lead that is not allowed', () => {
  const e = new Engine(new Store(':memory:'), mkdtempSync(join(tmpdir(), 'medusa-set-')), () => {})
  const value = e.settings({ ...e.state.settings, enabled: ['Codex', 'ghost'], lead: 'Cursor' }, true)
  expect(value).toMatchObject({ enabled: ['Codex'], lead: '' })
  expect(e.state.settings).toBe(value)
  expect(() => e.settings({ ...e.state.settings, enabled: ['ghost'] }, false)).toThrow()
})

it('a run starts and merges beside uncommitted changes, which it never touches, and logs each line once', async () => {
  const { e, run } = await setup(
    () => async (p, path, prompt, read) => {
      if (read) return prompt.startsWith('Plan') ? JSON.stringify({ tasks: [task(0)] }) : '{"pass":true,"reason":"ok"}'
      write(path, prompt)
      return 'ok'
    },
    { enabled: ['Codex'], lead: 'Codex', parallel: 1 },
    (e) => writeFileSync(join(e.state.root!, 'notes.txt'), 'mine\n'), // lands before the run checks the project
  )
  expect(run.status, run.note).toBe('ready')
  const lines = e.state.events.filter((x) => x.run === run.id).map((x) => x.message)
  expect(lines).toContain('Started from the last commit; your uncommitted changes stay as they are')
  expect(lines.filter((l, i) => l === lines[i + 1])).toEqual([])
  await e.merge(run)
  expect(run.status).toBe('merged')
  expect(readFileSync(join(e.state.root!, 'notes.txt'), 'utf8')).toBe('mine\n')
  expect(await git(e.state.root!, 'status', '--porcelain')).toBe('?? notes.txt\n')
}, 30000)

it("a worker that runs out of usage hands its unfinished work to the next agent, without losing an attempt", async () => {
  const seen: { provider: string; file: string; prompt: string; partial: string }[] = []
  const { run } = await setup(
    () => async (p, path, prompt, read) => {
      if (read)
        return prompt.startsWith('Plan') ? JSON.stringify({ tasks: [task(0), task(1)] }) : '{"pass":true,"reason":"ok"}'
      const name = JSON.parse(prompt.split('Allowed paths: ')[1].split('\n')[0])[0]
      const file = join(path, name)
      let partial = ''
      try {
        partial = readFileSync(file, 'utf8')
      } catch {}
      seen.push({ provider: p.provider, file: name, prompt, partial })
      if (p.provider === 'Codex') {
        // Half the work, then this account's usage runs out. The lead (Claude Code) still has usage.
        writeFileSync(file, 'first half\n')
        throw Error('Codex usage limit reached. Try again at 5:00 PM.')
      }
      writeFileSync(file, partial + 'second half\n')
      return 'finished'
    },
    { enabled: ['Claude Code', 'Codex'], lead: 'Claude Code', parallel: 2 },
  )
  // Two tasks run side by side, one per agent; Codex runs out partway through its task.
  const cut = seen.find((s) => s.provider === 'Codex')!
  expect(cut, 'a Codex worker call').toBeDefined()
  const next = seen.filter((s) => s.file === cut.file && s.provider !== 'Codex')
  expect(next.length, 'the cut task is retried by the other agent').toBe(1)
  // The second agent starts from the first one's unfinished change and is told so.
  expect(next[0].partial).toBe('first half\n')
  expect(next[0].prompt).toMatch(/ran out of usage before finishing/)
  expect(run.status, run.note).toBe('ready')
  const t = run.tasks.find((t) => t.files[0] === cut.file)!
  expect(t.status).toBe('accepted')
  expect(t.attempts, 'the limit does not count as a failed attempt').toBe(1)
  expect(t.handoff).toBeUndefined()
  expect(t.relay, 'the checklist shows whose work was picked up').toBe('Codex')
  expect(readFileSync(join(run.path, cut.file), 'utf8')).toBe('first half\nsecond half\n')
}, 30000)

it('a decision one agent makes reaches the agents that work after it', async () => {
  const prompts: Record<string, string> = {}
  const { run } = await setup(
    () => async (p, path, prompt, read) => {
      if (read)
        return prompt.startsWith('Plan')
          ? JSON.stringify({ tasks: [task(0), task(1, { depends: ['t1'] })] })
          : '{"pass":true,"reason":"ok"}'
      const name = JSON.parse(prompt.split('Allowed paths: ')[1].split('\n')[0])[0]
      prompts[name] = prompt
      writeFileSync(join(path, name), 'x\n')
      return name === 'file0.txt' ? 'Wrote it.\nDECISION: every id is camelCase' : 'Wrote it too.'
    },
    { enabled: ['Codex'], lead: 'Codex' },
  )
  expect(run.status, run.note).toBe('ready')
  // The first worker is asked to share decisions; the second is given the first one's.
  expect(prompts['file0.txt']).toMatch(/line starting with DECISION:/)
  expect(prompts['file0.txt']).not.toMatch(/every id is camelCase/)
  expect(prompts['file1.txt']).toMatch(/- every id is camelCase \(Codex/)
  expect(run.decisions?.map((d) => d.text)).toEqual(['every id is camelCase'])
}, 30000)
