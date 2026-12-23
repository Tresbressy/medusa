// Token savings: the split usage meter, the lean Claude Code flags, the lighter reviewer for small patches, the
// smallest-change rules in every prompt, and a turned-down patch carried into its retry.
import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { FEWEST, SMALLEST } from '../src/prompts'
import { git } from '../src/work'
import { flags, READ_TURNS, usage, type invoke, type probe } from '../src/providers'
import { reviewer, SMALL_PATCH, tune } from '../src/power'
import { withoutPatch } from '../src/checklist'
import { addSpent, type Profile } from '../src/types'
import { BrowserHub, type Page } from '../src/browser-hub'

const profile = (provider: Profile['provider'], extra: Partial<Profile> = {}) =>
  ({ id: provider, provider, label: provider, model: '', monitor: false, allowUnknown: true, confirmed: true, ...extra }) as Profile

describe('the usage meter tells cache reads and writes apart', () => {
  it('reads Claude Code, where cached input is counted beside input', () => {
    const u = { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 30000, output_tokens: 500 }
    expect(usage(u, 0.12)).toEqual({ usd: 0.12, tokens: 32510, input: 10, output: 500, cacheRead: 30000, cacheWrite: 2000, calls: 1 })
  })
  it('reads Codex, where cached input is part of input', () => {
    const u = { input_tokens: 9000, cached_input_tokens: 8000, output_tokens: 300 }
    expect(usage(u)).toEqual({ usd: 0, tokens: 9300, input: 1000, output: 300, cacheRead: 8000, cacheWrite: 0, calls: 1 })
  })
  it('reads the cache writes newer Codex versions report, also part of input', () => {
    const u = { input_tokens: 1000, cached_input_tokens: 600, cache_write_input_tokens: 300, output_tokens: 50 }
    expect(usage(u)).toEqual({ usd: 0, tokens: 1050, input: 100, output: 50, cacheRead: 600, cacheWrite: 300, calls: 1 })
  })
  it('adds readings, keeping parts a CLI did not report unset', () => {
    const a = addSpent(undefined, { usd: 1, tokens: 10, calls: 1 })
    expect(a).toEqual({ usd: 1, tokens: 10, calls: 1 })
    expect(addSpent(a, { usd: 0, tokens: 5, cacheRead: 4, calls: 1 })).toEqual({ usd: 1, tokens: 15, cacheRead: 4, calls: 2 })
  })
})

describe('Claude Code calls are cache-stable and read-only calls are bounded', () => {
  it('keeps the system prompt the same in every worktree, and caps read-only calls', () => {
    const read = flags(profile('Claude Code'), true)
    expect(read).toEqual(expect.arrayContaining(['--exclude-dynamic-system-prompt-sections', '--max-turns', String(READ_TURNS), '--tools', 'Read,Grep,Glob', '--strict-mcp-config']))
    const work = flags(profile('Claude Code'), false)
    expect(work).toContain('--exclude-dynamic-system-prompt-sections')
    expect(work).not.toContain('--max-turns')
    expect(work).not.toContain('--strict-mcp-config')
  })
  it('leaves all of them out for a CLI that refused them', () => {
    const plain = flags(profile('Claude Code', { plain: true }), true).join(' ')
    expect(plain).not.toMatch(/exclude-dynamic|max-turns|--tools|strict-mcp/)
  })
})

describe('a small patch is reviewed on a lighter model', () => {
  const lead = tune(profile('Claude Code'), 'high', undefined, 'lead')
  const patch = (files: number, size = 200) =>
    Array.from({ length: files }, (_, i) => `diff --git a/f${i} b/f${i}\n+${'x'.repeat(size)}\n`).join('')
  it('Sonnet at medium effort for a small patch', () => {
    expect(reviewer(profile('Claude Code'), lead, 'high', patch(1))).toMatchObject({ model: 'sonnet', effort: 'medium', fallback: 'opus' })
  })
  it('the lead itself for a large patch, many files, Max, or a model the profile chose', () => {
    expect(reviewer(profile('Claude Code'), lead, 'high', patch(1, SMALL_PATCH))).toBe(lead)
    expect(reviewer(profile('Claude Code'), lead, 'high', patch(4))).toBe(lead)
    expect(reviewer(profile('Claude Code'), lead, 'max', patch(1))).toBe(lead)
    expect(reviewer(profile('Claude Code', { model: 'opus' }), lead, 'high', patch(1))).toBe(lead)
  })
  it('Codex keeps its model and thinks less', () => {
    const codex = { ...profile('Codex'), model: 'gpt-x', effort: 'high' }
    expect(reviewer(profile('Codex'), codex, 'high', patch(1))).toMatchObject({ model: 'gpt-x', effort: 'medium' })
  })
})

