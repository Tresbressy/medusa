import { useLayoutEffect, useRef, type DependencyList, type RefObject } from 'react'
import { gsap } from 'gsap'

const calm = '(prefers-reduced-motion: no-preference)'
gsap.defaults({ ease: 'power2.out', duration: 0.15 })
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
  gsap.from(el, { opacity: 0, y: 6, clearProps: 'opacity,transform', ...from })

export const shake = (el: Element) =>
  gsap.fromTo(
    el,
    { x: 0 },
    { keyframes: { x: [-4, 4, -2, 0] }, duration: 0.24, ease: 'none', clearProps: 'transform' },
  )

// Plays a short exit before `done`, or calls it at once when motion is reduced.
export function leave(el: Element | null, done: () => void) {
  if (!el || !matchMedia(calm).matches) return done()
  gsap.to(el, { opacity: 0, y: 6, duration: 0.12, onComplete: done })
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
const settle = { opacity: 1, y: 0, ease: 'power3.out', stagger: 0.035, overwrite: true, clearProps: 'opacity,transform' }

// List items fade up one after another.
export const stagger = (els: ArrayLike<Element>, delay = 0) =>
  gsap.fromTo(first8(els), { opacity: 0, y: 8 }, { ...settle, duration: 0.3, delay })

// Larger cards settle flat from a slight 3D tilt; the container sets the perspective.
export const tiltIn = (els: ArrayLike<Element>, delay = 0) =>
  gsap.fromTo(
    first8(els),
    { opacity: 0, rotationX: 6, rotationY: -3, y: 14, scale: 0.98 },
    { ...settle, rotationX: 0, rotationY: 0, scale: 1, duration: 0.4, delay },
  )

// Words go from muted to full ink, rising 6 px.
export const reveal = (els: ArrayLike<Element>, delay = 0) =>
  gsap.fromTo(els, { opacity: 0.2, y: 6 }, { ...settle, stagger: 0.055, duration: 0.3, delay })

// Types `text` into `el` once, then calls `done`. Reduced motion writes it all at once.
export function typewrite(el: { textContent: string | null }, text: string, done: () => void, delay = 0, ms = 45) {
  if (!moving()) {
    el.textContent = text
    done()
    return () => {}
  }
  let i = 0
  const tick = () => {
    el.textContent = text.slice(0, ++i)
    id = setTimeout(i < text.length ? tick : done, ms)
  }
  let id = setTimeout(tick, delay)
  return () => clearTimeout(id)
}

// Odometer: each digit strip rolls from 0 to its own inline transform, the final state React rendered.
export function roll(strips: Iterable<HTMLElement>) {
  const runs = [...strips].map((s, i) =>
    s.animate([{ transform: 'translateY(0)' }, { transform: s.style.transform }], {
      duration: 650,
      delay: i * 40,
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
      fill: 'backwards',
    }),
  )
  return () => runs.forEach((a) => a.cancel())
}
