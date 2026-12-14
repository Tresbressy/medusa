import { useLayoutEffect, useRef, type DependencyList, type RefObject } from 'react'
import { gsap } from 'gsap'

const calm = '(prefers-reduced-motion: no-preference)'
gsap.defaults({ ease: 'power2.inOut', duration: 0.22 })

// Runs a GSAP effect only when motion is allowed; with reduced motion, or on cleanup, the element keeps its static look.
export function useMotion(
  ref: RefObject<HTMLElement | null>,
  effect: (el: HTMLElement) => void,
  deps: DependencyList,
) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const mm = gsap.matchMedia()
    mm.add(calm, () => effect(el))
    return () => mm.revert()
  }, deps)
}

export const enter = (el: Element, from: gsap.TweenVars = {}) =>
  gsap.from(el, {
    opacity: 0,
    y: 8,
    filter: 'blur(4px)',
    ease: 'power2.out',
    clearProps: 'filter',
    ...from,
  })

export const shake = (el: Element) =>
  gsap.fromTo(
    el,
    { x: 0 },
    {
      keyframes: { x: [-7, 6, -4, 3, 0] },
      duration: 0.32,
      ease: 'none',
      clearProps: 'transform',
    },
  )

export const pop = (el: Element) =>
  gsap.fromTo(
    el,
    { scale: 0.82 },
    { scale: 1, duration: 0.34, ease: 'back.out(3)', clearProps: 'transform' },
  )

// Plays a short exit before `done`, or calls it at once when motion is reduced.
export function leave(el: Element | null, done: () => void) {
  if (!el || !matchMedia(calm).matches) return done()
  gsap.to(el, {
    opacity: 0,
    y: 10,
    filter: 'blur(4px)',
    duration: 0.15,
    ease: 'power2.in',
    onComplete: done,
  })
}

// Fires `effect` when `value` changes after the first render, so values already on screen don't animate on load.
export function useChange<T>(value: T, effect: () => void) {
  const last = useRef(value)
  useLayoutEffect(() => {
    if (last.current !== value && matchMedia(calm).matches) effect()
    last.current = value
  }, [value])
}
