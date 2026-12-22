import { it, expect } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { plan, git, head } from '../src/work'
import { quota, type invoke, type probe } from '../src/providers'
import { reasonUnavailable, type Settings } from '../src/types'
const tasks = Array.from({ length: 4 }, (_, i) => ({
  id: 't' + (i + 1),
  title: 'Write file ' + i,
  files: ['file' + i + '.txt'],
  minutes: 10,
  skill: 'Backend',
  depends: [],
  check: 'Present',
}))
const fake: typeof probe = async (name) => ({
  installed: true,
  identity: name,
  updated: Date.now(),
  status: 'Connected',
  limits: [{ name: 'test', left: 80 }],
  models: [],
})
it('reports shared quota windows and enforces reserve', async () => {
  const q = await fake('Codex', '')
  q.limits = quota({
    primary: { usedPercent: 22, windowDurationMins: 300 },
    secondary: { usedPercent: 95, windowDurationMins: 10080 },
  })
  expect(q.limits.map((l) => l.left)).toEqual([78, 5])
  const p = new Store(':memory:').load().profiles[0]
  p.identity = 'Codex'
  expect(reasonUnavailable(p, q, 10)).toBe('Quota reserve')
  q.limits = []
  expect(reasonUnavailable(p, q, 10)).toBe('Usage unknown')
  p.allowUnknown = true
  expect(reasonUnavailable(p, q, 10)).toBe('')
  p.identity = 'Someone else'
  expect(reasonUnavailable(p, q, 10)).toBe('Switch native account')
})
it('a linked Claude Code is ready before its first call, and still stops at a known limit', async () => {
  const q = { ...(await fake('Claude Code', '')), limits: [], updated: 0 } as Awaited<ReturnType<typeof probe>>
  const p = new Store(':memory:').load().profiles.find((p) => p.provider === 'Claude Code')!
  p.identity = 'Claude Code'
  expect(reasonUnavailable(p, q, 10)).toBe('')
  expect(reasonUnavailable(p, { ...q, limits: [{ name: 'five_hour', left: 5 }] }, 10)).toBe('Quota reserve')
  expect(reasonUnavailable(p, { ...q, status: 'Usage limit reached' }, 10)).toBe('Usage limit reached')
  expect(reasonUnavailable(p, { ...q, status: 'Signed out' }, 10)).toBe('Signed out')
})
it('rejects overlapping paths and dependency cycles', () => {
  for (const f of ['FILE0.txt', 'file0.txt/child', '../x', '.git/config', 'C:/x']) {
    expect(() => plan(JSON.stringify({ tasks: [tasks[0], { ...tasks[1], files: [f] }] }))).toThrow()
  }
  expect(() => plan(JSON.stringify({ tasks: [{ ...tasks[0], depends: ['t1'] }] }))).toThrow()
})
async function setup(agent: typeof invoke, stage?: (engine: Engine, home: string) => Promise<string[]>, settings: Partial<Settings> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'medusa-git-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  await git(
    dir,
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@localhost',
    'commit',
    '--allow-empty',
    '-m',
    'initial',
  )
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, fake)
  await e.project(dir)
  await e.refresh()
  e.start('test', { ...e.state.settings, ...settings }, await stage?.(e, home))
  while (e.controller) await new Promise((r) => setTimeout(r, 30))
  return { e, dir, run: e.state.runs[0] }
}
it('restores a large file snapshot for the planner and worker after the source changes', async () => {
  const text = 'Reference wording and Unicode 日本語\n'.repeat(50000)
  const binary = Buffer.from([0xff, 0x00, 0x01, 0xfd])
  const paths: string[] = []
  const binaryPaths: string[] = []
  const agent: typeof invoke = async (_profile, path, prompt, read) => {
    if (!prompt.startsWith('Independently review')) {
      const [file, image] = JSON.parse(prompt.trimEnd().split('\n').at(-1)!)
      expect(file.name).toBe('requirements.md')
      expect(readFileSync(file.path, 'utf8')).toBe(text)
      expect(image.name).toBe('reference.bin')
      expect(readFileSync(image.path)).toEqual(binary)
      expect(prompt.length).toBeLessThan(15000)
      paths.push(file.path)
      binaryPaths.push(image.path)
    }
    if (paths.length === 1) throw Error('Planner temporarily unavailable')
    if (prompt.startsWith('Plan')) return JSON.stringify({ tasks: [tasks[0]] })
    if (read) return JSON.stringify({ pass: true, reason: 'Looks good' })
    writeFileSync(join(path, 'file0.txt'), 'done\n')
    return 'success'
  }
  const { e } = await setup(agent, async (engine, home) => {
    const source = join(home, 'requirements.md')
    const binarySource = join(home, 'reference.bin')
    writeFileSync(source, text)
    writeFileSync(binarySource, binary)
    const [file, image] = await engine.attachments.pick([source, binarySource], 5)
    expect(file.preview).toBe(text.slice(0, 300))
    writeFileSync(source, 'Edited after picking')
    writeFileSync(binarySource, 'Edited after picking')
    return [file.id, image.id]
  })
  expect(e.state.runs[0].status).toBe('blocked')
  const resumed = new Engine(new Store(join(e.home, 'db')), e.home, () => {}, agent, fake)
  const run = resumed.state.runs[0]
  resumed.attachments.cleanUnreferenced(resumed.store.list('run_attachments'))
  resumed.resume(run)
  while (resumed.controller) await new Promise((resolve) => setTimeout(resolve, 30))
  expect(run.status, run.note).toBe('ready')
  expect(paths).toEqual([paths[0], paths[0], paths[0]])
  expect(binaryPaths).toEqual([binaryPaths[0], binaryPaths[0], binaryPaths[0]])
  expect(resumed.store.get('run_attachments', run.id)).toEqual([
    { name: 'requirements.md', id: basename(paths[0], '.md') },
    { name: 'reference.bin', id: basename(binaryPaths[0], '.bin') },
  ])
  expect(JSON.stringify(resumed.state.runs)).not.toContain('Reference wording')
  expect(run.goal).toBe('test')
  expect(resumed.attachments.prompt([{ name: 'legacy.txt', text: 'Legacy inline text' }]))
    .toContain('Legacy inline text')
}, 30000)
it('runs four isolated workers, retries a rejection and only merges on approval', async () => {
  let reviews = 0
  const { e, run, dir } = await setup(async (p, path, prompt, read) => {
    if (read)
      return prompt.startsWith('Plan')
        ? JSON.stringify({ tasks })
        : JSON.stringify({ pass: ++reviews !== 1, reason: 'try again' })
    writeFileSync(join(path, JSON.parse(prompt.split('Allowed paths: ')[1].split('\n')[0])[0]), 'done\n')
    return 'success'
  }, undefined, { parallel: 4 })
  expect(run.status, run.note + JSON.stringify(run.tasks.map((t) => t.feedback))).toBe('ready')
  expect(
    new Set(
      e.state.events.filter((v) => v.message.includes(' → ')).map((v) => v.message.split(' → ')[0]),
    ).size,
  ).toBe(4)
  expect(reviews).toBe(5)
  expect(await head(dir)).toBe(run.base)
  await e.merge(run)
  expect(await head(dir)).toBe(run.head)
  expect(existsSync(join(dir, 'file0.txt'))).toBe(true)
}, 60000)
it('blocks out-of-scope changes and preserves original branch', async () => {
  const { dir, run } = await setup(async (p, path, prompt, read) => {
    if (read) return JSON.stringify({ tasks: [tasks[0]] })
    writeFileSync(join(path, 'unowned.txt'), 'bad')
    return 'done'
  })
  expect(run.status).toBe('blocked')
  expect(run.tasks[0]?.feedback).toContain('Outside task ownership')
  expect(await head(dir)).toBe(run.base)
}, 30000)
