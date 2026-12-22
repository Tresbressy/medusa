// The sheet that shares a picture: a live preview, what to leave in or out, and where it goes. Whatever could give
// something away starts switched off. The picture is drawn here from the same code the main process saves it with.
import React, { useMemo, useState } from 'react'
import { Copy, Download } from 'lucide-react'
import { Modal } from './dialogs'
import type { ShareTo } from './card'
import { raceCard, type Race } from './race'
import { recap } from './recap'
import type { Send } from './navigation'
import type { Run } from './types'
import mark from './medusa.svg'

type Option = { key: string; label: string; hint?: string; on?: boolean }
type Props = {
  title: string
  options: Option[]
  draw: (show: Record<string, boolean>) => string
  share: (show: Record<string, boolean>, to: ShareTo) => Promise<boolean>
  close: () => void
}
function ShareSheet({ title, options, draw, share, close }: Props) {
  const [show, setShow] = useState(() => Object.fromEntries(options.map((o) => [o.key, !!o.on])))
  const [busy, setBusy] = useState<ShareTo>()
  const [said, say] = useState('')
  const svg = useMemo(() => draw(show), [show])
  const go = async (to: ShareTo) => {
    setBusy(to)
    say('')
    if (await share(show, to)) say(to === 'copy' ? 'Copied.' : to === 'save' ? '' : 'The picture is copied. Paste it into the post.')
    setBusy(undefined)
  }
  const button = (to: ShareTo, label: string, icon?: React.ReactNode, className = 'border') => (
    <button className={className} disabled={!!busy} aria-busy={busy === to} onClick={() => go(to)}>
      {icon} {label}
    </button>
  )
  return (
    <Modal title={title} close={close}>
      <div className="share">
        {/* Our own SVG (card.ts), with every word in it escaped. */}
        <div className="share-card" role="img" aria-label="Preview of the picture" dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="share-side">
          {options.map((o) => (
            <label key={o.key} className="row">
              <input type="checkbox" checked={show[o.key]} onChange={(e) => setShow({ ...show, [o.key]: e.target.checked })} />
              <span>
                {o.label}
                {o.hint && <small>{o.hint}</small>}
              </span>
            </label>
          ))}
          <p>Repository, branch, file and account names are never in the picture.</p>
          <div className="share-to">
            {button('x', 'Post on X', undefined, 'primary')}
            {button('bluesky', 'Post on Bluesky')}
            {button('copy', 'Copy picture', <Copy />)}
            {button('save', 'Save picture', <Download />)}
          </div>
          <small role="status">{said || 'Posting opens your browser with a draft. Nothing is posted until you post it.'}</small>
        </div>
      </div>
    </Modal>
  )
}

export function ShareRun({ run, send, close }: { run: Run; send: Send; close: () => void }) {
  return (
    <ShareSheet
      title="Share this run"
      options={[
        { key: 'goal', label: 'Show the goal', hint: 'In your own words, so check it first.' },
        { key: 'cost', label: 'Show tokens and cost', on: true },
      ]}
      draw={(show) => recap(run, show, mark)}
      share={(show, to) => send('recap', { run: run.id, show, to })}
      close={close}
    />
  )
}
export function ShareRace({ race, send, close }: { race: Race; send: Send; close: () => void }) {
  return (
    <ShareSheet
      title="Share this race"
      options={[
        { key: 'goal', label: 'Show the goal', hint: 'In your own words, so check it first.' },
        ...(race.reason ? [{ key: 'reason', label: "Show the judge's reason", hint: 'It may name files or code.' }] : []),
      ]}
      draw={(show) => raceCard(race, show, mark)}
      share={(show, to) => send('raceCard', { show, to })}
      close={close}
    />
  )
}
