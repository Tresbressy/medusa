import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { get, type IncomingMessage } from 'node:http'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { git, RULES_BUDGET } from '../src/work'
import { activity, type invoke, type probe } from '../src/providers'
import { agentName, plainReason, progressLabel, resultLine, RESULT_MAX, step, stepLine } from '../src/checklist'
import { Checklist } from '../src/checklist-view'
import { Remote, snapshot } from '../src/remote'
import { defaults, type Run, type State, type Task } from '../src/types'

const patch = `diff --git a/src/theme.ts b/src/theme.ts
index 1a2b3c4..5d6e7f8 100644
--- a/src/theme.ts
+++ b/src/theme.ts
@@ -1,3 +1,4 @@
+export const dark = '#151413'
-export const light = 1`

describe('result line', () => {
  it('is the first real sentence of the worker summary, in plain words', () => {
    expect(resultLine('Done.\n\n## Summary\n- Added **dark tokens** in `src/theme.ts`. Tests pass.')).toBe(
      'Added dark tokens in src/theme.ts.',
    )
    expect(resultLine('Summary: wired the toggle to the store')).toBe('Wired the toggle to the store.')
  })

  it('never carries a diff, fenced or pasted bare', () => {
    for (const summary of ['```diff\n' + patch + '\n```\nAdded the dark palette.', patch + '\n\nAdded the dark palette.']) {
      const line = resultLine(summary)
      expect(line).toBe('Added the dark palette.')
      expect(line).not.toMatch(/diff --git|@@|^[+-]/m)
    }
    // A summary that is only a patch falls back to the lead's review.
    expect(resultLine(patch, 'The palette covers every surface.')).toBe('The palette covers every surface.')
    expect(resultLine(patch, '')).toBe('Done and accepted by the lead.')
  })

  it('is one line of at most 140 characters', () => {
    const long = 'Refactored ' + 'the session refresh flow and its helpers '.repeat(10) + 'end.'
    const line = resultLine(long)
    expect(line.length).toBeLessThanOrEqual(RESULT_MAX)
    expect(line.endsWith('…')).toBe(true)
    expect(line).not.toMatch(/\n/)
    expect(resultLine('a\u0000b\tc'.repeat(80)).length).toBeLessThanOrEqual(RESULT_MAX)
  })
})

describe('live step line and reasons', () => {
  it('keeps what the agent is doing and drops noise', () => {
    expect(stepLine('Usage updated')).toBeUndefined()
    expect(stepLine('reasoning')).toBeUndefined()
    expect(stepLine('  ')).toBeUndefined()
    expect(stepLine('command execution')).toBe('Running a command')
    expect(stepLine('Running npm test')).toBe('Running npm test')
    expect(stepLine('Editing ' + 'x'.repeat(200))!.length).toBeLessThanOrEqual(80)
  })

  it('reads agent CLI streams as progress lines', () => {
    expect(activity({ type: 'item.started', item: { type: 'command_execution', command: "bash -lc 'npm test'" } })).toBe('Running npm test')
    expect(activity({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'C:\\r\\src\\a.ts' }, { path: 'src/b.ts' }] } })).toBe('Editing a.ts, b.ts')
    expect(activity({ type: 'item.started', item: { type: 'reasoning' } })).toBe('reasoning')
    expect(activity({ type: 'item.completed', item: { type: 'agent_message', text: 'x' } })).toBeUndefined()
    const claude = (name: string, input: object) => ({ type: 'assistant', message: { content: [{ type: 'text' }, { type: 'tool_use', name, input }] } })
    expect(activity(claude('Edit', { file_path: '/r/src/theme.ts' }))).toBe('Editing theme.ts')
    expect(activity(claude('Bash', { command: 'npx vitest run' }))).toBe('Running npx vitest run')
    expect(activity(claude('Grep', { pattern: 'x' }))).toBe('Searching the code')
    expect(activity({ type: 'result', result: 'ok' })).toBeUndefined()
  })

  it('says why a step stopped in plain words', () => {
    expect(plainReason('Review: the toggle does not persist')).toBe('The lead turned it down: the toggle does not persist')
    expect(plainReason('Outside task ownership: a.txt, b.txt')).toBe('It changed files outside its paths: a.txt, b.txt')
    expect(plainReason('Error: Timed out')).toBe('The agent ran out of time.')
    expect(plainReason(undefined)).toBe('Stopped before it finished.')
    expect(plainReason('x'.repeat(500)).length).toBeLessThanOrEqual(RESULT_MAX)
  })

  it('names an agent by provider and its profile', () => {
    expect(agentName({ provider: 'Codex', label: 'Native' })).toBe('Codex')
    expect(agentName({ provider: 'Codex', label: 'Work' })).toBe('Codex · Work')
    expect(agentName(undefined)).toBeUndefined()
  })
})

