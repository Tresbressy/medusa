import { useEffect, useState } from 'react'
import { Check, Copy, RefreshCw, ShieldCheck, ArrowUpRight, Users, TriangleAlert } from 'lucide-react'
import { type Team, type Member } from './team'
import { teamBusy } from './labels'
import { useAfter } from './motion'
type Info = { team?: Team; key: string; openai: boolean; anthropic: boolean }
// Members can't edit shared settings, so their copy follows each sync; the owner keeps unsaved edits.
export const reloadsSettings = (op: string, next: Info) =>
  ['get', 'join', 'create', 'policy'].includes(op) || (op === 'sync' && next.team?.owner !== next.key)
function CopyKey({ text }: { text: string }) {
  const [copied, mark] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => mark(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button
      className="round"
      aria-label={copied ? 'Copied' : 'Copy public key'}
      onClick={
        () =>
          navigator.clipboard
            .writeText(text)
            .then(() => mark(true))
            .catch(() => {}) // the window lost focus; the key simply isn't marked as copied
      }
    >
      {copied ? <Check /> : <Copy />}
    </button>
  )
}
export function TeamPage({ root, usePlan }: { root: string; usePlan: (goal: string) => void }) {
  const [info, set] = useState<Info>(),
    [error, warn] = useState(''),
    [busy, wait] = useState(''),
    slow = useAfter(!!busy)
  const [owner, pin] = useState(''),
    [context, write] = useState(''),
    [goal, type] = useState(''),
    [cap, budget] = useState(10)
  const [member, edit] = useState<Member>({ key: '', name: '', cap: 3, used: 0 })
  const [openai, keyA] = useState(''),
    [anthropic, keyB] = useState('')
  const t = info?.team,
    host = t && t.owner === info?.key
  async function act(op: string, data: object = {}) {
    wait(op)
    warn('')
    try {
      const next: Info = await window.medusa.send('team', { ...data, op })
      set(next)
      if (op === 'credentials') {
        keyA('')
        keyB('')
        warn('Organization settings saved locally.')
      }
      if (next.team && reloadsSettings(op, next)) {
        write(next.team.context)
        budget(next.team.cap)
      }
      if (op === 'submit') {
        type('')
        warn('Signed task sent. The owner must sync to receive it.')
      }
      if (op === 'member') edit({ key: '', name: '', cap: 3, used: 0 })
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait('')
    }
  }
  useEffect(() => {
    if (root) void act('get')
  }, [])
  const keyBox = info && (
    <section className="panel card">
      <h3>Your public project key</h3>
      <div className="row key">
        <code>{info.key}</code>
        <CopyKey text={info.key} />
      </div>
      <p>
        Exchange public keys with the owner over a trusted channel. Keep this project folder private. Everyone
        with folder access can read the shared files.
      </p>
    </section>
  )
  if (!root)
    return (
      <div className="card empty">
        <Users />
        <b>No repository selected</b>
        <small>Select a Git repository to connect a team.</small>
      </div>
    )
  return (
    <fieldset disabled={!!busy} className="team" aria-busy={!!busy}>
      <p className="team-status" role="status">
        {slow ? teamBusy(busy) : ''}
      </p>
      {error && (
        <button className="notice" onClick={() => warn('')}>
          {error}
        </button>
      )}
      {!t ? (
        <>
          <div className="pair section">
            <section className="panel card">
              <h2>Host a workspace</h2>
              <p>
                Choose an empty folder synced across the team, outside your source repository. Only your
                computer can authorize organization spending.
              </p>
              <button className="primary" onClick={() => act('create')}>
                Choose folder and create
              </button>
            </section>
            <section className="panel card">
              <h2>Join a workspace</h2>
              <label>
                Owner public key
                <input value={owner} onChange={(e) => pin(e.target.value.trim())} />
              </label>
              <button
                className="border"
                disabled={owner.length !== 64}
                onClick={() => act('join', { owner })}
              >
                Choose shared folder and join
              </button>
            </section>
          </div>
          {keyBox}
        </>
      ) : (
        <>
          <section className="panel card">
            <div className="line">
              <h2>{host ? 'Workspace owner' : 'Team member'}</h2>
              <button className="border" onClick={() => act('sync')}>
                <RefreshCw />
                Sync workspace
              </button>
            </div>
            <p>
              {t.dir} · Revision {t.revision}
            </p>
            <p>
              {t.used} / {t.cap} organization calls reserved · {t.day} UTC
            </p>
            {host && (
              <details>
                <summary>
                  Organization keys · OpenAI {info.openai ? 'configured' : 'missing'} · Anthropic{' '}
                  {info.anthropic ? 'configured' : 'missing'}
                </summary>
                <p>
                  Use dedicated organization API keys with provider spending limits. Keys stay encrypted on
                  this Windows profile. Blank fields keep existing keys.
                </p>
                <div className="pair">
                  <label>
                    OpenAI API key
                    <input
                      type="password"
                      autoComplete="off"
                      value={openai}
                      onChange={(e) => keyA(e.target.value)}
                    />
                  </label>
                  <label>
                    Anthropic API key
                    <input
                      type="password"
                      autoComplete="off"
                      value={anthropic}
                      onChange={(e) => keyB(e.target.value)}
                    />
                  </label>
                </div>
                <div className="line">
                  <button className="danger" onClick={() => act('credentials', { clear: true })}>
                    Clear local keys
                  </button>
                  <button
                    className="border"
                    disabled={!openai && !anthropic}
                    onClick={() => act('credentials', { openai, anthropic })}
                  >
                    Save on this PC
                  </button>
                </div>
              </details>
            )}
            <label>
              Shared project context
              <textarea
                readOnly={!host}
                value={context}
                onChange={(e) => write(e.target.value)}
                placeholder="Project goals, engineering decisions and constraints. Leave out secrets."
              />
            </label>
            {host && (
              <div className="line">
                <label>
                  Daily organization calls
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={cap}
                    onChange={(e) => budget(+e.target.value)}
                  />
                </label>
                <button className="border" onClick={() => act('policy', { cap, context })}>
                  Save policy & context
                </button>
              </div>
            )}
          </section>
          <section className="panel card section">
            <h2>Submit a task</h2>
            <textarea
              placeholder="Describe the engineering problem. The owner reviews each request."
              value={goal}
              onChange={(e) => type(e.target.value)}
            />
            <div className="line">
              <small>One pending submission per person. Sync to see results.</small>
              <button
                className="primary"
                disabled={!goal.trim() || !t.members.some((m) => m.key === t.key && m.cap)}
                onClick={() => act('submit', { goal })}
              >
                Sign and send to owner
              </button>
            </div>
          </section>
          {t.jobs.map((j) => (
            <section key={j.id} className="panel card section">
              <div className="line">
                <b>{t.members.find((m) => m.key === j.author)?.name || 'Former member'}</b>
                <span key={j.stage} className="pill" data-status={j.stage}>
                  {j.stage === 'Failed' && <TriangleAlert aria-hidden />}
                  {j.stage}
                </span>
              </div>
              <p>{j.goal}</p>
              <details>
                <summary>Context for this request</summary>
                <p>{j.context || 'No context'}</p>
              </details>
              {j.category && (
                <p>
                  {j.category} · complexity {j.complexity}/5 · {j.size} work units · {j.tokens} tokens
                  <br />
                  {j.reason}
                </p>
              )}
              {j.error && <p>{j.error}</p>}
              {j.stage === 'Premium review' && (
                <p>
                  Challenger · {j.candidate}.{' '}
                  {j.category &&
                  t.records[j.category]?.total >= 3 &&
                  t.records[j.category].wins / t.records[j.category].total >= 2 / 3
                    ? 'Preferred by this team.'
                    : 'Compare both answers before choosing.'}
                </p>
              )}
              {j.answer && (
                <details>
                  <summary>{j.chosen || 'Astra Low'} response</summary>
                  <pre>{j.answer}</pre>
                </details>
              )}
              {j.options && (
                <div className="pair">
                  {j.options.map((v, i) => (
                    <div key={i}>
                      <pre>{v}</pre>
                      {host && (
                        <button className="border" onClick={() => act('vote', { id: j.id, pick: i })}>
                          Choose answer {i + 1}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div className="row wrap">
                {host && j.stage === 'Submitted' && (
                  <button className="primary" onClick={() => act('assess', { id: j.id })}>
                    Assess with Astra Low
                  </button>
                )}
                {host && j.stage === 'Premium review' && (
                  <>
                    <button className="primary" onClick={() => act('premium', { id: j.id })}>
                      Approve premium call
                    </button>
                    <button className="border" onClick={() => act('baseline', { id: j.id })}>
                      Keep Astra Low
                    </button>
                  </>
                )}
                {host &&
                  (['Complete', 'Declined', 'Failed'].includes(j.stage) ? (
                    <button onClick={() => act('archive', { id: j.id })}>Archive</button>
                  ) : (
                    <button onClick={() => act('decline', { id: j.id })}>Decline</button>
                  ))}
                {j.stage === 'Complete' && j.answer && (
                  <button
                    className="border"
                    onClick={() => usePlan(j.goal + '\n\nProposed plan for human review:\n' + j.answer)}
                  >
                    Open as local draft <ArrowUpRight />
                  </button>
                )}
              </div>
            </section>
          ))}
          <section className="panel card section">
            <h2>Members & daily limits</h2>
            {t.members.map((m) => (
              <div className="line runtime" key={m.key}>
                <b>{m.name}</b>
                <code title={m.key}>{m.key.slice(0, 12)}…</code>
                <span>
                  {m.used}/{m.cap} calls
                </span>
                {host && (
                  <button className="border" aria-label={'Edit ' + m.name} onClick={() => edit(m)}>
                    Edit
                  </button>
                )}
              </div>
            ))}
            {host && (
              <>
                <div className="pair">
                  <label>
                    Member name
                    <input value={member.name} onChange={(e) => edit({ ...member, name: e.target.value })} />
                  </label>
                  <label>
                    Daily calls · 0 disables spending
                    <input
                      type="number"
                      value={member.cap}
                      onChange={(e) => edit({ ...member, cap: +e.target.value })}
                    />
                  </label>
                </div>
                <label>
                  Member public key
                  <input
                    value={member.key}
                    onChange={(e) => edit({ ...member, key: e.target.value.trim() })}
                  />
                </label>
                <button className="border" onClick={() => act('member', member)}>
                  Save member
                </button>
              </>
            )}
          </section>
          <section className="card panel section">
            <h2>
              <ShieldCheck /> Routing policy
            </h2>
            <p>
              GPT-6.3 Astra Low evaluates every submission. Only tasks scoring at least 4/5 with three or more
              work units qualify. The owner must approve each premium call.
            </p>
            {['coding', 'visual'].map((c, i) => {
              const r = t.records[c]
              return (
                <p key={c}>
                  <b>{i ? 'Visual · Astra Max' : 'Coding · Opus 5.5'}</b> — {r?.wins || 0} wins in{' '}
                  {r?.total || 0} comparisons
                </p>
              )
            })}
            <p>
              Arena snapshots · Dec 12 coding and Dec 13 frontend, 2026. Astra Max ranked ahead of Opus Max in
              both. Opus is a coding challenger, not an assumed winner. A challenger becomes preferred after
              winning at least two thirds of three or more comparisons.
            </p>
          </section>
          {keyBox}
        </>
      )}
    </fieldset>
  )
}
