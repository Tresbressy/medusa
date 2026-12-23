// How stone looks and how work is set in it (stone.ts): the face with its own veins, the press and hold that spreads it
// over a finished step, and the buttons inside an opened step.
import './stone.css'
import { useEffect, useMemo, useRef, useState, type PointerEvent, type MouseEvent } from 'react'
import { Stone as StoneIcon, Unlock } from 'lucide-react'
import { settable, stoneOf, veins, type Stone } from './stone'
import type { Send } from './navigation'
import type { Run, Task } from './types'

const at = (n: number) => Math.round(n * 1000)
export function StoneFace({ seed }: { seed: string }) {
  const { cut, light, dark } = useMemo(() => {
    const { lines, grains } = veins(seed)
    const dots = (pick: (w: number) => boolean) => grains.filter((g) => pick(g[2])).map(([x, y]) => `M${at(x)} ${at(y)}h0`).join('')
    return {
      cut: lines.map((l) => 'M' + l.map(([x, y]) => at(x) + ' ' + at(y)).join('L')).join(''),
      light: dots((w) => w < 0.5),
      dark: dots((w) => w >= 0.5),
    }
  }, [seed])
  return (
    <svg className="stone-face" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
      <path className="grain" d={light} />
      <path className="grain dark" d={dark} />
      <path className="vein shade" d={cut} />
      <path className="vein" d={cut} />
    </svg>
  )
}

// How long the press lasts before the work is set. The CSS spreads the stone over the same time (--hold in stone.css).
export const HOLD = 650
// Let go this soon after the stone started, it was a slow click, so the row still opens.
const SLOW_CLICK = 130
// Press and hold. Letting go early, moving away or scrolling takes the stone back; the click that ends a full hold does
// not also open the row.
export function useHold(can: boolean, done: () => Promise<boolean>) {
  const [state, setState] = useState<'' | 'pressing' | 'leaving' | 'set'>('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const from = useRef<[number, number]>([0, 0])
  const swallow = useRef(false)
  const began = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  // Once the stone is there (or the step can no longer be set), the hold is over.
  useEffect(() => {
    if (!can) setState('')
  }, [can])
  const leave = () => {
    clearTimeout(timer.current)
    setState('leaving')
    timer.current = setTimeout(() => setState(''), 260)
  }
  const props = can
    ? {
        onPointerDown: (e: PointerEvent) => {
          if (e.button || !(e.target as Element).closest('summary, .step-row')) return
          swallow.current = false
          from.current = [e.clientX, e.clientY]
          clearTimeout(timer.current)
          // A plain click never shows it: the stone starts once this is clearly a press.
          timer.current = setTimeout(() => {
            began.current = performance.now()
            setState('pressing')
            timer.current = setTimeout(async () => {
              swallow.current = true
              setState('set')
              if (!(await done())) leave()
            }, HOLD)
          }, 160)
        },
        onPointerMove: (e: PointerEvent) => {
          if (state !== 'set' && Math.hypot(e.clientX - from.current[0], e.clientY - from.current[1]) > 8) state === 'pressing' ? leave() : state || clearTimeout(timer.current)
        },
        onPointerUp: () => (state === 'pressing' ? ((swallow.current = performance.now() - began.current > SLOW_CLICK), leave()) : state || clearTimeout(timer.current)),
        onPointerCancel: () => (state === 'pressing' ? leave() : state || clearTimeout(timer.current)),
      }
    : {}
  return {
    on: state !== '',
    state: state || undefined,
    props: {
      ...props,
      onClickCapture: (e: MouseEvent) => {
        if (!swallow.current) return
        swallow.current = false
        e.preventDefault()
        e.stopPropagation()
      },
    },
  }
}

// The same choices inside an opened step, for the keyboard and for anyone who would rather press a button.
export function StoneButtons({ run, t, stones, send }: { run: Run; t: Task; stones?: Stone[]; send: Send }) {
  const stone = stoneOf(stones, run.id, t.id)
  const hit = t.status === 'blocked' && ['blocked', 'paused'].includes(run.status) ? (stones ?? []).filter((s) => t.stopped?.includes(s.id)) : []
  if (hit.length)
    return (
      <button
        className="border"
        title={'Release ' + hit.map((s) => s.title).join(', ') + ' and try this step again'}
        onClick={async () => {
          for (const s of hit) if (!(await send('unstone', { id: s.id }))) return
          await send('resume', { run: run.id })
        }}
      >
        <Unlock /> Release the stone and retry
      </button>
    )
  if (stone)
    return (
      <button className="border" onClick={() => send('unstone', { id: stone.id })}>
        <Unlock /> Release from stone
      </button>
    )
  if (!settable(run, t)) return null
  return (
    <button className="border" onClick={() => send('stone', { run: run.id, task: t.id })}>
      <StoneIcon /> Set in stone
    </button>
  )
}
