import React, { useEffect, useState } from 'react'
import { Smartphone, Copy, RefreshCw, Eye, EyeOff } from 'lucide-react'
import './remote.css'

type Info = { on: boolean; token: string; addresses: string[]; port: number }

// Settings section that pairs the Android remote (mobile/) over the local network.
export function RemoteSettings() {
  const [info, setInfo] = useState<Info>()
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    window.medusa.send('remote').then(setInfo, (e) => setError(e.message))
  }, [])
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
          <p className="remote-note">
            Plain HTTP: use it only on a network you trust. A new token disconnects paired phones.
          </p>
        </div>
      )}
      {error && <p className="remote-error">{error}</p>}
    </section>
  )
}
