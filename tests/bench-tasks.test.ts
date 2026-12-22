import { expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { quick, score, slug, tasks } from '../src/bench'
import { answers } from './bench-answers'

const home = mkdtempSync(join(tmpdir(), 'medusa-bench-tasks-'))
const scored = (t: (typeof tasks)[number], files: Record<string, string>) => {
  const dir = mkdtempSync(join(home, 'repo-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return score(dir, t, home)
}

it('has 30 tasks with five checks each, their own names, and a source in Medusa for all but the short four', () => {
  expect(tasks).toHaveLength(30)
  expect(new Set(tasks.map((t) => slug(t.name))).size).toBe(30)
  expect(Object.keys(answers).sort()).toEqual(tasks.map((t) => t.name).sort())
  for (const [i, t] of tasks.entries()) {
    expect(t.checks, t.name).toHaveLength(5)
    expect(!!t.from, t.name).toBe(i >= quick)
  }
})

// Each check runs in a Node process of its own set, so these go side by side.
it.concurrent.each(tasks.map((t) => [t.name, t] as const))('%s: a right answer passes every check, the starting files do not', async (name, t) => {
  expect(await scored(t, { ...t.files, ...answers[name] })).toBe(5)
  expect(await scored(t, t.files)).toBeLessThan(5)
})
