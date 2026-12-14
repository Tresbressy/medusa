import { expect, it } from 'vitest'
import { reloadsSettings } from '../src/team-ui'
import { percentLeft } from '../src/types'
import type { Team } from '../src/team'

it('BUG H: a member sees the shared context the owner saved, after Sync', () => {
  const team = { owner: 'owner-key' } as Team
  const view = (key: string) => ({ team, key, openai: false, anthropic: false })
  expect(reloadsSettings('sync', view('member-key'))).toBe(true)
  expect(reloadsSettings('sync', view('owner-key'))).toBe(false)
})

it('BUG I: usage history says Unknown, not "Unknown%", when no limit is known', () => {
  expect(percentLeft([{ name: 'week', left: null }])).toBe('Unknown')
  expect(
    percentLeft([
      { name: 'week', left: 40 },
      { name: 'day', left: 25 },
    ]),
  ).toBe('25%')
})
