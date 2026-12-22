import React, { useEffect, useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import type { OpenInfo } from './open-models'
import type { State } from './types'
import './remote.css'
import './shared-models.css'

type Reply = OpenInfo & { invite?: string }
type Act = (op: string, data?: object) => Promise<Reply | undefined>

export const money = (n: number) => '$' + (Number.isInteger(n) ? n : n.toFixed(2))
export const size = (bytes: number) => (bytes ? (bytes / 1e9).toFixed(1) + ' GB' : '')
export const guestLine = (g: { used: number; cap: number }) => `${g.used} of ${g.cap} requests today`
export function memberLine(m: NonNullable<OpenInfo['pool']>['members'][number]) {
  if (m.missing) return 'Key deleted on OpenRouter'
  if (m.limit === undefined) return 'No key yet'
  if (!m.limit) return 'Usage not known right now'
  return `${money(m.used ?? 0)} of ${money(m.limit)} this month` + (m.gone ? ', no longer in the team' : '')
}
// Why friends can't connect yet, as the one thing to do next.
export function sharingHint(s: OpenInfo['share']) {
  if (!s.ollama) return 'Start Ollama on this PC first. It runs the models you share.'
  if (!s.models.length) return 'Download a model in Ollama first.'
  if (!s.tailscale) return 'Start Tailscale on this PC first. Friends connect through it.'
  return s.error
}

// Everything about models shared between PCs, under the accounts: the one this PC borrows, this PC's own graphics card
// for friends, and the team's OpenRouter keys.
export function SharedModels({ state }: { state: State }) {
  const [info, setInfo] = useState<Reply>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [invite, setInvite] = useState<{ text: string; to: string }>()
  const act: Act = async (op, data) => {
    setBusy(true)
    setError('')
    try {
      const next: Reply = await window.medusa.send('models', { ...data, op })
      setInfo(next)
      return next
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void act('get')
  }, [state.root])
  if (!info) return error ? <p className="remote-error" role="alert">{error}</p> : null
  const model = state.profiles.find((p) => p.provider === 'Open model')?.model
  const props = { info, act, busy, give: (text: string | undefined, to: string) => text && setInvite({ text, to }) }
  return (
    <div className="shared-models">
      <h2>Shared models</h2>
      {error && <p className="remote-error" role="alert">{error}</p>}
      {invite && <Invite {...invite} done={() => setInvite(undefined)} />}
      <Borrow {...props} model={model} />
      <ShareGpu {...props} />
      {info.pool && <KeyPool {...props} />}
    </div>
  )
}
type Props = { info: Reply; act: Act; busy: boolean; give: (text: string | undefined, to: string) => unknown }

function Invite({ text, to, done }: { text: string; to: string; done: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <section className="remote shared-invite" role="status">
      <b>Invite for {to}</b>
      <p className="remote-note">
        It is shown once. Send it to them privately, and they paste it in Medusa under Accounts, Shared models.
      </p>
      <code>{text}</code>
      <div className="row">
        <button className="primary" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => {})}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {copied ? 'Copied' : 'Copy invite'}
        </button>
        <button className="border" onClick={done}>
          Done
        </button>
      </div>
    </section>
  )
}

function Borrow({ info, act, busy, model }: Props & { model?: string }) {
  const [text, setText] = useState('')
  const b = info.borrowed
  return (
    <section className="remote">
      <b>{b ? (b.kind === 'gpu' ? 'Using a friend’s PC' : 'Using your team’s key') : 'Use a model shared with you'}</b>
      <p className="remote-note">
        {b
          ? b.kind === 'gpu'
            ? 'The code your agents read goes to that PC through Tailscale.'
            : 'The code your agents read goes to OpenRouter and the model’s host. Your team’s owner pays.'
          : 'Paste an invite from a friend or your team’s owner. It runs through the Codex CLI, with no OpenAI account.'}
      </p>
      {b ? (
        <div className="row">
          <select aria-label="Shared model" value={model || b.models[0]} disabled={busy} onChange={(e) => act('pick', { model: e.target.value })}>
            {[...new Set([...(model ? [model] : []), ...b.models])].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <button className="border" disabled={busy} onClick={() => act('disconnect')}>
            Disconnect
          </button>
        </div>
      ) : (
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act('connect', { text })) setText('')
          }}
        >
          <input aria-label="Invite" placeholder="Paste an invite" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={busy || !text.trim()}>
            Connect
          </button>
        </form>
      )}
    </section>
  )
}

