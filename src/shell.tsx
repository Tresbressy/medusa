import React, { useRef } from 'react'
import { gsap } from 'gsap'
import {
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
  ChevronDown,
  Plus,
  File,
  X,
  SlidersHorizontal,
  ArrowUp,
  Monitor,
  ChevronRight,
  Smartphone,
  Search as SearchIcon,
  Settings as Gear,
  PanelLeft,
  Check,
  Download,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Gauge,
  Mic,
} from 'lucide-react'
import './shell.css' // before run-view, which brings its own sheet: shell, then run
import { useMotion, moving, stagger, ease, ms } from './motion'
import {
  folder,
  placeFor,
  places,
  statusWords,
  type DraftGoal,
  type Navigate,
  type OpenRun,
  type Page,
  type PanelMode,
} from './navigation'
import { accessLabels, reviewCount } from './labels'
import { powerLabels } from './power'
import { RunMark } from './run-view'
import type { Access, Power, Run, Update } from './types'
import type { Attachment } from './attachments'
import { useVoice } from './voice'
export const suggestions = [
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
// One button through the whole update: check, download while the app stays usable, restart. The sidebar shows it
// only when there is something to install; Settings always does.
function UpdateButton({ update, act }: { update: Update; act: (step: 'check' | 'download' | 'restart') => void }) {
  const { status, next, percent = 0 } = update
  const busy = status === 'checking' || status === 'downloading'
  return (
    <button
      className={['available', 'ready'].includes(status) ? 'update primary' : 'update'}
      aria-busy={busy}
      disabled={busy}
      onClick={() => act(status === 'available' ? 'download' : status === 'ready' ? 'restart' : 'check')}
    >
      {status === 'available' || status === 'downloading' ? <Download /> : <RefreshCw />}
      <span className="label">
        {status === 'idle' && 'Check for updates'}
        {status === 'checking' && 'Checking for updates'}
        {status === 'latest' && 'Up to date. Check again'}
        {status === 'available' && `Download update ${next}`}
        {status === 'downloading' && `Downloading update ${percent}%`}
        {status === 'ready' && 'Restart to update'}
      </span>
    </button>
  )
}
// The navigation panel's contents; App owns the <aside> around them. Closed on a wide window it stays as a rail:
// the same rows, narrowed to their icons, so closing it is one movement and nothing disappears.
let listed = false
export function Sidebar({
  rail = false,
  page,
  runs,
  recent,
  readyCount,
  navigate,
  openRun,
  draft,
  settings,
  close,
  update,
  act,
}: {
  rail?: boolean
  page: Page
  runs: Run[]
  recent: boolean
  readyCount: number
  navigate: Navigate
  openRun: OpenRun
  draft: DraftGoal
  settings: () => void
  close: () => void
  update: Update
  act: React.ComponentProps<typeof UpdateButton>['act']
}) {
  // The selected background slides between places; a Desktop page keeps Desktop selected.
  const place = placeFor(page)
  const pill = useRef<HTMLSpanElement>(null)
  const pillPage = useRef('')
  React.useLayoutEffect(() => {
    const el = pill.current
    const to = el?.parentElement?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!el) return void (pillPage.current = '')
    const at = { y: to?.offsetTop || 0, opacity: to ? 1 : 0 }
    if (to && pillPage.current && pillPage.current !== place && moving())
      gsap.to(el, { ...at, duration: ms.enter, ease, overwrite: true })
    else gsap.set(el, { ...at, overwrite: true })
    pillPage.current = to ? place : ''
  }, [place])
  const recentList = useRef<HTMLDivElement>(null)
  // Only as the app opens: later the whole sidebar slides in, and rows still fading would leave holes in it.
  useMotion(recentList, (el) => {
    if (!listed) stagger(el.children)
    listed = true
  }, [])
  return (
    <>
      <div className="brand">
        <img src="medusa.svg" width="26" height="26" alt="" />
        <span className="wordmark">Medusa</span>
        <button className="round close-nav" aria-label="Hide sidebar" onClick={close}>
          <X />
        </button>
      </div>
      <button className="border new" title={rail ? 'New run' : undefined} onClick={() => draft()}>
        <SquarePen />
        <span className="label">New run</span>
      </button>
      <div className="pages">
        <span className="nav-pill" ref={pill} aria-hidden />
        {places.map(({ name, icon: Icon }) => (
          <button
            key={name}
            data-place={name}
            className={name === place ? 'chosen' : ''}
            aria-current={name === place ? 'page' : undefined}
            title={rail ? name : undefined}
            onClick={() => navigate(name)}
          >
            <Icon />
            <span className="label">{name}</span>
            {name === 'Outputs' && readyCount > 0 && (
              <>
                <span className="count" aria-hidden>
                  {readyCount}
                </span>
                <span className="sr-only">, {reviewCount(readyCount)}</span>
              </>
            )}
          </button>
        ))}
      </div>
      {recent && (
        <div className="sidebar-recent" inert={rail}>
          <div className="navtitle">Recent runs</div>
          <div className="recent" ref={recentList}>
            {runs.length ? (
              runs.map((r) => (
                <button key={r.id} data-run-id={r.id} onClick={(e) => openRun(r.id, e.currentTarget)}>
                  <RunMark status={r.status} />
                  <span className="goal" title={r.goal}>
                    {r.goal}
                  </span>
                  <small className={['blocked', 'paused', 'ready'].includes(r.status) ? '' : 'sr-only'}>
                    {r.status === 'ready' ? 'Ready' : statusWords[r.status]}
                  </small>
                </button>
              ))
            ) : (
              <small>No runs yet</small>
            )}
          </div>
        </div>
      )}
      <footer>
        {['available', 'downloading', 'ready'].includes(update.status) && <UpdateButton update={update} act={act} />}
        <button data-settings="" title={rail ? 'Settings' : undefined} onClick={settings}>
          <Gear />
          <span className="label">Settings</span>
          <ChevronRight />
        </button>
        <div className="row" inert={rail}>
          <div className="machine">
            <Monitor />
          </div>
          <div>
            <b>Local workspace</b>
            <small>Windows · v{update.version}</small>
          </div>
        </div>
      </footer>
    </>
  )
}
// The settings panel's contents, in the same <aside>.
function Diagnostics() {
  const [state, setState] = React.useState<{ enabled: boolean; available: boolean }>()
  const [error, setError] = React.useState(false)
  const update = (value?: boolean) => {
    window.medusa.send('diagnostics', value).then(result => {
      setState(result)
      setError(false)
    }).catch(() => setError(true))
  }
  React.useEffect(() => update(), [])
  return <>
    <h3>Privacy &amp; diagnostics</h3>
    <label>Send crash reports
      <input type="checkbox" checked={state?.enabled ?? false} disabled={!state?.available}
        onChange={e => update(e.target.checked)} />
    </label>
    <small>{error ? 'Could not save diagnostics settings.' : state && !state.available ?
      'Crash reporting is unavailable in this build.' :
      'Share error category, version and platform with Sentry. No prompts, files or credentials. Turn off anytime.'}</small>
  </>
}

