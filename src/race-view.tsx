// "Race two agents" on the Intelligence page (racing.ts runs it): pick two, give one goal, watch both, share the card.
import React, { useEffect, useState } from 'react'
import { ArrowUpRight, Flag, GitPullRequest, Share2, Square } from 'lucide-react'
import { elapsed } from './feed'
import { clock, names, result, rows, type Lane, type Race } from './race'
import { agentName } from './checklist'
import type { Send } from './navigation'
import { reasonUnavailable, type State } from './types'

function LaneRow({ lane, name, now }: { lane: Lane; name: string; now: number }) {
  return (
    <div className="race-lane">
      <b>{name}</b>
      <span className="race-time" role="timer">
        {lane.seconds === undefined ? elapsed(now - lane.started) : clock(lane.seconds)}
      </span>
      <small>{lane.error ?? lane.step ?? 'Finished'}</small>
    </div>
  )
}

export function RacePanel({ state, send, share, review }: { state: State; send: Send; share: () => void; review: () => void }) {
  const r = state.race
  const able = state.profiles.filter((p) => !reasonUnavailable(p, state.probes[p.provider], state.settings.reserve))
  const [goal, write] = useState('')
  const [picked, pick] = useState<[string, string]>(['', ''])
  // The two that are ready first, until the person picks.
  const agents = [0, 1].map((i) => (able.some((p) => p.id === picked[i]) ? picked[i] : (able[i]?.id ?? '')))
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!r?.running) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [r?.running])
  const stage = { working: 'Both agents are working', checking: 'Running ' + r?.test + ' on both', judging: 'Comparing the two changes', done: '' }
  const said = r && names(r)
  const take = async (side: 0 | 1) => (await send('raceTake', side)) && review()
  return (
    <section className="panel card section race" aria-label="Race two agents">
      <h2 className="row">
        Race two agents
        {r?.running && (
          <button className="border" onClick={() => send('raceStop')}>
            <Square /> Stop
          </button>
        )}
      </h2>
      <p>
        Two agents get the same goal at the same time, each in its own copy of your last commit. You see time, tokens and
        test results side by side, and a third call compares the changes without knowing whose they are.
      </p>
      {r?.running && said ? (
        <>
          <div className="race-lanes">
            {r.lanes.map((l, i) => (
              <LaneRow key={l.profile} lane={l} name={said[i]} now={Math.max(now, l.started)} />
            ))}
          </div>
          <small role="status">{stage[r.stage]}</small>
        </>
      ) : (
        <>
          {r && said && (
            <div className="race-result">
              <h3 role="status">{result(r)}</h3>
              <table>
                <thead>
                  <tr>
                    <td />
                    {said.map((n) => (
                      <th key={n} scope="col">
                        {n}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows(r).map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      {row.values.map((v, i) => (
                        <td key={i} data-best={row.best === i || undefined}>
                          {v}
                          {row.best === i && <span className="sr-only"> (better)</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {[r.reason, r.note, r.error, ...r.lanes.map((l, i) => l.error && l.error !== r.error && said[i] + ': ' + l.error)].map((line) => line && <p key={line}>{line}</p>)}
              <div className="row wrap">
                {r.lanes.some((l) => l.status === 'done') && (
                  <button className="primary" onClick={share}>
                    <Share2 /> Share the race card
                  </button>
                )}
                {r.lanes.map(
                  (l, i) =>
                    l.commit && (
                      <React.Fragment key={l.profile}>
                        {l.check !== 'failed' && (
                          <button className="border" onClick={() => take(i as 0 | 1)}>
                            <GitPullRequest /> Review {said[i]}'s change
                          </button>
                        )}
                        <button className="link" onClick={() => send('raceOpen', i)}>
                          Open {said[i]}'s copy <ArrowUpRight />
                        </button>
                      </React.Fragment>
                    ),
                )}
              </div>
            </div>
          )}
          <textarea
            aria-label="Goal for both agents"
            rows={3}
            maxLength={8000}
            placeholder="One goal for both agents"
            value={goal}
            onChange={(e) => write(e.target.value)}
          />
          <div className="race-pick">
            {[0, 1].map((i) => (
              <select
                key={i}
                aria-label={i ? 'Second agent' : 'First agent'}
                value={agents[i]}
                onChange={(e) => pick(i ? [agents[0], e.target.value] : [e.target.value, agents[1]])}
              >
                {!agents[i] && <option value="">No agent ready</option>}
                {able.map((p) => (
                  <option key={p.id} value={p.id}>
                    {agentName(p)}
                  </option>
                ))}
              </select>
            ))}
            <button
              className="primary"
              disabled={!goal.trim() || !state.root || !agents[1] || agents[0] === agents[1]}
              onClick={() => send('race', { goal, agents })}
            >
              <Flag /> Start race
            </button>
          </div>
          <small>
            {able.length < 2
              ? 'A race needs two agents that are ready. Connect another on the Accounts page.'
              : 'It uses about twice the usage of doing the goal once, and asks before it starts.'}
          </small>
        </>
      )}
    </section>
  )
}
