import React, { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import './modules.css'

export type Command = {
  id: string
  label: string
  hint?: string
  icon?: React.ComponentType<{ size?: number }>
  run: () => void
  disabled?: boolean
}

export const filterCommands = (commands: Command[], query: string) => {
  const q = query.trim().toLowerCase()
  return commands.filter((c) => !q || (c.label + ' ' + (c.hint ?? '')).toLowerCase().includes(q))
}
// Next enabled index from `from` in direction `dir`, wrapping; -1 when every item is disabled.
export const step = (items: Command[], from: number, dir: 1 | -1) => {
  for (let i = 1; i <= items.length; i++) {
    const j = (((from + dir * i) % items.length) + items.length) % items.length
    if (!items[j].disabled) return j
  }
  return -1
}

export function usePaletteHotkey(toggle: () => void) {
  const latest = useRef(toggle)
  latest.current = toggle
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        latest.current()
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
}

export function Palette({ open, close, commands }: { open: boolean; close: () => void; commands: Command[] }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const items = filterCommands(commands, query)
  const first = items.findIndex((c) => !c.disabled)
  const active = items[index] && !items[index].disabled ? index : first

  useEffect(() => {
    if (!open) return
    const before = document.activeElement as HTMLElement | null
    setQuery('')
    input.current?.focus()
    return () => before?.focus?.()
  }, [open])
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  if (!open) return null
  const choose = (c: Command | undefined) => {
    if (!c || c.disabled) return
    close()
    c.run()
  }
  const key = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') close()
    else if (e.key === 'Enter') choose(items[active])
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setIndex(step(items, active, e.key === 'ArrowDown' ? 1 : -1))
    else if (e.key !== 'Tab') return
    e.preventDefault()
  }

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-field">
          <Search size={16} />
          <input
            ref={input}
            className="palette-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={active >= 0 ? 'palette-' + items[active].id : undefined}
            placeholder="Type a command"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setIndex(-1)
            }}
            onKeyDown={key}
          />
        </div>
        {items.length ? (
          <ul className="palette-list" id="palette-list" role="listbox" ref={list}>
            {items.map((c, i) => (
              <li
                key={c.id}
                id={'palette-' + c.id}
                className="palette-item"
                role="option"
                aria-selected={i === active}
                aria-disabled={c.disabled || undefined}
                onMouseMove={() => !c.disabled && setIndex(i)}
                onClick={() => choose(c)}
              >
                {c.icon && <c.icon size={16} />}
                <span className="palette-label">{c.label}</span>
                {c.hint && <span className="palette-hint">{c.hint}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <div className="palette-none">No matching command</div>
        )}
      </div>
    </div>
  )
}
