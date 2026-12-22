import { expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// A smaller plan than the beta, to show limits come from the plan and nowhere else.
vi.mock('../src/plan', () => ({
  currentPlan: () => ({
    id: 'test',
    name: 'Test',
    workers: 2,
    team: false,
    teamMembers: 1,
    teamTasks: 1,
  }),
}))
const { Engine } = await import('../src/engine')
const { Store } = await import('../src/store')
const { Workspace } = await import('../src/team')
const { plans } = await vi.importActual<typeof import('../src/plan')>('../src/plan')

it('everyone is on the free beta with the limits the app had before plans', () => {
  expect(plans.beta).toMatchObject({ workers: 4, team: true, teamMembers: 25, teamTasks: 40 })
})
it('the plan decides how many workers may run in parallel', () => {
  const e = new Engine(new Store(':memory:'), mkdtempSync(join(tmpdir(), 'medusa-plan-')), () => {})
  const settings = { ...e.state.settings, enabled: ['Codex'], lead: '' }
  expect(() => e.settings({ ...settings, parallel: 2 }, false)).not.toThrow()
  expect(() => e.settings({ ...settings, parallel: 3 }, false)).toThrow('Invalid settings')
})
it('new runs use three workers, and a repository that saved another number keeps it', () => {
  const store = new Store(':memory:')
  expect(store.settings('C:/new', []).parallel).toBe(3)
  store.put('projects', 'C:/old', { ...store.settings('C:/old', []), parallel: 4 })
  expect(store.settings('C:/old', []).parallel).toBe(4)
})
it('the plan decides whether the team workspace is open', async () => {
  const w = new Workspace(new Store(':memory:'), '', '', () => '', {})
  await expect(w.act('p', 'get')).rejects.toThrow('not in your plan')
})
