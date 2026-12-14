import { it, expect } from 'vitest'
import { plan } from '../src/work'

const task = (id: string) => ({
  id,
  title: 'Write',
  files: [id + '.txt'],
  skill: 'Backend',
  depends: [],
  check: 'Present',
})
it('B14: task ids stay within t1 to t24', () => {
  for (const id of ['t1', 't9', 't10', 't19', 't24'])
    expect(plan(JSON.stringify({ tasks: [task(id)] }))[0].id).toBe(id)
  for (const id of ['t0', 't25', 't30', 't99', 't01'])
    expect(() => plan(JSON.stringify({ tasks: [task(id)] }))).toThrow('Invalid dependency order')
})
