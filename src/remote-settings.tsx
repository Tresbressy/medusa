import React, { useEffect, useRef, useState } from 'react'
import { Copy, RefreshCw, Check } from 'lucide-react'
import { toCanvas } from 'qrcode'
import { useAfter, useMotion, enter } from './motion'
import './remote.css'

type Phone = { id: string; created: number; expires: number; used?: number }
type Info = { on: boolean; networks: import('./phone-network').Network[]; notice: string; port: number; devices: Phone[] }
type Pair = { id: number; code: string; expires: number; status?: 'paired' | 'locked' }

// A result for an older code (regenerated meanwhile) must not flip the QR panel.
export const pairEvent = (shown: Pair | undefined, e: { id: number; status: Pair['status'] }) =>
  shown && e.id === shown.id ? { ...shown, status: e.status } : shown

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
// One paired phone as people read it: when it paired, when it was last used, and the day it stops working.
export const phoneLine = (p: Phone) =>
  'Paired ' + day(p.created) + (p.used ? ', last used ' + day(p.used) : ', not used yet') + '. Works until ' + day(p.expires) + '.'

const countdown = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

// Settings section that pairs the Android remote (mobile/) over the local network.
export function RemoteSettings() {
  const [info, setInfo] = useState<Info>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pair, setPair] = useState<Pair & { invitation?: string }>()
  const [host, setHost] = useState('')
  const [now, setNow] = useState(Date.now())
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const done = useRef<HTMLDivElement>(null)
  useEffect(() => {
    window.medusa.send('remote').then(setInfo, (e) => setError(e.message))
    return (
      window.medusa.listen('remote-pair', (e) => {
        if (e.disconnected) {
          setPair(undefined)
          window.medusa.send('remote').then(setInfo, () => { setInfo(undefined); setError('Network unavailable. Reopen Settings.') })
          return
        }
        setPair((p) => pairEvent(p, e))
        // A new pairing adds a phone to the list below.
        if (e.status === 'paired') window.medusa.send('remote').then(setInfo, () => {})
      }) || undefined
    )
  }, [])
  const issue = async () => {
    try {
      setPair(await window.medusa.send('remotePair'))
      setNow(Date.now())
    } catch (e: any) {
      setError(e.message)
    }
  }
  // Each approved session gets a fresh invitation.
  useEffect(() => {
    setPair(undefined)
    if (info?.on) void issue()
  }, [info?.on])
  const expired = !!pair && !pair.status && now >= pair.expires
  const live = !!pair && !pair.status && !expired
  useEffect(() => {
    if (!live) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [live, pair?.id])
  const network = info?.networks.find(n => n.id === host) ?? info?.networks[0]
  const url = pair?.invitation || ''
  useEffect(() => {
    if (canvas.current && url)
      toCanvas(canvas.current, url, {
        width: 420,
        margin: 4,
        errorCorrectionLevel: 'M',
        color: { dark: '#080e0bff', light: '#ffffffff' },
      }).catch((e) => setError(e.message))
  }, [url, pair?.status])
  // Each new code, and the paired tick, fades in once; nothing loops.
  useMotion(frame, (el) => void enter(el, { y: 0, scale: 0.98 }), [pair?.id])
  useMotion(done, (el) => void enter(el, { y: 0, scale: 0.96 }), [pair?.status])
  const change = async (on: boolean) => {
    setBusy(true)
    setError('')
    try {
      setInfo(await window.medusa.send('remote', { on, network: network?.id }))
    } catch (e: any) {
      setError(e.message)
    }
    setBusy(false)
  }
  const revoke = async (id: string) => {
    setBusy(true)
    setError('')
    try {
      setInfo(await window.medusa.send('remote', { revoke: id }))
    } catch (e: any) {
      setError(e.message)
    }
    setBusy(false)
  }
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const id = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(id)
  }, [copied])
  const copy = (text: string) =>
    navigator.clipboard
      .writeText(text)
      .then(() => setCopied(true))
      .catch(() => {})
  // Starting the server can take a moment; past 300 ms the sheet says so instead of staying blank.
  const starting = useAfter(!info && !error)
  const coding = useAfter(!!info?.on && !pair && !error)
  if (!info)
    return error ? (
      <p className="remote-error">{error}</p>
    ) : starting ? (
      <p className="remote-wait" role="status">
        Starting the phone remote
      </p>
    ) : null
  return (
    <section className="remote">
      <div className="remote-head">
        <div>
          <label htmlFor="remote-on">Allow your phone to connect</label>
          <p id="remote-about">
            Watch runs, start tasks, pause, stop and merge from the Medusa Android app on the same Wi-Fi.
          </p>
        </div>
        <span className="remote-switch">
          <input
            id="remote-on"
            type="checkbox"
            role="switch"
            checked={info.on}
            disabled={busy || !network}
            aria-describedby="remote-about"
            onChange={(e) => change(e.target.checked)}
          />
          <span />
        </span>
      </div>
      <div className="pair-info">
        {info.notice && <p className="remote-error" role="status">{info.notice}</p>}
        <label htmlFor="remote-network">Trusted home or office network</label>
        <select id="remote-network" value={network?.id || ''} disabled={busy || info.on}
          onChange={e => setHost(e.target.value)}>
          {info.networks.map(n => <option key={n.id} value={n.id}>{n.name} · {n.profile} · {n.address}</option>)}
        </select>
        {!network && <p>No verified network. Connect to trusted Wi-Fi and reopen Settings.</p>}
        <small>Windows can stay on Public. Approval ends when the network changes, the PC sleeps or Medusa exits.</small>
      </div>
      {info.on && (
        <div className="remote-body">
          {!pair && coding && (
            <div className="pairing" role="status">
              <div className="qr">
                <div className="qr-frame qr-wait" />
              </div>
              <div className="pair-info">
                <b>Making a pairing code</b>
              </div>
            </div>
          )}
          {pair && (
            <div className="pairing">
              <div className="qr" ref={frame} data-dim={expired || pair.status === 'locked' || undefined}>
                <div className="qr-frame">
                  {pair.status === 'paired' ? (
                    <div className="qr-done" ref={done} role="status">
                      <Check />
                      Paired
                    </div>
                  ) : (
                    <canvas ref={canvas} role="img" aria-label="QR code that opens Medusa pairing on your phone" />
                  )}
                </div>
              </div>
              <div className="pair-info">
                {pair.status === 'paired' ? (
                  <b>Your phone is connected</b>
                ) : (
                  <>
                    <b>Scan in Medusa on Android</b>
                    <small>Use this code with a pasted invitation</small>
                    <code className="pair-code" aria-label={'Pairing code ' + pair.code.split('').join(' ')}>
                      {pair.code}
                    </code>
                    <code className="pair-host">{network?.address}:{info.port}</code>
                    {live && <button onClick={() => copy(url)}><Copy size={15}/>{copied ? 'Copied' : 'Copy secure invitation'}</button>}
                  </>
                )}
                <small>
                  {pair.status === 'paired'
                    ? 'Each invitation works once. Sign out a lost phone below.'
                    : pair.status === 'locked'
                      ? 'Too many wrong codes. Make a new code to try again.'
                      : expired
                        ? 'This code has expired. Make a new code.'
                        : 'Expires in ' + countdown(pair.expires - now)}
                </small>
                <button className="border" onClick={issue}>
                  <RefreshCw size={16} />
                  {pair.status === 'paired' ? 'Pair another phone' : 'Make a new code'}
                </button>
              </div>
            </div>
          )}
          {!!info.devices?.length && (
            <div className="remote-phones">
              <b>Paired phones</b>
              {info.devices.map((p, i) => (
                <div className="remote-row" key={p.id}>
                  <span>Phone {i + 1}</span>
                  <small>{phoneLine(p)}</small>
                  <button className="remote-revoke" disabled={busy} onClick={() => revoke(p.id)} aria-label={'Sign out phone ' + (i + 1)}>
                    Sign out
                  </button>
                </div>
              ))}
            </div>
          )}
          <p className="remote-note">
            Encrypted connection. Only share an invitation privately with your phone. Pairing lasts up to 30 days.
            If your network blocks nearby devices, use another trusted network.
          </p>
        </div>
      )}
      {error && <p className="remote-error">{error}</p>}
    </section>
  )
}
