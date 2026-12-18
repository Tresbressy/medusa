import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Home, installs, noAgents } from '../src/pages'
import { freshPath, mergePath } from '../src/providers'

const probe = (installed: boolean) => ({ installed, limits: [], models: [], status: '', updated: 1 })
const home = (setup?: { checking: boolean; recheck: () => void }) =>
  renderToStaticMarkup(
    createElement(Home, {
      runs: [],
      suggestions: false,
      openRun: () => {},
      append: () => {},
      saved: [],
      schedules: [],
      startSaved: () => {},
      forget: () => {},
      unschedule: () => {},
      setup,
    } as any),
  )

it('Home asks to install an agent only once every agent CLI was checked and none is installed', () => {
  const none = { Codex: probe(false), 'Claude Code': probe(false), Antigravity: probe(false), Cursor: probe(false), ChatGPT: probe(true) }
  expect(noAgents(none)).toBe(true)
  expect(noAgents({ ...none, Cursor: probe(true) })).toBe(false) // one is enough
  expect(noAgents({ Codex: probe(false) })).toBe(false) // not checked yet: no card flashes at startup
  expect(noAgents({})).toBe(false)
})

it('the card gives the official installers, copy buttons and a check-again button', () => {
  const html = home({ checking: false, recheck: () => {} })
  expect(html).toContain('No coding agent found on this PC')
  for (const { name, command } of installs) {
    expect(html).toContain(command.replaceAll('"', '&quot;'))
    expect(html).toContain('Copy the ' + name + ' install command')
  }
  expect(html).toContain('Check again')
  expect(home({ checking: true, recheck: () => {} })).toMatch(/disabled="">.*Checking<\/button>/s)
  expect(home()).not.toContain('No coding agent')
})

it('adds folders Windows saved since Medusa started, once each, keeping the current order first', () => {
  expect(mergePath('C:\\Windows;C:\\Tools\\', 'c:\\windows;C:\\Tools;C:\\Users\\a\\.local\\bin;;')).toBe('C:\\Windows;C:\\Tools\\;C:\\Users\\a\\.local\\bin')
  expect(mergePath('', 'C:\\A')).toBe('C:\\A')
})

it.runIf(process.platform === 'win32')('reads the saved Windows PATH without losing the current one', () => {
  const before = process.env.PATH!
  freshPath()
  // same folder rule as mergePath: case and a last backslash don't make a new folder
  const key = (d: string) => d.trim().toLowerCase().replace(/\\+$/, '')
  const after = new Set(process.env.PATH!.split(';').map(key))
  for (const d of before.split(';').filter((d) => d.trim())) expect(after).toContain(key(d))
  expect(process.env.PATH!.toLowerCase()).toContain('system32')
})
