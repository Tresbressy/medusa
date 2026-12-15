import React, { useState, useEffect, useRef } from 'react'
import { useMotion, useChange, useAfter, enter, leave, shake, moving, stagger, ease, ms } from './motion'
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
  Wrench,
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
  Pencil,
  Settings as Gear,
  PanelLeft,
  Check,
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
import { runActions, refreshLabel, taskMeta, reviewCount, type RunOp } from './labels'
import { Menu, type MenuItem } from './menu'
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
// The command each provider's native CLI answers to.
const cli: Record<Provider, string> = {
  Codex: 'codex',
  'Claude Code': 'claude',
  Antigravity: 'agy',
  Cursor: 'cursor-agent',
  ChatGPT: 'web',
}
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
    icon: Wrench,

    prompt: 'Refactor the following code while preserving its behavior: ',
  },
  {
    label: 'Investigate',
    icon: Search,

    prompt: 'Find the cause of this issue and implement a fix: ',
  },
]
// A centered dialog for decisions (confirm a run); `side` docks it to the right edge for forms and settings,
// so the page they change stays in view beside it.
function Modal({
  title,
  close,
  side,
  children,
}: {
  title: string
  close: () => void
  side?: boolean
  children: React.ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  useMotion(
    ref,
    // Side sheets slide in from the right; below 681 px they are bottom sheets and rise like the others.
    (el) =>
      enter(
        el,
        side && matchMedia('(min-width: 681px)').matches
          ? { x: 24, y: 0, duration: ms.sheet }
          : { scale: 0.97, y: 12, duration: ms.sheet },
      ),
    [],
  )
  return (
    <div
      className={'overlay' + (side ? ' side' : '')}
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
// Shown only when the first state takes longer than 300 ms: the shape of the window, not a spinner.
function Opening() {
  return (
    <div className="opening" role="status">
      <span className="sr-only">Opening your workspace</span>
      {wide.matches && (
        <div className="skeleton-side" aria-hidden>
          {[60, 80, 70, 75, 65, 72].map((w, i) => (
            <i key={i} style={{ width: w + '%' }} />
          ))}
        </div>
      )}
      <div className="skeleton-main" aria-hidden>
        <i className="skeleton-title" />
        <i className="skeleton-card" />
        <i className="skeleton-card short" />
      </div>
    </div>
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
    [link, bind] = useState(false),
    [mode, setTheme] = usePreference('theme', 'light'),
    [palette, setPalette] = usePreference('palette', 'warm'),
    [history, setHistory] = usePreference('recent', 'show'),
    [prompts, setPrompts] = usePreference('suggestions', 'show'),
    [submitKey, setSubmitKey] = usePreference('submitKey', 'Enter'),
    [pinned, setPinned] = usePreference('sidebar', 'open'),
    [panelMode, setPanel] = useState(() => (wide.matches && pinned === 'open' ? 'nav' : '')),
    [expanded, expand] = useState(false),
    [commanding, command] = useState(false),
    [menu, openMenu] = useState<'' | 'more' | 'tools'>(''),
    [pending, setPending] = useState('')
  const moreButton = useRef<HTMLButtonElement>(null)
  const toolsButton = useRef<HTMLButtonElement>(null)
  const slow = useAfter(!s)
  usePaletteHotkey(() => command((v) => !v && !document.querySelector('dialog[open]')))
  const dark = mode === 'dark'
  const recent = history === 'show'
  const sidebar = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const closePanel = () => {
    setPanel('')
    if (wide.matches) setPinned('closed')
    requestAnimationFrame(() => toggle.current?.focus())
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
  useMotion(recentList, (el) => void stagger(el.children), [panelMode === 'nav', !!s])
  const workerGrid = useRef<HTMLDivElement>(null)
  useMotion(workerGrid, (el) => void stagger(el.children), [page, !!s])
  if (!s) return slow ? <Opening /> : null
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
      aria-label={tray ? refreshLabel(s.refreshing) : undefined}
      title={tray ? refreshLabel(s.refreshing) : undefined}
      aria-busy={s.refreshing}
      disabled={s.refreshing}
      onClick={() => send('refresh')}
    >
      <RefreshCw />
      {!tray && refreshLabel(s.refreshing)}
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
              aria-label={'Edit ' + p.provider + ' profile'}
              title={'Edit ' + p.provider + ' profile'}
              onClick={() => (tray ? send('show', 'Accounts') : editProfile(p))}
            >
              <Pencil />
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
              Open usage page <ExternalLink />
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
  const icons: Record<RunOp, React.ComponentType> = {
    open: FolderOpen,
    pause: Pause,
    resume: Play,
    cancel: Square,
    merge: GitPullRequest,
  }
  function controls(r: Run) {
    return (
      <div className="row wrap">
        {runActions(r).map(({ op, label, busy, tone }) => {
          const Icon = icons[op]
          const waiting = pending === r.id + op
          return (
            <button
              key={op}
              className={tone === 'danger' ? 'border danger' : tone}
              aria-busy={waiting}
              disabled={!!pending && pending.startsWith(r.id)}
              onClick={async () => {
                setPending(r.id + op)
                await send(op, { run: r.id })
                setPending('')
              }}
            >
              <Icon />
              {waiting ? busy : label}
            </button>
          )
        })}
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
            <button
              className="card worker"
              key={p.id}
              title={'Configure ' + p.provider}
              onClick={() => editProfile(p)}
            >
              <div className="line">
                <Logo name={p.provider} />
                <span
                  key={t?.status || why || 'ready'}
                  className={'pill ' + (t ? 'busy' : !why ? 'ok' : '')}
                >
                  <i />
                  {t
                    ? 'Working'
                    : !q
                      ? 'Not checked'
                      : !q.installed
                        ? 'Not installed'
                        : why
                          ? 'Needs setup'
                          : 'Ready'}
                </span>
              </div>
              <h3>
                {p.provider} <code>{cli[p.provider]}</code>
              </h3>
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
        {run.branch} · {run.settings.test} · {tasks.filter((t) => t.status === 'accepted').length} of{' '}
        {tasks.length} tasks accepted
      </small>
      {tasks.map((t) => (
        <details key={t.id}>
          <summary>
            <span className="pill" data-status={t.status}>
              {t.status}
            </span>{' '}
            {t.title}{' '}
            <em>{taskMeta(run.profiles.find((p) => p.id === t.worker)?.provider, t.minutes)}</em>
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
                Open task in editor <ArrowUpRight />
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
    setPending('start')
    const ok = await send('start', { goal, settings })
    setPending('')
    if (ok) {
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
  const toReview = all.filter((r) => r.status === 'ready').length
  const navOpen = panelMode === 'nav'
  const commands: PaletteCommand[] = [
    { id: 'new', label: 'New task', icon: SquarePen, run: () => draft() },
    ...pages.map((p) => ({ id: 'go ' + p.name, label: 'Go to ' + p.name, icon: p.icon, run: () => navigate(p.name) })),
    { id: 'repo', label: 'Select repository', hint: folder(s.root), icon: FolderOpen, run: choose },
    { id: 'refresh', label: 'Refresh usage', icon: RefreshCw, run: () => send('refresh') },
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
  // Desktop dropdowns: the header's More menu and the composer's + menu.
  const menus: Record<'more' | 'tools', MenuItem[]> = {
    more: [
      {
        id: 'repo',
        label: s.root ? 'Change repository' : 'Select repository',
        icon: FolderOpen,
        hint: folder(s.root),
        run: () => void choose(),
      },
      { id: 'config', label: 'Run settings', icon: SlidersHorizontal, hint: cfg.parallel + ' workers', run: () => open('config') },
      { id: 'usage', label: 'Account usage', icon: Activity, run: () => navigate('Accounts') },
      { id: 'phone', label: 'Phone remote', icon: Smartphone, run: () => open('phone') },
      {
        id: 'theme',
        label: dark ? 'Switch to light mode' : 'Switch to dark mode',
        icon: dark ? Sun : Moon,
        run: () => setTheme(dark ? 'light' : 'dark'),
      },
    ],
    tools: [
      {
        id: 'handoff',
        label: 'Copy task and open ChatGPT',
        icon: ArrowUpRight,
        disabled: !goal.trim(),
        run: () => void send('handoff', goal),
      },
      { id: 'config', label: 'Run settings', icon: SlidersHorizontal, run: () => open('config') },
    ],
  }
  const dock = (
    <div className="dock">
      <div className="composer">
        <textarea
          ref={input}
          rows={1}
          aria-label="Task for your agents"
          placeholder={current ? 'Draft your next task' : 'Describe a task for your agents'}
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
              ref={toolsButton}
              className="round"
              aria-label="Task tools"
              title="Task tools"
              aria-haspopup="menu"
              aria-expanded={menu === 'tools'}
              onClick={() => openMenu(menu === 'tools' ? '' : 'tools')}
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
            <button className="availability" title="Go to Agents" onClick={() => navigate('Agents')}>
              <i className={ready ? 'online' : ''} />
              {ready}
              <span className="label"> agent{ready === 1 ? '' : 's'}</span> ready
            </button>
            <button
              className="round"
              aria-label="Run settings"
              title="Run settings"
              onClick={() => open('config')}
            >
              <SlidersHorizontal />
            </button>
            <button
              className="round submit"
              aria-label="Review and start run"
              title={current ? 'Wait for the current run to finish' : 'Review and start run'}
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
      {panelMode && (
        <aside ref={sidebar} tabIndex={-1} aria-label={panelMode === 'nav' ? 'Navigation' : 'Settings'}>
          {panelMode === 'nav' ? (
            <>
              <div className="brand">
                <img src="medusa.svg" width="26" height="26" alt="" />
                <span className="wordmark">Medusa</span>
                <button className="round close-nav" aria-label="Hide sidebar" onClick={closePanel}>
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
                      {name === 'Review' && toReview > 0 && (
                        <>
                          <span className="count" aria-hidden>
                            {toReview}
                          </span>
                          <span className="sr-only">, {reviewCount(toReview)}</span>
                        </>
                      )}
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
                          <span className="sr-only">, {r.status}</span>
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
                  <Gear />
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
                    {palette === id && <Check className="current" aria-hidden />}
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
                  Enter opens run review
                  <input
                    type="checkbox"
                    checked={submitKey === 'Enter'}
                    onChange={(e) => setSubmitKey(e.target.checked ? 'Enter' : 'Ctrl+Enter')}
                  />
                </label>
                <small>
                  {submitKey === 'Enter' ? 'Shift+Enter adds a new line.' : 'Ctrl+Enter opens run review.'}
                </small>
                <h3>More</h3>
                <button onClick={() => open('config')}>
                  <SlidersHorizontal />
                  Run settings
                  <ChevronRight />
                </button>
                <button onClick={() => open('phone')}>
                  <Smartphone />
                  Phone remote
                  <ChevronRight />
                </button>
                <button onClick={() => command(true)}>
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
              ref={toggle}
              className="round"
              title={panelMode ? 'Hide sidebar' : 'Show sidebar'}
              aria-label={panelMode ? 'Hide sidebar' : 'Show sidebar'}
              aria-expanded={!!panelMode}
              onClick={() => {
                if (panelMode) return closePanel()
                if (wide.matches) setPinned('open')
                setPanel('nav')
              }}
            >
              <PanelLeft />
            </button>
            {home ? (
              <button className="model" title="Run settings" onClick={() => open('config')}>
                Medusa <span>Lead: {lead}</span>
                <ChevronDown />
              </button>
            ) : (
              !navOpen && (
                <button className="model" onClick={() => navigate(pages[0].name)}>
                  <ArrowLeft />
                  Back to Tasks
                </button>
              )
            )}
          </div>
          <div className="row">
            {/* With the sidebar open these live there; the header keeps only what the sidebar lacks. */}
            {!panelMode && (
              <button
                className="round"
                aria-label="Open settings"
                title="Settings"
                onClick={() => setPanel('settings')}
              >
                <Gear />
              </button>
            )}
            {!navOpen && (
              <button className="round" aria-label="New task" title="New task" onClick={() => draft()}>
                <SquarePen />
              </button>
            )}
            <button
              ref={moreButton}
              className="round"
              aria-label="More options"
              title="More options"
              aria-haspopup="menu"
              aria-expanded={menu === 'more'}
              onClick={() => openMenu(menu === 'more' ? '' : 'more')}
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
                <div className="row greet">
                  <img src="medusa.svg" width="36" height="36" alt="" />
                  <h1>What should your agents work on?</h1>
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
                    {!expanded && <button onClick={() => expand(true)}>More suggestions</button>}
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
              {/* Only pages whose content belongs to one repository show which one. */}
              {['Agents', 'Review', 'History', 'Team workspace'].includes(page) && (
                <button className="repo" onClick={choose} title={s.root}>
                  <FolderOpen />
                  <span>{folder(s.root) || 'Select repository'}</span>
                  <ChevronDown />
                </button>
              )}
              {page === 'Agents' && (
                <>
                  {grid()}
                  {run && <div className="section">{panel}</div>}
                </>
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
                        <ChartNoAxesCombined />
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
          {modal === 'profile' && editing && (
            <Modal side title={editing.id ? 'Edit ' + editing.provider + ' profile' : 'Add profile'} close={() => open('')}>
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
            <Modal side={modal === 'config'} title={modal === 'start' ? 'Confirm run' : 'Run settings'} close={() => open('')}>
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
                            Save as project default
                          </button>
                          <button
                            className="primary"
                            onClick={() => {
                              configure(form)
                              open('')
                            }}
                          >
                            Use for next run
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
                            aria-busy={pending === 'start'}
                            disabled={
                              pending === 'start' ||
                              !eligible.length ||
                              (!!form.lead && !eligible.some((p) => p.id === form.lead))
                            }
                            className="submit wide"
                            onClick={() => start(form)}
                          >
                            {pending === 'start'
                              ? 'Starting run'
                              : eligible.length
                                ? 'Start run'
                                : 'Turn on a ready profile first'}{' '}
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
            <Modal side title="Phone remote" close={() => open('')}>
              <RemoteSettings />
            </Modal>
          )}
          {toast}
        </Layer>
      ) : (
        toast
      )}
      {menu && (
        <Menu
          key={menu}
          anchor={menu === 'more' ? moreButton.current : toolsButton.current}
          label={menu === 'more' ? 'More options' : 'Task tools'}
          items={menus[menu]}
          close={() => openMenu('')}
        />
      )}
      <Palette open={commanding} close={() => command(false)} commands={commands} />
    </>
  )
}
// Apply the saved look before React's first commit, so a dark window never flashes the light theme.
document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'light'
document.documentElement.dataset.palette = localStorage.getItem('palette') ?? 'warm'
createRoot(document.getElementById('root')!).render(<App />)
