import { afterEach, expect, it, vi } from 'vitest'
import { gsap } from 'gsap'
import { enter, leave, stagger } from '../src/motion'

const motion = (on: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: on }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('skips exit motion and finishes at once when reduced motion is on', () => {
  motion(false)
  const done = vi.fn()
  leave({} as Element, done)
  expect(done).toHaveBeenCalledOnce()
})

it('list entrances end fully visible and touch at most eight items', () => {
  const items = Array.from({ length: 10 }, () => ({}) as Record<string, number>)
  const tween = stagger(items as unknown as Element[])
  tween.progress(1)
  expect(tween.targets()).toHaveLength(8)
  expect(items[0]).toMatchObject({ opacity: 1, y: 0 })
  expect(items[9]).toEqual({})
  tween.kill()
})

it('BUG UI-3: a modal or toast entrance clears its inline transform and opacity when it ends', () => {
  motion(true)
  const el = {} as Element
  const tween = enter(el, { scale: 0.97 })
  expect(String(tween.vars.clearProps)).toMatch(/transform/)
  expect(String(tween.vars.clearProps)).toMatch(/opacity/)
  tween.kill()
})

it('a mint control does not stay mint while it grows into a page or dialog; grey surfaces keep their tone', async () => {
  const { vivid } = await import('../src/morph')
  expect(vivid('rgb(178, 240, 203)')).toBe(true) // the accent, #B2F0CB
  expect(vivid('rgb(8, 14, 11)')).toBe(false) // the dark background
  expect(vivid('rgba(255, 255, 255, 0.06)')).toBe(false)
  expect(vivid('rgb(255, 255, 255)')).toBe(false)
})
