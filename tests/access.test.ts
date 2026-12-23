// The composer's approval level: what the lead fails a patch for, what workers may do, and approving a turned-down
// patch once.
import { it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { reviewBar } from '../src/prompts'
import { git } from '../src/work'
import type { invoke, probe } from '../src/providers'

const fake: typeof probe = async (name) => ({
  installed: true,
  identity: name,
  updated: Date.now(),
  status: 'Connected',
  limits: [{ name: 'test', left: 80 }],
  models: [],
})
const plan = JSON.stringify({
  tasks: [{ id: 't1', title: 'Write the checklist', files: ['notes.md'], minutes: 5, skill: 'Backend', depends: [], check: 'Present' }],
})
async function setup(agent: typeof invoke, settings: any = {}, from?: 'team') {
  const home = mkdtempSync(join(tmpdir(), 'medusa-access-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--allow-empty', '-m', 'init')
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, fake)
  await e.project(dir)
  await e.refresh()
  e.start('test', { ...e.state.settings, enabled: ['Codex'], lead: 'Codex', ...settings }, [], from)
  const idle = async () => {
    while (e.controller) await new Promise((r) => setTimeout(r, 20))
  }
  await idle()
  return { e, run: e.state.runs[0], idle }
}

it('a project starts on Approve for me and refuses an unknown level', async () => {
  const { e } = await setup(async (p, path, prompt, read) => (read ? plan : (writeFileSync(join(path, 'notes.md'), 'x\n'), 'ok')))
  expect(e.state.settings.access).toBe('auto')
  expect(() => e.settings({ ...e.state.settings, access: 'sudo' as any }, true)).toThrow('Invalid settings')
}, 30000)

it('the lead reviews by the level, and only Full access opens the worker sandbox', async () => {
  for (const access of ['ask', 'auto', 'full'] as const) {
    const reviews: string[] = []
    const opened: boolean[] = []
    const { e, run, idle } = await setup(async (p, path, prompt, read, signal, progress, full = false) => {
      if (read && prompt.startsWith('Plan')) return plan
      if (read) return reviews.push(prompt), '{"pass":true,"reason":"ok"}'
      opened.push(full)
      writeFileSync(join(path, 'notes.md'), 'x\n')
      return 'Wrote the checklist'
    }, { access })
    if (access === 'ask') {
      // Nothing runs until the plan is approved.
      expect([run.status, run.awaiting, opened.length]).toEqual(['paused', 'plan', 0])
      e.resume(run)
      expect(run.awaiting).toBeUndefined()
      await idle()
    }
    expect(run.status, access).toBe('ready')
    expect(reviews[0], access).toContain(reviewBar[access])
    expect(opened, access).toEqual([access === 'full'])
  }
}, 60000)

it('a patch the lead turned down twice can be approved once, without the lead or another worker call', async () => {
  let work = 0,
    reviews = 0
  const { e, run, idle } = await setup(async (p, path, prompt, read) => {
    if (read && prompt.startsWith('Plan')) return plan
    if (read) return reviews++, '{"pass":false,"reason":"The checklist breaks the read-only rule"}'
    work++
    writeFileSync(join(path, 'notes.md'), 'checklist\n')
    return 'Wrote the checklist'
  })
  const t = run.tasks[0]
  expect(run.status).toBe('blocked')
  expect(run.note).toContain('approve it once')
  expect(t.status).toBe('blocked')
  expect(t.rejected).toBe('Wrote the checklist')
  e.approve(run, 't1')
  await idle()
  expect(t.status).toBe('accepted')
  expect(run.status).toBe('ready')
  expect([work, reviews]).toEqual([2, 2])
  expect(() => e.approve(run, 't1')).toThrow()
}, 30000)

it('Ask for approval stops after planning with the plan shown, and Approve plan starts the workers', async () => {
  let work = 0
  const { e, run, idle } = await setup(async (p, path, prompt, read) => {
    if (read && prompt.startsWith('Plan')) return plan
    if (read) return '{"pass":true,"reason":"ok"}'
    work++
    writeFileSync(join(path, 'notes.md'), 'x\n')
    return 'Wrote the checklist'
  }, { access: 'ask' })
  expect(run.status).toBe('paused')
  expect(run.note).toBe('Plan ready for your approval')
  expect(run.tasks.map((t) => [t.title, t.status])).toEqual([['Write the checklist', 'queued']])
  expect(work).toBe(0)
  const { runActions } = await import('../src/labels')
  expect(runActions(run).map((a) => a.label)).toEqual(['Open in editor', 'Approve plan', 'Cancel run'])
  const { snapshot } = await import('../src/remote')
  expect((snapshot(e.state) as any).runs[0].awaiting).toBe('plan')
  e.resume(run)
  await idle()
  expect([run.status, work]).toEqual(['ready', 1])
  expect(runActions(run).map((a) => a.label)).not.toContain('Approve plan')
  expect((snapshot(e.state) as any).runs[0].awaiting).toBeNull()
}, 30000)

it("a teammate's plan always waits for approval, whatever the approvals setting, and runs without the open sandbox", async () => {
  for (const access of ['auto', 'full'] as const) {
    const opened: boolean[] = []
    const { e, run, idle } = await setup(
      async (p, path, prompt, read, signal, progress, full = false) => {
        if (read && prompt.startsWith('Plan')) return plan
        if (read) return '{"pass":true,"reason":"ok"}'
        opened.push(full)
        writeFileSync(join(path, 'notes.md'), 'x\n')
        return 'Wrote the checklist'
      },
      { access },
      'team',
    )
    expect([run.from, run.settings.access, run.status, run.awaiting, opened.length], access).toEqual([
      'team',
      'ask',
      'paused',
      'plan',
      0,
    ])
    // The project's own setting is untouched: your next goal of your own keeps it.
    expect(e.state.settings.access, access).toBe('auto')
    e.resume(run)
    await idle()
    expect(run.status, access).toBe('ready')
    expect(opened, access).toEqual([false])
  }
}, 60000)
