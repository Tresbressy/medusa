import React, { useState, useEffect, useRef } from 'react'
import { gsap } from 'gsap'
import { useMotion, useChange, enter, leave, shake, pop } from './motion'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  Boxes,
  Users,
  GitPullRequest,
  ChartNoAxesCombined,
  FolderOpen,
  ChevronDown,
  ArrowUpRight,
  RefreshCw,
  Plus,
  X,
  SlidersHorizontal,
  Activity,
  Clock3,
  ArrowUp,
  Pause,
  Square,
  Play,
  GitBranch,
  Monitor,
  Settings2,
  Layers,
  ExternalLink,
  ShieldCheck,
  Command,
  ChevronRight,
  Orbit,
} from 'lucide-react'
import {
  providers,
  remaining,
  percentLeft,
  reasonUnavailable,
  modelKey,
  tests,
  type State,
  type Settings,
  type Profile,
  type Run,
  type Provider,
  type Probe,
} from './types'
import './ui.css'
import { TeamPage } from './team-ui'
import { currentPlan } from './plan'
declare global {
  interface Window {
    medusa: {
      send: (op: string, data?: unknown) => Promise<any>
      listen: (k: string, fn: (v: any) => void) => void
    }
  }
}
const api = window.medusa
// Sidebar pages, in order. To add a page, add it here and render it below with page === name.
const pages = [
  {
    name: 'Command center',
    icon: LayoutDashboard,
    blurb: 'Plan, delegate and review work across your coding agents.',
  },
  {
    name: 'Team workspace',
    icon: Layers,
    blurb: 'Share project decisions and manage organization spending.',
  },
  {
    name: 'Agents',
    icon: Boxes,
    blurb: 'Manage your worker pool and inspect current assignments.',
  },
  {
    name: 'Accounts',
    icon: Users,
    blurb: 'Connect native profiles and track subscription limits.',
  },
  {
    name: 'Review',
    icon: GitPullRequest,
    blurb: 'Inspect changes and test results before merging.',
  },
  {
    name: 'Intelligence',
    icon: ChartNoAxesCombined,
    blurb: 'Performance measured from your local runs.',
  },
]
const time = (n: number) => new Date(n).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const date = (n: number) =>
  new Date(n).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const folder = (p: string) => p.split(/[\\/]/).pop()
const tray = location.hash === '#tray'
function Logo({ name }: { name: Provider }) {
  return (
    <span className={'logo l' + providers.indexOf(name)}>
      {name === 'Claude Code' ? (
        <svg viewBox="0 0 32 32">
          {Array.from({ length: 13 }, (_, i) => (
            <path
              key={i}
              stroke="currentColor"
              strokeWidth="3"
              d="M16 16L16 2"
              transform={'rotate(' + (i * 360) / 13 + ' 16 16)'}
            />
          ))}
        </svg>
      ) : name === 'Antigravity' ? (
        <svg viewBox="0 0 32 32">
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="4.5"
            strokeLinecap="round"
            d="M4 24C10 23 11 7 16 7S22 23 28 24"
          />
        </svg>
      ) : name === 'Cursor' ? (
        <Boxes />
      ) : name === 'Codex' ? (
        <Command />
      ) : (
        <Orbit />
      )}
    </span>
  )
}
function Meter({ q }: { q?: Probe }) {
  const left = remaining(q?.limits || [])
  return (
    <div className="meter">
      <div className="line small">
        <span>Quota left</span>
        <b>{percentLeft(q?.limits || [])}</b>
      </div>
      <div className={'track ' + (left === null ? 'unknown' : '')}>
        <i
          style={{
            transform: `translateX(${(left || 0) - 100}%)`,
            background: left !== null && left <= 20 ? '#d38319' : '',
          }}
        />
      </div>
    </div>
  )
}
function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: React.ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  useMotion(
    ref,
    (el) => {
      gsap.from(el.parentElement, { opacity: 0, duration: 0.18 })
      enter(el, { y: 12, scale: 0.98 })
    },
    [],
  )
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section ref={ref} role="dialog" aria-label={title} className="modal">
        <div className="line">
          <h2>{title}</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}
