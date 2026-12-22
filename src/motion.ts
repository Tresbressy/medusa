import { useEffect, useLayoutEffect, useRef, useState, type DependencyList, type RefObject } from 'react'
import { gsap } from 'gsap'

const calm = '(prefers-reduced-motion: no-preference)'
// One calm curve for every animation (the owner's ask: eased out, never jumpy): sine ease-out, the gentlest
// ease-out. It moves from the first frame, so a click answers at once (an ease-in-out showed nothing for the
// first ~60 ms and read as lag), and it lands softly. GSAP's sine.out, the same curve as --ease in ui.css and
// `curve` for the Web Animations in morph.ts. 160 ms for presses, 240 ms for enters, 260 ms for sheets: the same
// times as the CSS transitions and the phone, so nothing in one app moves at another speed than the rest.
export const ease = 'sine.out'
export const curve = 'cubic-bezier(0.61, 1, 0.88, 1)'
export const ms = { press: 0.16, enter: 0.24, sheet: 0.26 }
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

// One short settle for things that open occasionally (modals, toasts): a fade, a 4 px rise and 98.5 % to full size. It clears its inline styles at the end:
// a leftover transform: translate(0, 0) made the modal a containing block and kept it on its own layer.
export const enter = (el: Element, from: gsap.TweenVars = {}) =>
  gsap.from(el, { opacity: 0, y: 4, scale: 0.985, transformOrigin: '50% 0', duration: ms.enter, clearProps: 'opacity,transform', ...from })

export const shake = (el: Element) =>
  gsap.fromTo(
    el,
    { x: 0 },
    { keyframes: { x: [-3, 3, -1, 0] }, duration: 0.24, ease, clearProps: 'transform' },
  )

// Plays a short exit before `done`, or calls it at once when motion is reduced.
export function leave(el: Element | null, done: () => void) {
  if (!el || !matchMedia(calm).matches) return done()
  gsap.to(el, { opacity: 0, y: 3, duration: ms.press, ease, onComplete: done })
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
const settle = { opacity: 1, y: 0, scale: 1, ease, stagger: 0.035, overwrite: true, clearProps: 'opacity,transform' }

// List items settle in one after another: a 4 px rise from 98.5 % of their size, the phone's entrance too.
export const stagger = (els: ArrayLike<Element>, delay = 0) =>
  gsap.fromTo(first8(els), { opacity: 0, y: 4, scale: 0.985, transformOrigin: '50% 0' }, { ...settle, duration: ms.enter, delay })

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
