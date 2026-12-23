// The Connections page: apps that use Medusa over MCP (connect.ts, apps.ts), and more agents for its runs (agents.ts).
import './remote.css'
import './connections.css'
import React, { useEffect, useState } from 'react'
import { ago } from './browser-view'
import { Letters } from './logo'
import { Title } from './pages'
import { reasonUnavailable, type Provider, type State } from './types'

export type AppInfo = { name: string; how: 'file' | 'command' | 'paste'; found: boolean; setup: 'no' | 'yes' | 'stale'; then: string; tried: boolean | string }
export type AgentInfo = { name: string; command: string; found: boolean; joined: boolean; signIn: string; lead: boolean; tried: boolean }
export type Info = { apps: AppInfo[]; agents: AgentInfo[] }

const UNTRIED = 'Built from its guide, not tested yet.'
// What a row says about an app. "Connected" only ever comes from the app itself having called, never from its
// settings alone, so one that was set up but doesn't work can't read as working.
export function appLine(a: AppInfo, live?: { live: boolean; used: number | null }) {
  if (a.setup === 'stale') return 'Set it up again: its settings and Medusa no longer match.'
  if (a.setup === 'no') return a.name === 'Another app' ? 'Any app that takes an MCP server by command.' : a.tried === true ? 'Tested with Medusa.' : a.tried || UNTRIED
  if (live?.live) return live.used ? 'Connected. Last used ' + ago(live.used) + '.' : 'Connected.'
  if (live?.used) return 'Set up. Last used ' + ago(live.used) + '.'
  return 'Set up, not seen yet. ' + a.then
}
export function agentLine(a: AgentInfo, why?: string) {
  const can = a.lead ? 'Can plan, review and do tasks.' : 'Can do tasks, not plan or review.'
  if (a.joined) return why ? why + '. If it is signed out, run ' + a.signIn + ' in a terminal.' : 'In your runs. ' + can
  return can + (a.tried ? ' Tested with Medusa.' : ' ' + UNTRIED)
}

function Row({ name, line, live, children }: { name: string; line: string; live?: boolean; children?: React.ReactNode }) {
  return (
    <div className="connection">
      <Letters name={name} />
      <div className="grow">
        <b>
          {live && <i className="live-dot" aria-hidden />}
          {name}
        </b>
        <small>{line}</small>
      </div>
      {children}
    </div>
  )
}
// The ones on this PC first, the rest folded away.
function Split<T extends { name: string }>({ list, near, more, row }: { list: T[]; near: (x: T) => boolean; more: string; row: (x: T) => React.ReactNode }) {
  const here = list.filter(near)
  const rest = list.filter((x) => !near(x))
  return (
    <>
      {here.length ? <div className="connections">{here.map(row)}</div> : <p>None of them found on this PC yet.</p>}
      {rest.length > 0 && (
        <details className="more-connections">
          <summary>
            {more} · {rest.length}
          </summary>
          <div className="connections">{rest.map(row)}</div>
        </details>
      )}
    </>
  )
}