// The orchestrator, end to end with a fake agent CLI.
const fake: typeof probe = async (name) => ({
  installed: true,
  identity: name,
  updated: Date.now(),
  status: 'Connected',
  limits: [{ name: 'test', left: 80 }],
  models: [],
})
const plan = (n: number) =>
  JSON.stringify({
    tasks: Array.from({ length: n }, (_, i) => ({
      id: 't' + (i + 1),
      title: 'Write file ' + i,
      files: ['file' + i + '.txt'],
      minutes: 10,
      skill: 'Backend',
      depends: [],
      check: 'Present',
    })),
  })
const target = (prompt: string) => JSON.parse(prompt.split('Allowed paths: ')[1].split('\n')[0])[0] as string
async function runWith(agent: (e: Engine) => typeof invoke, files: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'medusa-check-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  for (const [name, s] of Object.entries(files)) writeFileSync(join(dir, name), s)
  await git(dir, 'add', '-A')
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--allow-empty', '-m', 'init')
  let notified = 0
  let e!: Engine
  e = new Engine(new Store(join(home, 'db')), home, () => void notified++, (...a) => agent(e)(...a), fake)
  await e.project(dir)
  await e.refresh()
  e.start('test', { ...e.state.settings, parallel: 1 })
  while (e.controller) await new Promise((r) => setTimeout(r, 20))
  return { e, run: e.state.runs[0], notified: () => notified }
}

describe('the orchestrator keeps the checklist', () => {
  it('shows the live step while a worker runs, then ticks it off with a result, a time and its agent', async () => {
    const seen: { step?: string; snap?: unknown; reviewing?: string }[] = []
    const { e, run } = await runWith((e) => async (p, path, prompt, read, signal, progress) => {
      if (read && prompt.startsWith('Plan')) return plan(2)
      if (read) {
        seen.push({ reviewing: e.state.runs[0].tasks.find((t) => t.status === 'reviewing')?.step })
        return JSON.stringify({ pass: true, reason: 'The file is present.' })
      }
      progress('Running npm test')
      progress('Usage updated', { name: 'test', left: 70 })
      const t = e.state.runs[0].tasks.find((t) => t.status === 'running')!
      seen.push({ step: t.step, snap: snapshot(e.state).runs[0].tasks.find((x) => x.id === t.id) })
      writeFileSync(join(path, target(prompt)), 'done\n')
      return 'Done.\n\nWrote ' + target(prompt) + ' with the expected text.\n\n```diff\n' + patch + '\n```'
    })
    expect(run.status, run.note).toBe('ready')
    expect(seen[0].step).toBe('Running npm test')
    expect(seen[0].snap).toMatchObject({ status: 'running', step: 'Running npm test', agent: 'Codex · high', result: null, finished: null, reason: null })
    expect(seen[1].reviewing).toMatch(/is reviewing the change$/)
    for (const t of run.tasks) {
      expect(t.status).toBe('accepted')
      expect(t.result).toBe('Wrote ' + t.files[0] + ' with the expected text.')
      expect(t.result!.length).toBeLessThanOrEqual(RESULT_MAX)
      expect(t.result).not.toMatch(/diff|@@/)
      expect(t.finished).toBeGreaterThanOrEqual(t.started!)
      expect(t.agent).toBeTruthy()
      expect(t.step).toBeUndefined()
    }
    // Persisted with the run, as the engine persists runs.
    const stored = e.store.get<Run>('runs', run.id)!
    expect(stored.tasks.map((t) => t.result)).toEqual(run.tasks.map((t) => t.result))
    expect(snapshot(e.state).runs[0].progress).toEqual({ done: 2, total: 2 })
  }, 30000)

  it('keeps the reason of a blocked step and counts its attempts', async () => {
    const { run } = await runWith(() => async (p, path, prompt, read) => {
      if (read && prompt.startsWith('Plan')) return plan(1)
      if (read) return JSON.stringify({ pass: false, reason: 'the file is empty' })
      writeFileSync(join(path, target(prompt)), 'x\n')
      return 'Wrote it.'
    })
    expect(run.status).toBe('blocked')
    const t = run.tasks[0]
    expect(t.status).toBe('blocked')
    expect(t.attempts).toBe(2)
    expect(step(run, t)).toMatchObject({ reason: 'The lead turned it down: the file is empty', step: null, result: null, attempts: 2 })
    expect(step(run, t).agent).toBeTruthy()
  }, 30000)

  it('works for a run planned from trimmed AGENTS.md and TASKS.md', async () => {
    const long = (name: string) => Array.from({ length: 2000 }, (_, i) => `${name} line ${i}: who owns which files`).join('\n')
    const { e, run } = await runWith(
      () => async (p, path, prompt, read) => {
        if (read && prompt.startsWith('Plan')) return plan(1)
        if (read) return JSON.stringify({ pass: true, reason: 'Present.' })
        writeFileSync(join(path, target(prompt)), 'done\n')
        return 'Created the file.'
      },
      { 'AGENTS.md': long('rule'), 'TASKS.md': long('task') },
    )
    expect(long('rule').length + long('task').length).toBeGreaterThan(RULES_BUDGET)
    expect(e.state.events.some((v) => /trimmed to \d+ of \d+ characters for planning/.test(v.message))).toBe(true)
    expect(run.status, run.note).toBe('ready')
    expect(snapshot(e.state).runs[0].tasks[0]).toMatchObject({ status: 'accepted', result: 'Created the file.' })
  }, 30000)
})

