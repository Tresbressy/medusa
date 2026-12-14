import React, { useEffect, useRef, useState } from 'react'
import { Smartphone, Copy, RefreshCw, Eye, EyeOff, Check } from 'lucide-react'
import { toCanvas } from 'qrcode'
import { gsap } from 'gsap'
import { useMotion } from './motion'
import './remote.css'

type Info = { on: boolean; token: string; addresses: string[]; port: number }
type Pair = { id: number; code: string; expires: number; status?: 'paired' | 'locked' }

// A result for an older code (regenerated meanwhile) must not flip the QR panel.
export const pairEvent = (shown: Pair | undefined, e: { id: number; status: Pair['status'] }) =>
  shown && e.id === shown.id ? { ...shown, status: e.status } : shown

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
    return window.medusa.listen('remote-pair', (e) => setPair((p) => pairEvent(p, e))) || undefined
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
  const url = pair && target ? 'http://' + target + '/pair?code=' + pair.code : ''
  useEffect(() => {
    if (canvas.current && url)
      toCanvas(canvas.current, url, {
        width: 168,
        margin: 4,
        errorCorrectionLevel: 'M',
        color: { dark: '#141413ff', light: '#ffffffff' },
      }).catch((e) => setError(e.message))
  }, [url, pair?.status])
  // A glowing pill opens into the QR frame for each new code.
  useMotion(
    frame,
    (el) => {
      gsap
        .timeline()
        .fromTo(el.querySelector('.qr-pill'), { opacity: 0, scale: 0.85 }, { opacity: 1, scale: 1, duration: 0.14 })
        .to(el.querySelector('.qr-pill'), { scaleX: 1.6, scaleY: 6.4, opacity: 0, duration: 0.3, ease: 'power3.inOut' })
        .fromTo(
          el.querySelector('.qr-frame'),
          { opacity: 0, scaleX: 0.62, scaleY: 0.16 },
          { opacity: 1, scaleX: 1, scaleY: 1, duration: 0.3, ease: 'power3.inOut', clearProps: 'opacity,transform' },
          '<',
        )
    },
    [pair?.id],
  )
  // Success flips in like a card turning over.
  useMotion(
    done,
    (el) =>
      void gsap.fromTo(
        el,
        { opacity: 0, rotationY: -90 },
        { opacity: 1, rotationY: 0, duration: 0.4, ease: 'back.out(1.4)', transformPerspective: 600, clearProps: 'all' },
      ),
    [pair?.status],
  )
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
  const copy = (text: string) => navigator.clipboard.writeText(text).catch(() => {})
  if (!info) return error ? <p className="remote-error">{error}</p> : null
  const pairing = (info.addresses[0] || '') + ' ' + info.token
  return (
    <section className="remote">
      <div className="remote-head">
        <Smartphone size={18} />
        <div>
          <h3>Phone remote</h3>
          <p>Watch runs, start tasks, pause, stop and merge from the Medusa Android app on the same Wi-Fi.</p>
        </div>
        <label className="remote-switch">
          <input
            type="checkbox"
            role="switch"
            checked={info.on}
            disabled={busy}
            onChange={(e) => change(e.target.checked)}
            aria-label="Phone remote"
          />
          <span />
        </label>
      </div>
      {info.on && (
        <div className="remote-body">
          {pair && (
            <div className="pairing">
              <div className="qr" ref={frame} data-dim={expired || pair.status === 'locked' || undefined}>
                <span className="qr-pill" aria-hidden />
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
                    <b>Scan with your phone camera</b>
                    <small>Or enter this code in the Medusa app</small>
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
                      <code className="pair-host">{target || 'No network found'}</code>
                    )}
                  </>
                )}
                <small>
                  {pair.status === 'paired'
                    ? 'It stays paired until you make a new token. Each code works once.'
                    : pair.status === 'locked'
                      ? 'Too many wrong codes. Make a new one.'
                      : expired
                        ? 'Code expired. Make a new one.'
                        : 'Expires in ' + countdown(pair.expires - now)}
                </small>
                <button className="border" onClick={issue}>
                  <RefreshCw size={16} />
                  {pair.status === 'paired' ? 'Pair another phone' : 'New code'}
                </button>
              </div>
            </div>
          )}
          <details className="remote-advanced">
            <summary>Manual token</summary>
            <div className="remote-row">
              <span>Address</span>
              <code>{info.addresses.join('  ·  ') || 'No network found'}</code>
            </div>
            <div className="remote-row">
              <span>Token</span>
              <code>{show ? info.token : '•'.repeat(16)}</code>
              <button aria-label={show ? 'Hide token' : 'Show token'} onClick={() => setShow(!show)}>
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
              <button aria-label="Copy address and token" onClick={() => copy(pairing)}>
                <Copy size={16} />
              </button>
              <button aria-label="New token" disabled={busy} onClick={() => change(true, true)}>
                <RefreshCw size={16} />
              </button>
            </div>
          </details>
          <p className="remote-note">
            Plain HTTP: use it only on a network you trust. A new token disconnects paired phones.
          </p>
        </div>
      )}
      {error && <p className="remote-error">{error}</p>}
    </section>
  )
}
