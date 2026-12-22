import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { posts } from '../src/card'
import { CREDIT, Engine } from '../src/engine'
import { recapText } from '../src/recap'
import { replay } from '../src/replay'
import { repoUrl } from '../src/star'
import { Store } from '../src/store'
import type { invoke, probe } from '../src/providers'
import { defaults, type Run, type Task } from '../src/types'

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const ready: typeof probe = async (name) => ({ installed: true, identity: name, updated: Date.now(), status: 'Connected', limits: [{ name: 'test', left: 80 }], models: [] })

// A run that is ready to merge, made by stand-in agents in a real repository.
async function finished(email = 'ana@example.com') {
  const home = mkdtempSync(join(tmpdir(), 'medusa-share-'))
  const root = mkdtempSync(join(tmpdir(), 'medusa-share-repo-'))
  git(root, 'init', '-b', 'main')
  git(root, '-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', 'commit', '--allow-empty', '-m', 'start')
  git(root, 'config', 'user.name', email && 'Ana')
  git(root, 'config', 'user.email', email)
  const agent: typeof invoke = async (_p, path, prompt, read) => {
    if (prompt.startsWith('Plan')) return JSON.stringify({ tasks: [{ id: 't1', title: 'Add a file', files: ['a.txt'], minutes: 5, skill: 'Backend', depends: [], check: 'It exists' }] })
    if (read) return JSON.stringify({ pass: true, reason: 'Good' })
    writeFileSync(join(path, 'a.txt'), 'hello\n')
    return 'Added the file.'
  }
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, ready)
  await e.project(root)
  await e.refresh()
  e.start('Add a file', { ...e.state.settings, test: 'Manual review' })
  while (e.controller) await new Promise((ok) => setTimeout(ok, 20))
  const run = e.state.runs[0]
  expect(run.status, run.note).toBe('ready')
  return { e, run, root }
}

describe("Medusa's line in the history", () => {
  it('is not there unless the person asks: the merge stays a fast-forward', async () => {
    const { e, run, root } = await finished()
    await e.merge(run)
    expect(git(root, 'rev-parse', 'HEAD')).toBe(run.head)
    expect(git(root, 'log', '--format=%B')).not.toContain(CREDIT)
  }, 60000)

  it("goes on one merge commit in the person's own name, and on no other commit", async () => {
    const { e, run, root } = await finished()
    await e.merge(run, true)
    expect(run.status).toBe('merged')
    expect(git(root, 'log', '-1', '--format=%(trailers:only)')).toBe(CREDIT)
    expect(git(root, 'log', '-1', '--format=%an %ae')).toBe('Ana ana@example.com')
    expect(git(root, 'log', '-1', '--format=%P').split(' ')).toEqual([run.base, run.head])
    expect(git(root, 'log', '--format=%B').split(CREDIT)).toHaveLength(2)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('hello\n')
    // The goal can be private, so the message leaves it out.
    expect(git(root, 'log', '-1', '--format=%s')).toBe('Merge Medusa run ' + run.id)
  }, 60000)

  it("uses Medusa's name only where Git has none", async () => {
    const { e, run, root } = await finished('')
    await e.merge(run, true)
    expect(git(root, 'log', '-1', '--format=%an')).toBe('Medusa')
  }, 60000)

  it('still refuses to touch uncommitted work', async () => {
    const { e, run, root } = await finished()
    writeFileSync(join(root, 'a.txt'), 'mine\n')
    await expect(e.merge(run, true)).rejects.toThrow('uncommitted changes')
    expect(git(root, 'rev-parse', 'HEAD')).toBe(run.base)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('mine\n')
    expect(run.status).toBe('ready')
  }, 60000)
})

// Put together here so the leaked-secrets check doesn't take it for a real one.
const fakeKey = ['sk', 'live', '1234567890abcdef'].join('_')
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, title: 'Step ' + id, files: ['src/' + id + '.ts'], depends: [], check: 'It works', skill: 'Backend', minutes: 5, status: 'accepted', attempts: 1, agent: 'Codex · Work · high', finished: 60000, ...extra })
const run = (extra: Partial<Run> = {}): Run => ({
  id: 'r1', root: 'C:\\Users\\ana\\acme', base: '', branch: 'medusa/r1', path: 'C:\\Users\\ana\\work\\r1\\integration', goal: 'Bill <Acme> monthly',
  settings: { ...defaults([]), test: 'npm test' }, profiles: [], lead: '', leadAgent: 'Claude Code · opus', created: 0, status: 'ready', note: '', head: '',
  tasks: [task('t1', { diff: '--- a/src/t1.ts\n+++ b/src/t1.ts\n@@ -1 +1 @@\n-old <b>\n+const API_KEY=' + fakeKey + '\n', result: 'Billed at C:/Users/ana/acme/src/t1.ts.' })],
  testLog: 'ok C:\\Users\\ana\\work\\r1\\integration\\t1.test.ts', ...extra,
})

describe('a replay for reviewers', () => {
  it('holds the plan, the diff and the check in one page that runs and loads nothing', () => {
    const html = replay(run({ decisions: [{ text: 'Amounts are in cents', by: 'Codex · Work', task: 't1', at: 1 }] }))
    expect(html).toContain('Bill &lt;Acme&gt; monthly')
    expect(html).toContain('<del>-old &lt;b&gt;</del>')
    expect(html).toContain('<ins>+const')
    expect(html).toContain('Amounts are in cents')
    expect(html).toContain("default-src 'none'")
    expect(html).toContain('noindex')
    expect(html).not.toMatch(/<script|<img|<link|src=/)
  })
  it("leaves out credentials, this PC's folders and the person's name for the account", () => {
    const html = replay(run())
    expect(html).not.toMatch(/sk_live|ana\\|\/ana\/|Work/)
    expect(html).toContain('[repository]/src/t1.ts')
    expect(html).toContain('[repository]\\t1.test.ts')
  })
})

describe('the post beside a picture', () => {
  it('never holds the goal, and fits a post', () => {
    const text = recapText(run())
    expect(text).not.toMatch(/Acme|Bill/)
    expect(text).toContain(repoUrl)
    expect(text.length).toBeLessThan(280)
  })
  it('opens a draft on the site picked, with the text encoded', () => {
    expect(new URL(posts.x('a & b\nc')).searchParams.get('text')).toBe('a & b\nc')
    expect(new URL(posts.x('a')).host).toBe('x.com')
    expect(new URL(posts.bluesky('a & b')).searchParams.get('text')).toBe('a & b')
    expect(new URL(posts.bluesky('a')).host).toBe('bsky.app')
  })
})