export function ConnectionsPage({ state }: { state: State }) {
  const [info, setInfo] = useState<Info>()
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState<{ of: string; text: string; bad?: boolean }>()
  const [other, setOther] = useState<string>()
  const on = !!state.connect?.on
  const act = async (of: string, data: object, said = '') => {
    setBusy(of)
    setNote(undefined)
    try {
      setInfo(await window.medusa.send('connect', data))
      if (said) setNote({ of, text: said })
    } catch (e) {
      setNote({ of, text: (e as Error).message, bad: true })
    }
    setBusy('')
  }
  useEffect(() => void act('', { op: 'get' }), [])
  const said = (of: string) =>
    note?.of === of && (
      <p className={note.bad ? 'remote-error' : 'connection-note'} role="status">
        {note.text}
      </p>
    )
  const app = (a: AppInfo) => {
    const live = state.connect?.apps.find((x) => x.app === a.name)
    const paste = a.how === 'paste'
    return (
      <React.Fragment key={a.name}>
        <Row name={a.name} line={appLine(a, live)} live={a.setup === 'yes' && live?.live}>
          {a.setup !== 'yes' && !paste && (
            <button className="border" disabled={!!busy} onClick={() => act(a.name, { op: 'add', app: a.name }, a.then)}>
              {busy === a.name ? 'Connecting' : a.setup === 'stale' ? 'Set up again' : 'Connect'}
            </button>
          )}
          {paste && (
            <button className="border" disabled={!!busy} onClick={() => act(a.name, { op: 'copy', app: a.name }, 'Copied. ' + a.then)}>
              Copy settings
            </button>
          )}
          {a.setup === 'yes' && (
            <button className="border" disabled={!!busy} onClick={() => act(a.name, { op: 'remove', app: a.name })}>
              Disconnect
            </button>
          )}
        </Row>
        {said(a.name)}
        {note?.of === a.name && note.bad && !paste && (
          <button className="link" onClick={() => act(a.name, { op: 'copy', app: a.name }, 'Copied. Paste it into the MCP servers in the settings of ' + a.name + '.')}>
            Copy the settings instead
          </button>
        )}
      </React.Fragment>
    )
  }
  const agent = (a: AgentInfo) => {
    const p = state.profiles.find((x) => x.provider === a.name)
    const why = p ? (state.settings.enabled.includes(p.id) ? reasonUnavailable(p, state.probes[p.provider as Provider], state.settings.reserve) : 'Off in this project, see run settings') : ''
    const custom = a.name === 'Other agent'
    return (
      <React.Fragment key={a.name}>
        <Row name={a.name} line={custom && !a.joined ? 'Any agent that speaks the Agent Client Protocol, by its command. ' + UNTRIED : agentLine(a, why)}>
          {(a.found || a.joined) && (
            <button className="border" disabled={!!busy} onClick={() => act('agent:' + a.name, { op: 'join', agent: a.name, on: !a.joined })}>
              {a.joined ? 'Remove' : 'Add to runs'}
            </button>
          )}
        </Row>
        {custom && !a.joined && (
          <form
            className="other-agent"
            onSubmit={(e) => {
              e.preventDefault()
              void act('agent:' + a.name, { op: 'other', command: other ?? a.command }, 'Saved. Add it to runs once Medusa finds it on this PC.')
            }}
          >
            <input aria-label="Command that starts the agent" placeholder="my-agent acp" value={other ?? a.command} onChange={(e) => setOther(e.target.value)} />
            <button className="border" disabled={!!busy}>
              Save
            </button>
          </form>
        )}
        {said('agent:' + a.name)}
      </React.Fragment>
    )
  }
  return (
    <>
      <Title page="Connections" />
      <section className="panel card section">
        <div className="remote-head">
          <div>
            <label htmlFor="connect-on">Let other apps use Medusa</label>
            <p id="connect-about">
              Follow and start runs from your editor or another agent. Only apps on this PC can connect. Medusa asks you
              here before each run they start, and only you can approve plans and merge.
            </p>
          </div>
          <span className="remote-switch">
            <input
              id="connect-on"
              type="checkbox"
              role="switch"
              checked={on}
              disabled={!!busy}
              aria-describedby="connect-about"
              onChange={(e) => void act('on', { op: 'on', on: e.target.checked })}
            />
            <span />
          </span>
        </div>
        {said('on')}
        {on && info && <Split list={info.apps} near={(a) => a.found || a.setup !== 'no' || a.name === 'Another app'} more="Other apps Medusa can connect" row={app} />}
      </section>
      <section className="panel card section">
        <h2>More agents for your runs</h2>
        <p>
          They work in a copy of your project. Medusa refuses them commands and the internet unless the project is on Full
          access. They use your own accounts, and don't tell Medusa how much usage is left.
        </p>
        {said('')}
        {info && <Split list={info.agents} near={(a) => a.found || a.joined} more="Other agents Medusa can run" row={agent} />}
      </section>
    </>
  )
}