const profiles = [{ id: 'p1', provider: 'Codex', label: 'Work', model: '', monitor: false, allowUnknown: false }] as Run['profiles']
const now = Date.now()
const task = (id: string, status: Task['status'], extra: Partial<Task> = {}): Task => ({
  id,
  title: 'Step ' + id,
  files: ['f' + id],
  depends: [],
  check: 'ok',
  skill: 'Backend',
  minutes: 5,
  status,
  attempts: status === 'queued' ? 0 : 1,
  ...(status === 'queued' ? {} : { worker: 'p1', agent: 'Codex · Work', started: now - 60000 }),
  ...extra,
})
const sample = (): Run =>
  ({
    id: 'r1',
    root: 'C:/repo',
    base: 'abc',
    branch: 'medusa/r1',
    path: '',
    goal: 'Goal',
    settings: defaults(profiles),
    profiles,
    lead: 'p1',
    created: now - 120000,
    status: 'active',
    note: '',
    head: 'abc',
    tasks: [
      task('a', 'accepted', { result: 'Added the tokens.', finished: now - 30000, step: 'stale line' }),
      task('b', 'running', { step: 'Running npm test', result: 'stale result' }),
      task('c', 'reviewing', { step: 'Codex is reviewing the change' }),
      task('d', 'blocked', { attempts: 2, feedback: 'Review: the banner never hides' }),
      task('e', 'queued', { attempts: 1, feedback: 'Timed out' }),
      task('f', 'queued'),
    ],
  }) as Run
const stateOf = (run: Run): State => ({
  root: 'C:/repo',
  profiles,
  probes: {},
  settings: defaults(profiles),
  runs: [run],
  events: [],
  scores: {},
  history: [],
  refreshing: false,
})

describe('phone snapshot', () => {
  it('sends each step with agent, step, result, reason and finished, null where they do not apply', () => {
    const r = snapshot(stateOf(sample())).runs[0]
    expect(r.progress).toEqual({ done: 1, total: 6 })
    const by = Object.fromEntries(r.tasks.map((t) => [t.id, t]))
    expect(by.a).toMatchObject({ status: 'accepted', agent: 'Codex · Work', result: 'Added the tokens.', step: null, reason: null, finished: now - 30000, worker: 'Codex' })
    expect(by.b).toMatchObject({ status: 'running', step: 'Running npm test', result: null, finished: null, agent: 'Codex · Work' })
    expect(by.c).toMatchObject({ status: 'reviewing', step: 'Codex is reviewing the change' })
    expect(by.d).toMatchObject({ status: 'blocked', reason: 'The lead turned it down: the banner never hides', attempts: 2, step: null })
    expect(by.e).toMatchObject({ status: 'queued', reason: 'The agent ran out of time.', agent: null })
    expect(by.f).toMatchObject({ status: 'queued', reason: null, agent: null, step: null, result: null, finished: null })
    for (const t of r.tasks) for (const k of ['agent', 'step', 'result', 'reason', 'finished']) expect(t).toHaveProperty(k)
  })
})

