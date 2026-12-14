import { expect, it, vi } from 'vitest'
import { leave } from '../src/motion'

it('skips exit motion and finishes at once when reduced motion is on', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const done = vi.fn()
  leave({} as Element, done)
  expect(done).toHaveBeenCalledOnce()
  vi.unstubAllGlobals()
})
