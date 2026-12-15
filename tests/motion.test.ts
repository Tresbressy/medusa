import { afterEach, expect, it, vi } from 'vitest'
import { gsap } from 'gsap'
import { enter, leave, stagger } from '../src/motion'
import { runTransition } from '../src/run-motion'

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

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect

function element(bounds: DOMRect, goal?: HTMLElement) {
  const styles = new Map<string, { value: string; priority: string }>()
  return {
    style: {
      getPropertyValue: (name: string) => styles.get(name)?.value ?? '',
      getPropertyPriority: (name: string) => styles.get(name)?.priority ?? '',
      setProperty: (name: string, value: string, priority = '') => styles.set(name, { value, priority }),
      removeProperty: (name: string) => styles.delete(name),
    },
    getBoundingClientRect: vi.fn(() => bounds),
    querySelector: vi.fn(() => goal),
  } as unknown as HTMLElement
}

function run(source = rect(24, 92, 150, 40), reduced = false) {
  const preference = Object.assign(new EventTarget(), { matches: reduced })
  const removeListener = vi.spyOn(preference, 'removeEventListener')
  vi.stubGlobal('matchMedia', (query: string) => query.endsWith('no-preference)')
    ? { matches: !preference.matches } : preference)
  vi.stubGlobal('window', { innerWidth: 800, innerHeight: 600 })
  vi.stubGlobal('getComputedStyle', () => ({ backgroundColor: 'rgb(255, 255, 255)' }))
  const bubble = element(rect(420, 64, 170, 50))
  const surface = element(rect(200, 48, 400, 500), bubble)
  const underlay = element(rect(200, 48, 400, 500))
  const opened = vi.fn()
  const closed = vi.fn()
  const transition = runTransition({ source, radius: 12, color: '#006600', surface, underlay, opened, closed })
  return { ...transition, surface, bubble, underlay, opened, closed, preference, removeListener }
}

function openTimeline(transition: ReturnType<typeof run>) {
  const before = gsap.globalTimeline.getChildren(false, false, true)
  transition.open()
  const added = gsap.globalTimeline.getChildren(false, false, true).filter((item) => !before.includes(item))
  expect(added).toHaveLength(1)
  return (added[0] as gsap.core.Timeline).pause()
}

function expectClean({ surface, bubble, underlay }: ReturnType<typeof run>) {
  expect(surface.style.getPropertyValue('clip-path')).toBe('')
  expect(surface.style.getPropertyValue('background-color')).toBe('')
  expect(surface.style.getPropertyValue('box-shadow')).toBe('')
  expect(bubble.style.getPropertyValue('translate')).toBe('')
  expect(underlay.style.getPropertyValue('scale')).toBe('')
}

it('grows from the row and reverses or reopens from the current progress', () => {
  const transition = run()
  const { surface, bubble, underlay, opened, closed } = transition
  const timeline = openTimeline(transition)
  try {
    expect(timeline.duration()).toBe(0.3)
    expect(surface.style.getPropertyValue('clip-path')).toBe('inset(44px 426px 416px -176px round 12px)')
    expect(surface.style.getPropertyValue('background-color')).toBe('#006600')
    expect(bubble.style.getPropertyValue('translate')).toBe('-396px 28px')
    timeline.progress(0.4)
    expect(underlay.style.getPropertyValue('scale')).toBe('0.98')
    const clip = surface.style.getPropertyValue('clip-path')
    expect(clip).not.toBe('inset(44px 426px 416px -176px round 12px)')

    transition.back()
    expect(timeline.reversed()).toBe(true)
    expect(timeline.progress()).toBeCloseTo(0.4)
    expect(surface.style.getPropertyValue('clip-path')).toBe(clip)
    timeline.pause().progress(0.2)
    expect(opened).not.toHaveBeenCalled()
    expect(closed).not.toHaveBeenCalled()

    transition.open()
    expect(timeline.reversed()).toBe(false)
    expect(timeline.progress()).toBeCloseTo(0.2)
    timeline.progress(1)
    expect(opened).toHaveBeenCalledOnce()
    expect(closed).not.toHaveBeenCalled()
    expectClean(transition)

    transition.back()
    expect(timeline.reversed()).toBe(true)
    expect(timeline.progress()).toBe(1)
    timeline.progress(0)
    expect(closed).toHaveBeenCalledOnce()
    expectClean(transition)
  } finally {
    transition.kill()
  }
})

it('finishes once, restores existing styles, and suppresses callbacks after kill', () => {
  const transition = run()
  const { surface, underlay, opened, closed, removeListener } = transition
  underlay.style.setProperty('scale', '0.95', 'important')
  const timeline = openTimeline(transition)
  timeline.progress(0.4)
  transition.finish(true)
  transition.finish(true)
  expect(opened).toHaveBeenCalledOnce()
  expect(surface.style.getPropertyValue('clip-path')).toBe('')
  expect(underlay.style.getPropertyValue('scale')).toBe('0.95')
  expect(underlay.style.getPropertyPriority('scale')).toBe('important')
  expect(removeListener).toHaveBeenCalledOnce()

  transition.back()
  timeline.pause().progress(0.5)
  transition.kill()
  expect(removeListener).toHaveBeenCalledTimes(2)
  expect(surface.style.getPropertyValue('clip-path')).toBe('')
  expect(underlay.style.getPropertyValue('scale')).toBe('0.95')
  transition.open()
  transition.back()
  transition.finish(false)
  expect(opened).toHaveBeenCalledOnce()
  expect(closed).not.toHaveBeenCalled()
})

it('settles synchronously without measurement under reduced motion', () => {
  const transition = run(undefined, true)
  transition.open()
  expect(transition.opened).toHaveBeenCalledOnce()
  transition.back()
  expect(transition.closed).toHaveBeenCalledOnce()
  expect(transition.surface.getBoundingClientRect).not.toHaveBeenCalled()
  expectClean(transition)
})

it.each([true, false])('settles at the requested endpoint (%s) when reduced motion turns on in flight', (opening) => {
  const transition = run()
  const timeline = openTimeline(transition).progress(0.4)
  if (!opening) transition.back()
  transition.preference.matches = true
  transition.preference.dispatchEvent(Object.assign(new Event('change'), { matches: true }))
  expect(timeline.progress()).toBe(opening ? 1 : 0)
  expect(opening ? transition.opened : transition.closed).toHaveBeenCalledOnce()
  expect(opening ? transition.closed : transition.opened).not.toHaveBeenCalled()
  expect(transition.removeListener).toHaveBeenCalledOnce()
  expectClean(transition)
  transition.kill()
})

it.each([
  ['invalid', rect(NaN, 10, 100, 20)],
  ['zero size', rect(20, 10, 0, 20)],
  ['off-window', rect(800, 10, 100, 20)],
] as const)('settles synchronously for a %s source', (_label, source) => {
  const transition = run(source)
  transition.open()
  expect(transition.opened).toHaveBeenCalledOnce()
  expect(transition.surface.getBoundingClientRect).not.toHaveBeenCalled()
  expectClean(transition)
})