function Title({ text }: { text: string }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useMotion(
    ref,
    (el) =>
      gsap.from(el.querySelectorAll('.word > span'), {
        yPercent: 100,
        opacity: 0,
        filter: 'blur(3px)',
        stagger: 0.05,
        duration: 0.3,
        ease: 'power2.out',
        clearProps: 'filter',
      }),
    [text],
  )
  return (
    <h1 ref={ref}>
      {text.split(' ').map((w, i) => (
        <React.Fragment key={text + i}>
          {i > 0 && ' '}
          <span className="word">
            <span>{w}</span>
          </span>
        </React.Fragment>
      ))}
    </h1>
  )
}
function TaskStatus({ value }: { value: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useChange(value, () => value === 'accepted' && pop(ref.current!))
  return (
    <span ref={ref} className="pill">
      {value}
    </span>
  )
}
function Toast({ text, close }: { text: string; close: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useMotion(ref, (el) => enter(el, { y: 16 }), [])
  return (
    <button ref={ref} className="error" onClick={() => leave(ref.current, close)}>
      {text}
      <X />
    </button>
  )
}
function Limits({ q }: { q?: Probe }) {
  return (
    <>
      {q?.limits.length ? (
        q.limits.map((l, i) => (
          <div key={i} className="limit">
            <div className="line">
              <b>{l.name}</b>
              <span>{l.left !== null ? l.left + '% left' : l.detail || 'Unknown'}</span>
            </div>
            <div className="track">
              <i style={{ transform: `translateX(${(l.left || 0) - 100}%)` }} />
            </div>
            {!!l.reset && <small>Resets {date(l.reset)}</small>}
          </div>
        ))
      ) : (
        <p>Usage unavailable</p>
      )}
    </>
  )
}
function App() {
  const [s, set] = useState<State>(),
    [page, go] = useState(pages[0].name),
    [goal, write] = useState(''),
    [settings, configure] = useState<Settings>(),
    [modal, open] = useState(''),
    [error, warn] = useState(''),
    [editing, edit] = useState<Profile>(),
    [focus, select] = useState(''),
    [link, bind] = useState(false)
  useEffect(() => {
    api.listen('state', set)
    api.listen('page', go)
    api.send('state').then(set)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        open('')
        warn('')
      }
    })
  }, [])
  // A rejected form shakes, so the error reads as a wrong input rather than a crash.
  useChange(error, () => {
    const dialog = document.querySelector('.modal')
    if (error && dialog) shake(dialog)
  })
  if (!s) return null
  const state = s
  async function send(op: string, data?: unknown) {
    try {
      warn('')
      await api.send(op, data)
      return true
    } catch (e) {
      warn((e as Error).message)
      return false
    }
  }
  const cfg = settings || s.settings
  const update = (v: Partial<Settings>) => configure({ ...cfg, ...v })
  const all = s.runs.filter((r) => r.root === s.root),
    current = all.find((r) => ['planning', 'active', 'testing'].includes(r.status)),
    run = all.find((r) => r.id === focus) || current || all[0]
  const active = s.profiles.filter(
    (p) => cfg.enabled.includes(p.id) && !reasonUnavailable(p, s.probes[p.provider], cfg.reserve),
  )
  const workers = providers
    .slice(0, 4)
    .map(
      (name) => active.find((p) => p.provider === name) || s.profiles.find((p) => p.provider === name)!,
    )
  const tasks = run?.tasks || []
  const refresh = (
    <button
      className="border"
      aria-label="Refresh usage"
      disabled={s.refreshing}
      onClick={() => send('refresh')}
    >
      <RefreshCw className={s.refreshing ? 'spin' : ''} />
      {!tray && 'Refresh'}
    </button>
  )
  function editProfile(p?: Profile) {
    edit(p || { id: '', provider: 'Codex', label: '', model: '', monitor: false, allowUnknown: false })
    bind(!p)
    open('profile')
  }
  const toast = error && (
    <Toast key={error} text={error} close={() => warn((e) => (e === error ? '' : e))} />
  )
  function accounts() {
    return state.profiles.map((p) => {
      const q = state.probes[p.provider],
        matched = p.identity ? p.identity === q?.identity : !q?.identity
      return (
        <article className="account card" key={p.id}>
          <div className="line">
            <div className="row">
              <Logo name={p.provider} />
              <div>
                <b>
                  {p.provider} · {p.label}
                </b>
                <small>{p.identity || 'Identity unverified'}</small>
              </div>
            </div>
            <button
              className="border"
              aria-label={'Edit ' + p.provider}
              onClick={() => (tray ? send('show', 'Accounts') : editProfile(p))}
            >
              <Settings2 />
            </button>
          </div>
          <div className="line info">
            <span>{matched ? q?.status || 'Not checked' : 'Inactive profile'}</span>
            <span>{p.monitor ? 'Monitor only' : p.model || 'Native default'}</span>
          </div>
          <Limits q={matched ? q : undefined} />
          <div className="line">
            <small>{matched && q ? 'Checked ' + time(q.updated) : 'No active reading'}</small>
            <button className="link" onClick={() => send('dashboard', p.provider)}>
              Provider <ExternalLink />
            </button>
          </div>
        </article>
      )
    })
  }
  if (tray)
    return (
      <div className="tray">
        <div className="line">
          <h2>
            Medusa <em>/ Usage</em>
          </h2>
          {refresh}
        </div>
        {accounts()}
        <button className="primary wide" onClick={() => send('show', 'Accounts')}>
          Manage accounts <ArrowUpRight />
        </button>
        {toast}
      </div>
    )
  function controls(r: Run) {
    const op = (key: string) => send(key, { run: r.id })
    return (
      <div className="row wrap">
        {r.base && (
          <button className="border" onClick={() => op('open')}>
            <FolderOpen />
            Workspace
          </button>
        )}
        {['active', 'planning'].includes(r.status) && (
          <button className="border" onClick={() => op('pause')}>
            <Pause />
            Pause
          </button>
        )}
        {['paused', 'blocked'].includes(r.status) && (
          <button className="border" onClick={() => op('resume')}>
            <Play />
            Resume
          </button>
        )}
        {!['merged', 'cancelled'].includes(r.status) && (
          <button className="border" onClick={() => op('cancel')}>
            <Square />
            Cancel
          </button>
        )}
        {r.status === 'ready' && (
          <button className="primary" onClick={() => op('merge')}>
            <GitPullRequest />
            Approve merge
          </button>
        )}
      </div>
    )
  }
  function grid() {
    return (
      <div className="workers">
        {workers.map((p) => {
          const q = state.probes[p.provider],
            t = current?.tasks.find(
              (t) => t.worker === p.id && ['running', 'reviewing'].includes(t.status),
            )
          const why = cfg.enabled.includes(p.id) ? reasonUnavailable(p, q, cfg.reserve) : 'Excluded'
          return (
            <button className="card worker" key={p.id} onClick={() => editProfile(p)}>
              <div className="line">
                <Logo name={p.provider} />
                <span className={'pill ' + (!why ? 'ok ' : '') + (t ? 'busy' : '')}>
                  <i />
                  {t ? 'Working' : !q ? 'Unchecked' : !q.installed ? 'Missing' : why ? 'Setup' : 'Ready'}
                </span>
              </div>
              <h3>{p.provider}</h3>
              <small title={t?.title || why || modelKey(p)}>
                {t?.title || why || p.model || 'Native default'}
              </small>
              <Meter q={p.identity === q?.identity ? q : undefined} />
            </button>
          )
        })}
      </div>
    )
  }
  const panel = run && (
    <section className="card panel">
      <div className="line">
        <div>
          <h3>{run.goal}</h3>
          <p>
            {run.status} · {run.note}
          </p>
        </div>
        {controls(run)}
      </div>
      <small>
        {run.branch} · {run.settings.test} · {tasks.filter((t) => t.status === 'accepted').length}/
        {tasks.length} accepted
      </small>
      {tasks.map((t) => (
        <details key={t.id}>
          <summary>
            <TaskStatus value={t.status} /> {t.title}{' '}
            <em>
              {run.profiles.find((p) => p.id === t.worker)?.provider} · {t.minutes}m
            </em>
          </summary>
          <p>{t.check}</p>
          <p>
            {t.files.join(' · ')} {t.depends.length ? ' · After ' + t.depends.join(', ') : ''}
          </p>
          <p>{t.reason}</p>
          {t.feedback && <pre>{t.feedback}</pre>}
          <div className="row">
            {t.path && (
              <button className="border" onClick={() => send('open', { run: run.id, task: t.id })}>
                Open in IDE <ArrowUpRight />
              </button>
            )}
            {['queued', 'blocked'].includes(t.status) && (
              <select
                aria-label="Assign task"
                value={t.pin || ''}
                onChange={(e) => send('pin', { run: run.id, task: t.id, profile: e.target.value })}
              >
                <option value="">Auto assign</option>
                {run.profiles
                  .filter((p) => run.settings.enabled.includes(p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.provider} · {p.label}
                    </option>
                  ))}
              </select>
            )}
          </div>
          {t.diff && <pre>{t.diff}</pre>}
        </details>
      ))}
      {run.testLog && <pre>{run.testLog}</pre>}
    </section>
  )
  async function choose() {
    if (await send('select')) {
      configure(undefined)
      select('')
    }
  }
  const start = async () => {
    if (!state.root) return choose()
    if (await send('start', { goal, settings: cfg })) {
      write('')
      select('')
      configure(undefined)
      open('')
    }
  }
  const eq = editing && s.probes[editing.provider]
  return (
    <>
      <aside>
        <div className="brand">
          <span>M</span>Medusa
        </div>
        <div className="navtitle">WORKSPACE</div>
        {pages
          .filter((p) => p.name !== 'Team workspace' || currentPlan().team)
          .map(({ name, icon: Icon }) => (
            <button key={name} className={name === page ? 'chosen' : ''} onClick={() => go(name)}>
              <Icon />
              {name}
              {name === 'Review' && all.some((r) => r.status === 'ready') && <i />}
            </button>
          ))}
        <div className="navtitle">RECENT RUNS</div>
        <div className="recent">
          {all.length ? (
            all.slice(0, 10).map((r) => (
              <button
                key={r.id}
                onClick={() => {
                  select(r.id)
                  go('Review')
                }}
              >
                <GitBranch />
                <span>{r.goal}</span>
              </button>
            ))
          ) : (
            <small>No runs yet</small>
          )}
        </div>
        <footer>
          <div className="row">
            <div className="machine">
              <Monitor />
            </div>
            <div>
              <b>Local workspace</b>
              <small>Windows · v1.0 · {currentPlan().name}</small>
            </div>
          </div>
        </footer>
      </aside>
      <main>
        <header>
          <button className="repo" onClick={choose} title={s.root}>
            <FolderOpen />
            {folder(s.root) || 'Select repository'}
            <ChevronDown />
          </button>
          <div className="row">
            <span className="status">
              <i />
              {new Set(active.map((p) => p.provider)).size} agents ready
            </span>
            <button className="border" onClick={() => open('usage')}>
              <Activity />
              Usage
            </button>
          </div>
        </header>
        <div className="body">
          <div className="line title">
            <div>
              <Title text={page} />
              <p>{pages.find((p) => p.name === page)?.blurb}</p>
            </div>
            {page === 'Accounts' ? (
              <div className="row">
                {refresh}
                <button className="primary" onClick={() => editProfile()}>
                  <Plus />
                  Add profile
                </button>
              </div>
            ) : page === 'Agents' ? (
              refresh
            ) : page === 'Command center' ? (
              <button className="border" onClick={() => open('config')}>
                <SlidersHorizontal />
                Run settings
              </button>
            ) : null}
          </div>
          {page === 'Command center' && (
            <section className="compose card">
              <textarea
                aria-label="Objective"
                placeholder="What would you like your agents to build?"
                maxLength={8000}
                value={goal}
                onChange={(e) => write(e.target.value)}
              />
              <div className="line">
                <div className="row">
                  <button onClick={() => open('config')}>
                    <Layers />
                    {cfg.lead ? s.profiles.find((p) => p.id === cfg.lead)?.provider : 'Auto lead'}
                    <ChevronDown />
                  </button>
                  <span className="divider" />
                  <button onClick={() => open('config')}>
                    <Boxes />
                    {cfg.parallel} worker{cfg.parallel > 1 ? 's' : ''}
                  </button>
                </div>
                <div className="row">
                  <button
                    title="Copy goal and open ChatGPT"
                    disabled={!goal.trim()}
                    onClick={() => send('handoff', goal)}
                  >
                    ChatGPT <ArrowUpRight />
                  </button>
                  <button
                    className="primary"
                    disabled={!!current || (!!s.root && !goal.trim())}
                    onClick={() => (s.root ? open('start') : choose())}
                  >
                    {s.root ? 'Start run' : 'Select repository'} <ArrowUp />
                  </button>
                </div>
              </div>
            </section>
          )}
          {page === 'Command center' && (
            <div className="line section">
              <h2>Worker pool</h2>
              <button className="link" onClick={() => go('Agents')}>
                View agents <ChevronRight />
              </button>
            </div>
          )}
          {(page === 'Command center' || page === 'Agents') && (
            <>
              {grid()}
              {run && <div className="section">{panel}</div>}
            </>
          )}
          {page === 'Command center' && (
            <>
              <div className="line section">
                <h2>Activity</h2>
                <span className="row muted">
                  <Clock3 />
                  Latest first
                </span>
              </div>
              <section className="card activity">
                {!all.length ? (
                  <div className="empty">
                    <Activity />
                    <div>
                      <b>Waiting for your first run</b>
                      <small>Agent decisions, tests and reviews will appear here.</small>
                    </div>
                  </div>
                ) : (
                  s.events
                    .filter((e) => all.some((r) => r.id === e.run))
                    .slice(0, 30)
                    .map((e, i) => (
                      <div className="event" key={i}>
                        <small>{time(e.at)}</small>
                        {e.message}
                      </div>
                    ))
                )}
              </section>
            </>
          )}
          {page === 'Agents' && (
            <section className="card panel section">
              <h2>Native runtimes</h2>
              {workers.map((p) => (
                <div key={p.id} className="line runtime">
                  <b>{p.provider}</b>
                  <code>
                    {
                      {
                        Codex: 'codex',
                        'Claude Code': 'claude',
                        Antigravity: 'agy',
                        Cursor: 'cursor-agent',
                        ChatGPT: 'Web',
                      }[p.provider]
                    }
                  </code>
                  <span>{s.probes[p.provider]?.status || 'Not checked'}</span>
                  <button onClick={() => editProfile(p)}>
                    Configure <ChevronRight />
                  </button>
                </div>
              ))}
            </section>
          )}
          {page === 'Accounts' && (
            <>
              <div className="accounts">{accounts()}</div>
              <p>
                Sign in through each provider’s native application. Refresh after switching accounts.
                Medusa keeps a masked identity and never imports login credentials.
              </p>
            </>
          )}
          {page === 'Review' &&
            (panel || (
              <div className="empty card">
                <GitPullRequest />
                No runs in this repository
              </div>
            ))}
          {page === 'Intelligence' && (
            <>
              <section className="panel card">
                <h2>Model outcomes</h2>
                <p>
                  Worker results reflect accepted patches. Architecture and review count valid structured
                  responses. These are operational signals, not general intelligence benchmarks.
                </p>
                {Object.keys(s.scores).length ? (
                  Object.entries(s.scores).map(([id, v]) => (
                    <div key={id} className="line runtime">
                      <b>{id}</b>
                      <span>
                        {v.passed}/{v.total} successful
                      </span>
                      <span>{(v.minutes / v.total).toFixed(1)} min avg.</span>
                    </div>
                  ))
                ) : (
                  <p>No measured runs yet. Unmeasured models start equally ranked.</p>
                )}
              </section>
              <section className="panel card section">
                <h2>Usage history</h2>
                {s.history.length ? (
                  s.history.map((h, i) => (
                    <div key={i} className="line runtime">
                      <span>{date(h.at)}</span>
                      <b>{h.provider}</b>
                      {h.identity}
                      <span>{percentLeft(h.limits)} remaining</span>
                    </div>
                  ))
                ) : (
                  <p>No quota readings yet.</p>
                )}
              </section>
            </>
          )}
          {page === 'Team workspace' && (
            <TeamPage
              key={s.root}
              root={s.root}
              usePlan={(v) => {
                write(v)
                go(pages[0].name)
              }}
            />
          )}
        </div>
      </main>
      {modal === 'usage' && (
        <Modal title="Account usage" close={() => open('')}>
          <div className="line">
            {refresh}
            <button
              className="link"
              onClick={() => {
                open('')
                go('Accounts')
              }}
            >
              Manage accounts <ChevronRight />
            </button>
          </div>
          {accounts()}
        </Modal>
      )}
      {modal === 'profile' && editing && (
        <Modal title={editing.id ? 'Profile settings' : 'Add profile'} close={() => open('')}>
          <label>
            Provider
            <select
              disabled={!!editing.id}
              value={editing.provider}
              onChange={(e) =>
                edit({ ...editing, provider: e.target.value as Provider, model: '', effort: '' })
              }
            >
              {providers.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            Profile name
            <input
              value={editing.label}
              placeholder="Personal or work"
              onChange={(e) => edit({ ...editing, label: e.target.value })}
            />
          </label>
          <label>
            Model ID
            <input
              list="models"
              value={editing.model}
              placeholder="Native default"
              onChange={(e) => edit({ ...editing, model: e.target.value })}
            />
            <datalist id="models">
              {eq?.models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </datalist>
          </label>
          {['Codex', 'Claude Code'].includes(editing.provider) && (
            <label>
              Reasoning effort
              <select
                value={editing.effort || ''}
                onChange={(e) => edit({ ...editing, effort: e.target.value })}
              >
                <option value="">Provider default</option>
                {['low', 'medium', 'high'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          )}
          <p>
            {eq?.status || 'Not checked'} · {eq?.identity || 'Native identity unavailable'}
          </p>
          {editing.provider !== 'ChatGPT' && (
            <>
              <label className="row">
                <input type="checkbox" checked={link} onChange={(e) => bind(e.target.checked)} />
                Link current native login {eq?.identity ? '' : '(I verified this account)'}
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={editing.allowUnknown}
                  onChange={(e) => edit({ ...editing, allowUnknown: e.target.checked })}
                />
                Allow dispatch with unknown usage
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={editing.monitor}
                  onChange={(e) => edit({ ...editing, monitor: e.target.checked })}
                />
                Monitor only
              </label>
            </>
          )}
          <p>
            Sign in using the native CLI. If identity is unavailable, verify it yourself before each run.
            Settings apply to new runs.
          </p>
          <button
            className="primary wide"
            onClick={async () => {
              if (await send('account', { profile: editing, link })) open('')
            }}
          >
            Save profile
          </button>
        </Modal>
      )}
      {['config', 'start'].includes(modal) && (
        <Modal title={modal === 'start' ? 'Confirm run' : 'Run settings'} close={() => open('')}>
          <p>{s.root || 'Choose a repository to save project defaults.'}</p>
          <b>Allowed profiles</b>
          {s.profiles
            .filter((p) => !p.monitor)
            .map((p) => (
              <label className="row" key={p.id}>
                <input
                  type="checkbox"
                  checked={cfg.enabled.includes(p.id)}
                  onChange={(e) =>
                    update({
                      enabled: e.target.checked
                        ? [...cfg.enabled, p.id]
                        : cfg.enabled.filter((id) => id !== p.id),
                    })
                  }
                />
                {p.provider} · {p.label}{' '}
                <em>{reasonUnavailable(p, s.probes[p.provider], cfg.reserve) || 'Ready'}</em>
              </label>
            ))}
          <label>
            Lead model
            <select value={cfg.lead} onChange={(e) => update({ lead: e.target.value })}>
              <option value="">Automatic · planning and review</option>
              {s.profiles
                .filter((p) => cfg.enabled.includes(p.id) && !p.monitor)
                .map((p) => (
                  <option value={p.id} key={p.id}>
                    {modelKey(p)} · {p.label}
                  </option>
                ))}
            </select>
          </label>
          <div className="pair">
            <label>
              Max workers
              <select value={cfg.parallel} onChange={(e) => update({ parallel: +e.target.value })}>
                {Array.from({ length: currentPlan().workers }, (_, i) => (
                  <option key={i}>{i + 1}</option>
                ))}
              </select>
            </label>
            <label>
              Quota reserve
              <select value={cfg.reserve} onChange={(e) => update({ reserve: +e.target.value })}>
                {[0, 5, 10, 20].map((n) => (
                  <option key={n} value={n}>
                    {n}%
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Integration check
            <select value={cfg.test} onChange={(e) => update({ test: e.target.value })}>
              {tests.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          {modal === 'config' ? (
            <div className="line">
              <button
                className="border"
                disabled={!s.root}
                onClick={async () => {
                  if (await send('settings', cfg)) {
                    configure(undefined)
                    open('')
                  }
                }}
              >
                Save project defaults
              </button>
              <button className="primary" onClick={() => open('')}>
                Apply once
              </button>
            </div>
          ) : (
            <>
              <p>
                <ShieldCheck /> Use trusted repositories only. Agents can edit files and run tools.
                Selected providers receive project content and may bill according to native settings.
                Worktrees do not isolate system access.
              </p>
              <button
                disabled={!active.length || (!!cfg.lead && !active.some((p) => p.id === cfg.lead))}
                className="primary wide"
                onClick={start}
              >
                {active.length ? 'Start run' : 'Configure an eligible profile first'} <ArrowUp />
              </button>
            </>
          )}
        </Modal>
      )}
      {toast}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
