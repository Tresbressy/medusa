import React, { useState, useEffect, useRef } from 'react'
import { useChange, useAfter, shake, ease, ms } from './motion'
import { gsap } from 'gsap'
import { createRoot } from 'react-dom/client'
import {
  SquarePen,
  Sun,
  Moon,
  FolderOpen,
  ArrowUpRight,
  RefreshCw,
  SlidersHorizontal,
  Pause,
  GitBranch,
  Smartphone,
  Settings as Gear,
} from 'lucide-react'
// Stylesheets cascade in import order: modules and remote, ui, then shell, run and pages.
import { Palette, usePaletteHotkey, type Command as PaletteCommand } from './palette'
import { History } from './history'
import { RemoteSettings } from './remote-settings'
import './ui.css'
import { Sidebar, Preferences, Header, Composer, suggestions } from './shell'
import { RunPanel, RunView } from './run-view'
import { Title, Home, Tasks, Outputs, Desktop, Agents, Accounts, Intelligence, Tray, readyProfiles } from './pages'
import { Layer, Modal, Toast, ProfileForm, RunForm } from './dialogs'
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
import { runTransition, type RunTransition } from './run-motion'
import { currentPlan } from './plan'
import type { State, Settings, Profile } from './types'
import { TeamPage } from './team-ui'
import { refreshLabel } from './labels'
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
const tray = location.hash === '#tray'
const wide = matchMedia('(min-width: 760px)')
// The colour a row is seen on: its own background, or the nearest opaque one behind it.
function ground(el: HTMLElement): string {
  const color = getComputedStyle(el).backgroundColor
  return /rgba|\//.test(color) && el.parentElement ? ground(el.parentElement) : color
}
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
    [page, go] = useState<Page>('Chat'),
    [goal, write] = useState(''),
    [settings, configure] = useState<Settings>(),
    [modal, open] = useState<ModalName>(''),
    [error, warn] = useState(''),
    [editing, edit] = useState<Profile>(),
    // The run open in Chat, by ID: broadcasts replace the Run objects.
    [runId, select] = useState(''),
    // Where that run was opened from, `nth` being its row among that page's `of` rows for the run.
    [origin, setOrigin] = useState<RunOrigin & { nth: number; of: number }>(),
    // While a run grows out of its row or shrinks back, the run and its origin page are both on screen.
    [morph, setMorph] = useState<{ id: string; back: boolean; fresh?: boolean }>(),
    [reviewId, review] = useState(''),
    [query, setQuery] = useState(''),
    [important, setImportant] = useState(true),
    [isWide, setWide] = useState(wide.matches),
    [mode, setTheme] = usePreference('theme', 'dark'),
    [history, setHistory] = usePreference('recent', 'show'),
    [prompts, setPrompts] = usePreference('suggestions', 'show'),
    [submitKey, setSubmitKey] = usePreference('submitKey', 'Enter'),
    [pinned, setPinned] = usePreference('sidebar', 'open'),
    [panelMode, setPanel] = useState<PanelMode>(() => (wide.matches && pinned === 'open' ? 'nav' : '')),
    [commanding, command] = useState(false),
    [menu, openMenu] = useState<MenuName>(''),
    [pending, setPending] = useState('')
  const moreButton = useRef<HTMLButtonElement>(null)
  const toolsButton = useRef<HTMLButtonElement>(null)
  const slow = useAfter(!s)
  usePaletteHotkey(() => command((v) => !v && !document.querySelector('dialog[open]')))
  const dark = mode !== 'light'
  const recent = history === 'show'
  const sidebar = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const closePanel = () => {
    setPanel('')
    if (wide.matches) setPinned('closed')
    requestAnimationFrame(() => toggle.current?.focus())
  }
  useEffect(() => {
    const resize = () => {
      setWide(wide.matches)
      setPanel(wide.matches && pinned === 'open' ? 'nav' : '')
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
  const transition = useRef<RunTransition>(undefined)
  const source = useRef<{ source: DOMRect; radius: number; color: string; height?: number }>(undefined)
  const scroll = useRef(0)
  const all = s ? s.runs.filter((r) => r.root === s.root) : []
  const opened = all.find((r) => r.id === runId)
  const shown = page === 'Chat' ? opened : undefined
  const layered = shown ?? all.find((r) => r.id === morph?.id)
  const below: Page | '' = !shown ? page : morph ? (origin?.page ?? 'Chat') : ''
  const current = all.find(isWorking)
  const outputs = outputRuns(all)
  // The run under review stays until another is picked, even once cancelled, so its buttons never change runs.
  const reviewed = all.find((r) => r.id === reviewId) ?? outputs[0]
  useEffect(() => {
    if (page === 'Outputs' && reviewed) review(reviewed.id)
  }, [page, reviewed?.id, reviewId])
  // Ends a transition where it stands; whatever the state says next is drawn at rest.
  const settle = () => {
    transition.current?.kill()
    transition.current = source.current = undefined
    setMorph(undefined)
  }
  const navigate = (to: Page) => {
    settle()
    open('')
    if (!wide.matches) setPanel('')
    // Chat again, on an open run, goes Home as on the phone.
    if (to === 'Chat' && page === 'Chat') select('')
    // Each visit starts at the first ready run, unless the one picked earlier is still waiting.
    if (to === 'Outputs' && reviewed?.status !== 'ready') review('')
    go(to)
  }
  const focusRow = () => {
    if (document.activeElement?.matches('input, textarea') || !origin) return
    const rows = rowsOf(under.current, origin.id)
    // A row gone from its group (a merged run leaves Important) must not hand focus to its twin further down.
    const row = origin.source?.isConnected ? origin.source : rows.length === origin.of ? rows[origin.nth] : under.current
    row?.focus({ preventScroll: true })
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
  React.useLayoutEffect(() => {
    if (!morph) return
    if (!surface.current || !under.current) return settle()
    if (!transition.current) {
      if (!source.current) return settle()
      source.current.height = surface.current.clientHeight
      transition.current = runTransition({
        ...source.current,
        surface: surface.current,
        underlay: under.current,
        opened: () => setMorph(undefined),
        closed: () => {
          settle()
          focusRow()
        },
      })
    }
    if (!morph.back) return transition.current.open()
    // The row must still be where the run grew from; otherwise close at once rather than fly to another card.
    if (morph.fresh) {
      const now = (
        origin?.source?.isConnected ? origin.source : rowsOf(under.current, morph.id)[origin?.nth ?? -1]
      )?.getBoundingClientRect()
      const { source: was, height } = source.current!
      const near = (a: number, b: number) => Math.abs(a - b) <= 12
      if (
        !now ||
        !near(now.top, was.top) ||
        !near(now.left, was.left) ||
        !near(now.width, was.width) ||
        !near(surface.current.clientHeight, height!)
      )
        return transition.current.finish(false)
    }
    transition.current.back()
  }, [morph])
  useEffect(() => {
    const stop = [api.listen('state', set), api.listen('page', navigate)]
    api.send('state').then(set)
    const key = (e: KeyboardEvent) => {
      // The palette and the menus take their own Escape.
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (!document.querySelector('dialog[open]')) {
          if (wide.matches) setPanel((current) => (current === 'settings' ? 'nav' : current))
          else if (sidebar.current) closePanel()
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
  useChange(below, () => {
    if (under.current && below && !morph)
      gsap.fromTo(
        under.current,
        { opacity: 0, y: 10 },
        { opacity: 1, y: 0, duration: ms.enter, ease, overwrite: true, clearProps: 'opacity,transform' },
      )
  })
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
  const toast = error && <Toast key={error} text={error} close={() => warn((e) => (e === error ? '' : e))} />
  if (tray) return <Tray state={s} send={send} refresh={refresh} toast={toast} />
  const runProps = { state: s, send, pending, setPending }
  const panel = inspected && <RunPanel key={inspected.id} run={inspected} {...runProps} />
  async function choose() {
    try {
      if (!(await api.send('select'))) return false
      settle()
      configure(undefined)
      select('')
      setOrigin(undefined)
      review('')
      setQuery('')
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
      const id: string = await api.send('start', { goal, settings })
      write((now) => (now === goal ? '' : now))
      configure(undefined)
      setOrigin(undefined)
      navigate('Chat')
      select(id)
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
    if (!wide.matches) setPanel('')
    open('')
    if (shown?.id === id) return
    go('Chat')
    select(id)
    // Picked again while it was closing: the same transition turns round.
    if (morph?.back && morph.id === id) return setMorph({ id, back: false })
    settle()
    setOrigin({
      page,
      id,
      scrollTop: shown ? 0 : (under.current?.scrollTop ?? 0),
      source: from,
      nth: from ? rowsOf(under.current, id).indexOf(from) : -1,
      of: rowsOf(under.current, id).length,
    })
    if (!from || shown) return
    // A page still fading in is put at rest first, so the row is measured where it stays.
    gsap.killTweensOf(under.current)
    gsap.set(under.current, { clearProps: 'opacity,transform' })
    source.current = {
      source: from.getBoundingClientRect(),
      radius: parseFloat(getComputedStyle(from).borderTopLeftRadius),
      color: ground(from),
    }
    setMorph({ id, back: false })
  }
  const back = () => {
    if (!shown) return navigate('Desktop')
    open('')
    if (!morph) scroll.current = origin?.scrollTop ?? 0
    go(origin?.page ?? 'Chat')
    select('')
    if (transition.current) setMorph({ id: shown.id, back: true, fresh: !morph })
    else requestAnimationFrame(focusRow)
  }
  const requestRun = async () => {
    if (current || !goal.trim()) return
    if (!state.root && !(await choose())) return
    open('start')
  }
  function draft(text = '') {
    navigate('Chat')
    select('')
    write(text)
    requestAnimationFrame(() => input.current?.focus())
  }
  function append(prompt: string) {
    const next = goal ? goal + '\n' + prompt : prompt
    if (next.length > 8000) return warn('That starter does not fit: a task can be up to 8,000 characters.')
    write(next)
    input.current?.focus()
  }
  const lead = s.profiles.find((p) => p.id === cfg.lead)?.provider ?? 'Auto'
  const ready = new Set(active.map((p) => p.provider)).size
  const toReview = all.filter((r) => r.status === 'ready').length
  const team = currentPlan().team
  const reachable = destinations.filter((d) => [...places.map((p) => p.name), ...desktopPages(team)].includes(d.name))
  // Pausing acts on the run on screen when there is one, else on the one working.
  const pausable = shown ?? inspected ?? current
  const commands: PaletteCommand[] = [
    { id: 'new', label: 'New run', icon: SquarePen, run: () => draft() },
    ...reachable.map((p) => ({ id: 'go ' + p.name, label: 'Go to ' + p.name, icon: p.icon, run: () => navigate(p.name) })),
    { id: 'settings', label: 'Settings', icon: Gear, run: () => setPanel('settings') },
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
  // Desktop dropdowns: the header's More menu and the composer's + menu.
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
      ...suggestions.map(({ label, icon, prompt }) => ({ id: label, label, icon, run: () => append(prompt) })),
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
  const pageBody = (
    <>
      {below === 'Chat' && (
        <Home runs={all} suggestions={prompts === 'show'} openRun={openRun} append={append} />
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
        <Outputs runs={outputs} selected={reviewed} select={review} openRun={openRun} panel={panel} />
      )}
      {below === 'Desktop' && (
        <Desktop team={team} navigate={navigate} phone={() => open('phone')} settings={() => setPanel('settings')} />
      )}
      {below === 'Agents' && (
        <Agents state={s} cfg={cfg} current={current} editProfile={editProfile} refresh={refresh} panel={panel} />
      )}
      {below === 'Accounts' && <Accounts state={s} send={send} editProfile={editProfile} refresh={refresh} />}
      {below === 'Intelligence' && <Intelligence state={s} />}
      {below === 'History' && (
        <>
          <Title page="History" />
          <History state={s} open={openRun} />
        </>
      )}
      {below === 'Team workspace' && (
        <>
          <Title page="Team workspace" />
          <TeamPage key={s.root} root={s.root} usePlan={draft} />
        </>
      )}
    </>
  )
  return (
    <>
      {panelMode && !isWide && <div className="scrim" onClick={closePanel} />}
      {panelMode && (
        <aside ref={sidebar} tabIndex={-1} aria-label={panelMode === 'nav' ? 'Navigation' : 'Settings'}>
          {panelMode === 'nav' ? (
            <Sidebar
              page={page}
              runs={all}
              recent={recent}
              readyCount={toReview}
              navigate={navigate}
              openRun={openRun}
              draft={draft}
              settings={() => setPanel('settings')}
              close={closePanel}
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
            />
          )}
        </aside>
      )}
      <main data-place={placeFor(page)} inert={!!panelMode && !isWide}>
        <Header
          root={s.root}
          status={projectStatus(all, shown)}
          panel={panelMode}
          toggle={() => {
            if (panelMode) return closePanel()
            if (wide.matches) setPinned('open')
            setPanel('nav')
          }}
          toggleRef={toggle}
          choose={choose}
          back={shown || !places.some((p) => p.name === page) ? back : undefined}
          draft={draft}
          settings={() => setPanel('settings')}
          moreRef={moreButton}
          moreOpen={menu === 'more'}
          toggleMore={() => openMenu(menu === 'more' ? '' : 'more')}
        />
        <div className="stage">
          {/* Kept mounted but empty behind an open run: the transition reverses onto this same element. */}
          <div
            ref={under}
            tabIndex={-1}
            hidden={!below}
            inert={!!shown}
            className={below ? 'body' + (below === 'Chat' ? ' home' : '') : undefined}
          >
            {pageBody}
          </div>
          {layered && (
            <div key={layered.id} ref={surface} tabIndex={-1} inert={!shown} className="body run-layer">
              <RunView run={layered} {...runProps} />
            </div>
          )}
        </div>
        {/* Stays through a transition, so the stage keeps the size the run was measured at. */}
        {(page === 'Chat' || page === 'Tasks' || morph) && (
          <Composer
            root={s.root}
            goal={goal}
            write={write}
            current={current}
            ready={ready}
            lead={lead}
            submitKey={submitKey}
            input={input}
            toolsRef={toolsButton}
            toolsOpen={menu === 'tools'}
            toggleTools={() => openMenu(menu === 'tools' ? '' : 'tools')}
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
              confirm={modal === 'start'}
              pending={pending}
              send={send}
              configure={configure}
              start={start}
              close={() => open('')}
            />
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
// Apply the saved look before React's first commit, so a window never flashes the other mode. Medusa is the only
// palette now: a saved Warm or Grove moves to it, while the saved light or dark mode stays.
const palette = localStorage.getItem('palette')
if (palette !== null && palette !== 'medusa') localStorage.setItem('palette', 'medusa')
document.documentElement.dataset.theme = localStorage.getItem('theme') === 'light' ? 'light' : 'dark'
document.documentElement.dataset.palette = 'medusa'
createRoot(document.getElementById('root')!).render(<App />)
