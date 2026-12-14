import React, { useState, useEffect, useRef } from 'react'
import { useMotion, useChange, enter, leave, shake, moving, stagger, tiltIn, reveal, typewrite, ease, ms } from './motion'
import { gsap } from 'gsap'
import { createRoot } from 'react-dom/client'
import {
  MessageSquare,
  SquarePen,
  Ellipsis,
  Bug,
  CodeXml,
  ListChecks,
  Search,
  WandSparkles,
  ArrowLeft,
  Sun,
  Moon,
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
  History as HistoryIcon,
  Smartphone,
  Search as SearchIcon,
  CircleAlert,
  Sparkles,
} from 'lucide-react'
import { Feed } from './feed'
import { Palette, usePaletteHotkey, type Command as PaletteCommand } from './palette'
import { History, leftLabel } from './history'
import { RemoteSettings } from './remote-settings'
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
      listen: (k: string, fn: (v: any) => void) => void | (() => void)
    }
  }
}
const api = window.medusa
// Sidebar pages, in order. To add a page, add it here and render it below with page === name.
const pages = [
  { name: 'Tasks', icon: MessageSquare, blurb: 'Plan, delegate and review work across your coding agents.' },
  {
    name: 'Team workspace',
    icon: Layers,
    blurb: 'Share project decisions and manage organization spending.',
  },
  { name: 'Agents', icon: Boxes, blurb: 'Manage your worker pool and inspect current assignments.' },
  { name: 'Accounts', icon: Users, blurb: 'Connect native profiles and track subscription limits.' },
  { name: 'Review', icon: GitPullRequest, blurb: 'Inspect changes and test results before merging.' },
  { name: 'History', icon: HistoryIcon, blurb: 'Past runs, time taken and agent calls per provider.' },
  { name: 'Intelligence', icon: ChartNoAxesCombined, blurb: 'Performance measured from your local runs.' },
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
// The signature gradient as an SVG paint server, so line icons can be stroked with it (url(#medusa-grad)).
// User-space units: a straight icon stroke has a zero-height box and would vanish with bounding-box units.
function GradientDefs() {
  return (
    <svg className="defs" width="0" height="0" aria-hidden focusable="false">
      <defs>
        <linearGradient id="medusa-grad" gradientUnits="userSpaceOnUse" x1="2" y1="2" x2="22" y2="22">
          <stop offset="0" stopColor="var(--apricot)" />
          <stop offset="0.5" stopColor="var(--rose)" />
          <stop offset="1" stopColor="var(--violet)" />
        </linearGradient>
      </defs>
    </svg>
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
        <i className={left !== null && left <= 20 ? 'low' : ''} style={{ width: (left || 0) + '%' }} />
      </div>
    </div>
  )
}
function Layer({ children, close }: { children: React.ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  React.useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="sheet-title"
      onCancel={close}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      {children}
    </dialog>
  )
}
const suggestions = [
  { label: 'Build a feature', icon: CodeXml, prompt: 'Build a feature that ' },
  { label: 'Fix a bug', icon: Bug, prompt: 'Fix this bug: ' },
  { label: 'Write tests', icon: ListChecks, prompt: 'Write tests for ' },
  {
    label: 'Refactor code',
    icon: WandSparkles,

    prompt: 'Refactor the following code while preserving its behavior: ',
  },
  {
    label: 'Investigate',
    icon: Search,

    prompt: 'Find the cause of this issue and implement a fix: ',
  },
]
function Modal({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  useMotion(ref, (el) => enter(el, { scale: 0.97, y: 12, duration: ms.sheet }), [])
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section ref={ref} className="modal">
        <div className="line">
          <h2 id="sheet-title">{title}</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}
function Toast({ text, close }: { text: string; close: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useMotion(ref, (el) => enter(el, { y: 16 }), [])
  return (
    <button ref={ref} aria-live="assertive" className="error" onClick={() => leave(ref.current, close)}>
      <CircleAlert className="error-icon" />
      <span>{text}</span>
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
            <div className={'track ' + (l.left === null ? 'unknown' : '')}>
              <i className={l.left !== null && l.left <= 20 ? 'low' : ''} style={{ width: (l.left || 0) + '%' }} />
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
const wide = matchMedia('(min-width: 760px)')
function usePreference(key: string, fallback: string) {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? fallback)
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === key) setValue(e.newValue ?? fallback)
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key, fallback])
  return [
    value,
    (next: string) => {
      localStorage.setItem(key, next)
      setValue(next)
    },
  ] as const
}

// Launch intro: once per window, under 850 ms, pointer-transparent; reduced motion skips it.
let introEnd = 0
const introLeft = () => Math.max(0, introEnd - performance.now()) / 1000
function Intro() {
  const ref = useRef<HTMLDivElement>(null)
  const [on, setOn] = useState(() => !introEnd && moving() && !!(introEnd = performance.now() + 800))
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const work = document.querySelectorAll('#root > aside, #root > main')
    const tl = gsap
      .timeline({ onComplete: () => setOn(false) })
      .fromTo(el.querySelector('img'), { opacity: 0, scale: 0.8, y: 12 }, { opacity: 1, scale: 1, y: 0, duration: 0.4, ease: 'power3.out' })
      .fromTo(el.querySelector('.intro-word'), { yPercent: 110 }, { yPercent: 0, duration: 0.4, ease: 'power3.out' }, 0.1)
      .to(el.querySelector('.intro-mark'), { opacity: 0, scale: 1.04, y: -8, duration: 0.22 }, 0.46)
      .to(el, { opacity: 0, duration: 0.3, ease: 'power2.out' }, 0.5)
      // Sidebar and page scale about one shared point, so they move as one surface and never overflow.
      .fromTo(
        work,
        { scale: 0.97, transformOrigin: (_: number, w: HTMLElement) => innerWidth / 2 - w.offsetLeft + 'px 45%' },
        { scale: 1, duration: 0.3, ease: 'power3.out', clearProps: 'transform,transformOrigin' },
        0.5,
      )
    return () => {
      tl.kill()
      gsap.set(work, { clearProps: 'transform,transformOrigin' })
    }
  }, [])
  return on ? (
    <div className="intro" ref={ref} aria-hidden>
      <div className="intro-mark">
        <img src="medusa.svg" width="72" height="72" alt="" />
        <span className="intro-track">
          <span className="intro-word">Medusa</span>
        </span>
      </div>
    </div>
  ) : null
}
// Headline words rise from muted to full ink; the text and spaces stay exactly as written.
function Words({ text }: { text: string }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useMotion(ref, (el) => void reveal(el.children, Math.max(0, introLeft() - 0.3)), [])
  return <h1 ref={ref}>{text.split(/(\s+)/).map((w, i) => (i % 2 ? w : <span key={i}>{w}</span>))}</h1>
}
// Types the composer placeholder once per launch over the real one; focus or typing removes it at once.
let typed = false
function Ghost({ text, field }: { text: string; field: React.RefObject<HTMLTextAreaElement | null> }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [on, setOn] = useState(() => !typed && moving() && (typed = true))
  React.useLayoutEffect(() => {
    if (!on) return
    const input = field.current
    const off = () => setOn(false)
    if (document.activeElement === input) return off()
    let hold: ReturnType<typeof setTimeout> | undefined
    input?.addEventListener('focus', off)
    const stop = typewrite(ref.current!, text, () => (hold = setTimeout(off, 1600)), introLeft() * 1000)
    return () => {
      stop()
      clearTimeout(hold)
      input?.removeEventListener('focus', off)
    }
  }, [on])
  return on ? (
    <span className="ghost" aria-hidden>
      <span ref={ref} />
      <i />
    </span>
  ) : null
}

