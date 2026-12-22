import React from 'react'
import { Boxes, Command, Orbit, Server } from 'lucide-react'
import { isMore } from './agents'
import { providers, type Provider } from './types'

const letters = (name: string) => name.replace(/ (CLI|Code|Build)$/, '').replace(/^(\w)\w* (\w).*/, '$1$2').slice(0, 2)
export const Letters = ({ name }: { name: string }) => (
  <span className="logo" aria-hidden>
    <b>{letters(name)}</b>
  </span>
)
// Each agent's mark, as the Accounts page and the usage rings show it.
export function Logo({ name }: { name: Provider }) {
  return (
    <span className={'logo l' + providers.indexOf(name)}>
      {name === 'Claude Code' ? (
        <svg viewBox="0 0 32 32">
          {Array.from({ length: 13 }, (_, i) => (
            <path
              key={i}
              stroke="currentColor"
              strokeWidth="3"
              d="M16 16L16 2"
              transform={'rotate(' + (i * 360) / 13 + ' 16 16)'}
            />
          ))}
        </svg>
      ) : name === 'Antigravity' ? (
        <svg viewBox="0 0 32 32">
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="4.5"
            strokeLinecap="round"
            d="M4 24C10 23 11 7 16 7S22 23 28 24"
          />
        </svg>
      ) : name === 'Cursor' ? (
        <Boxes />
      ) : name === 'Codex' ? (
        <Command />
      ) : isMore(name) ? (
        // Two letters, not the maker's own mark, which is theirs.
        <b>{letters(name)}</b>
      ) : name === 'Open model' ? (
        <Server />
      ) : (
        <Orbit />
      )}
    </span>
  )
}
