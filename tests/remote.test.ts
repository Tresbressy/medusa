import { expect, it } from 'vitest'
import { Remote, snapshot } from '../src/remote'
import { defaults, type State } from '../src/types'

const state = (): State => ({
  root: 'C:/repo',
  profiles: [{ id: 'Codex', provider: 'Codex', label: 'Native', model: '', monitor: false, allowUnknown: true }],
  probes: { Codex: { installed: true, limits: [{ name: '5h', left: 40 }], models: [], status: 'Ready', updated: Date.now() } },
  settings: { ...defaults([]), enabled: ['Codex'] },
  runs: [
    { id: 'r', root: 'C:/repo', goal: 'here', tasks: [], profiles: [] } as any,
    { id: 'x', root: 'C:/other', goal: 'elsewhere', tasks: [], profiles: [] } as any,
  ],
  events: [
    { at: 3, message: 'other repo', run: 'x' },
    { at: 2, message: 'new', run: 'r' },
    { at: 1, message: 'old', run: 'r' },
  ],
  scores: {},
  history: [],
  refreshing: false,
})

it('snapshot shows only the selected repository, events oldest first', () => {
  const s = snapshot(state())
  expect(s.agents).toMatchObject([{ provider: 'Codex', left: 40 }])
  expect(s.runs.map((r) => r.goal)).toEqual(['here'])
  expect(s.events.map((e) => e.message)).toEqual(['old', 'new'])
})

it('serves state only with the token and rejects unknown actions', async () => {
  const acted: string[] = []
  const r = new Remote(state, async (op) => void acted.push(op), 'secret-token-123')
  await r.start(0)
  try {
    const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
    expect((await fetch(base + '/api/state')).status).toBe(401)
    const ok = await fetch(base + '/api/state', { headers: { authorization: 'Bearer secret-token-123' } })
    expect((await ok.json()).root).toBe('C:/repo')
    const post = (op: string) =>
      fetch(base + '/api/action', {
        method: 'POST',
        headers: { authorization: 'Bearer secret-token-123' },
        body: JSON.stringify({ op }),
      })
    expect((await post('pause')).status).toBe(200)
    expect((await post('rm -rf')).status).toBe(400)
    expect(acted).toEqual(['pause'])
  } finally {
    r.stop()
  }
})
