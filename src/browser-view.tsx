// The Browser page: the page every agent shares (browser-hub.ts), who moved it, and what sharing it saved.
import './remote.css'
import './browser.css'
import { useEffect, useState } from 'react'
import { Globe, Eye, MousePointerClick, Search, ArrowLeft, BookOpen } from 'lucide-react'
import { Title } from './pages'
import type { State } from './types'

const icons: Record<string, typeof Globe> = { open: Globe, read: BookOpen, find: Search, click: MousePointerClick, back: ArrowLeft }
export const ago = (at: number) => {
  const s = Math.round((Date.now() - at) / 1000)
  return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'
}
export const compact = (n: number) => (n >= 10000 ? Math.round(n / 1000) + 'k' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n))

export function SharedBrowser({ state, send }: { state: State; send: (op: string, data?: unknown) => Promise<unknown> }) {
  const b = state.browser
  const [shot, setShot] = useState('')
  // A new picture each time the shared page changes.
  useEffect(() => {
    if (!b?.url) return setShot('')
    let live = true
    void window.medusa
      .send('browser', { op: 'shot' })
      .then((v) => live && setShot(typeof v === 'string' && v ? 'data:image/jpeg;base64,' + v : ''))
      .catch(() => {})
    return () => void (live = false)
  }, [b?.version, b?.url])
  if (!b) return null
  return (
    <>
      <Title page="Browser" />
      <section className="panel card section shared-browser">
        <div className="remote-head">
          <div>
            <label htmlFor="browser-on">Share one browser with the agents</label>
            <p id="browser-about">
              Claude Code and Codex open web pages here instead of each fetching their own. They all see the same page,
              and a page an agent already read comes back as one line, which saves tokens.
            </p>
          </div>
          <span className="remote-switch">
            <input
              id="browser-on"
              type="checkbox"
              role="switch"
              checked={b.on}
              aria-describedby="browser-about"
              onChange={(e) => void send('browser', { op: 'on', on: e.target.checked })}
            />
            <span />
          </span>
        </div>
        <div className="browser-now">
          <div className="grow">
            <b>{b.url ? b.title || b.url : 'No page open yet'}</b>
            <small>{b.url ? b.url : 'The first agent that needs a web page opens it here.'}</small>
          </div>
          <button className="border" onClick={() => void send('browser', { op: 'show' })} disabled={b.visible}>
            <Eye />
            {b.visible ? 'Window open' : 'Watch live'}
          </button>
        </div>
        {shot && <img className="browser-shot" src={shot} alt={'The shared page: ' + (b.title || b.url)} />}
        <div className="browser-stats">
          <span>
            <b>{b.reads}</b> pages read
          </span>
          <span>
            <b>~{compact(b.saved)}</b> tokens saved
          </span>
          <span>
            <b>{b.version}</b> page changes
          </span>
        </div>
      </section>
      <section className="panel card section">
        <h2>What the agents did</h2>
        {b.log.length ? (
          b.log.map((e, i) => {
            const Icon = icons[e.action] ?? Globe
            return (
              <div key={e.at + ':' + i} className="line runtime browser-event">
                <Icon aria-hidden />
                <b>{e.agent}</b>
                <span className="grow">{e.detail}</span>
                {e.saved > 0 && <span className="saved">~{compact(e.saved)} saved</span>}
                <small>{ago(e.at)}</small>
              </div>
            )
          })
        ) : (
          <div className="empty">
            <Globe />
            <b>No pages yet</b>
            <small>Pages the agents open on a run show up here.</small>
          </div>
        )}
      </section>
    </>
  )
}