describe('real-time delivery to the phone', () => {
  const TOKEN = 'checklist-token-123'
  const request = (port: number, path: string) =>
    new Promise<IncomingMessage>((ok, fail) =>
      get({ port, path, headers: { authorization: 'Bearer ' + TOKEN } }, ok).on('error', fail),
    )
  const read = (res: IncomingMessage) =>
    new Promise<string>((ok) => {
      let s = ''
      res.on('data', (d) => (s += d)).on('end', () => ok(s))
    })

  it('wakes a waiting long-poll within a second of a step changing, and holds it while nothing changes', async () => {
    const st = stateOf(sample())
    const r = new Remote(() => st, async () => {}, TOKEN)
    await r.start(0)
    const port = (r.server!.address() as { port: number }).port
    try {
      const first = JSON.parse(await read(await request(port, '/api/state')))
      expect(first.rev).toBeGreaterThan(0)
      // Nothing changed: a push sends nothing and the held request stays open.
      const held = request(port, '/api/state?since=' + first.rev)
      await new Promise((ok) => setTimeout(ok, 100))
      r.push()
      const early = await Promise.race([held.then(() => 'answered'), new Promise((ok) => setTimeout(() => ok('held'), 500))])
      expect(early).toBe('held')
      // The orchestrator ticks a step off: the phone hears about it promptly.
      const start = Date.now()
      Object.assign(st.runs[0].tasks[1], { status: 'accepted', result: 'Tests pass.', finished: Date.now() })
      r.push()
      const next = JSON.parse(await read(await held))
      expect(Date.now() - start).toBeLessThan(1000)
      expect(next.rev).toBe(first.rev + 1)
      expect(next.runs[0].tasks[1]).toMatchObject({ status: 'accepted', result: 'Tests pass.', step: null })
      expect(next.runs[0].progress).toEqual({ done: 2, total: 6 })
      // A stale `since` answers at once.
      const t0 = Date.now()
      await read(await request(port, '/api/state?since=0'))
      expect(Date.now() - t0).toBeLessThan(500)
    } finally {
      r.stop()
    }
  })

  it('pushes a changed step on the event stream once, and not again while nothing changes', async () => {
    const st = stateOf(sample())
    const r = new Remote(() => st, async () => {}, TOKEN)
    await r.start(0)
    const port = (r.server!.address() as { port: number }).port
    const res = await request(port, '/api/events')
    const frames: string[] = []
    res.setEncoding('utf8').on('data', (d: string) => frames.push(...d.split('\n\n').filter((f) => f.startsWith('data: '))))
    try {
      await new Promise((ok) => setTimeout(ok, 100))
      expect(frames).toHaveLength(1)
      st.runs[0].tasks[3].status = 'queued'
      st.runs[0].tasks[1].step = 'Editing theme.ts'
      const start = Date.now()
      r.push()
      while (frames.length < 2 && Date.now() - start < 1000) await new Promise((ok) => setTimeout(ok, 10))
      expect(Date.now() - start).toBeLessThan(1000)
      expect(JSON.parse(frames[1].slice(6)).runs[0].tasks[1].step).toBe('Editing theme.ts')
      r.push()
      await new Promise((ok) => setTimeout(ok, 400))
      expect(frames).toHaveLength(2)
    } finally {
      res.destroy()
      r.stop()
    }
  })
})

describe('desktop checklist', () => {
  it('renders each state with its mark, agent and line, and the summary', () => {
    const html = renderToStaticMarkup(createElement(Checklist, { run: sample() }))
    expect(html).toMatch(/1 of 6 done/)
    expect(html).toMatch(/role="progressbar"[^>]*aria-valuemax="6"[^>]*aria-valuenow="1"/)
    expect(html.match(/<li class="step"/g)).toHaveLength(6)
    for (const status of ['accepted', 'running', 'reviewing', 'blocked', 'queued'])
      expect(html).toMatch(new RegExp(`class="check-mark" data-status="${status}"`))
    // Done: a check, its result, who did it. Running: a dot and the live line, never a stale result.
    expect(html).toMatch(/data-status="accepted" aria-hidden="true"><svg[^>]*lucide-check/)
    expect(html).toMatch(/Added the tokens\./)
    expect(html).not.toMatch(/stale line|stale result/)
    expect(html).toMatch(/data-kind="live">Running npm test</)
    expect(html).toMatch(/data-status="running" aria-hidden="true"><i>/)
    expect(html).toMatch(/data-kind="reason">The lead turned it down: the banner never hides</)
    expect(html).toMatch(/Trying again: The agent ran out of time\./)
    expect(html).toMatch(/Codex · Work · try 2/)
    // Blocked and In review carry a visible word and their own icon, so neither rests on colour or on the ring alone.
    expect(html).toMatch(/data-status="blocked" aria-hidden="true"><svg[^>]*lucide-circle-alert/)
    expect(html).toMatch(/<span class="step-state">Blocked<\/span>Step d/)
    expect(html).toMatch(/data-status="reviewing" aria-hidden="true"><svg[^>]*lucide-eye/)
    expect(html).toMatch(/<span class="step-state">In review<\/span>Step c/)
    expect(html).toMatch(/<h4>Plan<\/h4>/)
    expect(progressLabel({ done: 3, total: 7 })).toBe('3 of 7 done')
  })

  it('opens a step into its details when the run view passes them, and shows nothing for a run with no plan', () => {
    const html = renderToStaticMarkup(createElement(Checklist, { run: sample(), detail: (t: Task) => createElement('p', null, 'Files ' + t.files[0]) }))
    expect(html.match(/<details><summary>/g)).toHaveLength(6)
    expect(html).toMatch(/<div class="step-detail"><p>Files fa<\/p>/)
    expect(renderToStaticMarkup(createElement(Checklist, { run: { ...sample(), tasks: [] } }))).toBe('')
  })
})
