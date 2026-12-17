import { expect, it, vi } from 'vitest'

// The PC app opened random tiles at launch: a click on the still-blank window landed on <html> and was replayed onto
// whatever rendered under the pointer a few frames later. Only a click during a movement may be replayed.
it('a click on a bare window, with nothing moving, is not replayed onto what appears under it', async () => {
  const handlers: Record<string, ((e: unknown) => unknown)[]> = {}
  const html = { closest: () => null }
  const tile = { dispatchEvent: vi.fn(), closest: () => null }
  vi.stubGlobal('document', {
    documentElement: html,
    addEventListener: (type: string, fn: (e: unknown) => unknown) => (handlers[type] ??= []).push(fn),
    elementFromPoint: vi.fn(() => tile),
  })
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 0))
  vi.stubGlobal('MouseEvent', class { constructor(public type: string) {} })
  vi.resetModules()
  await import('../src/morph')
  const click = { isTrusted: true, target: html, clientX: 40, clientY: 40, timeStamp: 0 }
  handlers.pointerdown.forEach((fn) => fn(click))
  await Promise.all(handlers.click.map((fn) => fn(click)))
  await new Promise((r) => setTimeout(r, 20))
  expect(tile.dispatchEvent).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})
