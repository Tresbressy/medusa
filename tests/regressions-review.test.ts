// Regressions from the independent review of the run checklist, the event log, planning limits and the phone API.
import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { get, type IncomingMessage } from 'node:http'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import * as work from '../src/work'
import { promptLimit, type invoke, type probe } from '../src/providers'
import { plainReason, resultLine, step, stepLine } from '../src/checklist'
import { Remote, snapshot } from '../src/remote'
import { defaults, type Run, type State } from '../src/types'

const { git } = work
const fake: typeof probe = async (name) => ({
  installed: true,
  identity: name,
  updated: Date.now(),
  status: 'Connected',
  limits: [{ name: 'test', left: 80 }],
  models: [],
})
const planOf = (files: string[][]) =>
  JSON.stringify({
    tasks: files.map((f, i) => ({
      id: 't' + (i + 1),
      title: 'Write ' + f[0],
      files: f,
      minutes: 10,
      skill: 'Backend',
      depends: [],
      check: 'Present',
    })),
  })
const target = (prompt: string) => JSON.parse(prompt.split('Allowed paths: ')[1].split('\n')[0])[0] as string
type Agent = (e: Engine, seen: { notified: () => number }) => typeof invoke
async function runWith(
  agent: Agent,
  { files = {}, settings = {}, after }: { files?: Record<string, string>; settings?: object; after?: (e: Engine) => void } = {},
  onNotify: (e: Engine) => void = () => {},
) {
  const home = mkdtempSync(join(tmpdir(), 'medusa-review-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  for (const [name, s] of Object.entries(files)) writeFileSync(join(dir, name), s)
  await git(dir, 'add', '-A')
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--allow-empty', '-m', 'init')
  let notified = 0
  let e!: Engine
  e = new Engine(
    new Store(join(home, 'db')),
    home,
    () => {
      notified++
      onNotify(e)
    },
    (...a) => agent(e, { notified: () => notified })(...a),
    fake,
  )
  await e.project(dir)
  await e.refresh()
  e.start('test', { ...e.state.settings, parallel: 1, ...settings })
  after?.(e)
  while (e.controller) await new Promise((r) => setTimeout(r, 20))
  return { e, run: e.state.runs[0], home, notified: () => notified }
}

describe('1: a checklist step shows why its latest attempt ended', () => {
  it('a step turned down once and then stopped says it was stopped, while the worker still gets the old feedback', async () => {
    const prompts: string[] = []
    const { run } = await runWith((e) => async (p, path, prompt, read) => {
      if (read && prompt.startsWith('Plan')) return planOf([['a.txt']])
      if (read) return JSON.stringify({ pass: false, reason: 'the file is empty' })
      prompts.push(prompt)
      writeFileSync(join(path, target(prompt)), 'x\n')
      // The second try is stopped from the desktop while the agent works.
      if (prompts.length === 2) e.cancel(e.state.runs[0])
      return 'Wrote it.'
    })
    expect(prompts[1]).toContain('Previous feedback: Review: the file is empty')
    const t = run.tasks[0]
    expect(t.status).toBe('blocked')
    expect(t.feedback).toBe('Review: the file is empty') // still there for the details view and the next prompt
    expect(step(run, t).reason).toBe('Stopped before it finished.')
  }, 30000)

  it('a run recovered after a crash says the interrupted step was stopped, not turned down', () => {
    const home = mkdtempSync(join(tmpdir(), 'medusa-review-'))
    const store = new Store(join(home, 'db'))
    const run = {
      id: 'r1',
      root: 'C:/repo',
      status: 'active',
      created: 1,
      profiles: [],
      tasks: [
        { id: 't1', title: 'A', files: ['a'], depends: [], check: 'ok', skill: 'Backend', minutes: 5, status: 'running', attempts: 2, feedback: 'Review: X', worker: 'Codex' },
      ],
    }
    store.put('runs', 'r1', run)
    const loaded = new Store(join(home, 'db')).load().runs[0]
    expect(loaded.tasks[0].status).toBe('blocked')
    expect(step(loaded, loaded.tasks[0]).reason).toBe('Stopped before it finished.')
  })

  it('a step waiting for the lead to review it again says why, though its attempt was given back', async () => {
    const { run } = await runWith(
      () => async (p, path, prompt, read) => {
        if (read && prompt.startsWith('Plan')) return planOf([['a.txt']])
        if (read) return 'Looks good to me!' // no verdict
        writeFileSync(join(path, target(prompt)), 'done\n')
        return 'Wrote it.'
      },
      { settings: { enabled: ['Codex', 'Claude Code'], lead: 'Codex' } },
    )
    expect(run.status).toBe('blocked')
    const t = run.tasks[0]
    expect(t).toMatchObject({ status: 'queued', attempts: 0 })
    expect(step(run, t).reason).toBe('The lead answered without a verdict; it will review again.')
  }, 30000)
})

describe('2 and 7: agent tool calls move the live line, milestones stay events', () => {
  it('logs no event per tool call, notifies at most every 250 ms, and shows Checking the change', async () => {
    const steps = new Set<string>()
    const burst: number[] = []
    const { e, run } = await runWith(
      (e, { notified }) => async (p, path, prompt, read, signal, progress) => {
        if (read && prompt.startsWith('Plan')) return planOf([['a.txt']])
        if (read) return JSON.stringify({ pass: true, reason: 'Present.' })
        const before = notified()
        for (let i = 0; i < 30; i++) progress('Reading file' + i + '.ts')
        progress('Running curl -H "Authorization: Bearer abcd1234efgh5678ijkl9012" https://x')
        progress('Usage updated', { name: 'test', left: 70 })
        burst.push(notified() - before)
        expect(e.state.runs[0].tasks[0].step).toMatch(/^Running curl/)
        expect(e.state.runs[0].tasks[0].step).not.toContain('abcd1234')
        writeFileSync(join(path, target(prompt)), 'done\n')
        return 'Wrote a.txt.'
      },
      {},
      (e) => {
        const s = e.state.runs[0]?.tasks[0]?.step
        if (s) steps.add(s)
      },
    )
    expect(run.status, run.note).toBe('ready')
    expect(burst).toEqual([0])
    const mine = e.state.events.filter((v) => v.run === run.id).map((v) => v.message)
    expect(mine.filter((m) => / · (Reading|Running|Usage)/.test(m))).toEqual([])
    expect(mine.some((m) => m.startsWith('Review requested · '))).toBe(true)
    expect(mine.some((m) => m.startsWith('Accepted · '))).toBe(true)
    const rows = e.store.db.prepare('SELECT COUNT(*) AS n FROM events WHERE run=?').get(run.id) as { n: number }
    expect(rows.n).toBeLessThan(12)
    expect(steps.has('Checking the change')).toBe(true)
  }, 30000)
})

describe('3: prompts fit a lead whose CLI takes the prompt as an argument', () => {
  // What the Cursor and Antigravity adapters do with a prompt past their limit.
  const strict =
    (answer: (prompt: string, path: string) => string): Agent =>
    () =>
    async (p, path, prompt, read) => {
      if (read && prompt.length > promptLimit(p.provider)) throw Error('Prompt too large for the CLI')
      return answer(prompt, path)
    }

  it('an objective too long for the CLI is trimmed in the plan prompt, with a note', async () => {
    const plans: string[] = []
    const { e, run } = await runWith(
      strict((prompt, path) => {
        if (prompt.startsWith('Plan')) return plans.push(prompt), planOf([['a.txt']])
        if (prompt.startsWith('Independently')) return JSON.stringify({ pass: true, reason: 'ok' })
        writeFileSync(join(path, target(prompt)), 'done\n')
        return 'Wrote a.txt.'
      }),
      {
        files: { 'AGENTS.md': 'Keep it simple.\n', 'TASKS.md': 'Shared work\n'.repeat(500) },
        settings: { enabled: ['Cursor', 'Codex'], lead: 'Cursor' },
        // Longer than start() accepts, as an older run's objective could be: planning must still fit.
        after: (e) => void (e.state.runs[0].goal = 'Make it fast. '.repeat(2000)),
      },
    )
    expect(plans).toHaveLength(1)
    expect(plans[0].length).toBeLessThanOrEqual(promptLimit('Cursor'))
    expect(plans[0]).toMatch(/\[trimmed \d+ characters\]/)
    expect(run.status, run.note).toBe('ready')
    expect(e.state.events.some((v) => /^Objective trimmed to \d+ of 28000 characters for planning$/.test(v.message))).toBe(true)
  }, 30000)

  it('a large patch is clipped with a marker for the review instead of blocking the run', async () => {
    const reviews: string[] = []
    const { run } = await runWith(
      strict((prompt, path) => {
        if (prompt.startsWith('Plan')) return planOf([['big.txt']])
        if (prompt.startsWith('Independently')) return reviews.push(prompt), JSON.stringify({ pass: true, reason: 'ok' })
        writeFileSync(join(path, target(prompt)), Array.from({ length: 1500 }, (_, i) => 'line ' + i + ' of the big file').join('\n') + '\n')
        return 'Wrote big.txt.'
      }),
      { settings: { enabled: ['Cursor', 'Codex'], lead: 'Cursor' } },
    )
    expect(run.status, run.note).toBe('ready')
    expect(run.tasks[0].diff!.length).toBeGreaterThan(promptLimit('Cursor'))
    expect(reviews).toHaveLength(1)
    expect(reviews[0].length).toBeLessThanOrEqual(promptLimit('Cursor'))
    expect(reviews[0]).toMatch(/\[patch clipped: \d+ more characters not shown/)
  }, 30000)
})

describe('4: result lines', () => {
  it('keep prose that starts with a sign, drop real diff lines', () => {
    expect(resultLine('-1 test still fails on Windows; the rest pass.')).toBe('-1 test still fails on Windows; the rest pass.')
    expect(resultLine('+2 tests now cover the parser.')).toBe('+2 tests now cover the parser.')
    // Context lines inside a hunk are part of the diff too.
    expect(resultLine('@@ -1,3 +1,3 @@\n unchanged context line.\n-old\n+new\n\nFixed the parser.')).toBe('Fixed the parser.')
  })

  it('never carry an obvious secret', () => {
    const leaks = [
      'Set OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwx in .env and the tests pass.',
      'Pushed with ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 to the fork.',
      'Called the API with Bearer abcd1234efgh5678ijkl9012 and it answered.',
      'Configured db_password: hunter2hunter2 for the test database.',
    ]
    for (const text of leaks) {
      const line = resultLine(text)
      expect(line).toContain('[redacted]')
      expect(line).not.toMatch(/sk-abc|ghp_ABC|abcd1234|hunter2/)
    }
    expect(plainReason('Error: request failed with Bearer abcd1234efgh5678ijkl9012')).not.toContain('abcd1234')
    expect(stepLine('Running export GITHUB_TOKEN=ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123')).not.toContain('ghp_ABC')
    // Ordinary words stay.
    expect(resultLine('Moved the token validation into Bearer authentication helpers.')).toBe(
      'Moved the token validation into Bearer authentication helpers.',
    )
  })
})

describe('5: long-poll after a desktop restart', () => {
  const TOKEN = 'review-token-123'
  const request = (port: number, path: string) =>
    new Promise<IncomingMessage>((ok, fail) => get({ port, path, headers: { authorization: 'Bearer ' + TOKEN } }, ok).on('error', fail))
  const read = (res: IncomingMessage) =>
    new Promise<string>((ok) => {
      let s = ''
      res.on('data', (d) => (s += d)).on('end', () => ok(s))
    })
  const state = (): State => ({
    root: 'C:/repo',
    profiles: [],
    probes: {},
    settings: defaults([]),
    runs: [],
    events: [],
    scores: {},
    history: [],
    refreshing: false,
  })

  it('a rev kept from before the restart is answered at once', async () => {
    const before = new Remote(() => state(), async () => {}, TOKEN)
    const old = JSON.parse(before.body()).rev
    await new Promise((ok) => setTimeout(ok, 5))
    const after = new Remote(() => state(), async () => {}, TOKEN)
    await after.start(0)
    const port = (after.server!.address() as { port: number }).port
    try {
      const t0 = Date.now()
      const answer = await Promise.race([
        request(port, '/api/state?since=' + old).then(read),
        new Promise<string>((ok) => setTimeout(() => ok('held'), 1500)),
      ])
      expect(answer).not.toBe('held')
      expect(Date.now() - t0).toBeLessThan(1500)
      expect(JSON.parse(answer).rev).not.toBe(old)
    } finally {
      after.stop()
    }
  })
})

describe('6: the snapshot agrees with API.md', () => {
  it('left is always the smallest limits[].left, even past the cap of four windows', () => {
    const st: State = {
      root: 'C:/repo',
      profiles: [{ id: 'Codex', provider: 'Codex', label: 'Native', model: '', monitor: false, allowUnknown: true }],
      probes: {
        Codex: {
          installed: true,
          models: [],
          status: 'Ready',
          updated: Date.now(),
          limits: [
            { name: '5h', left: 50.6 },
            { name: '7d', left: 60 },
            { name: 'a', left: 30 },
            { name: 'b', left: 40 },
            { name: 'c', left: 10.4 },
          ],
        },
      },
      settings: { ...defaults([]), enabled: ['Codex'] },
      runs: [],
      events: [],
      scores: {},
      history: [],
      refreshing: false,
    }
    let agent = snapshot(st).agents[0]
    expect(agent.limits).toHaveLength(4)
    expect(agent.limits.map((l) => l.window)).toEqual(['5h', 'week', 'a', 'c'])
    expect(agent.left).toBe(Math.min(...agent.limits.map((l) => l.left!)))
    expect(agent.left).toBe(10)
    st.probes.Codex!.limits = [{ name: '5h', left: 63.7 }]
    agent = snapshot(st).agents[0]
    expect(agent.left).toBe(agent.limits[0].left)
  })
})

describe('8: a plan that takes paths TASKS.md gives to someone else', () => {
  const tasks = [
    '# Shared work',
    '',
    '| Piece | Owner | Files | Status |',
    '|---|---|---|---|',
    '| Parser | Ana | `src/parse.ts`, `lib/` | in progress |',
    '| Docs | Bo | `docs/guide.md` | done |',
    '| Free | Medusa | `src/free.ts` | open |',
    '',
    '- `ui/*.tsx`: owner: Cy',
    'One owner per file; see the plan for details.',
    '| File | Change |',
    '|---|---|',
    '| `src/other.ts` | rewrite |',
  ].join('\n')

  it('reads owners and paths from TASKS.md tables and owner lines, and nothing else', () => {
    expect(work.assignments(tasks)).toEqual([
      { owner: 'Ana', paths: ['src/parse.ts', 'lib'] },
      { owner: 'Cy', paths: ['ui/*.tsx'] },
    ])
    expect(work.assignments('# Notes\nThe owner of this repo likes `src/a.ts`.\nOwner per file.\n')).toEqual([])
  })

  it('warns on the run without blocking it', async () => {
    const { e, run } = await runWith(
      () => async (p, path, prompt, read) => {
        if (read && prompt.startsWith('Plan'))
          return planOf([['src/parse.ts'], ['lib/util.ts'], ['docs/guide.md'], ['src/free.ts'], ['ui/App.tsx'], ['src/other.ts']])
        if (read) return JSON.stringify({ pass: true, reason: 'ok' })
        const f = target(prompt)
        mkdirSync(join(path, f, '..'), { recursive: true })
        writeFileSync(join(path, f), 'done\n')
        return 'Wrote ' + f + '.'
      },
      { files: { 'TASKS.md': tasks }, settings: { parallel: 2 } },
    )
    expect(run.status, run.note).toBe('ready')
    const warning = 'TASKS.md assigns planned paths to someone else: t1 src/parse.ts (Ana); t2 lib/util.ts (Ana); t5 ui/App.tsx (Cy)'
    expect(run.warning).toBe(warning)
    expect(e.state.events.some((v) => v.run === run.id && v.message === warning)).toBe(true)
    expect(snapshot(e.state).runs[0].warning).toBe(warning)
    expect(e.store.get<Run>('runs', run.id)!.warning).toBe(warning)
  }, 60000)

  it('says nothing when the objective names the path or there is no TASKS.md', () => {
    const home = mkdtempSync(join(tmpdir(), 'medusa-review-'))
    expect(work.claimed(home, [{ id: 't1', files: ['src/parse.ts'] }])).toEqual([])
    writeFileSync(join(home, 'TASKS.md'), tasks)
    expect(work.claimed(home, [{ id: 't1', files: ['src/parse.ts'] }], 'Fix src/parse.ts')).toEqual([])
    expect(work.claimed(home, [{ id: 't1', files: ['src'] }])).toEqual(['t1 src (Ana)'])
  })
})