function ShareGpu({ info, act, busy, give }: Props) {
  const [name, setName] = useState('')
  const [cap, setCap] = useState('500')
  const s = info.share
  const hint = sharingHint(s)
  return (
    <section className="remote">
      <div className="remote-head">
        <div>
          <label htmlFor="gpu-on">Share my GPU</label>
          <p id="gpu-about">
            Friends run open models from your Ollama, one request at a time. Only they can connect, and only through
            Tailscale.
          </p>
        </div>
        <span className="remote-switch">
          <input
            id="gpu-on"
            type="checkbox"
            role="switch"
            checked={s.on}
            disabled={busy || (!s.on && !!hint)}
            aria-describedby="gpu-about"
            onChange={(e) => act('share', { on: e.target.checked })}
          />
          <span />
        </span>
      </div>
      {hint && (
        <p className="remote-note" role="note">
          {hint}{' '}
          <button className="link" disabled={busy} onClick={() => act('get')}>
            Check again
          </button>
        </p>
      )}
      {s.on && (
        <div className="remote-body">
          <fieldset className="shared-list">
            <legend>Models friends can use</legend>
            {s.models.map((m) => (
              <label key={m.name}>
                <input type="checkbox" checked={m.shared} disabled={busy} onChange={(e) => act('shareModel', { model: m.name, on: e.target.checked })} />
                <span>{m.name}</span>
                <small>{size(m.size)}</small>
              </label>
            ))}
          </fieldset>
          <p className="remote-note">Coding agents need a context length of at least 64k tokens. Set it in Ollama’s settings.</p>
          {s.guests.length > 0 && (
            <ul className="shared-people">
              {s.guests.map((g) => (
                <li key={g.id}>
                  <span>{g.name}</span>
                  <small>{guestLine(g)}</small>
                  <button className="border" disabled={busy} aria-label={'Remove ' + g.name} onClick={() => act('unshare', { id: g.id })}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault()
              const r = await act('invite', { name, cap: Number(cap) })
              if (r) (give(r.invite, name.trim()), setName(''))
            }}
          >
            <input aria-label="Friend’s name" placeholder="Friend’s name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
            <label className="shared-cap">
              <input aria-label="Requests a day" type="number" min={1} max={100000} value={cap} onChange={(e) => setCap(e.target.value)} />
              a day
            </label>
            <button className="primary" disabled={busy || !name.trim() || !s.address}>
              Invite
            </button>
          </form>
        </div>
      )}
    </section>
  )
}

function KeyPool({ info, act, busy, give }: Props) {
  const [key, setKey] = useState('')
  const [models, setModels] = useState('')
  const [cap, setCap] = useState('10')
  const pool = info.pool!
  if (!pool.owner)
    return (
      <section className="remote">
        <b>Team key pool</b>
        <p className="remote-note">Your team’s owner can send you a key with a monthly limit. Paste it above.</p>
      </section>
    )
  return (
    <section className="remote">
      <b>Team key pool</b>
      <p className="remote-note">
        One OpenRouter account pays for the team. Each member gets a key with a monthly limit that OpenRouter enforces.
      </p>
      {pool.error && <p className="remote-error" role="alert">{pool.error}</p>}
      {!pool.ready ? (
        <form
          className="remote-body"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act('poolKey', { key })) setKey('')
          }}
        >
          <div className="row">
            <input type="password" autoComplete="off" aria-label="OpenRouter management key" placeholder="OpenRouter management key" value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="primary" disabled={busy || !key.trim()}>
              Save
            </button>
          </div>
          <button type="button" className="link" onClick={() => void window.medusa.send('dashboard', 'Open model')}>
            Make a management key on OpenRouter <ExternalLink />
          </button>
        </form>
      ) : (
        <div className="remote-body">
          <div className="row">
            <input aria-label="Models for new keys" placeholder="Model, such as qwen/qwen3-coder" value={models} spellCheck={false} onChange={(e) => setModels(e.target.value)} />
            <label className="shared-cap">
              $
              <input aria-label="Dollars a month" type="number" min={1} max={10000} value={cap} onChange={(e) => setCap(e.target.value)} />
              a month
            </label>
          </div>
          <ul className="shared-people">
            {pool.members.map((m) => {
              const has = m.limit !== undefined || m.missing
              return (
                <li key={m.key}>
                  <span>{m.name}</span>
                  <small>{memberLine(m)}</small>
                  {!m.gone && (
                    <button
                      className="border"
                      disabled={busy || !models.trim()}
                      title={models.trim() ? undefined : 'Name a model first'}
                      onClick={async () => give((await act('poolGive', { member: m.key, cap: Number(cap), models }))?.invite, m.name)}
                    >
                      {has ? 'New key' : 'Give a key'}
                    </button>
                  )}
                  {has && !m.missing && !m.gone && (
                    <button className="border" disabled={busy} onClick={() => act('poolCap', { member: m.key, cap: Number(cap) })}>
                      Limit to {money(Number(cap) || 0)}
                    </button>
                  )}
                  {has && (
                    <button className="border" disabled={busy} aria-label={'Take away the key of ' + m.name} onClick={() => act('poolTake', { member: m.key })}>
                      Take away
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          <p className="remote-note">Only that member can open their invite. The keys belong to your OpenRouter account.</p>
          <button className="link" disabled={busy} onClick={() => act('poolForget')}>
            Forget the management key
          </button>
        </div>
      )}
    </section>
  )
}
