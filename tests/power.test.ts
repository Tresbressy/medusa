// Thinking power: each level picks the models and effort of a run, falls back cleanly, and reaches every agent.
import { it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { git } from '../src/work'
import { tune } from '../src/power'
import { flags, refused, type invoke, type probe } from '../src/providers'
import { snapshot } from '../src/remote'
import { powers, type Probe, type Profile } from '../src/types'

const profile = (provider: Profile['provider'], more: Partial<Profile> = {}): Profile => ({
  id: provider,
  provider,
  label: 'Native',
  model: '',
  monitor: false,
  allowUnknown: false,
  ...more,
})
const listing = (models: string[]): Probe => ({ installed: true, limits: [], models, status: 'Connected', updated: 0 })
const pick = (p: Profile) => [p.model, p.effort ?? '', p.fallback ?? ''].join(' ')

it('Claude Code workers climb from a light model to the strongest, each with a model to fall back to', () => {
  expect(powers.map((level) => pick(tune(profile('Claude Code'), level, undefined, 'worker')))).toEqual([
    'haiku  sonnet',
    'sonnet medium haiku',
    'opus high sonnet',
    'fable max opus',
  ])
})

it('the lead stays on a strong model at every level and only thinks less as the level goes down', () => {
  expect(powers.map((level) => pick(tune(profile('Claude Code'), level, undefined, 'lead')))).toEqual([
    'opus low sonnet',
    'opus medium sonnet',
    'opus high sonnet',
    'fable max opus',
  ])
  const both = listing(['gpt-6.3-codex', 'gpt-6.3-astra', 'gpt-6.3-codex-max'])
  expect(powers.map((level) => pick(tune(profile('Codex'), level, both, 'lead')))).toEqual([
    ' low ',
    ' medium ',
    ' high ',
    'gpt-6.3-codex-max high ',
  ])
})

it('Codex workers only get models the account lists, and otherwise keep the default', () => {
  const both = listing(['gpt-6.3-codex', 'gpt-6.3-astra', 'gpt-6.3-codex-max'])
  expect(powers.map((level) => pick(tune(profile('Codex'), level, both, 'worker')))).toEqual([
    'gpt-6.3-astra low ',
    ' medium ',
    ' high ',
    'gpt-6.3-codex-max high ',
  ])
  // nothing light or strong on the list, or no list at all: the native default at the level's effort
  for (const q of [listing(['gpt-6.3-codex']), undefined])
    expect(powers.map((level) => pick(tune(profile('Codex'), level, q, 'worker')))).toEqual(['low', 'medium', 'high', 'high'].map((e) => ' ' + e + ' '))
})

it('a model or effort chosen on the profile is kept, and other providers are left as they are', () => {
  expect(pick(tune(profile('Claude Code', { model: 'claude-opus-5-5' }), 'low', undefined, 'worker'))).toBe('claude-opus-5-5  ')
  expect(pick(tune(profile('Claude Code', { effort: 'low' }), 'max', undefined, 'worker'))).toBe('fable low opus')
  expect(pick(tune(profile('Codex', { model: 'gpt-6.3-codex', effort: 'medium' }), 'max', listing(['gpt-6.3-codex-max']), 'lead'))).toBe(
    'gpt-6.3-codex medium ',
  )
  for (const provider of ['Antigravity', 'Cursor'] as const)
    for (const role of ['lead', 'worker'] as const) expect(tune(profile(provider), 'max', undefined, role)).toEqual(profile(provider))
})

it('the CLI gets the model, its fallback and the effort', () => {
  expect(flags(tune(profile('Claude Code'), 'max', undefined, 'lead'))).toEqual(
    expect.arrayContaining(['--model', 'fable', '--fallback-model', 'opus', '--effort', 'max']),
  )
  expect(flags(tune(profile('Claude Code'), 'low', undefined, 'worker'))).not.toContain('--effort')
  expect(flags(tune(profile('Codex'), 'low', listing(['gpt-6.3-astra']), 'worker'))).toEqual(
    expect.arrayContaining(['--model', 'gpt-6.3-astra', '-c', 'model_reasoning_effort="low"']),
  )
})

it('a CLI refusing the picked model or flag is told apart from a real failure, so only that is retried', () => {
  for (const said of [
    "error: unknown option '--fallback-model'",
    'error: option \'--effort <level>\' argument \'max\' is invalid. Allowed choices are low, medium, high. Invalid choice',
    'The model `gpt-6.3-codex-max` does not exist or you do not have access to it.',
    'API Error: 404 model: fable not found',
    'Invalid model name: fable',
  ])
    expect(refused.test(said), said).toBe(true)
  for (const said of ['Tests failed: 3 of 40', 'Agent returned no final response', 'Timed out', 'Stopped', 'Rate limit reached'])
    expect(refused.test(said), said).toBe(false)
})

const fake: typeof probe = async (name) => ({ ...listing([]), identity: name, limits: [{ name: 'test', left: 80 }] })
const plan = JSON.stringify({
  tasks: [{ id: 't1', title: 'Write the notes', files: ['notes.md'], minutes: 5, skill: 'Backend', depends: [], check: 'Present' }],
})

it('a Low run plans and reviews on a strong lead, works on light workers, shows both, and the phone sees the level', async () => {
  const home = mkdtempSync(join(tmpdir(), 'medusa-power-'))
  const dir = join(home, 'repo')
  await git(home, 'init', '-b', 'main', dir)
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '--allow-empty', '-m', 'init')
  const calls = { lead: new Set<string>(), worker: new Set<string>() }
  const agent: typeof invoke = async (p, path, prompt, read) => {
    calls[read ? 'lead' : 'worker'].add([p.model, p.effort].join(' ').trim())
    if (read) return prompt.startsWith('Plan') ? plan : '{"pass":true,"reason":"ok"}'
    writeFileSync(join(path, 'notes.md'), 'x\n')
    return 'Wrote the notes'
  }
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, fake)
  await e.project(dir)
  await e.refresh()
  expect(e.state.settings.power).toBe('high')
  expect(snapshot(e.state).power).toBe('high')
  // what the phone's power action does on the PC
  e.settings({ ...e.state.settings, power: 'low' }, true)
  expect(snapshot(e.state).power).toBe('low')
  expect(() => e.settings({ ...e.state.settings, power: 'ultra' as any }, true)).toThrow('Invalid settings')
  e.start('test', { ...e.state.settings, enabled: ['Claude Code'], lead: 'Claude Code' })
  while (e.controller) await new Promise((r) => setTimeout(r, 20))
  const run = e.state.runs[0]
  expect(run.status, run.note).toBe('ready')
  // The lead plans; its review of this one-line patch runs on Sonnet (power.ts reviewer); the task on Haiku.
  expect(calls).toEqual({ lead: new Set(['opus low', 'sonnet low']), worker: new Set(['haiku']) })
  expect([run.leadAgent, run.tasks[0].agent]).toEqual(['Claude Code · opus · low', 'Claude Code · haiku'])
  const shown = snapshot(e.state).runs[0]
  expect([shown.lead, shown.tasks[0].agent]).toEqual(['Claude Code · opus · low', 'Claude Code · haiku'])
}, 30000)
