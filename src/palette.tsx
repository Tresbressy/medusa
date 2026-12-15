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

// aria-activedescendant takes one ID, and IDs can't hold spaces; command ids like "go Team workspace" do.
// Every character outside [A-Za-z0-9-] becomes _ and four hex digits, so distinct ids stay distinct.
export const optionId = (c: Pick<Command, 'id'>) =>
  'palette-' + c.id.replace(/[^A-Za-z0-9-]/g, (ch) => '_' + ch.charCodeAt(0).toString(16).padStart(4, '0'))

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

// The highlighted row, held by command id: the list changes under an open palette when a run starts elsewhere.
// Nothing is highlighted once the picked command is gone, so Enter never runs its neighbour.
export const activeIndex = (items: Command[], picked: string) =>
  items.findIndex((c) => !c.disabled && (!picked || c.id === picked))

type Props = { open: boolean; close: () => void; commands: Command[] }
// The body mounts fresh on every open, so the query and the highlighted row never carry over from last time.
export function Palette(props: Props) {
  return props.open ? <Sheet {...props} /> : null
}

function Sheet({ close, commands }: Props) {
  const [query, setQuery] = useState('')
  const [picked, pick] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const items = filterCommands(commands, query)
  const active = activeIndex(items, picked)

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    input.current?.focus()
    return () => before?.focus?.()
  }, [])
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  const choose = (c: Command | undefined) => {
    if (!c || c.disabled) return
    close()
    c.run()
  }
  const key = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') close()
    else if (e.key === 'Enter') choose(items[active])
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') pick(items[step(items, active, e.key === 'ArrowDown' ? 1 : -1)]?.id ?? '')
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
            aria-activedescendant={active >= 0 ? optionId(items[active]) : undefined}
            placeholder="Type a command"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              pick('')
            }}
            onKeyDown={key}
          />
        </div>
        {items.length ? (
          <ul className="palette-list" id="palette-list" role="listbox" ref={list}>
            {items.map((c, i) => (
              <li
                key={c.id}
                id={optionId(c)}
                className="palette-item"
                role="option"
                aria-selected={i === active}
                aria-disabled={c.disabled || undefined}
                onMouseMove={() => !c.disabled && pick(c.id)}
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