export function Preferences({
  dark,
  recent,
  suggestions,
  enter,
  setTheme,
  setRecent,
  setSuggestions,
  setEnter,
  config,
  phone,
  commands,
  back,
  close,
  update,
  act,
}: {
  dark: boolean
  recent: boolean
  suggestions: boolean
  enter: boolean
  setTheme: (mode: 'light' | 'dark') => void
  setRecent: (show: boolean) => void
  setSuggestions: (show: boolean) => void
  setEnter: (enabled: boolean) => void
  config: () => void
  phone: () => void
  commands: () => void
  back: () => void
  close: () => void
  update: Update
  act: React.ComponentProps<typeof UpdateButton>['act']
}) {
  return (
    <>
      <div className="brand">
        <button className="round" aria-label="Back to menu" onClick={back}>
          <ArrowLeft />
        </button>
        Settings
        <button className="round" aria-label="Close settings" onClick={close}>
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
        <p className="theme">
          Medusa
          <Check aria-hidden />
        </p>
        <h3>Workspace</h3>
        <label>
          Show recent runs
          <input
            type="checkbox"
            checked={recent}
            onChange={(e) => setRecent(e.target.checked)}
          />
        </label>
        <label>
          Show task suggestions
          <input
            type="checkbox"
            checked={suggestions}
            onChange={(e) => setSuggestions(e.target.checked)}
          />
        </label>
        <label>
          Enter opens run review
          <input
            type="checkbox"
            checked={enter}
            onChange={(e) => setEnter(e.target.checked)}
          />
        </label>
        <small>
          {enter ? 'Shift+Enter adds a new line.' : 'Ctrl+Enter opens run review.'}
        </small>
        <Diagnostics />
        <h3>More</h3>
        <button onClick={config}>
          <SlidersHorizontal />
          Run settings
          <ChevronRight />
        </button>
        <button onClick={phone}>
          <Smartphone />
          Phone remote
          <ChevronRight />
        </button>
        <button onClick={commands}>
          <SearchIcon />
          Commands
          <kbd>Ctrl K</kbd>
        </button>
        <h3>Updates</h3>
        <UpdateButton update={update} act={act} />
        <small>You have version {update.version}.</small>
      </div>
    </>
  )
}
// Floating capsules: the sidebar toggle and Back, the project with its live line, then New run, Settings and More.
export function Header({
  root,
  status,
  panel,
  rail,
  toggle,
  toggleRef,
  choose,
  back,
  draft,
  settings,
  moreRef,
  moreOpen,
  toggleMore,
}: {
  root: string
  status: string
  panel: PanelMode
  rail: boolean
  toggle: () => void
  toggleRef: React.RefObject<HTMLButtonElement | null>
  choose: () => Promise<boolean>
  back?: () => void
  draft: DraftGoal
  settings: () => void
  moreRef: React.RefObject<HTMLButtonElement | null>
  moreOpen: boolean
  toggleMore: () => void
}) {
  const name = folder(root)
  return (
    <header>
      <div className="capsule">
        <button
          ref={toggleRef}
          className="round"
          title={panel ? 'Hide sidebar' : 'Show sidebar'}
          aria-label={panel ? 'Hide sidebar' : 'Show sidebar'}
          aria-expanded={!!panel}
          onClick={toggle}
        >
          <PanelLeft />
        </button>
        {back && (
          <button className="round" title="Back" aria-label="Back" onClick={back}>
            <ArrowLeft />
          </button>
        )}
      </div>
      <button className="capsule project" title={root} aria-description="Change repository" onClick={choose}>
        <span className="initial" aria-hidden>
          {name?.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase() ?? 'M'}
        </span>
        <span className="project-text">
          <b>{name || 'Select repository'}</b>
          <small>{status}</small>
        </span>
        <ChevronDown />
      </button>
      <div className="capsule">
        {/* With the sidebar open these live there; the header keeps only what the sidebar lacks. */}
        {panel !== 'nav' && !rail && (
          <button className="round" aria-label="New run" title="New run" onClick={() => draft()}>
            <SquarePen />
          </button>
        )}
        {!panel && !rail && (
          <button className="round gear" aria-label="Open settings" title="Settings" onClick={settings}>
            <Gear />
          </button>
        )}
        <button
          ref={moreRef}
          className="round"
          aria-label="More options"
          title="More options"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={toggleMore}
        >
          <Ellipsis />
        </button>
      </div>
    </header>
  )
}
// The one composer, docked under Chat and Tasks.
export function Composer({
  root,
  goal,
  attachments,
  pickingFiles,
  removeAttachment,
  write,
  current,
  ready,
  lead,
  submitKey,
  input,
  toolsRef,
  toolsOpen,
  toggleTools,
  access,
  accessRef,
  accessOpen,
  toggleAccess,
  power,
  powerRef,
  powerOpen,
  togglePower,
  configure,
  agents,
  requestRun,
}: {
  root: string
  goal: string
  attachments: Attachment[]
  pickingFiles: boolean
  removeAttachment: (file: Attachment) => void
  write: (goal: string) => void
  current?: Run
  ready: number
  lead: string
  submitKey: string
  input: React.RefObject<HTMLTextAreaElement | null>
  toolsRef: React.RefObject<HTMLButtonElement | null>
  toolsOpen: boolean
  toggleTools: () => void
  access: Access
  accessRef: React.RefObject<HTMLButtonElement | null>
  accessOpen: boolean
  toggleAccess: () => void
  power: Power
  powerRef: React.RefObject<HTMLButtonElement | null>
  powerOpen: boolean
  togglePower: () => void
  configure: () => void
  agents: () => void
  requestRun: () => Promise<void>
}) {
  const voice = useVoice(goal, write)
  return (
    <div className="dock">
      <button className="availability" title="Go to Agents" onClick={agents}>
        <i className={ready ? 'online' : ''} />
        {ready}
        <span className="label"> agent{ready === 1 ? '' : 's'}</span> ready
      </button>
      <div className="composer">
        {(attachments.length > 0 || pickingFiles || voice.note) && (
          <div className="composer-files">
            {!!attachments.length && (
              <ul className="composer-attachments" aria-label="Attached files">
                {attachments.map((file) => (
                  <li key={file.id} className="composer-attachment">
                    <div className="attachment-preview" aria-hidden>
                      {file.preview ? <pre>{file.preview}</pre> : <File />}
                    </div>
                    <span title={file.name}>{file.name}</span>
                    <button type="button" aria-label={`Remove ${file.name}`} onClick={() => removeAttachment(file)}>
                      <X aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {pickingFiles && <span className="attachment-progress" aria-hidden>Adding files…</span>}
            {voice.note && (
              <span className="attachment-progress" role="status">
                {voice.note}
              </span>
            )}
          </div>
        )}
        <span role="status" className="sr-only">
          {pickingFiles ? 'Adding files' : attachments.length === 1 ? '1 file attached' : `${attachments.length} files attached`}
        </span>
        <div className="composer-controls">
          <button
            ref={toolsRef}
            className="round"
            aria-label="Task tools"
            title="Task tools"
            aria-haspopup="menu"
            aria-expanded={toolsOpen}
            onClick={toggleTools}
          >
            <Plus />
          </button>
          <button
            ref={accessRef}
            className={'pill access' + (access === 'full' ? ' warn' : '')}
            aria-label={'Approvals: ' + accessLabels[access].label}
            title={accessLabels[access].detail}
            aria-haspopup="menu"
            aria-expanded={accessOpen}
            onClick={toggleAccess}
          >
            {access === 'full' ? <ShieldAlert /> : <ShieldCheck />}
            <span className="label">{accessLabels[access].label}</span>
          </button>
          <button
            ref={powerRef}
            className="pill power"
            aria-label={'Thinking power: ' + powerLabels[power].label}
            title={powerLabels[power].detail}
            aria-haspopup="menu"
            aria-expanded={powerOpen}
            onClick={togglePower}
          >
            <Gauge />
            <span className="label">{powerLabels[power].label}</span>
          </button>
          <textarea
            ref={input}
            rows={1}
            aria-label="Task for your agents"
            placeholder={current ? 'Draft your next task' : 'Describe a task'}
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
          <button
            className={'round' + (voice.listening ? ' listening' : '')}
            aria-label={voice.listening ? 'Stop and write it down' : 'Voice typing'}
            title={voice.listening ? 'Stop and write it down' : 'Voice typing'}
            aria-pressed={voice.listening}
            disabled={voice.busy}
            onClick={voice.press}
          >
            <Mic />
          </button>
          <button
            className="round"
            aria-label="Run settings"
            aria-description={'Lead: ' + lead}
            title={'Run settings · Lead: ' + lead}
            onClick={configure}
          >
            <SlidersHorizontal />
          </button>
          <button
            className="round submit"
            aria-label="Review and start run"
            title={
              current
                ? 'Wait for the current run to finish'
                : root
                  ? 'Review and start run'
                  : 'Select a repository and review the run'
            }
            disabled={!!current || pickingFiles || !goal.trim()}
            onClick={requestRun}
          >
            <ArrowUp />
          </button>
        </div>
      </div>
    </div>
  )
}
