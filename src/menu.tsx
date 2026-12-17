import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'

export type MenuItem = {
  id: string
  label: string
  icon?: React.ComponentType
  hint?: string
  disabled?: boolean
  detail?: string // a second line under the label
  checked?: boolean // set on every item of a pick-one menu: a tick marks the one in force
  warn?: boolean // drawn in the caution colour, for a choice that lifts a safety limit
  run: () => void
}

// Next enabled item for a key, wrapping; Home and End jump to the ends. -1 when nothing can take focus.
export function moveIndex(items: Pick<MenuItem, 'disabled'>[], from: number, key: string) {
  const enabled = items.flatMap((item, i) => (item.disabled ? [] : [i]))
  if (!enabled.length) return -1
  if (key === 'Home') return enabled[0]
  if (key === 'End') return enabled[enabled.length - 1]
  const at = enabled.indexOf(from)
  if (key === 'ArrowDown') return enabled[(at + 1) % enabled.length]
  if (key === 'ArrowUp') return enabled[at <= 0 ? enabled.length - 1 : at - 1]
  return from
}

// What Tab or Shift+Tab reaches from `from`, skipping `skip` (the open menu): the next control in page order that
// can take focus, or undefined at either end.
const tabbable =
  'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'
export function nextTabbable(from: Element, back: boolean, skip?: Element | null) {
  const all = Array.from(document.querySelectorAll<HTMLElement>(tabbable)).filter(
    (el) =>
      el === from ||
      (!(el as HTMLButtonElement).disabled &&
        el.tabIndex >= 0 &&
        !el.closest('[inert], [hidden]') &&
        !skip?.contains(el) &&
        el.getClientRects().length > 0),
  )
  const at = all.indexOf(from as HTMLElement)
  return at < 0 ? undefined : all[at + (back ? -1 : 1)]
}

// A dropdown anchored to the button that opened it: arrow keys move, Enter or Space picks, Escape closes and focus
// returns to the button; Tab closes and goes on from the button, as if the menu had not been there. After a pick
// focus is back on the button, unless what was picked takes it somewhere (a dialog, the composer). It opens upwards
// when there is no room below (the composer sits low).
export function Menu({
  anchor,
  label,
  title,
  items,
  close,
}: {
  anchor: HTMLElement | null
  label: string
  title?: string
  items: MenuItem[]
  close: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  // Transparent, not hidden, while it is measured: a hidden element cannot take focus.
  const [at, setAt] = useState<React.CSSProperties>({ opacity: 0 })
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !anchor) return
    const a = anchor.getBoundingClientRect()
    const h = el.offsetHeight
    const w = el.offsetWidth
    const below = a.bottom + 6 + h <= innerHeight - 8
    const left = Math.min(Math.max(8, a.left), innerWidth - w - 8)
    const right = a.right - w >= 8 && a.left + w > innerWidth - 8
    setAt({
      top: below ? a.bottom + 6 : Math.max(8, a.top - 6 - h),
      left: right ? a.right - w : left,
    })
    buttons.current[moveIndex(items, -1, 'Home')]?.focus()
  }, [])
  useEffect(() => {
    const away = (e: MouseEvent) => {
      // A press on <html> landed on a movement; morph.ts sends it again to what is really under the pointer.
      // Closing here as well would let that second press, on the menu's own button, open the menu again.
      if (e.target === document.documentElement) return
      if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) close()
    }
    // Escape closes it from anywhere, even if focus has moved out of the list.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      close()
      anchor?.focus()
    }
    addEventListener('mousedown', away)
    addEventListener('keydown', escape)
    addEventListener('resize', close)
    return () => {
      removeEventListener('mousedown', away)
      removeEventListener('keydown', escape)
      removeEventListener('resize', close)
    }
  }, [])
  const done = (back = true) => {
    close()
    if (back) anchor?.focus()
  }
  const key = (e: React.KeyboardEvent) => {
    const now = buttons.current.indexOf(document.activeElement as HTMLButtonElement)
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      buttons.current[moveIndex(items, now, e.key)]?.focus()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      done()
    } else if (e.key === 'Tab') {
      // The browser would move from the menu's last item, which is about to go: focus would fall to the page start.
      e.preventDefault()
      const next = anchor && nextTabbable(anchor, e.shiftKey, ref.current)
      done(!next)
      next?.focus()
    }
  }
  return (
    <div ref={ref} className="menu" role="menu" aria-label={label} style={{ position: 'fixed', ...at }} onKeyDown={key}>
      {title && <p className="menu-title">{title}</p>}
      {items.map((item, i) => (
        <button
          key={item.id}
          ref={(b) => void (buttons.current[i] = b)}
          role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
          aria-checked={item.checked}
          className={item.warn ? 'warn' : undefined}
          tabIndex={-1}
          disabled={item.disabled}
          onClick={() => {
            // Back to the button first; an action that moves focus on (opens a dialog, writes in the composer) wins.
            done()
            item.run()
          }}
        >
          {item.icon && <item.icon />}
          {item.detail ? (
            <span className="stack">
              {item.label}
              <small>{item.detail}</small>
            </span>
          ) : (
            <span>{item.label}</span>
          )}
          {item.hint && <small>{item.hint}</small>}
          {item.checked && <Check className="tick" />}
        </button>
      ))}
    </div>
  )
}