it('the reviewer gets the worker summary without a pasted patch', () => {
  const summary = 'Added round2.\ndiff --git a/m.js b/m.js\n@@ -1 +1 @@\n-old\n+new\nTests pass.'
  expect(withoutPatch(summary)).toBe('Added round2.\nTests pass.')
})

it('a page counts as already read only for the call that read it', async () => {
  const page: Page = {
    load: async () => {},
    back: async () => {},
    read: async () => ({ url: 'https://example.com/', title: 'Example', text: 'Hello', links: [] }),
  } as unknown as Page
  const hub = new BrowserHub(page)
  const first = hub.key('Claude Code')
  const second = hub.key('Claude Code')
  expect(first).not.toBe(second)
  await hub.open(first, 'https://example.com/')
  expect(await hub.read(first)).toContain('unchanged since you last read it')
  // A later call of the same agent never read it, so it gets the page.
  expect(await hub.read(second)).toContain('Hello')
  expect(hub.state.log[0].agent).toBe('Claude Code')
})

const fake: typeof probe = async (name) => ({ installed: true, identity: name, updated: Date.now(), status: 'Connected', limits: [{ name: 'test', left: 80 }], models: [] })

it('every prompt carries the smallest-change rules, and a turned-down patch goes to the retry', async () => {
  const home = mkdtempSync(join(tmpdir(), 'medusa-savings-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--allow-empty', '-m', 'init')
  const prompts: { prompt: string; read: boolean; model?: string; had?: string }[] = []
  let reviews = 0
  const agent: typeof invoke = async (p, path, prompt, read, _signal, progress) => {
    progress('', undefined, { usd: 0, tokens: 100, input: 10, output: 20, cacheRead: 60, cacheWrite: 10, calls: 1 })
    const had = existsSync(join(path, 'a.txt')) ? readFileSync(join(path, 'a.txt'), 'utf8') : undefined
    prompts.push({ prompt, read, model: p.provider + ' ' + p.model + ' ' + p.effort, had })
    if (read && prompt.startsWith('Plan'))
      return JSON.stringify({ tasks: [{ id: 't1', title: 'Write a.txt', files: ['a.txt'], minutes: 5, skill: 'Backend', depends: [], check: 'Present' }] })
    if (read) return JSON.stringify(++reviews === 1 ? { pass: false, reason: 'missing a second line' } : { pass: true, reason: 'ok' })
    writeFileSync(join(path, 'a.txt'), had ? had + 'two\n' : 'one\n')
    return 'Wrote it.'
  }
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, fake)
  await e.project(dir)
  await e.refresh()
  e.start('Write the first file', { ...e.state.settings, parallel: 1, access: 'auto' })
  while (e.controller) await new Promise((r) => setTimeout(r, 20))
  const run = e.state.runs[0]
  expect(run.status, run.note).toBe('ready')
  const [plan, work1, review1, work2] = prompts
  expect(plan.prompt).toContain(FEWEST)
  expect(work1.prompt).toContain(SMALLEST)
  // The patch is a one-line file: the lead (Codex here) reviews it thinking less than it planned.
  expect(plan.model).toBe('Codex  high')
  expect(review1.model).toBe('Codex  medium')
  // The retry starts from the turned-down patch and is told why.
  expect(work2.had).toBe('one\n')
  expect(work2.prompt).toContain('turned down (missing a second line)')
  expect(readFileSync(join(run.path, 'a.txt'), 'utf8')).toBe('one\ntwo\n')
  // Every call is counted, by what it was for.
  expect(run.spent).toMatchObject({ tokens: 500, cacheRead: 300, calls: 5 })
  expect(run.spentBy).toMatchObject({ plan: { calls: 1 }, work: { calls: 2 }, review: { calls: 2 } })
}, 60000)
