import { it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { git, rules, trim, RULES_BUDGET, TASKS_BUDGET } from '../src/work'
import { loadsRules, promptLimit, type invoke, type probe } from '../src/providers'

// AGENTS.md and TASKS.md are context for the planner. A long file is normal and must never block a run.
const repo = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), 'medusa-rules-'))
  for (const [name, s] of Object.entries(files)) writeFileSync(join(dir, name), s)
  return dir
}
const lines = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix} line ${i}: owner and files for this piece of work`).join('\n')

it('small AGENTS.md and TASKS.md go to the planner unchanged', () => {
  const dir = repo({ 'AGENTS.md': 'Use tabs.\n', 'TASKS.md': '- t1 Alice owns src/a.ts\n' })
  expect(rules(dir)).toEqual({ text: 'AGENTS.md\nUse tabs.\n\nTASKS.md\n- t1 Alice owns src/a.ts\n', notes: [] })
  expect(rules(repo({}))).toEqual({ text: '', notes: [] })
  expect(rules(repo({ 'TASKS.md': 'only tasks' })).text).toBe('TASKS.md\nonly tasks')
})

it('a huge TASKS.md is trimmed around a marker, keeping its start and end', () => {
  const tasks = '# Current work\n' + lines('task', 3000) + '\n# Latest addition\n'
  const dir = repo({ 'TASKS.md': tasks })
  const { text, notes } = rules(dir)
  expect(tasks.length).toBeGreaterThan(150000)
  expect(text.length).toBeLessThanOrEqual(TASKS_BUDGET + 'TASKS.md\n'.length)
  expect(text.length).toBeGreaterThan(TASKS_BUDGET * 0.9)
  expect(text.startsWith('TASKS.md\n# Current work\n')).toBe(true)
  expect(text.endsWith('# Latest addition\n')).toBe(true)
  const cut = Number(text.match(/\n\[trimmed (\d+) characters\]\n/)![1])
  // The marker counts exactly what was left out, and the cut falls on whole lines.
  expect(text.length - 'TASKS.md\n'.length - text.match(/\n\[trimmed \d+ characters\]\n/)![0].length + cut).toBe(tasks.length)
  for (const part of text.split(/\n\[trimmed \d+ characters\]\n/)) expect(part).toMatch(/(^|\n)(task line \d+|# \w)/)
  expect(notes).toEqual([`TASKS.md trimmed to ${text.length - 'TASKS.md\n'.length} of ${tasks.length} characters for planning`])
})

it('AGENTS.md keeps priority over TASKS.md, and TASKS.md keeps a share', () => {
  const agents = lines('rule', 50) // well inside the budget
  const tasks = lines('task', 3000)
  const { text, notes } = rules(repo({ 'AGENTS.md': agents, 'TASKS.md': tasks }))
  expect(text.startsWith('AGENTS.md\n' + agents + '\nTASKS.md\n')).toBe(true)
  expect(text.length).toBeLessThanOrEqual(RULES_BUDGET)
  expect(notes).toHaveLength(1)
  expect(notes[0]).toMatch(/^TASKS\.md trimmed/)
  // Both huge: AGENTS.md gets most of the room, TASKS.md still gets its own budget.
  const both = rules(repo({ 'AGENTS.md': lines('rule', 3000), 'TASKS.md': tasks }), 20000)
  const [a, t] = both.text.split('\nTASKS.md\n')
  expect(both.text.length).toBeLessThanOrEqual(20000)
  expect(a.length).toBeGreaterThan(t.length * 2.5)
  expect(t.length).toBeGreaterThan(TASKS_BUDGET * 0.9)
  expect(a).toContain('[trimmed ')
  expect(t).toContain('[trimmed ')
  expect(both.notes.map((n) => n.split(' ')[0])).toEqual(['AGENTS.md', 'TASKS.md'])
  // A short TASKS.md leaves AGENTS.md everything else.
  const short = rules(repo({ 'AGENTS.md': lines('rule', 3000), 'TASKS.md': 'tiny' }), 20000)
  expect(short.text.endsWith('\nTASKS.md\ntiny')).toBe(true)
  expect(short.text.length).toBeGreaterThan(19900)
})

it('a trimmed TASKS.md still names every path it gives to an owner, wherever it stands', () => {
  const tasks = lines('log', 400) + '\n| Owner | Files |\n| --- | --- |\n| Ana | `src/a.ts`, `src/b/` |\n| Ben | `lib/c.py` |\n\n' + lines('log', 400)
  const { text } = rules(repo({ 'TASKS.md': tasks }))
  expect(text).toContain('Paths TASKS.md assigns, from the whole file:\n- Ana: src/a.ts, src/b\n- Ben: lib/c.py\n')
  expect(text.length).toBeLessThanOrEqual(TASKS_BUDGET + 'TASKS.md\n'.length)
})

it('a lead that reads AGENTS.md itself is not sent it again, and TASKS.md gains nothing by that', () => {
  const dir = repo({ 'AGENTS.md': 'Use tabs.\n', 'TASKS.md': lines('task', 3000) })
  const sent = rules(dir),
    loaded = rules(dir, RULES_BUDGET, true)
  expect(loaded.text.startsWith('TASKS.md\n')).toBe(true)
  expect(sent.text).toBe('AGENTS.md\nUse tabs.\n\n' + loaded.text)
  // Codex reads up to 32 KiB of it, and an override takes its place.
  expect(loadsRules('Codex', dir)).toBe(true)
  expect(loadsRules('Claude Code', dir)).toBe(false)
  writeFileSync(join(dir, 'AGENTS.md'), 'x'.repeat(40000))
  expect(loadsRules('Codex', dir)).toBe(false)
  writeFileSync(join(dir, 'AGENTS.md'), 'x')
  writeFileSync(join(dir, 'AGENTS.override.md'), 'y')
  expect(loadsRules('Codex', dir)).toBe(false)
})

it('trim keeps text within its limit and leaves short text alone', () => {
  expect(trim('short', 10)).toBe('short')
  const s = lines('x', 500)
  for (const limit of [100, 1000, 5000]) {
    const t = trim(s, limit)
    expect(t.length).toBeLessThanOrEqual(limit)
    expect(t).toMatch(/\[trimmed \d+ characters\]/)
  }
})

const fake: typeof probe = async (name) => ({
  installed: true,
  identity: name,
  updated: Date.now(),
  status: 'Connected',
  limits: [{ name: 'test', left: 80 }],
  models: [],
})
async function plannedWith(files: Record<string, string>, lead = '') {
  const home = mkdtempSync(join(tmpdir(), 'medusa-git-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  for (const [name, s] of Object.entries(files)) writeFileSync(join(dir, name), s)
  await git(dir, 'add', '-A')
  await git(dir, '-c', 'user.name=test', '-c', 'user.email=test@localhost', 'commit', '--allow-empty', '-m', 'initial')
  const prompts: string[] = []
  const agent: typeof invoke = async (p, path, prompt, read) => {
    if (read && prompt.startsWith('Plan')) {
      prompts.push(prompt)
      return JSON.stringify({
        tasks: [{ id: 't1', title: 'Say hello', files: ['hello.txt'], minutes: 5, skill: 'Backend', depends: [], check: 'Present' }],
      })
    }
    if (read) return JSON.stringify({ pass: true, reason: 'ok' })
    writeFileSync(join(path, 'hello.txt'), 'hello\n')
    return 'done'
  }
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, fake)
  await e.project(dir)
  await e.refresh()
  e.start('hello', { ...e.state.settings, lead })
  while (e.controller) await new Promise((r) => setTimeout(r, 30))
  return { e, run: e.state.runs[0], prompts }
}

it('a run in a repository with a huge TASKS.md plans and finishes instead of blocking', async () => {
  const tasks = '# Shared work\n' + lines('task', 3000)
  const { e, run, prompts } = await plannedWith({ 'AGENTS.md': 'Keep it simple.\n', 'TASKS.md': tasks }, 'Claude Code')
  expect(run.status, run.note).toBe('ready')
  expect(prompts).toHaveLength(1)
  // Git on Windows checks the files out with CRLF line endings.
  const prompt = prompts[0].replace(/\r\n/g, '\n')
  expect(prompt).toContain('AGENTS.md\nKeep it simple.\n')
  expect(prompt).toContain('TASKS.md\n# Shared work\n')
  expect(prompt).toMatch(/\[trimmed \d+ characters\]/)
  expect(prompt).toContain('\nObjective: hello\n')
  // The trim is a note in the activity, not an error.
  expect(e.state.events.some((v) => v.run === run.id && /^TASKS\.md trimmed to \d+ of \d+ characters for planning$/.test(v.message))).toBe(true)
}, 30000)

it('a lead whose CLI takes the prompt as an argument gets a plan prompt that fits it', async () => {
  expect(promptLimit('Cursor')).toBe(27000)
  expect(promptLimit('Codex')).toBe(Infinity)
  const { run, prompts } = await plannedWith({ 'AGENTS.md': lines('rule', 1000), 'TASKS.md': lines('task', 3000) }, 'Cursor')
  expect(run.status, run.note).toBe('ready')
  expect(prompts[0].length).toBeLessThanOrEqual(27000)
  expect(prompts[0]).toContain('AGENTS.md\nrule line 0:')
}, 30000)
