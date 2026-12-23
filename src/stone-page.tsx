// The Set in stone page: everything the agents may not change, each a slab with its own veins.
import { FileLock2, Stone as StoneIcon, Unlock } from 'lucide-react'
import { Title } from './pages'
import { StoneFace } from './stone-view'
import { detail, heldLine, seedOf } from './stone'
import type { OpenRun, Send } from './navigation'
import type { State } from './types'

const day = (n: number) => new Date(n).toLocaleDateString([], { day: 'numeric', month: 'short' })
export function StonePage({ state, send, open }: { state: State; send: Send; open: OpenRun }) {
  const stones = state.stones ?? []
  return (
    <>
      <Title page="Set in stone">
        <button className="border" onClick={() => void send('stoneFiles')}>
          <FileLock2 />
          Set files in stone
        </button>
      </Title>
      {stones.length ? (
        <ul className="stones">
          {stones.map((s) => {
            const run = state.runs.find((r) => r.id === s.run)
            return (
              <li key={s.id} className="slab" data-worn={s.worn ? '' : undefined}>
                <StoneFace seed={seedOf(s)} />
                <h2>{s.title}</h2>
                <p>{detail(s)}</p>
                <small>
                  {heldLine(s)}
                  {s.last && !s.worn && ` · last from ${s.last.by}, ${day(s.last.at)}`}
                </small>
                <div className="row wrap">
                  {run && (
                    <button className="border" onClick={(e) => open(run.id, e.currentTarget)}>
                      Open its run
                    </button>
                  )}
                  <button className="border" onClick={() => send('unstone', { id: s.id })} aria-label={'Release ' + s.title}>
                    <Unlock /> Release
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="empty">
          <StoneIcon />
          <b>Nothing is set in stone yet</b>
          <small>Press and hold a finished step in a run, or pick files here. After that no agent can change it until you release it.</small>
        </div>
      )}
    </>
  )
}
