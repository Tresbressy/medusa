import React, { useEffect, useRef, useState } from 'react'
import { Copy, RefreshCw, Eye, EyeOff, Check } from 'lucide-react'
import { toCanvas } from 'qrcode'
import { useAfter, useMotion, enter } from './motion'
import './remote.css'

type Phone = { id: string; created: number; expires: number; used?: number }
type Info = { on: boolean; token: string; pin: string; addresses: string[]; port: number; publicNets?: string[]; devices?: Phone[] }
type Pair = { id: number; code: string; expires: number; status?: 'paired' | 'locked' }

// A result for an older code (regenerated meanwhile) must not flip the QR panel.
export const pairEvent = (shown: Pair | undefined, e: { id: number; status: Pair['status'] }) =>
  shown && e.id === shown.id ? { ...shown, status: e.status } : shown

// What the QR code says: the address, then the code and the certificate's fingerprint after the #, which a browser
// keeps to itself.
export const pairLink = (host: string, code: string, pin: string) => `http://${host}/pair#code=${code}&pin=${pin}`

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
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pair, setPair] = useState<Pair>()
  const [host, setHost] = useState('')
  const [now, setNow] = useState(Date.now())
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const done = useRef<HTMLDivElement>(null)
  useEffect(() => {
    window.medusa.send('remote').then(setInfo, (e) => setError(e.message))
    return (
      window.medusa.listen('remote-pair', (e) => {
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
  // Turning the remote on, or a new token, starts a fresh code; the old one died with the old server.
  useEffect(() => {
    setPair(undefined)
    if (info?.on) void issue()
  }, [info?.on, info?.token])
  const expired = !!pair && !pair.status && now >= pair.expires
  const live = !!pair && !pair.status && !expired
  useEffect(() => {
    if (!live) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [live, pair?.id])
  const target = info?.addresses.includes(host) ? host : info?.addresses[0] || ''
  const url = pair && target ? pairLink(target, pair.code, info!.pin) : ''
  useEffect(() => {
    if (canvas.current && url)
      toCanvas(canvas.current, url, {
        width: 192,
        margin: 4,
        errorCorrectionLevel: 'L', // the longer link stays easy to scan off a bright screen
        color: { dark: '#080e0bff', light: '#ffffffff' },
      }).catch((e) => setError(e.message))
  }, [url, pair?.status])
  // Each new code, and the paired tick, fades in once; nothing loops.
  useMotion(frame, (el) => void enter(el, { y: 0, scale: 0.98 }), [pair?.id])
  useMotion(done, (el) => void enter(el, { y: 0, scale: 0.96 }), [pair?.status])
  const change = async (on: boolean, reset = false) => {
    setBusy(true)
    setError('')
    try {
      setInfo(await window.medusa.send('remote', { on, reset }))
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
  const pairing = (info.addresses[0] || '') + ' ' + info.token
  const none = info.publicNets?.length ? 'No private network found' : 'No network found'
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
            disabled={busy}
            aria-describedby="remote-about"
            onChange={(e) => change(e.target.checked)}
          />
          <span />
        </span>
      </div>
      {!!info.publicNets?.length && (
        <p className="remote-error" role="note">
          Windows marks {info.publicNets.join(' and ')} as a public network, so your phone can't connect there. If you
          trust it, set it to Private in Settings, Network and internet.
        </p>
      )}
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
                    <b>Scan with the Medusa app</b>
                    <small>Or type this code there</small>
                    <code className="pair-code" aria-label={'Pairing code ' + pair.code.split('').join(' ')}>
                      {pair.code}
                    </code>
                    {info.addresses.length > 1 ? (
                      <select aria-label="Network address" value={target} onChange={(e) => setHost(e.target.value)}>
                        {info.addresses.map((a) => (
                          <option key={a}>{a}</option>
                        ))}
                      </select>
                    ) : (
                      <code className="pair-host">{target || none}</code>
                    )}
                  </>
                )}
                <small>
                  {pair.status === 'paired'
                    ? 'It stays paired until you make a new token. Each code works once.'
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
          <details className="remote-advanced">
            <summary>Manual token</summary>
            <div className="remote-row">
              <span>Address</span>
              <code>{info.addresses.join('  ·  ') || none}</code>
            </div>
            <div className="remote-row">
              <span>Token</span>
              <code>{show ? info.token : '•'.repeat(16)}</code>
              <button
                aria-label={show ? 'Hide token' : 'Show token'}
                title={show ? 'Hide token' : 'Show token'}
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
              <button
                aria-label={copied ? 'Copied' : 'Copy address and token'}
                title={copied ? 'Copied' : 'Copy address and token'}
                onClick={() => copy(pairing)}
              >
                {copied ? <Check size={16} /> : <Copy size={16} />}
              </button>
              <button
                aria-label="Make a new token and disconnect paired phones"
                title="Make a new token and disconnect paired phones"
                disabled={busy}
                onClick={() => change(true, true)}
              >
                <RefreshCw size={16} />
              </button>
            </div>
          </details>
          <p className="remote-note">
            Encrypted: your phone checks that it is talking to this PC and no other. Each paired phone works for 30 days.
            A new token signs out every phone.
          </p>
        </div>
      )}
      {error && <p className="remote-error">{error}</p>}
    </section>
  )
}
