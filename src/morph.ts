import { flushSync } from 'react-dom'
import { moving } from './motion'
import './morph.css'

// Shape-shifting: what was pressed turns into what it opens, and back. The browser's view transitions draw it: they
// keep a picture of the old screen, so whatever closes gets an exit too, and the live page is never half laid out.
type Look = 'page' | 'panel' | 'sheet' | 'theme' // which parts of the window hold still meanwhile (morph.css)
type Find = Element | null | undefined
type Move = {
  look: Look
  from?: Find
  to?: () => Find // looked up once the change is on screen
  way?: 'up' | 'down'
  then?: () => void
}
// When several join in one click, the later one here decides: a menu that closes into a page is a page change.
const rank: Look[] = ['sheet', 'page', 'panel', 'theme']
const root = () => document.documentElement
export const duration = { page: 420, panel: 360, sheet: 400, theme: 520 }
const curve = 'cubic-bezier(0.3, 0, 0.1, 1)'

// The control behind the change: the button just pressed, or the menu or palette it was picked from.
let tap: { el: Element; at: number } | undefined
if (typeof document !== 'undefined')
  document.addEventListener(
    'click',
    (e) => {
      const el = (e.target as Element).closest('.menu, .palette') ?? (e.target as Element).closest('button')
      tap = el ? { el, at: e.timeStamp } : undefined
    },
    true,
  )
export const tapped = () => (tap && performance.now() - tap.at < 1000 ? tap.el : undefined)

const onScreen = (el: Find): el is HTMLElement => {
  if (!el?.isConnected) return false
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth
}
// The colour an element is seen on: its own background, or the nearest opaque one behind it.
const ground = (el: Element): string => {
  const color = getComputedStyle(el).backgroundColor
  return /rgba|\//.test(color) && el.parentElement ? ground(el.parentElement) : color
}
// A pill's radius is far larger than its box; moving from that number would draw an egg.
const shape = (el: HTMLElement) => {
  const [w, h] = [el.offsetWidth, el.offsetHeight]
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
  return { area: w * h, radius: Math.min(radius, w / 2, h / 2), color: ground(el) }
}
let named: HTMLElement | undefined
const name = (el?: HTMLElement) => {
  named?.style.removeProperty('view-transition-name')
  el?.style.setProperty('view-transition-name', 'morph')
  named = el
}

let changing = false
let waiting: (Move & { changes: (() => void)[] }) | undefined
let latest: ViewTransition | undefined
// Scripted parts outlive the pictures they ran on unless they are cancelled.
let playing: Animation[] = []
const stop = () => playing.splice(0).forEach((a) => a.cancel())

// While the pictures are up the page under them takes no clicks: they land on <html>. Such a click ends the movement
// and goes to whatever is under the pointer, so clicking fast never loses one.
if (typeof document !== 'undefined')
  document.addEventListener('click', async (e) => {
    if (!e.isTrusted || e.target !== root()) return
    const { clientX, clientY } = e
    // The movement may have ended between the press and the release; the click is still owed.
    latest?.skipTransition()
    await latest?.finished.catch(() => {})
    // The live page answers again a frame or two after its pictures are gone.
    let el: Element | null = null
    for (let i = 0; i < 6 && (!el || el === root()); i++) {
      await new Promise(requestAnimationFrame)
      el = document.elementFromPoint(clientX, clientY)
    }
    if (!el || el === root()) return
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX, clientY }))
    el.closest<HTMLElement>('button, input, textarea, select, summary, [tabindex]')?.focus({ preventScroll: true })
    // Not el.click(): the pointer is often on a button's icon, and an SVG has no such method.
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY }))
  })

// Runs `change` (state updates) and animates from the old screen to the new one. Several in one click (a menu closes
// and a page opens) become one movement; inside another change it only adds its updates.
export function transit(change: () => void, move: Move) {
  if (changing) {
    change()
    if (move.then) requestAnimationFrame(move.then)
    return
  }
  if (waiting) {
    const { changes, look, then, from, to } = waiting
    changes.push(change)
    Object.assign(waiting, move, {
      look: rank[Math.max(rank.indexOf(look), rank.indexOf(move.look))],
      from: onScreen(from) ? from : move.from,
      to: move.to ?? to,
      then: () => (then?.(), move.then?.()),
    })
    if (onScreen(waiting.from)) name(waiting.from)
    dress(waiting)
    return
  }
  if (!moving() || !document.startViewTransition) {
    change()
    if (move.then) requestAnimationFrame(move.then)
    return
  }
  const job = (waiting = { ...move, changes: [change] })
  name(onScreen(job.from) ? job.from : undefined)
  dress(job)
  let was: ReturnType<typeof shape> | undefined
  let is: ReturnType<typeof shape> | undefined
  let target: HTMLElement | undefined
  const run = document.startViewTransition(() => {
    waiting = undefined
    if (named) was = shape(named)
    name()
    changing = true
    try {
      flushSync(() => job.changes.forEach((f) => f()))
    } finally {
      changing = false
    }
    job.then?.()
    const el = job.to?.()
    if (!onScreen(el)) return
    name((target = el))
    is = shape(el)
    root().dataset.grow = !was || was.area < is.area ? 'out' : 'in'
  })
  latest = run
  run.updateCallbackDone.catch(console.error)
  run.ready.then(() => {
    const ms = { duration: duration[job.look], easing: curve, fill: 'both' as const }
    stop()
    if (was && is) {
      // It stays a card, with round corners, its own tone and an edge, until it is nearly the page.
      const out = was.area < is.area
      const [small, big] = out ? [was, is] : [is, was]
      const edge = getComputedStyle(root()).getPropertyValue('--line-strong')
      const ends = [was, is].map((s) => ({
        borderRadius: s.radius + 'px',
        backgroundColor: s.color,
        outlineColor: 'transparent',
      }))
      const card = { borderRadius: Math.max(big.radius, 22) + 'px', backgroundColor: small.color, outlineColor: edge }
      const frames = [ends[0], { ...card, offset: out ? 0.15 : 0.1 }, { ...card, offset: out ? 0.8 : 0.6 }, ends[1]]
      if (out) frames[1] = { ...frames[1], borderRadius: Math.max(small.radius, 14) + 'px' }
      playing.push(
        root().animate(frames, { duration: ms.duration, fill: 'both', pseudoElement: '::view-transition-group(morph)' }),
      )
    }
    if (job.look === 'theme') {
      const r = tapped()?.getBoundingClientRect()
      const at = r ? `${r.left + r.width / 2}px ${r.top + r.height / 2}px` : '50% 0'
      playing.push(root().animate(
        { clipPath: [`circle(0 at ${at})`, `circle(${Math.hypot(innerWidth, innerHeight)}px at ${at})`] },
        { ...ms, pseudoElement: '::view-transition-new(root)' },
      ))
    }
  }, () => {}) // skipped: the next movement took over
  run.finished.finally(() => {
    if (target && named === target) name()
    if (latest !== run || waiting) return
    latest = undefined
    stop()
    for (const key of ['look', 'way', 'grow']) delete root().dataset[key]
  }).catch(() => {})
}
function dress({ look, way }: Move) {
  const { dataset, style } = root()
  dataset.look = look
  dataset.way = way ?? ''
  style.setProperty('--move', duration[look] + 'ms')
}
