// Keyboard shortcuts for what people reach for most, so nothing needs a trip through the menus.
// Ctrl+K (the command palette) is handled in palette.ts and only listed here.
export type ShortcutId =
  | 'new'
  | 'chat'
  | 'tasks'
  | 'outputs'
  | 'desktop'
  | 'usage'
  | 'refresh'
  | 'settings'
  | 'sidebar'
  | 'shortcuts'
  | 'palette'

export const shortcuts: { id: ShortcutId; keys: string; label: string }[] = [
  { id: 'palette', keys: 'Ctrl+K', label: 'Search commands' },
  { id: 'new', keys: 'Ctrl+N', label: 'New run' },
  { id: 'chat', keys: 'Ctrl+1', label: 'Go to Chat' },
  { id: 'tasks', keys: 'Ctrl+2', label: 'Go to Tasks' },
  { id: 'outputs', keys: 'Ctrl+3', label: 'Go to Outputs' },
  { id: 'desktop', keys: 'Ctrl+4', label: 'Go to Desktop' },
  { id: 'usage', keys: 'Ctrl+U', label: 'See account usage' },
  { id: 'refresh', keys: 'Ctrl+Shift+U', label: 'Refresh usage' },
  { id: 'settings', keys: 'Ctrl+,', label: 'Settings' },
  { id: 'sidebar', keys: 'Ctrl+B', label: 'Show or hide the sidebar' },
  { id: 'shortcuts', keys: 'Ctrl+/', label: 'Keyboard shortcuts' },
]

type Key = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>
const plain: Record<string, ShortcutId> = {
  n: 'new',
  '1': 'chat',
  '2': 'tasks',
  '3': 'outputs',
  '4': 'desktop',
  u: 'usage',
  ',': 'settings',
  b: 'sidebar',
  '/': 'shortcuts',
}
// Which shortcut a key press is, if any. Ctrl on Windows, Cmd on a Mac; Alt never, so typed characters stay typed.
export function shortcutFor(e: Key): Exclude<ShortcutId, 'palette'> | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (e.shiftKey) return key === 'u' ? 'refresh' : null
  return (plain[key] as Exclude<ShortcutId, 'palette'>) ?? null
}
// The shortcut beside a palette command, so the palette teaches them.
export const keysFor = (id: ShortcutId) => shortcuts.find((s) => s.id === id)?.keys
