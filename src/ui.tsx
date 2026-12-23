import React, { useState, useEffect, useRef } from 'react'
import { useChange, useAfter, shake } from './motion'
import { createRoot } from 'react-dom/client'
import {
  SquarePen,
  Sun,
  Moon,
  FolderOpen,
  Paperclip,
  Bookmark,
  AlarmClock,
  ArrowUpRight,
  RefreshCw,
  Keyboard,
  SlidersHorizontal,
  Pause,
  GitBranch,
  Flag,
  Smartphone,
  Settings as Gear,
} from 'lucide-react'
// Stylesheets cascade in import order: modules and remote, ui, then shell, run and pages.
import { Palette, usePaletteHotkey, type Command as PaletteCommand } from './palette'
import { History } from './history'
import { RemoteSettings } from './remote-settings'
import { ConnectionsPage } from './connections-view'
import './ui.css'
import { Sidebar, Preferences, Header, Composer, suggestions } from './shell'
import { RunPanel, RunView } from './run-view'
import { StonePage } from './stone-page'
import { Title, Home, Tasks, Outputs, Desktop, Agents, Accounts, Intelligence, Tray, readyProfiles, noAgents } from './pages'
import { SharedBrowser } from './browser-view'
import { ShareRace, ShareRun } from './share-dialog'
import { Layer, Modal, Toast, StarPrompt, ProfileForm, RunForm, ScheduleForm, ShortcutSheet } from './dialogs'
import { keysFor, shortcutFor, shortcuts, type ShortcutId } from './shortcuts'
import { firstMerge, starKey } from './star'
import {
  desktopPages,
  destinations,
  folder,
  isWorking,
  outputRuns,
  placeFor,
  places,
  projectStatus,
  type MenuName,
  type ModalName,
  type OpenRun,
  type Page,
  type PanelMode,
  type RunOrigin,
} from './navigation'
import { tapped, transit } from './morph'
import { currentPlan } from './plan'
import { accessLevels, powers, coreProviders, type State, type Settings, type Profile, type Update } from './types'
import { rings } from './usage-rings'
import { TeamPage } from './team-ui'
import { accessLabels, accessTitle, refreshLabel } from './labels'
import { powerLabels, powerTitle } from './power'
import { Menu, type MenuItem } from './menu'
import { attachmentCount, type Attachment } from './attachments'
declare global {
  interface Window {
    medusa: {
      send: (op: string, data?: unknown) => Promise<any>
      listen: (k: string, fn: (v: any) => void) => void | (() => void)
    }
  }
}
const api = window.medusa
const tray = location.hash === '#tray'
const wide = matchMedia('(min-width: 760px)')
const rowsOf = (list: HTMLElement | null, id: string) =>
  Array.from(list?.querySelectorAll<HTMLElement>(`[data-run-id="${CSS.escape(id)}"]`) ?? [])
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
    [update, setUpdate] = useState<Update>({ version: '', status: 'idle' }),
    [page, go] = useState<Page>(location.hash === '#team-pool' && currentPlan().team ? 'Team workspace' : 'Chat'),
    [goal, write] = useState(''),
    // The composer holds a teammate's plan from the Team workspace: the run it starts always asks for approval.
    [fromTeam, setFromTeam] = useState(false),
    [attachments, setAttachments] = useState<Attachment[]>([]),
    [pickingFiles, setPickingFiles] = useState(false),
    [settings, configure] = useState<Settings>(),
    [modal, setModal] = useState<ModalName>(''),
    [error, warn] = useState(''),
    [editing, edit] = useState<Profile>(),
    // The run open in Chat, by ID: broadcasts replace the Run objects.
    [runId, select] = useState(''),
    // Where that run was opened from, `nth` being its row among that page's `of` rows for the run.
    [origin, setOrigin] = useState<RunOrigin & { nth: number; of: number }>(),
    [reviewId, review] = useState(''),
    [query, setQuery] = useState(''),
    [important, setImportant] = useState(true),
    [isWide, setWide] = useState(wide.matches),
    [mode, setMode] = usePreference('theme', 'dark'),
    [history, setHistory] = usePreference('recent', 'show'),
    [prompts, setPrompts] = usePreference('suggestions', 'show'),
    [submitKey, setSubmitKey] = usePreference('submitKey', 'Enter'),
    [pinned, setPinned] = usePreference('sidebar', 'open'),
    [panelMode, putPanel] = useState<PanelMode>(() => (wide.matches && pinned === 'open' ? 'nav' : '')),
    [commanding, setCommanding] = useState(false),
    [menu, setMenu] = useState<MenuName>(''),
    [pending, setPending] = useState('')
  const moreButton = useRef<HTMLButtonElement>(null)
  const toolsButton = useRef<HTMLButtonElement>(null)
  const accessButton = useRef<HTMLButtonElement>(null)
  const powerButton = useRef<HTMLButtonElement>(null)
  const draftGeneration = useRef(0)
  // Clearing the composer ends the teammate's draft, so your own next goal keeps your approvals setting.
  useEffect(() => {
    if (!goal.trim()) setFromTeam(false)
  }, [goal])
  const slow = useAfter(!s)
  // Dialogs, menus and the palette turn out of the button that opened them, and back into it.
  const shownLayer = useRef({ modal: '' as ModalName, menu: '' as MenuName, palette: false })
  const opener = useRef<Element>(undefined)
  const layer = (selector: string, show: boolean, was: boolean, change: () => void, returnTo?: HTMLElement | null) => {
    if (show && !was) opener.current = tapped()
    const home = returnTo ?? opener.current
    transit(change, {
      look: 'sheet',
      from: was ? document.querySelector(selector) : home,
      to: () => (show ? document.querySelector(selector) : home),
      then: returnTo ? () => returnTo.focus({ preventScroll: true }) : undefined,
    })
  }
  const open = (next: ModalName) => {
    const was = shownLayer.current.modal
    if (was === next) return
    shownLayer.current.modal = next
    layer('.modal', !!next, !!was, () => setModal(next))
  }
  const openMenu = (next: MenuName) => {
    const was = shownLayer.current.menu
    if (was === next) return
    shownLayer.current.menu = next
    layer('.menu', !!next, !!was, () => setMenu(next))
  }
  const command = (show: boolean) => {
    if (shownLayer.current.palette === show) return
    shownLayer.current.palette = show
    layer('.palette', show, !show, () => setCommanding(show))
  }
  // Settings grows out of what opened it (its row, the gear, a menu) into the panel, and shrinks back into its row.
  const setPanel = (next: PanelMode) => {
    const panel = sidebar.current
    const row = () => sidebar.current?.querySelector<HTMLElement>('footer button[data-settings]')
    const opening = next === 'settings'
    const from = opening ? (tapped() ?? document.querySelector('.palette, .menu')) : panel?.ariaLabel === 'Settings' ? panel : undefined
    transit(() => putPanel(next), { look: 'panel', from, to: () => (opening ? sidebar.current : row()) })
  }
  const setTheme = (next: string) => transit(() => setMode(next), { look: 'theme' })
  usePaletteHotkey(() => command(!shownLayer.current.palette && !document.querySelector('dialog[open]')))
  // The keyboard shortcuts (shortcuts.ts). Not while a dialog or the palette is open, which take the keys.
  const shortcutRun = useRef<(id: Exclude<ShortcutId, 'palette'>) => void>(undefined)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const id = shortcutFor(e)
      if (!id || e.defaultPrevented || shownLayer.current.palette || document.querySelector('dialog[open]')) return
      e.preventDefault()
      shortcutRun.current?.(id)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
  const dark = mode !== 'light'
  const recent = history === 'show'
  const sidebar = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const closePanel = () => {
    // Wide: the panel narrows to its rail in one CSS movement (shell.css), and the page widens with it.
    if (wide.matches && panelMode === 'nav') {
      putPanel('')
      setPinned('closed')
      return toggle.current?.focus()
    }
    transit(
      () => {
        putPanel('')
        if (wide.matches) setPinned('closed')
      },
      { look: 'panel', then: () => toggle.current?.focus() },
    )
  }
  useEffect(() => {
    const resize = () => {
      setWide(wide.matches)
      putPanel(wide.matches && pinned === 'open' ? 'nav' : '')
    }
    wide.addEventListener('change', resize)
    return () => wide.removeEventListener('change', resize)
  }, [pinned])
  React.useLayoutEffect(() => {
    if (!panelMode) return
    sidebar.current?.scrollTo(0, 0)
    if (panelMode === 'nav' && wide.matches) return
    // A frame later, after the command palette has handed focus back.
    const id = requestAnimationFrame(() => sidebar.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [panelMode])
  const input = useRef<HTMLTextAreaElement>(null)
  // The page's scrolling region and the open run's, which lies over it.
  const under = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const scroll = useRef(0)
  const all = s ? s.runs.filter((r) => r.root === s.root) : []
  const opened = all.find((r) => r.id === runId)
  const shown = page === 'Chat' ? opened : undefined
  const below: Page | '' = shown ? '' : page
  const current = all.find(isWorking)
  const outputs = outputRuns(all)
  // The run under review stays until another is picked, even once cancelled, so its buttons never change runs.
  const reviewed = all.find((r) => r.id === reviewId) ?? outputs[0]
  useEffect(() => {
    if (page === 'Outputs' && reviewed) review(reviewed.id)
  }, [page, reviewed?.id, reviewId])
  const navigate = (to: Page) => {
    const change = () => {
      open('')
      if (!wide.matches) putPanel('')
      // Chat again, on an open run, goes Home as on the phone.
      if (to === 'Chat' && page === 'Chat') select('')
      // Each visit starts at the first ready run, unless the one picked earlier is still waiting.
      if (to === 'Outputs' && reviewed?.status !== 'ready') review('')
      go(to)
    }
    // Already there: nothing moves.
    if (to === page && !shown) return change()
    // What was pressed turns into the page: a sidebar place, a Desktop row, a menu or the palette it was picked in,
    // else the page's own place in the sidebar. The page you leave shrinks back into its own place there.
    const place = (p: Page) => sidebar.current?.querySelector(`.pages button[data-place="${placeFor(p)}"]`)
    const from = tapped() ?? document.querySelector('.palette, .menu') ?? place(to)
    const leaving = (shown ? surface : under).current
    const left = placeFor(page)
    transit(change, {
      look: 'page',
      from,
      to: () => under.current,
      leave: leaving,
      into: () => (left !== placeFor(to) ? place(page) : undefined),
    })
  }
  // The main process asks for pages too (the tray); it must reach this render's navigate, not the first one's.
  const latestNavigate = useRef(navigate)
  latestNavigate.current = navigate
  // The row a run was opened from. One gone from its group (a merged run leaves Important) has no stand-in: its twin
  // further down is another place.
  const originRow = () => {
    if (!origin || origin.source?.isConnected) return origin?.source
    const rows = rowsOf(under.current, origin.id)
    return rows.length === origin.of ? rows[origin.nth] : undefined
  }
  React.useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  React.useLayoutEffect(() => {
    if (!below) return
    under.current?.scrollTo(0, scroll.current)
    scroll.current = 0
  }, [below])
  // Focus left on a control that went away or is covered moves to the region that replaced it.
  React.useLayoutEffect(() => {
    const at = document.activeElement
    if (s && !tray && (!at || at === document.body || at.closest('[inert]')))
      (shown ? surface : under).current?.focus({ preventScroll: true })
  }, [page, shown?.id])
  // The star prompt: once, after a run is seen turning merged, unless it was already answered.
  const [askStar, setAskStar] = useState(false)
  const lastRuns = useRef<State['runs']>(undefined)
  useEffect(() => {
    if (!s) return
    if (!tray && !localStorage.getItem(starKey) && firstMerge(lastRuns.current, s.runs)) setAskStar(true)
    lastRuns.current = s.runs
  }, [s?.runs])
  useEffect(() => {
    const stop = [
      api.listen('state', set),
      api.listen('page', (to: Page) => latestNavigate.current(to)),
      api.listen('update', setUpdate),
    ]
    api.send('state').then(set)
    api.send('update').then(setUpdate)
    const key = (e: KeyboardEvent) => {
      // The palette and the menus take their own Escape.
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (!document.querySelector('dialog[open]')) {
          if (wide.matches) {
            if (sidebar.current?.ariaLabel === 'Settings') setPanel('nav')
          } else if (sidebar.current) closePanel()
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
  if (!s) return slow ? <Opening /> : null
  const state = s
  async function send(op: string, data?: unknown) {
    try {
      warn('')
      const result = await api.send(op, data)
      // Run again opens the new run, as a start from the composer does.
      if (op === 'again')
        transit(
          () => {
            navigate('Chat')
            select(result)
          },
          { look: 'page', from: tapped(), to: () => surface.current },
        )
      return true
    } catch (e) {
      warn((e as Error).message)
      return false
    }
  }
  const cfg = settings || s.settings
  const inspected = below === 'Outputs' ? reviewed : below === 'Agents' ? (current ?? opened ?? all[0]) : undefined
  const active = readyProfiles(s, cfg)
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
    open('profile')
  }
  const star = askStar && (
    <StarPrompt
      star={() => send('star')}
      close={() => {
        localStorage.setItem(starKey, 'answered')
        setAskStar(false)
      }}
    />
  )
  const toast = (error && <Toast key={error} text={error} close={() => warn((e) => (e === error ? '' : e))} />) || star
  if (tray) return <Tray state={s} send={send} refresh={refresh} toast={toast} />
  const runProps = { state: s, send, pending, setPending }
  const panel = inspected && <RunPanel key={inspected.id} run={inspected} {...runProps} />
  async function choose() {
    try {
      if (!(await api.send('select'))) return false
      // Another repository: the project capsule opens into its page, and this one's page sinks away.
      transit(
        () => {
          configure(undefined)
          select('')
          setOrigin(undefined)
          review('')
          setQuery('')
        },
        {
          look: 'page',
          from: document.querySelector('header .project'),
          to: () => under.current,
          leave: (shown ? surface : under).current,
        },
      )
      return true
    } catch (e) {
      warn((e as Error).message)
      return false
    }
  }
  const start = async (settings: Settings) => {
    if (!state.root) return void (await choose())
    setPending('start')
    warn('')
    try {
      // The composer's pills (approvals, thinking power) are what count, even if Run settings were opened before.
      const id: string = await api.send('start', {
        goal,
        settings: { ...settings, access: fromTeam ? 'ask' : s.settings.access, power: s.settings.power },
        attachments: attachments.map(({ id }) => id),
        from: fromTeam ? 'team' : undefined,
      })
      write((now) => (now === goal ? '' : now))
      setAttachments((now) => (now === attachments ? [] : now))
      configure(undefined)
      // The confirm dialog turns into the run it started.
      transit(
        () => {
          setOrigin(undefined)
          navigate('Chat')
          select(id)
        },
        { look: 'sheet', from: document.querySelector('.modal'), to: () => surface.current },
      )
    } catch (e) {
      configure(settings)
      warn((e as Error).message)
    }
    setPending('')
  }
  const openRun: OpenRun = (id, from) => {
    const run = all.find((r) => r.id === id)
    if (!run) {
      // History matches folders loosely, so it can list a run this exact repository path does not own.
      const root = state.runs.find((r) => r.id === id)?.root
      return warn(
        root ? 'This run belongs to ' + root + '. Select that repository to open it.' : 'This run is no longer available.',
      )
    }
    if (shown?.id === id) return open('')
    const opened = {
      page,
      id,
      scrollTop: shown ? 0 : (under.current?.scrollTop ?? 0),
      source: from,
      nth: from ? rowsOf(under.current, id).indexOf(from) : -1,
      of: rowsOf(under.current, id).length,
    }
    transit(
      () => {
        if (!wide.matches) putPanel('')
        open('')
        setOrigin(opened)
        go('Chat')
        select(id)
      },
      { look: 'page', from: from ?? tapped(), to: () => surface.current },
    )
  }
  const back = () => {
    const leaving = page
    transit(
      () => {
        open('')
        if (shown) scroll.current = origin?.scrollTop ?? 0
        go(shown ? (origin?.page ?? 'Chat') : 'Desktop')
        select('')
      },
      {
        look: 'page',
        from: (shown ? surface : under).current,
        to: () => (shown ? originRow() : under.current?.querySelector(`[data-go="${leaving}"]`)),
        then: () => {
          if (!shown || document.activeElement?.matches('input, textarea')) return
          ;(originRow() ?? under.current)?.focus({ preventScroll: true })
        },
      },
    )
  }
  const requestRun = async () => {
    if (current || pickingFiles || !goal.trim()) return
    if (!state.root && !(await choose())) return
    open('start')
  }
  function draft(text = '', team = false) {
    ++draftGeneration.current
    if (pickingFiles) void api.send('cancelAttachmentPick').catch(() => {})
    discardAttachments(attachments)
    const change = () => {
      navigate('Chat')
      select('')
      write(text)
      setFromTeam(team && !!text)
      setAttachments([])
    }
    const focus = () => input.current?.focus()
    // Already home: only the words change.
    if (page === 'Chat' && !shown) return void (change(), requestAnimationFrame(focus))
    // New run turns into Home, and the page you leave goes back into its place in the sidebar.
    const place = (p: Page) => sidebar.current?.querySelector(`.pages button[data-place="${placeFor(p)}"]`)
    transit(change, {
      look: 'page',
      from: tapped() ?? document.querySelector('.palette, .menu') ?? place('Chat'),
      to: () => under.current,
      leave: (shown ? surface : under).current,
      into: () => (placeFor(page) !== 'Chat' ? place(page) : undefined),
      then: focus,
    })
  }
  function append(prompt: string) {
    const next = goal ? goal + '\n' + prompt : prompt
    if (next.length > 8000) return warn('That starter does not fit: a task can be up to 8,000 characters.')
    write(next)
    input.current?.focus()
  }
  async function addFiles() {
    if (pickingFiles) return
    const generation = draftGeneration.current
    setPickingFiles(true)
    warn('')
    try {
      const picked: Attachment[] = await api.send('pickAttachments', attachments.map(({ id }) => id))
      if (generation !== draftGeneration.current) {
        discardAttachments(picked)
      } else if (picked.length) {
        setAttachments((files) => [...files, ...picked])
      }
    } catch (error) {
      if (generation === draftGeneration.current) warn((error as Error).message)
    } finally {
      setPickingFiles(false)
      if (generation === draftGeneration.current) input.current?.focus()
    }
  }
  function discardAttachments(files: Attachment[]) {
    if (files.length) void api.send('discardAttachments', files.map(({ id }) => id)).catch(() => {})
  }
  const lead = s.profiles.find((p) => p.id === cfg.lead)?.provider ?? 'Auto'
  const ready = new Set(active.map((p) => p.provider)).size
  const toReview = all.filter((r) => r.status === 'ready').length
  const team = currentPlan().team
  const reachable = destinations.filter((d) => [...places.map((p) => p.name), ...desktopPages(team)].includes(d.name))
  // Pausing acts on the run on screen when there is one, else on the one working.
  const pausable = shown ?? inspected ?? current
  const toggleSidebar = () => {
    if (panelMode) return closePanel()
    if (!wide.matches) return setPanel('nav')
    setPinned('open')
    putPanel('nav')
  }
  const goTo: Partial<Record<ShortcutId, Page>> = { chat: 'Chat', tasks: 'Tasks', outputs: 'Outputs', desktop: 'Desktop', usage: 'Accounts' }
  shortcutRun.current = (id) => {
    const to = goTo[id]
    if (to) return reachable.some((d) => d.name === to) ? navigate(to) : undefined
    if (id === 'new') return draft()
    if (id === 'refresh') return void send('refresh')
    if (id === 'settings') return setPanel('settings')
    if (id === 'sidebar') return toggleSidebar()
    if (id === 'shortcuts') return open('shortcuts')
  }
  const pageKeys: Partial<Record<Page, string>> = Object.fromEntries(
    Object.entries(goTo).map(([id, page]) => [page, keysFor(id as ShortcutId)]),
  )
  const commands: PaletteCommand[] = [
    { id: 'new', label: 'New run', hint: keysFor('new'), icon: SquarePen, run: () => draft() },
    ...reachable.map((p) => ({ id: 'go ' + p.name, label: 'Go to ' + p.name, hint: pageKeys[p.name], icon: p.icon, run: () => navigate(p.name) })),
    { id: 'settings', label: 'Settings', hint: keysFor('settings'), icon: Gear, run: () => setPanel('settings') },
    { id: 'shortcuts', label: 'Keyboard shortcuts', hint: keysFor('shortcuts'), icon: Keyboard, run: () => open('shortcuts') },
    { id: 'repo', label: 'Select repository', hint: folder(s.root), icon: FolderOpen, run: choose },
    { id: 'refresh', label: 'Refresh usage', hint: keysFor('refresh'), icon: RefreshCw, run: () => send('refresh') },
    { id: 'config', label: 'Run settings', icon: SlidersHorizontal, run: () => open('config') },
    { id: 'race', label: 'Race two agents', icon: Flag, run: () => navigate('Intelligence') },
    { id: 'phone', label: 'Phone remote', icon: Smartphone, run: () => open('phone') },
    {
      id: 'theme',
      label: dark ? 'Switch to light mode' : 'Switch to dark mode',
      icon: dark ? Sun : Moon,
      run: () => setTheme(dark ? 'light' : 'dark'),
    },
    ...(pausable && ['active', 'planning'].includes(pausable.status)
      ? [{ id: 'pause', label: 'Pause run', hint: pausable.goal, icon: Pause, run: () => send('pause', { run: pausable.id }) }]
      : []),
    ...all.slice(0, 8).map((r) => ({
      id: 'run ' + r.id,
      label: 'Open run: ' + r.goal.slice(0, 60),
      hint: r.status,
      icon: GitBranch,
      run: () => openRun(r.id),
    })),
  ]
  // Desktop dropdowns: More, Task tools and the sidebar's plan picker.
  const menus: Record<Exclude<MenuName, ''>, MenuItem[]> = {
    more: [
      { id: 'new', label: 'New run', icon: SquarePen, run: () => draft() },
      ...reachable.map((p) => ({
        id: 'go ' + p.name,
        label: p.name === 'Accounts' ? 'Account usage' : p.name,
        icon: p.icon,
        run: () => navigate(p.name),
      })),
      {
        id: 'repo',
        label: s.root ? 'Change repository' : 'Select repository',
        icon: FolderOpen,
        hint: folder(s.root),
        run: () => void choose(),
      },
      { id: 'config', label: 'Run settings', icon: SlidersHorizontal, hint: cfg.parallel + ' workers', run: () => open('config') },
      { id: 'settings', label: 'Settings', icon: Gear, run: () => setPanel('settings') },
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
        id: 'add-file',
        label: 'Add file',
        icon: Paperclip,
        disabled: pickingFiles || attachments.length >= attachmentCount,
        hint: attachments.length >= attachmentCount ? '5 files max' : undefined,
        run: () => void addFiles(),
      },
      ...suggestions.map(({ label, icon, prompt }) => ({ id: label, label, icon, run: () => append(prompt) })),
      {
        id: 'save-goal',
        label: (s.settings.saved ?? []).includes(goal.trim()) ? 'Saved' : 'Save this goal',
        icon: Bookmark,
        disabled: !goal.trim() || (s.settings.saved ?? []).includes(goal.trim()),
        run: () => void send('keep', { goal, on: true }),
      },
      {
        id: 'schedule',
        label: 'Schedule this goal',
        icon: AlarmClock,
        disabled: !goal.trim(),
        run: () => open('schedule'),
      },
      {
        id: 'handoff',
        label: 'Copy task and open ChatGPT',
        icon: ArrowUpRight,
        disabled: !goal.trim(),
        run: () => void send('handoff', goal),
      },
      { id: 'config', label: 'Run settings', icon: SlidersHorizontal, run: () => open('config') },
    ],
    // Saved with the project's settings, so each repository keeps its own level.
    access: accessLevels.map((level) => ({
      id: level,
      ...accessLabels[level],
      checked: (fromTeam ? 'ask' : (s.settings.access ?? 'auto')) === level,
      warn: level === 'full',
      ...(fromTeam && level !== 'ask' ? { disabled: true, detail: "Plans from teammates always ask first" } : {}),
      run: () => void send('settings', { ...s.settings, access: level }),
    })),
    // Also the project's: the next run, from here or the phone, picks its models by it (power.ts).
    power: powers.map((level) => ({
      id: level,
      ...powerLabels[level],
      checked: (s.settings.power ?? 'high') === level,
      run: () => void send('settings', { ...s.settings, power: level }),
    })),
  }
  const menuAnchors = {
    more: { button: moreButton, label: 'More options' },
    tools: { button: toolsButton, label: 'Task tools' },
    access: { button: accessButton, label: 'Approvals' },
    power: { button: powerButton, label: 'Thinking power' },
  }
  const pickReview = (id: string) => {
    if (id !== reviewed?.id)
      transit(() => review(id), {
        look: 'sheet',
        from: tapped(),
        to: () => document.querySelector('.review'),
        leave: document.querySelector('.review'),
      })
  }
  const pageBody = (
    <>
      {below === 'Chat' && (
        <Home
          runs={all}
          suggestions={prompts === 'show'}
          openRun={openRun}
          append={append}
          saved={s.settings.saved ?? []}
          schedules={s.settings.schedules ?? []}
          startSaved={(g) => {
            write(g)
            open('start')
          }}
          forget={(g) => void send('keep', { goal: g, on: false })}
          unschedule={(id) => void send('unschedule', id)}
          setup={noAgents(s.probes) ? { checking: s.refreshing, recheck: () => void send('refresh') } : undefined}
        />
      )}
      {below === 'Tasks' && (
        <Tasks
          runs={all}
          query={query}
          setQuery={setQuery}
          expanded={important}
          setExpanded={setImportant}
          openRun={openRun}
        />
      )}
      {below === 'Outputs' && (
        <Outputs runs={outputs} selected={reviewed} select={pickReview} openRun={openRun} panel={panel} />
      )}
      {below === 'Desktop' && (
        <Desktop team={team} navigate={navigate} phone={() => open('phone')} settings={() => setPanel('settings')} />
      )}
      {below === 'Agents' && (
        <Agents state={s} cfg={cfg} current={current} editProfile={editProfile} refresh={refresh} panel={panel} />
      )}
      {below === 'Accounts' && <Accounts state={s} send={send} editProfile={editProfile} refresh={refresh} />}
      {below === 'Intelligence' && (
        <Intelligence state={s} send={send} shareRace={() => open('shareRace')} review={() => navigate('Outputs')} />
      )}
      {below === 'Connections' && <ConnectionsPage state={s} />}
      {below === 'Browser' && <SharedBrowser state={s} send={send} />}
      {below === 'Set in stone' && <StonePage state={s} send={send} open={openRun} />}
      {below === 'History' && (
        <>
          <Title page="History" />
          <History state={s} open={openRun} />
        </>
      )}
      {(below === 'Team settings' || below === 'Team workspace') && (
        <>
          <Title page={below} />
          <TeamPage
            key={below + ':' + s.root}
            root={s.root}
            usePlan={(plan, own) => draft(plan, !own)}
            pool={below === 'Team workspace'}
            navigate={navigate}
          />
        </>
      )}
    </>
  )
  return (
    <>
      {panelMode && !isWide && <div className="scrim" onClick={closePanel} />}
      {(panelMode || isWide) && (
        <aside
          ref={sidebar}
          tabIndex={-1}
          className={panelMode ? undefined : 'rail'}
          aria-label={panelMode === 'settings' ? 'Settings' : 'Navigation'}
        >
          {panelMode !== 'settings' ? (
            <Sidebar
              rail={!panelMode}
              page={page}
              runs={all}
              recent={recent}
              readyCount={toReview}
              navigate={navigate}
              openRun={openRun}
              draft={draft}
              settings={() => setPanel('settings')}
              close={closePanel}
              update={update}
              act={(step) => void send('update', step)}
              usage={rings(s.probes, coreProviders)}
            />
          ) : (
            <Preferences
              dark={dark}
              recent={recent}
              suggestions={prompts === 'show'}
              enter={submitKey === 'Enter'}
              setTheme={setTheme}
              setRecent={(show) => setHistory(show ? 'show' : 'hide')}
              setSuggestions={(show) => setPrompts(show ? 'show' : 'hide')}
              setEnter={(enabled) => setSubmitKey(enabled ? 'Enter' : 'Ctrl+Enter')}
              config={() => open('config')}
              phone={() => open('phone')}
              commands={() => command(true)}
              back={() => setPanel('nav')}
              close={closePanel}
              update={update}
              act={(step) => void send('update', step)}
            />
          )}
        </aside>
      )}
      <main data-place={placeFor(page)} inert={!!panelMode && !isWide}>
        <Header
          root={s.root}
          status={projectStatus(all, shown)}
          panel={panelMode}
          rail={isWide && !panelMode}
          toggle={toggleSidebar}
          toggleRef={toggle}
          choose={choose}
          back={shown || !places.some((p) => p.name === page) ? back : undefined}
          draft={draft}
          settings={() => setPanel('settings')}
          moreRef={moreButton}
          moreOpen={menu === 'more'}
          toggleMore={() => openMenu(shownLayer.current.menu === 'more' ? '' : 'more')}
        />
        <div className="stage">
          <div
            ref={under}
            tabIndex={-1}
            hidden={!below}
            className={below ? 'body' + (below === 'Chat' ? ' home' : '') : undefined}
          >
            {pageBody}
          </div>
          {shown && (
            <div key={shown.id} ref={surface} tabIndex={-1} className="body run-layer">
              <RunView run={shown} share={() => open('share')} {...runProps} />
            </div>
          )}
        </div>
        {(page === 'Chat' || page === 'Tasks') && (
          <Composer
            root={s.root}
            goal={goal}
            attachments={attachments}
            pickingFiles={pickingFiles}
            removeAttachment={(file) => {
              discardAttachments([file])
              setAttachments((files) => files.filter(({ id }) => id !== file.id))
              input.current?.focus()
            }}
            write={write}
            current={current}
            ready={ready}
            lead={lead}
            submitKey={submitKey}
            input={input}
            toolsRef={toolsButton}
            toolsOpen={menu === 'tools'}
            toggleTools={() => openMenu(shownLayer.current.menu === 'tools' ? '' : 'tools')}
            access={fromTeam ? 'ask' : (s.settings.access ?? 'auto')}
            accessRef={accessButton}
            accessOpen={menu === 'access'}
            toggleAccess={() => openMenu(shownLayer.current.menu === 'access' ? '' : 'access')}
            power={s.settings.power ?? 'high'}
            powerRef={powerButton}
            powerOpen={menu === 'power'}
            togglePower={() => openMenu(shownLayer.current.menu === 'power' ? '' : 'power')}
            configure={() => open('config')}
            agents={() => navigate('Agents')}
            requestRun={requestRun}
          />
        )}
      </main>
      {modal ? (
        <Layer key={modal} close={() => open('')}>
          {modal === 'profile' && editing && (
            <ProfileForm state={s} initial={editing} link={!editing.id} send={send} close={() => open('')} />
          )}
          {(modal === 'config' || modal === 'start') && (
            <RunForm
              state={s}
              cfg={cfg}
              goal={goal}
              attachments={attachments}
              confirm={modal === 'start'}
              pending={pending}
              send={send}
              configure={configure}
              start={start}
              close={() => open('')}
            />
          )}
          {modal === 'share' && shown && <ShareRun run={shown} send={send} close={() => open('')} />}
          {modal === 'shareRace' && s.race && <ShareRace race={s.race} send={send} close={() => open('')} />}
          {modal === 'shortcuts' && <ShortcutSheet list={shortcuts} close={() => open('')} />}
          {modal === 'phone' && (
            <Modal side title="Phone remote" close={() => open('')}>
              <RemoteSettings />
            </Modal>
          )}
          {modal === 'schedule' && (
            <ScheduleForm
              goal={goal}
              close={() => open('')}
              schedule={async (at, daily) => {
                const ok = await send('schedule', { goal, at, daily })
                if (ok) write('')
                return ok
              }}
            />
          )}
          {toast}
        </Layer>
      ) : (
        toast
      )}
      {menu && (
        <Menu
          key={menu}
          anchor={menuAnchors[menu].button.current}
          label={menuAnchors[menu].label}
          title={menu === 'access' ? accessTitle : menu === 'power' ? powerTitle : undefined}
          items={menus[menu]}
          close={() => openMenu('')}
        />
      )}
      <Palette open={commanding} close={() => command(false)} commands={commands} />
    </>
  )
}
// Apply the saved look before React's first commit, so a window never flashes the other mode. Medusa is the only
// palette now: a saved Warm or Grove moves to it, while the saved light or dark mode stays.
const palette = localStorage.getItem('palette')
if (palette !== null && palette !== 'medusa') localStorage.setItem('palette', 'medusa')
document.documentElement.dataset.theme = localStorage.getItem('theme') === 'light' ? 'light' : 'dark'
document.documentElement.dataset.palette = 'medusa'
createRoot(document.getElementById('root')!).render(<App />)
