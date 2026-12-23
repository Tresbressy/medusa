import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { Race } from '../src/race'
import { RacePanel } from '../src/race-view'
import { RunView } from '../src/run-view'
import { ShareRace, ShareRun } from '../src/share-dialog'
import { defaults, type Profile, type Run, type State } from '../src/types'

const profile = (provider: Profile['provider']): Profile => ({ id: provider, provider, label: 'Native', identity: 'x', model: '', monitor: false, allowUnknown: false })
const profiles = [profile('Codex'), profile('Claude Code')]
const probe = { installed: true, identity: 'x', status: 'Connected', updated: Date.now(), limits: [{ name: '5h', left: 80 }], models: [] }
const run: Run = {
  id: 'r1', root: 'C:/repo', base: '', branch: 'medusa/r1', path: '', goal: 'Bill Acme monthly', settings: defaults(profiles), profiles, lead: 'Codex', created: 0, status: 'ready', note: '', head: '',
  tasks: [{ id: 't1', title: 'Do it', files: ['a.ts'], depends: [], check: 'ok', skill: 'Backend', minutes: 5, status: 'accepted', attempts: 1, agent: 'Codex', finished: 60000 }],
}
const state = (extra: Partial<State> = {}): State => ({ root: 'C:/repo', profiles, probes: { Codex: probe, 'Claude Code': probe }, settings: defaults(profiles), runs: [run], events: [], scores: {}, history: [], refreshing: false, ...extra })
const send = async () => true
const none = () => {}
const lane = (agent: string) => ({ profile: agent, agent, status: 'done' as const, started: 0, seconds: 61, files: 1, added: 2, removed: 0, commit: 'c', path: 'p' })
const race: Race = { id: 'x', root: 'C:/repo', base: '', branch: 'main', goal: 'Bill Acme monthly', test: 'Manual review', at: 0, running: false, stage: 'done', lanes: [lane('Codex'), lane('Claude Code')], winner: 0, reason: 'It is smaller.' }

it('offers the recap and the replay once a run is finished, not while it works', () => {
  const html = (status: Run['status']) => renderToStaticMarkup(createElement(RunView, { run: { ...run, status }, state: state(), send, pending: '', setPending: none, share: none }))
  expect(html('ready')).toContain('Share a recap')
  expect(html('ready')).toContain('Save a replay for reviewers')
  expect(html('active')).not.toContain('Share a recap')
})

it('starts the share sheet with the goal switched off and out of the preview', () => {
  const html = renderToStaticMarkup(createElement(ShareRun, { run, send, close: none }))
  expect(html).toContain('Show the goal')
  expect(html).not.toContain('Acme')
  expect(html.match(/checked=""/g)).toHaveLength(1)
  const raced = renderToStaticMarkup(createElement(ShareRace, { race, send, close: none }))
  expect(raced).toContain('Codex wins')
  expect(raced).not.toMatch(/Acme|It is smaller|checked=""/)
})

it('says what a race needs, shows it live, then its result', () => {
  const html = (s: State) => renderToStaticMarkup(createElement(RacePanel, { state: s, send, share: none, review: none }))
  expect(html(state({ probes: { Codex: probe } }))).toContain('needs two agents')
  const live = html(state({ race: { ...race, running: true, stage: 'working', lanes: [{ ...lane('Codex'), status: 'running', seconds: undefined, step: 'Editing a.ts' }, lane('Claude Code')] } }))
  expect(live).toContain('Editing a.ts')
  expect(live).toContain('Stop')
  const over = html(state({ race }))
  expect(over).toContain('Codex wins')
  expect(over).toContain('Share the race card')
  expect(over).toContain('Review Codex')
})
