import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { keysFor, shortcutFor, shortcuts } from '../src/shortcuts'
import { ShortcutSheet } from '../src/dialogs'

const press = (key: string, mods: { ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  key,
  ctrlKey: !!mods.ctrl,
  metaKey: !!mods.meta,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
})

describe('keyboard shortcuts', () => {
  it('maps Ctrl and Cmd combinations to their actions', () => {
    expect(shortcutFor(press('n', { ctrl: true }))).toBe('new')
    expect(shortcutFor(press('N', { meta: true }))).toBe('new')
    expect(shortcutFor(press('1', { ctrl: true }))).toBe('chat')
    expect(shortcutFor(press('4', { ctrl: true }))).toBe('desktop')
    expect(shortcutFor(press('u', { ctrl: true }))).toBe('usage')
    expect(shortcutFor(press('U', { ctrl: true, shift: true }))).toBe('refresh')
    expect(shortcutFor(press(',', { ctrl: true }))).toBe('settings')
    expect(shortcutFor(press('b', { ctrl: true }))).toBe('sidebar')
    expect(shortcutFor(press('/', { ctrl: true }))).toBe('shortcuts')
  })
  it('leaves plain typing, Alt combinations and other keys alone', () => {
    expect(shortcutFor(press('n'))).toBeNull()
    expect(shortcutFor(press('n', { ctrl: true, alt: true }))).toBeNull()
    expect(shortcutFor(press('n', { ctrl: true, shift: true }))).toBeNull()
    expect(shortcutFor(press('c', { ctrl: true }))).toBeNull()
    expect(shortcutFor(press('v', { ctrl: true }))).toBeNull()
    // Ctrl+K belongs to the command palette.
    expect(shortcutFor(press('k', { ctrl: true }))).toBeNull()
  })
  it('lists every shortcut once, and says which keys run a palette command', () => {
    expect(new Set(shortcuts.map((s) => s.keys)).size).toBe(shortcuts.length)
    expect(keysFor('new')).toBe('Ctrl+N')
    expect(keysFor('palette')).toBe('Ctrl+K')
  })
  it('shows them all on one sheet with each key in its own box', () => {
    const html = renderToStaticMarkup(createElement(ShortcutSheet, { list: shortcuts, close: () => {} }))
    expect(html).toContain('Keyboard shortcuts')
    expect(html.match(/<dt>/g)?.length).toBe(shortcuts.length)
    expect(html).toContain('<kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>U</kbd>')
  })
})
