import { afterEach, expect, it, vi } from 'vitest'
import { enter, leave, roll, tiltIn, typewrite } from '../src/motion'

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

it('reduced motion shows the whole placeholder at once', () => {
  motion(false)
  const el = { textContent: '' }
  const done = vi.fn()
  typewrite(el, 'Ask Medusa', done, 500)
  expect(el.textContent).toBe('Ask Medusa')
  expect(done).toHaveBeenCalledOnce()
})

it('types one character per step and stops cleanly when unmounted', () => {
  motion(true)
  vi.useFakeTimers()
  const el = { textContent: '' }
  const done = vi.fn()
  typewrite(el, 'Ask', done, 100, 45)
  vi.advanceTimersByTime(100)
  expect(el.textContent).toBe('A')
  vi.advanceTimersByTime(90)
  expect(el.textContent).toBe('Ask')
  vi.advanceTimersByTime(45)
  expect(done).toHaveBeenCalledOnce()
  const other = { textContent: '' }
  const stop = typewrite(other, 'Draft', vi.fn(), 0, 45)
  vi.advanceTimersByTime(20)
  stop()
  vi.advanceTimersByTime(1000)
  expect(other.textContent).toBe('D')
})

it('tilted cards end flat and fully visible, at most eight at a time', () => {
  const cards = Array.from({ length: 10 }, () => ({}) as Record<string, number>)
  const tween = tiltIn(cards as unknown as Element[])
  tween.progress(1)
  expect(tween.targets()).toHaveLength(8)
  expect(cards[0]).toMatchObject({ opacity: 1, rotationX: 0, rotationY: 0, y: 0, scale: 1 })
  expect(cards[9]).toEqual({})
  tween.kill()
})

it('rolling numbers can be cancelled, leaving the rendered final value', () => {
  const cancel = vi.fn()
  const strip = { style: { transform: 'translateY(-30%)' }, animate: vi.fn((..._: unknown[]) => ({ cancel })) }
  const stop = roll([strip, strip] as unknown as HTMLElement[])
  expect(strip.animate.mock.calls[0][0]).toEqual([{ transform: 'translateY(0)' }, { transform: 'translateY(-30%)' }])
  stop()
  expect(cancel).toHaveBeenCalledTimes(2)
})

it('BUG UI-3: a modal or toast entrance clears its inline transform and opacity when it ends', () => {
  motion(true)
  const el = {} as Element
  const tween = enter(el, { scale: 0.97 })
  expect(String(tween.vars.clearProps)).toMatch(/transform/)
  expect(String(tween.vars.clearProps)).toMatch(/opacity/)
  tween.kill()
})
