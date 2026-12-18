import { it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { bench, summary, tasks } from '../src/bench'
import type { invoke, probe } from '../src/providers'

const fake: typeof probe = async (name) => ({ installed: true, identity: name, updated: Date.now(), status: 'Connected', limits: [{ name: 'test', left: 80 }], models: [] })
// Good answers for every task, as files.
const right: Record<string, [string, string]> = {
  slug: ['slug.js', "exports.slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')\n"],
  sum: ['sum.js', "module.exports = (xs) => xs.reduce((a, b) => { const n = typeof b === 'number' ? b : Number(b); if (typeof b !== 'number' && (typeof b !== 'string' || b.trim() === '' || Number.isNaN(n))) throw new TypeError('not a number'); return a + n }, 0)\n"],
  todo: ['todo.js', "let items = [], next = 1\nexports.add = (title) => { const t = { id: next++, title, done: false }; items.push(t); return t.id }\nexports.done = (id) => { const t = items.find((t) => t.id === id); if (t) t.done = true }\nexports.list = () => items.map((t) => ({ ...t }))\nexports.remove = (id) => { const n = items.length; items = items.filter((t) => t.id !== id); return items.length < n }\nexports.clearDone = () => { const n = items.length; items = items.filter((t) => !t.done); return n - items.length }\n"],
}
const which = (goal: string) => (goal.includes('slug') ? 'slug' : goal.includes('sum.js') ? 'sum' : 'todo')

it('scores a plain call and a Medusa run on the same tasks with real cost, time and hidden checks', async () => {
  // The plain call (the goal alone, model left to the CLI) gets it wrong; Medusa's planned worker gets it right.
  const agent: typeof invoke = async (_p, path, prompt, read, _signal, progress) => {
    const team = prompt !== tasks.find((t) => t.goal === prompt)?.goal
    progress('', undefined, { usd: team ? 0.02 : 0.05, tokens: 1000 })
    if (prompt.startsWith('Plan')) {
      const [file] = right[which(prompt)]
      return JSON.stringify({ tasks: [{ id: 't1', title: 'Do it', files: [file], minutes: 5, skill: 'Backend', depends: [], check: 'Checks pass' }] })
    }
    if (read) return JSON.stringify({ pass: true, reason: 'Looks good' })
    const [file, text] = right[which(prompt)]
    writeFileSync(join(path, file), team ? text : 'module.exports = {}\n')
    return 'done'
  }
  const home = mkdtempSync(join(tmpdir(), 'medusa-bench-test-'))
  const e = new Engine(new Store(join(home, 'db')), home, () => {}, agent, fake)
  await e.refresh()
  const b = await bench(e, 'low')
  expect(b.running).toBe(false)
  expect(b.cases.map((c) => c.name)).toEqual(tasks.map((t) => t.name))
  for (const c of b.cases) {
    expect(c.medusa!.error, c.medusa!.error).toBeUndefined()
    expect(c.medusa!.passed).toBe(5)
    expect(c.plain!.passed).toBeLessThan(5)
    expect(c.medusa!.usd).toBeGreaterThan(0)
    expect(c.plain!.usd).toBeCloseTo(0.05)
    expect(c.medusa!.seconds).toBeGreaterThan(0)
  }
  const s = summary(b)
  expect(s.cases).toBe(3)
  expect(s.passed).toMatchObject({ medusa: 15, total: 15 })
  expect(s.usd.saved).toBe(Math.round((100 * (s.usd.plain - s.usd.medusa)) / s.usd.plain))
  // Kept for the apps and for the next start.
  expect(new Store(join(home, 'db')).load().bench?.cases[2].medusa?.passed).toBe(5)
}, 120000)

it('counts only finished cases in the summary', () => {
  const side = { usd: 1, tokens: 10, seconds: 4, passed: 3, total: 5 }
  const s = summary({ at: 0, power: 'high', agent: 'Claude Code', running: true, cases: [{ name: 'a', plain: side, medusa: { ...side, usd: 0.5, passed: 5 } }, { name: 'b', plain: side }] })
  expect(s).toMatchObject({ cases: 1, usd: { saved: 50 }, seconds: { saved: 0 }, passed: { plain: 3, medusa: 5, total: 5 } })
})

it('a benchmark left running when Medusa closed reads as stopped', () => {
  const store = new Store(':memory:')
  store.put('projects', 'bench', { at: 1, power: 'high', agent: '', running: true, cases: [] })
  expect(store.load().bench).toMatchObject({ running: false, error: 'Stopped when Medusa closed' })
})
