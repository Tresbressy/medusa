import { gsap } from 'gsap'
import { ease, moving } from './motion'

export type RunTransition = {
  open: () => void
  back: () => void
  finish: (opened: boolean) => void
  kill: () => void
}

const duration = 0.3
const valid = ({ left, top, right, bottom, width, height }: DOMRect) =>
  [left, top, right, bottom, width, height].every(Number.isFinite) && width > 0 && height > 0

export function runTransition({
  source, radius, color, surface, underlay, opened, closed,
}: {
  source: DOMRect
  radius: number
  color: string
  surface: HTMLElement
  underlay: HTMLElement
  opened: () => void
  closed: () => void
}): RunTransition {
  let timeline: gsap.core.Timeline | undefined
  let settled: boolean | undefined
  let target = true
  let killed = false
  let restore: (() => void) | undefined
  const properties: { style: CSSStyleDeclaration; name: string; read: () => string }[] = []
  let media: MediaQueryList

  function preferenceChanged(event: MediaQueryListEvent) {
    if (event.matches) finish(target)
  }

  function cleanup() {
    if (!restore) return
    media.removeEventListener('change', preferenceChanged)
    restore()
    restore = undefined
  }

  function finish(end: boolean) {
    if (killed) return
    timeline?.pause().progress(end ? 1 : 0, true)
    cleanup()
    if (settled === end) return
    settled = end
    if (end) opened()
    else closed()
  }

  function paint() {
    for (const { style, name, read } of properties) style.setProperty(name, read())
  }

  function buildTimeline() {
    if (!valid(source) || source.right <= 0 || source.bottom <= 0 ||
        source.left >= window.innerWidth || source.top >= window.innerHeight) return
    const bounds = surface.getBoundingClientRect()
    if (!valid(bounds)) return

    const offsets = [
      source.top - bounds.top, bounds.right - source.right,
      bounds.bottom - source.bottom, source.left - bounds.left,
    ]
    const background = getComputedStyle(surface).backgroundColor
    const corner = Number.isFinite(radius) ? Math.max(0, radius) : 0
    const clip = `inset(${offsets.map((offset) => `${offset}px`).join(' ')} round ${corner}px)`
    const animation = gsap.timeline({
      paused: true,
      defaults: { duration, ease },
      onUpdate: paint,
      onComplete: () => finish(true),
      onReverseComplete: () => finish(false),
    })

    // Keep tween values separate from inline styles so the same timeline can reverse after cleanup.
    function track(element: HTMLElement, from: Record<string, string>, to: Record<string, string>, time = duration) {
      const values = { ...from }
      for (const name of Object.keys(values)) {
        properties.push({ style: element.style, name, read: () => String(values[name]) })
      }
      animation.to(values, { ...to, duration: time }, 0)
    }

    track(surface, { 'clip-path': clip, 'background-color': color }, {
      'clip-path': 'inset(0px 0px 0px 0px round 0px)', 'background-color': background,
    })
    // The clip can extend past the surface's background when the origin is in the sidebar.
    const spread = Math.max(0, ...offsets.map((offset) => -offset))
    if (spread) {
      track(surface, { 'box-shadow': `0px 0px 0px ${spread}px ${color}` }, {
        'box-shadow': `0px 0px 0px ${spread}px ${background}`,
      })
    }
    const goal = surface.querySelector<HTMLElement>('.bubble')
    if (goal) {
      const { left, top } = goal.getBoundingClientRect()
      track(goal, { translate: `${source.left - left}px ${source.top - top}px` }, { translate: '0px 0px' })
    }
    track(underlay, { scale: '1' }, { scale: '0.98' }, 0.12)
    animation.progress(settled ? 1 : 0, true)
    return animation
  }

  function go(end: boolean) {
    if (killed || settled === end) return
    target = end
    if (!moving()) return finish(end)
    timeline ??= buildTimeline()
    if (!timeline || timeline.progress() === Number(end)) return finish(end)
    if (!restore) {
      const saved = properties.map(({ style, name }) => {
        const value = style.getPropertyValue(name)
        const priority = style.getPropertyPriority(name)
        return () => value ? style.setProperty(name, value, priority) : style.removeProperty(name)
      })
      restore = () => saved.forEach((reset) => reset())
      media = matchMedia('(prefers-reduced-motion: reduce)')
      media.addEventListener('change', preferenceChanged)
      if (media.matches) return finish(end)
      paint()
    }
    settled = undefined
    if (end) timeline.play()
    else timeline.reverse()
  }

  return {
    open: () => go(true),
    back: () => go(false),
    finish,
    kill: () => {
      killed = true
      timeline?.kill()
      cleanup()
    },
  }
}
