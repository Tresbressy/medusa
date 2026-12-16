import { useEffect, useLayoutEffect, useRef, useState, type DependencyList, type RefObject } from 'react'
import { gsap } from 'gsap'

const calm = '(prefers-reduced-motion: no-preference)'
// One curve for every animation (the owner's ask): ease-in-out cubic. GSAP's power2.inOut, the same curve as
// --ease in ui.css and `curve` for the Web Animations in morph.ts. 160 ms for presses, 240 ms for enters, 320 ms for sheets.
export const ease = 'power2.inOut'
export const curve = 'cubic-bezier(0.65, 0, 0.35, 1)'
export const ms = { press: 0.16, enter: 0.24, sheet: 0.32 }
gsap.defaults({ ease, duration: ms.press })
export const moving = () => matchMedia(calm).matches

// Runs a GSAP effect only when motion is allowed; with reduced motion, or on cleanup, the element keeps its static look.
export function useMotion(
  ref: RefObject<HTMLElement | null>,
  effect: (el: HTMLElement) => unknown, // a returned function runs on cleanup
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

// One short fade for things that open occasionally (modals, toasts). It clears its inline styles at the end:
// a leftover transform: translate(0, 0) made the modal a containing block and kept it on its own layer.
export const enter = (el: Element, from: gsap.TweenVars = {}) =>
  gsap.from(el, { opacity: 0, y: 8, duration: ms.enter, clearProps: 'opacity,transform', ...from })

export const shake = (el: Element) =>
  gsap.fromTo(
    el,
    { x: 0 },
    { keyframes: { x: [-4, 4, -2, 0] }, duration: 0.24, ease, clearProps: 'transform' },
  )

// Plays a short exit before `done`, or calls it at once when motion is reduced.
export function leave(el: Element | null, done: () => void) {
  if (!el || !matchMedia(calm).matches) return done()
  gsap.to(el, { opacity: 0, y: 6, duration: ms.press, ease, onComplete: done })
}

// Fires `effect` when `value` changes after the first render, so values already on screen don't animate on load.
export function useChange<T>(value: T, effect: () => void) {
  const last = useRef(value)
  useLayoutEffect(() => {
    if (last.current !== value && matchMedia(calm).matches) effect()
    last.current = value
  }, [value])
}

// Entrances use fromTo with explicit end values, so a retrigger mid-flight never leaves an item half faded.
const first8 = (els: ArrayLike<Element>) => Array.from(els).slice(0, 8)
const settle = { opacity: 1, y: 0, ease, stagger: 0.035, overwrite: true, clearProps: 'opacity,transform' }

// List items fade up one after another.
export const stagger = (els: ArrayLike<Element>, delay = 0) =>
  gsap.fromTo(first8(els), { opacity: 0, y: 8 }, { ...settle, duration: ms.enter, delay })

// True once `wait` ms have passed while `on` stays true. Loaders wait for it, so a fast load shows no loader at all.
export function useAfter(on: boolean, wait = 300) {
  const [late, setLate] = useState(false)
  useEffect(() => {
    setLate(false)
    if (!on) return
    const id = setTimeout(() => setLate(true), wait)
    return () => clearTimeout(id)
  }, [on, wait])
  return on && late
}