// Holds unsaved edits; they are dropped when the modal unmounts (Escape or click outside).
function Draft<T>({
  initial,
  children,
}: {
  initial: T
  children: (v: T, set: (v: T) => void) => React.ReactNode
}) {
  const [value, set] = useState(initial)
  return <>{children(value, set)}</>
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
    [link, bind] = useState(false),
    [mode, setTheme] = usePreference('theme', 'light'),
    [palette, setPalette] = usePreference('palette', 'warm'),
    [history, setHistory] = usePreference('recent', 'show'),
    [prompts, setPrompts] = usePreference('suggestions', 'show'),
    [submitKey, setSubmitKey] = usePreference('submitKey', 'Enter'),
    [pinned, setPinned] = usePreference('sidebar', 'open'),
    [panelMode, setPanel] = useState(() => (wide.matches && pinned === 'open' ? 'nav' : '')),
    [expanded, expand] = useState(false),
    [commanding, command] = useState(false)
  usePaletteHotkey(() => command((v) => !v && !document.querySelector('dialog[open]')))
  const dark = mode === 'dark'
  const recent = history === 'show'
  const sidebar = useRef<HTMLElement>(null)
  const menu = useRef<HTMLButtonElement>(null)
  const closePanel = () => {
    setPanel('')
    if (wide.matches) setPinned('closed')
    requestAnimationFrame(() => menu.current?.focus())
  }
  useEffect(() => {
    const resize = () => setPanel(wide.matches && pinned === 'open' ? 'nav' : '')
    wide.addEventListener('change', resize)
    return () => wide.removeEventListener('change', resize)
  }, [pinned])
  React.useLayoutEffect(() => {
    if (panelMode) sidebar.current?.scrollTo(0, 0)
    if (panelMode === 'settings' || !wide.matches) sidebar.current?.focus()
  }, [panelMode])
  const input = useRef<HTMLTextAreaElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const home = page === pages[0].name
  const navigate = (to: string) => {
    open('')
    if (!wide.matches) setPanel('')
    go(to)
  }
  React.useLayoutEffect(() => {
    document.documentElement.dataset.theme = mode
    document.documentElement.dataset.palette = palette
  }, [palette, mode])
  useEffect(() => {
    feed.current?.scrollTo(0, 0)
  }, [page, focus])
  useEffect(() => {
    const stop = [api.listen('state', set), api.listen('page', navigate)]
    api.send('state').then(set)
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!document.querySelector('dialog[open]')) {
          setPanel((current) =>
            current === 'settings' && wide.matches ? 'nav' : wide.matches ? current : '',
          )
        }
        open('')
        warn('')
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      for (const off of stop) if (typeof off === 'function') off()
    }
  }, [])
  // A rejected form shakes, so the error reads as a wrong input rather than a crash.
  useChange(error, () => {
    const dialog = document.querySelector('.modal')
    if (error && dialog) shake(dialog)
  })
  // Motion below is triggered by navigation only, never by engine state updates.
  useChange(page + '|' + focus, () => {
    if (feed.current)
      gsap.fromTo(
        feed.current,
        { opacity: 0, y: 10 },
        { opacity: 1, y: 0, duration: ms.enter, ease, overwrite: true, clearProps: 'opacity,transform' },
      )
  })
  // The selected background slides between sidebar pages with a slight overshoot.
  const pill = useRef<HTMLSpanElement>(null)
  const pillPage = useRef('')
  React.useLayoutEffect(() => {
    const el = pill.current
    const to = el?.parentElement?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!el) return void (pillPage.current = '')
    const at = { y: to?.offsetTop || 0, opacity: to ? 1 : 0 }
    if (to && pillPage.current && pillPage.current !== page && moving())
      gsap.to(el, { ...at, duration: ms.enter, ease, overwrite: true })
    else gsap.set(el, { ...at, overwrite: true })
    pillPage.current = to ? page : ''
  }, [page, panelMode, !!s])
  const recentList = useRef<HTMLDivElement>(null)
  useMotion(recentList, (el) => void stagger(el.children, introLeft()), [panelMode === 'nav', !!s])
  const workerGrid = useRef<HTMLDivElement>(null)
  useMotion(workerGrid, (el) => void tiltIn(el.children), [page, !!s])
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
  const all = s.runs.filter((r) => r.root === s.root),
    current = all.find((r) => ['planning', 'active', 'testing'].includes(r.status)),
    run = all.find((r) => r.id === focus) || current || (home && focus === 'new' ? undefined : all[0])
  const active = s.profiles.filter(
    (p) => cfg.enabled.includes(p.id) && !reasonUnavailable(p, s.probes[p.provider], cfg.reserve),
  )
  const working = (t: { status: string }) => ['running', 'reviewing'].includes(t.status)
  // Show the profile the current run actually assigned before falling back to the first eligible one.
  const assigned = (name: Provider) => {
    const id = current?.tasks.find(
      (t) => working(t) && current.profiles.find((p) => p.id === t.worker)?.provider === name,
    )?.worker
    return id ? s.profiles.find((p) => p.id === id) || current!.profiles.find((p) => p.id === id) : undefined
  }
  const workers = providers
    .slice(0, 4)
    .map(
      (name) =>
        assigned(name) ||
        active.find((p) => p.provider === name) ||
        s.profiles.find((p) => p.provider === name)!,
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
  const toast = error && <Toast key={error} text={error} close={() => warn((e) => (e === error ? '' : e))} />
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
        <GradientDefs />
        <div className="line">
          <h2 className="row">
            <img src="medusa.svg" width="30" height="30" alt="" />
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
          <button className="border danger" onClick={() => op('cancel')}>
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
      <div className="workers" ref={workerGrid}>
        {workers.map((p) => {
          const q = state.probes[p.provider],
            t = current?.tasks.find((t) => t.worker === p.id && working(t))
          const why = cfg.enabled.includes(p.id) ? reasonUnavailable(p, q, cfg.reserve) : 'Excluded'
          return (
            <button className="card worker" key={p.id} onClick={() => editProfile(p)}>
              <div className="line">
                <Logo name={p.provider} />
                <span
                  key={t?.status || why || 'ready'}
                  className={'pill ' + (!why ? 'ok ' : '') + (t ? 'busy' : '')}
                >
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
          <h3>{home ? 'Run details' : run.goal}</h3>
          <p>
            <span className="pill" data-status={run.status}>
              <i />
              {run.status}
            </span>
            {!home && ' ' + run.note}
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
            <span className="pill" data-status={t.status}>
              {t.status}
            </span>{' '}
            {t.title}{' '}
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
    try {
      if (!(await api.send('select'))) return false
      configure(undefined)
      select('new')
      return true
    } catch (e) {
      warn((e as Error).message)
      return false
    }
  }
  const start = async (settings: Settings) => {
    if (!state.root) return choose()
    if (await send('start', { goal, settings })) {
      write('')
      select('')
      configure(undefined)
      open('')
    }
  }
  const requestRun = async () => {
    if (current || !goal.trim()) return
    if (!state.root && !(await choose())) return
    open('start')
  }
  function draft(text = '') {
    navigate(pages[0].name)
    select('new')
    write(text)
    expand(false)
    requestAnimationFrame(() => input.current?.focus())
  }
  const lead = cfg.lead ? s.profiles.find((p) => p.id === cfg.lead)?.provider : 'Auto'
  const ready = new Set(active.map((p) => p.provider)).size
  const commands: PaletteCommand[] = [
    { id: 'new', label: 'New task', icon: SquarePen, run: () => draft() },
    ...pages.map((p) => ({ id: 'go ' + p.name, label: 'Go to ' + p.name, icon: p.icon, run: () => navigate(p.name) })),
    { id: 'repo', label: 'Select repository', hint: folder(s.root), icon: FolderOpen, run: choose },
    { id: 'refresh', label: 'Refresh agent usage', icon: RefreshCw, run: () => send('refresh') },
    { id: 'config', label: 'Run settings', icon: SlidersHorizontal, run: () => open('config') },
    { id: 'phone', label: 'Phone remote', icon: Smartphone, run: () => open('phone') },
    {
      id: 'theme',
      label: dark ? 'Switch to light mode' : 'Switch to dark mode',
      icon: dark ? Sun : Moon,
      run: () => setTheme(dark ? 'light' : 'dark'),
    },
    ...(current && ['active', 'planning'].includes(current.status)
      ? [{ id: 'pause', label: 'Pause run', hint: current.goal, icon: Pause, run: () => send('pause', { run: current.id }) }]
      : []),
    ...all.slice(0, 8).map((r) => ({
      id: 'run ' + r.id,
      label: 'Open run: ' + r.goal.slice(0, 60),
      hint: r.status,
      icon: GitBranch,
      run: () => {
        select(r.id)
        navigate(pages[0].name)
      },
    })),
  ]
  const eq = editing && s.probes[editing.provider]
  const dock = (
    <div className="dock">
      <div className="composer">
        {!goal && <Ghost text={current ? 'Draft your next task' : 'Ask Medusa'} field={input} />}
        <textarea
          ref={input}
          rows={1}
          aria-label="Objective"
          placeholder={current ? 'Draft your next task' : 'Ask Medusa'}
          maxLength={8000}
          value={goal}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              (submitKey === 'Enter' || e.ctrlKey) &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault()
              void requestRun()
            }
          }}
        />
        <div className="line tools">
          <div className="row">
            <button
              className="round"
              aria-label="Task tools"
              title="Task tools"
              onClick={() => open('tools')}
            >
              <Plus />
            </button>
            <button className="repo" title={s.root} onClick={choose}>
              <FolderOpen />
              <span>{folder(s.root) || 'Select repository'}</span>
              <ChevronDown />
            </button>
          </div>
          <div className="row">
            <button className="availability" title="Agents" onClick={() => navigate('Agents')}>
              <i className={ready ? 'online' : ''} />
              {ready}
              <span className="label"> agent{ready === 1 ? '' : 's'}</span> ready
            </button>
            <button
              className="round"
              aria-label="Configure agents"
              title="Configure agents"
              onClick={() => open('config')}
            >
              <SlidersHorizontal />
            </button>
            <button
              className="round submit"
              aria-label="Review task"
              title={current ? 'Wait for the current run' : 'Review task'}
              disabled={!!current || !goal.trim()}
              onClick={requestRun}
            >
              <ArrowUp />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
  return (
    <>
      <GradientDefs />
      <Intro />
      {panelMode && (
        <aside ref={sidebar} tabIndex={-1} aria-label={panelMode === 'nav' ? 'Navigation' : 'Settings'}>
          {panelMode === 'nav' ? (
            <>
              <div className="brand">
                <img src="medusa.svg" width="26" height="26" alt="" />
                <span className="wordmark">Medusa</span>
                <button className="round" aria-label="Close menu" onClick={closePanel}>
                  <X />
                </button>
              </div>
              <button className="border new" onClick={() => draft()}>
                <SquarePen />
                New task
              </button>
              <div className="pages">
                <span className="nav-pill" ref={pill} aria-hidden />
                {pages
                  .filter((p) => p.name !== 'Team workspace' || currentPlan().team)
                  .map(({ name, icon: Icon }) => (
                    <button
                      key={name}
                      className={name === page ? 'chosen' : ''}
                      aria-current={page === name ? 'page' : undefined}
                      onClick={() => navigate(name)}
                    >
                      <Icon />
                      {name}
                      {name === 'Review' && all.some((r) => r.status === 'ready') && <i />}
                    </button>
                  ))}
              </div>
              {recent && (
                <>
                  <div className="navtitle">Recent runs</div>
                  <div className="recent" ref={recentList}>
                    {all.length ? (
                      all.map((r) => (
                        <button
                          key={r.id}
                          onClick={() => {
                            select(r.id)
                            navigate(pages[0].name)
                          }}
                        >
                          <i className="dot" data-status={r.status} aria-hidden />
                          <span title={r.goal}>{r.goal}</span>
                        </button>
                      ))
                    ) : (
                      <small>No runs yet</small>
                    )}
                  </div>
                </>
              )}
              <footer>
                <button onClick={() => setPanel('settings')}>
                  <Settings2 />
                  Settings
                  <ChevronRight />
                </button>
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
            </>
          ) : (
            <>
              <div className="brand">
                <button className="round" aria-label="Back to menu" onClick={() => setPanel('nav')}>
                  <ArrowLeft />
                </button>
                Settings
                <button className="round" aria-label="Close settings" onClick={closePanel}>
                  <X />
                </button>
              </div>
              <div className="preferences">
                <h3>Appearance</h3>
                <div className="mode">
                  <button aria-pressed={!dark} onClick={() => setTheme('light')}>
                    <Sun />
                    Light
                  </button>
                  <button aria-pressed={dark} onClick={() => setTheme('dark')}>
                    <Moon />
                    Dark
                  </button>
                </div>
                <h3>Theme</h3>
                {Object.entries({ warm: 'Warm', grove: 'Grove' }).map(([id, name]) => (
                  <button key={id} aria-pressed={palette === id} onClick={() => setPalette(id)}>
                    <span className={'sample ' + id} />
                    {name}
                    {palette === id && <span className="current">Active</span>}
                  </button>
                ))}
                <h3>Workspace</h3>
                <label>
                  Show recent runs
                  <input
                    type="checkbox"
                    checked={recent}
                    onChange={(e) => setHistory(e.target.checked ? 'show' : 'hide')}
                  />
                </label>
                <label>
                  Show task suggestions
                  <input
                    type="checkbox"
                    checked={prompts === 'show'}
                    onChange={(e) => setPrompts(e.target.checked ? 'show' : 'hide')}
                  />
                </label>
                <label>
                  Enter to review task
                  <input
                    type="checkbox"
                    checked={submitKey === 'Enter'}
                    onChange={(e) => setSubmitKey(e.target.checked ? 'Enter' : 'Ctrl+Enter')}
                  />
                </label>
                <small>
                  {submitKey === 'Enter' ? 'Shift+Enter adds a new line.' : 'Ctrl+Enter opens task review.'}
                </small>
                <button className="border" onClick={() => open('config')}>
                  <SlidersHorizontal />
                  Run settings
                  <ChevronRight />
                </button>
                <button className="border" onClick={() => open('phone')}>
                  <Smartphone />
                  Phone remote
                  <ChevronRight />
                </button>
                <button className="border" onClick={() => command(true)}>
                  <SearchIcon />
                  Commands
                  <kbd>Ctrl K</kbd>
                </button>
              </div>
            </>
          )}
        </aside>
      )}
      <main>
        <header>
          <div className="row">
            <button
              ref={menu}
              className="round"
              title="Menu"
              aria-label={panelMode ? 'Hide sidebar' : 'Open menu'}
              aria-expanded={!!panelMode}
              onClick={() => {
                if (panelMode) return closePanel()
                if (wide.matches) setPinned('open')
                setPanel('nav')
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round">
                <path d="M3 8h18M3 16h12" />
              </svg>
            </button>
            {home ? (
              <button className="model" aria-label="Run settings" onClick={() => open('config')}>
                Medusa <span>{lead}</span>
                <ChevronDown />
              </button>
            ) : (
              <button className="model" onClick={() => navigate(pages[0].name)}>
                <ArrowLeft />
                Tasks
              </button>
            )}
          </div>
          <div className="row">
            <button
              className="round"
              aria-label="Open settings"
              title="Settings"
              onClick={() => setPanel('settings')}
            >
              <Settings2 />
            </button>
            <button className="round" aria-label="New task" title="New task" onClick={() => draft()}>
              <SquarePen />
            </button>
            <button
              className="round"
              aria-label="More options"
              title="More options"
              onClick={() => open('more')}
            >
              <Ellipsis />
            </button>
          </div>
        </header>
        <div ref={feed} className={'body ' + (home ? 'home' : '')}>
          {home ? (
            run ? (
              <>
                <article className="conversation">
                  <h1 className="bubble">{run.goal}</h1>
                  <div className="row byline">
                    <img src="medusa.svg" alt="" width="24" height="24" />
                    Medusa
                  </div>
                  <div role="status" className="reply" key={run.status}>
                    {run.note || run.status}
                  </div>
                  {panel}
                  <Feed run={run} state={s} />
                </article>
                {dock}
              </>
            ) : (
              <div className="welcome">
                <div className="orbs" aria-hidden>
                  <i />
                  <i />
                  <i />
                </div>
                <div className="row greet">
                  <img src="medusa.svg" width="36" height="36" alt="" />
                  <Words text="What can I help with?" />
                </div>
                {dock}
                {prompts === 'show' && (
                  <div className="suggestions">
                    {suggestions.slice(0, expanded ? 5 : 3).map(({ icon: Icon, label, prompt }) => (
                      <button
                        key={label}
                        onClick={() => {
                          write(goal ? goal + '\n' + prompt : prompt)
                          input.current?.focus()
                        }}
                      >
                        <Icon />
                        {label}
                      </button>
                    ))}
                    {!expanded && <button onClick={() => expand(true)}>More</button>}
                  </div>
                )}
              </div>
            )
          ) : (
            <>
              <div className="line title">
                <div>
                  <h1>{page}</h1>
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
                ) : null}
              </div>
              <button className="repo" onClick={choose} title={s.root}>
                <FolderOpen />
                <span>{folder(s.root) || 'Select repository'}</span>
                <ChevronDown />
              </button>
              {page === 'Agents' && (
                <>
                  {grid()}
                  {run && <div className="section">{panel}</div>}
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
                    <b>Nothing to review yet</b>
                    <small>Finished runs land here with their changes and test results.</small>
                  </div>
                ))}
              {page === 'History' && (
                <History
                  state={s}
                  open={(id) => {
                    select(id)
                    navigate(pages[0].name)
                  }}
                />
              )}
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
                      <div className="empty">
                        <Sparkles />
                        <b>No measured runs yet</b>
                        <small>Unmeasured models start equally ranked.</small>
                      </div>
                    )}
                  </section>
                  <section className="panel card section">
                    <h2>Usage history</h2>
                    {s.history.length ? (
                      s.history.map((h, i) => (
                        <div key={i} className="line runtime">
                          <span>{date(h.at)}</span>
                          <b>{h.provider}</b>
                          {h.identity && <span>{h.identity}</span>}
                          <span>{leftLabel(h.limits)}</span>
                        </div>
                      ))
                    ) : (
                      <div className="empty">
                        <Activity />
                        <b>No quota readings yet</b>
                        <small>Refresh on the Agents page to take one.</small>
                      </div>
                    )}
                  </section>
                </>
              )}
              {page === 'Team workspace' && (
                <TeamPage
                  key={s.root}
                  root={s.root}
                  usePlan={(v) => {
                    draft(v)
                  }}
                />
              )}
            </>
          )}
        </div>
      </main>
      {modal ? (
        <Layer key={modal} close={() => open('')}>
          {['more', 'tools'].includes(modal) && (
            <Modal title={modal === 'more' ? 'Workspace' : 'Task tools'} close={() => open('')}>
              <div className="actions">
                <button
                  onClick={() => {
                    open('')
                    void choose()
                  }}
                >
                  <FolderOpen />
                  {s.root ? 'Change repository' : 'Select repository'}
                </button>
                <button onClick={() => open('config')}>
                  <SlidersHorizontal />
                  Run settings<small>{cfg.parallel} workers</small>
                </button>
                <button onClick={() => navigate('Agents')}>
                  <Boxes />
                  Agents
                </button>
                <button onClick={() => open('usage')}>
                  <Activity />
                  Usage
                </button>
                {modal === 'tools' ? (
                  <button
                    disabled={!goal.trim()}
                    onClick={() => {
                      open('')
                      void send('handoff', goal)
                    }}
                  >
                    <ArrowUpRight />
                    Copy task and open ChatGPT
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setTheme(dark ? 'light' : 'dark')
                    }}
                  >
                    {dark ? <Sun /> : <Moon />}
                    {dark ? 'Light mode' : 'Dark mode'}
                  </button>
                )}
              </div>
            </Modal>
          )}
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
              <Draft initial={cfg}>
                {(form, setForm) => {
                  const update = (v: Partial<Settings>) => setForm({ ...form, ...v })
                  const eligible = s.profiles.filter(
                    (p) =>
                      form.enabled.includes(p.id) &&
                      !reasonUnavailable(p, s.probes[p.provider], form.reserve),
                  )
                  return (
                    <>
                      {modal === 'start' && <p className="confirm-goal">{goal}</p>}
                      <p>{s.root || 'Choose a repository to save project defaults.'}</p>
                      <b>Allowed profiles</b>
                      {s.profiles
                        .filter((p) => !p.monitor)
                        .map((p) => (
                          <label className="row" key={p.id}>
                            <input
                              type="checkbox"
                              checked={form.enabled.includes(p.id)}
                              onChange={(e) =>
                                update({
                                  enabled: e.target.checked
                                    ? [...form.enabled, p.id]
                                    : form.enabled.filter((id) => id !== p.id),
                                })
                              }
                            />
                            {p.provider} · {p.label}{' '}
                            <em>{reasonUnavailable(p, s.probes[p.provider], form.reserve) || 'Ready'}</em>
                          </label>
                        ))}
                      <label>
                        Lead model
                        <select value={form.lead} onChange={(e) => update({ lead: e.target.value })}>
                          <option value="">Automatic · planning and review</option>
                          {s.profiles
                            .filter((p) => form.enabled.includes(p.id) && !p.monitor)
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
                          <select
                            value={form.parallel}
                            onChange={(e) => update({ parallel: +e.target.value })}
                          >
                            {Array.from({ length: currentPlan().workers }, (_, i) => (
                              <option key={i}>{i + 1}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Quota reserve
                          <select value={form.reserve} onChange={(e) => update({ reserve: +e.target.value })}>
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
                        <select value={form.test} onChange={(e) => update({ test: e.target.value })}>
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
                              if (await send('settings', form)) {
                                configure(undefined)
                                open('')
                              }
                            }}
                          >
                            Save project defaults
                          </button>
                          <button
                            className="primary"
                            onClick={() => {
                              configure(form)
                              open('')
                            }}
                          >
                            Apply once
                          </button>
                        </div>
                      ) : (
                        <>
                          <p>
                            <ShieldCheck /> Use trusted repositories only. Agents can edit files and run
                            tools. Selected providers receive project content and may bill according to native
                            settings. Worktrees do not isolate system access.
                          </p>
                          <button
                            disabled={
                              !eligible.length || (!!form.lead && !eligible.some((p) => p.id === form.lead))
                            }
                            className="submit wide"
                            onClick={() => start(form)}
                          >
                            {eligible.length ? 'Start run' : 'Configure an eligible profile first'}{' '}
                            <ArrowUp />
                          </button>
                        </>
                      )}
                    </>
                  )
                }}
              </Draft>
            </Modal>
          )}
          {modal === 'phone' && (
            <Modal title="Phone remote" close={() => open('')}>
              <RemoteSettings />
            </Modal>
          )}
          {toast}
        </Layer>
      ) : (
        toast
      )}
      <Palette open={commanding} close={() => command(false)} commands={commands} />
    </>
  )
}
// Apply the saved look before React's first commit, so a dark window never flashes the light theme.
document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'light'
document.documentElement.dataset.palette = localStorage.getItem('palette') ?? 'warm'
createRoot(document.getElementById('root')!).render(<App />)
