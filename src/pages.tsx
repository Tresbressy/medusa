import React, { useRef, useState } from 'react'
import {
  Boxes,
  GitPullRequest,
  ChartNoAxesCombined,
  ArrowUpRight,
  Plus,
  Activity,
  ExternalLink,
  Command,
  Orbit,
  Pencil,
  ChevronRight,
  ChevronDown,
  Check,
  Search,
  ListChecks,
  Smartphone,
  Settings as Gear,
  Bookmark,
  AlarmClock,
  X,
  Copy,
  RefreshCw,
} from 'lucide-react'
import { gsap } from 'gsap'
import { useMotion, useChange, stagger, moving, ease, ms } from './motion'
import { moving as morphing } from './morph'
import { leftLabel } from './history'
import { suggestions } from './shell'
import { RunMark } from './run-view'
import { RacePanel } from './race-view'
import { Logo } from './logo'
import { currentPlan } from './plan'
import { agents, isMore } from './agents'
import { lines } from './savings'
import { progress, progressLabel } from './checklist'
import {
  destinations,
  desktopPages,
  greeting,
  importantRuns,
  matchesRun,
  statusWords,
  type EditProfile,
  type Page,
  type Navigate,
  type OpenRun,
  type Send,
} from './navigation'
import {
  coreProviders,
  moreProviders,
  offered,
  remaining,
  percentLeft,
  reasonUnavailable,
  modelKey,
  type State,
  type Settings,
  type Run,
  type Schedule,
  type Profile,
  type Provider,
  type Probe,
} from './types'
import { SharedModels } from './shared-models'
import mark from './medusa.svg'
import './pages.css'
const time = (n: number) => new Date(n).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const date = (n: number) =>
  new Date(n).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
// The command each provider's native CLI answers to.
const cli: Partial<Record<Provider, string>> = {
  Codex: 'codex',
  'Claude Code': 'claude',
  Antigravity: 'agy',
  Cursor: 'cursor-agent',
  ChatGPT: 'web',
  'Open model': 'codex',
}
// The profiles a run with these settings can use right now.
export const readyProfiles = (state: State, cfg: Settings) =>
  state.profiles.filter(
    (p) => cfg.enabled.includes(p.id) && !reasonUnavailable(p, state.probes[p.provider], cfg.reserve),
  )
// At 20 % left or less the reading says so in words; the bar itself stays one treatment.
const isLow = (left: number | null) => left !== null && left <= 20
function Low({ left }: { left: number | null }) {
  return isLow(left) ? <span className="low">Low</span> : null
}
function Meter({ q }: { q?: Probe }) {
  const left = remaining(q?.limits || [])
  return (
    <div className="meter">
      <div className="line small">
        <span>Quota left</span>
        <b>
          {percentLeft(q?.limits || [])}
          <Low left={left} />
        </b>
      </div>
      <div className={'track ' + (left === null ? 'unknown' : '')}>
        <i style={{ width: (left || 0) + '%' }} />
      </div>
    </div>
  )
}
function Limits({ q }: { q?: Probe }) {
  return (
    <>
      {q?.limits.length ? (
        q.limits.map((l, i) => (
          <div key={i} className="limit">
            <div className="line">
              <b>{l.name.replaceAll('_', ' ')}</b>
              <span>
                {l.left !== null ? l.left + '% left' : l.detail || 'Unknown'}
                <Low left={l.left} />
              </span>
            </div>
            <div className={'track ' + (l.left === null ? 'unknown' : '')}>
              <i style={{ width: (l.left || 0) + '%' }} />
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
function Account({ p, state, send, edit }: { p: Profile; state: State; send: Send; edit: EditProfile }) {
  const q = state.probes[p.provider],
    matched = p.identity ? p.identity === q?.identity : !q?.identity
  return (
    <article className="account">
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
          onClick={() => edit(p)}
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
        {p.provider !== 'Open model' && (
          <button className="link" onClick={() => send('dashboard', p.provider)}>
            Open usage page <ExternalLink />
          </button>
        )}
      </div>
    </article>
  )
}
// Every profile in one grouped card, split by hairlines.
function AccountCards(props: { state: State; send: Send; edit: EditProfile }) {
  return (
    <div className="accounts group card">
      {props.state.profiles.filter((p) => offered(p.provider, props.state.probes)).map((p) => (
        <Account key={p.id} p={p} {...props} />
      ))}
    </div>
  )
}
// A page's heading: its name, what it is for and its own actions.
export function Title({ page, children }: { page: Page; children?: React.ReactNode }) {
  return (
    <div className="line title">
      <div>
        <h1>{page}</h1>
        <p>{destinations.find((p) => p.name === page)?.blurb}</p>
      </div>
      {children}
    </div>
  )
}
// What a run row says after its state word: the step it is on, why it stopped, its branch or how far it got.
const detail = (r: Run) => {
  const live = r.tasks.find((t) => ['running', 'reviewing'].includes(t.status))
  const done = r.tasks.length ? progressLabel(progress(r)) : ''
  if (r.status === 'active') return live?.title || done
  if (r.status === 'blocked') return r.tasks.find((t) => t.status === 'blocked')?.reason || r.note || done
  if (r.status === 'ready' || r.status === 'merged') return r.branch || done
  return ['planning', 'testing'].includes(r.status) ? '' : done
}
// A run as one row of a grouped card. Opens the run from this very button, so the run can grow out of it.
function RunRow({ run, openRun }: { run: Run; openRun: OpenRun }) {
  const rest = detail(run)
  return (
    <button className="row-link" data-run-id={run.id} onClick={(e) => openRun(run.id, e.currentTarget)}>
      <RunMark status={run.status} />
      <span className="grow">
        <span className="goal" title={run.goal}>
          {run.goal}
        </span>
        <small>
          <b>{statusWords[run.status]}</b>
          {rest && ' · ' + rest}
        </small>
      </span>
      <ChevronRight className="go" aria-hidden />
    </button>
  )
}
const newest = (a: Run, b: Run) => b.created - a.created
// The agents that can do a run's work (ChatGPT is a manual hand-off). First run: when the PC has checked them all and
// found none, Home says how to install one (checklist #30), since a run can't start without one.
const agentClis: Provider[] = ['Claude Code', 'Codex', 'Antigravity', 'Cursor']
// One added on the Connections page counts too.
export const noAgents = (probes: State['probes']) =>
  agentClis.every((p) => probes[p] && !probes[p]!.installed) && !moreProviders.some((p) => probes[p]?.installed)
// The official PowerShell installers, from each CLI's own install page.
export const installs = [
  { name: 'Claude Code', command: 'irm https://claude.ai/install.ps1 | iex' },
  { name: 'Codex', command: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"' },
]
function AgentSetup({ checking, recheck }: { checking: boolean; recheck: () => void }) {
  const [copied, setCopied] = useState('')
  const copy = (name: string, command: string) =>
    navigator.clipboard.writeText(command).then(
      () => {
        setCopied(name)
        setTimeout(() => setCopied((c) => (c === name ? '' : c)), 1500)
      },
      () => {},
    )
  return (
    <section className="pickup agent-setup" aria-labelledby="agent-setup">
      <h2 id="agent-setup">No coding agent found on this PC</h2>
      <div className="card">
        <p>Medusa runs the agent CLIs you already use. Install one in PowerShell, then check again.</p>
        {installs.map(({ name, command }) => (
          <div className="install" key={name}>
            <b>{name}</b>
            <code>{command}</code>
            <button aria-label={copied === name ? 'Copied' : 'Copy the ' + name + ' install command'} onClick={() => copy(name, command)}>
              {copied === name ? <Check size={16} /> : <Copy size={16} />}
            </button>
          </div>
        ))}
        <small>Antigravity and Cursor work too once their CLIs are installed. OpenCode, Gemini CLI and others are added in Desktop, Connections.</small>
        <button className="border" disabled={checking} onClick={recheck}>
          <RefreshCw size={16} />
          {checking ? 'Checking' : 'Check again'}
        </button>
      </div>
    </section>
  )
}
// The mark's snakes without their tile. Home draws them as lines, like the phone app's first screen.
const outlines = [...mark.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1])
// When a scheduled goal starts, in the PC's own words: "Every day at 21:00" or "Thu 18 Dec, 09:00".
export function when(at: number, daily: boolean) {
  const d = new Date(at)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return daily ? 'Every day at ' + time : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + time
}
export function Home({ runs, suggestions: show, openRun, append, saved, schedules, startSaved, forget, unschedule, setup }: HomeProps) {
  const [more, setMore] = useState(false)
  const open = runs
    .filter((r) => !['merged', 'cancelled'].includes(r.status))
    .sort(newest)
    .slice(0, 3)
  return (
    <div className="welcome">
      <div className="greet">
        <svg className="drawn-mark" viewBox="250 380 1550 1320" aria-hidden>
          {outlines.map((d) => (
            <path key={d} d={d} pathLength={1} />
          ))}
        </svg>
        <h1>{greeting(new Date().getHours())}</h1>
        <p className="ask">What should your agents work on?</p>
      </div>
      {setup && <AgentSetup {...setup} />}
      {open.length > 0 && (
        <section className="pickup" aria-labelledby="pickup">
          <h2 id="pickup">Pick up where you left off</h2>
          <div className="group card">
            {open.map((r) => (
              <RunRow key={r.id} run={r} openRun={openRun} />
            ))}
          </div>
        </section>
      )}
      {saved.length > 0 && (
        <section className="pickup" aria-labelledby="saved">
          <h2 id="saved">Saved goals</h2>
          <div className="group card">
            {saved.map((g) => (
              <div key={g} className="row-pair">
                <button className="row-link" title={g} onClick={() => startSaved(g)}>
                  <Bookmark className="lead" aria-hidden />
                  <span className="grow">
                    <span className="goal">{g}</span>
                  </span>
                </button>
                <button className="remove" aria-label={'Remove saved goal: ' + g} onClick={() => forget(g)}>
                  <X />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      {schedules.length > 0 && (
        <section className="pickup" aria-labelledby="scheduled">
          <h2 id="scheduled">Scheduled</h2>
          <div className="group card">
            {schedules.map((x) => (
              <div key={x.id} className="row-pair">
                <div className="row-link">
                  <AlarmClock className="lead" aria-hidden />
                  <span className="grow">
                    <span className="goal" title={x.goal}>
                      {x.goal}
                    </span>
                    <small>{when(x.at, x.daily)}</small>
                  </span>
                </div>
                <button className="remove" aria-label={'Remove schedule: ' + x.goal} onClick={() => unschedule(x.id)}>
                  <X />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      {show && (
        <div className="suggestions">
          {suggestions.slice(0, more ? 5 : 3).map(({ icon: Icon, label, prompt }) => (
            <button key={label} onClick={() => append(prompt)}>
              <Icon />
              {label}
            </button>
          ))}
          {!more && <button onClick={() => setMore(true)}>More suggestions</button>}
        </div>
      )}
    </div>
  )
}
export function Tasks({ runs, query, setQuery, expanded, setExpanded, openRun }: TasksProps) {
  const important = importantRuns(runs)
  const everything = [...runs].sort(newest)
  const hits = query.trim() ? everything.filter((r) => matchesRun(r, query)) : []
  // Important folds like a drawer: its card shrinks up into the heading and grows back out of it, and the runs under
  // it move with it. No cross-fade, so nothing shows twice. A second press while it moves turns it back.
  const fold = useRef<HTMLDivElement>(null)
  const folding = useRef<gsap.core.Tween>(undefined)
  const toggle = () => {
    const el = fold.current
    if (folding.current?.isActive()) {
      folding.current.kill()
      folding.current = undefined
      if (el) gsap.to(el, { height: el.scrollHeight, duration: ms.press, ease, clearProps: 'height,overflow' })
      return
    }
    if (!expanded || !el || !moving()) return setExpanded(!expanded)
    folding.current = gsap.to(el, {
      height: 0,
      overflow: 'hidden',
      duration: ms.enter,
      ease,
      onComplete: () => {
        folding.current = undefined
        setExpanded(false)
      },
    })
  }
  useChange(expanded, () => {
    const el = fold.current
    if (expanded && el) gsap.fromTo(el, { height: 0, overflow: 'hidden' }, { height: el.scrollHeight, duration: ms.enter, ease, clearProps: 'height,overflow' })
  })
  const list = (rs: Run[]) => (
    <div className="group card">
      {rs.map((r) => (
        <RunRow key={r.id} run={r} openRun={openRun} />
      ))}
    </div>
  )
  return (
    <>
      <Title page="Tasks" />
      <div className="search">
        <Search aria-hidden />
        <input
          type="search"
          aria-label="Search runs"
          placeholder="Search goals, branches and steps"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {!runs.length ? (
        <div className="empty card">
          <ListChecks />
          <b>No runs yet</b>
          <small>Start one from Chat and it will show up here.</small>
        </div>
      ) : query.trim() ? (
        <section>
          <h2 className="head" role="status">
            {hits.length} of {runs.length} runs
          </h2>
          {hits.length ? (
            list(hits)
          ) : (
            <div className="empty card">
              <Search />
              <b>No runs match</b>
              <small>Try fewer words, a branch name or a step.</small>
            </div>
          )}
        </section>
      ) : (
        <>
          <section>
            <h2 className="head">
              <button
                className="fold"
                aria-expanded={expanded}
                aria-controls="important"
                onClick={toggle}
              >
                Important · {important.length}
                <ChevronDown aria-hidden />
              </button>
            </h2>
            {expanded && (
              <div id="important" ref={fold}>
                {important.length ? list(important) : <p className="none">Nothing needs you right now.</p>}
              </div>
            )}
          </section>
          <section>
            <h2 className="head">All runs · {runs.length}</h2>
            {list(everything)}
          </section>
        </>
      )}
    </>
  )
}
// Ready results first, one selected below or beside the list with its full review.
export function Outputs({ runs, selected, select, openRun, panel }: OutputsProps) {
  const ready = runs.filter((r) => r.status === 'ready').length
  return (
    <>
      <Title page="Outputs">{ready > 0 && <span className="count-line">{ready} ready to merge</span>}</Title>
      {!runs.length ? (
        <div className="empty card">
          <GitPullRequest />
          <b>Nothing made yet</b>
          <small>Finished runs land here with their changes and test results.</small>
        </div>
      ) : (
        <div className="outputs-fit">
          <div className="outputs">
            <div className="group card" role="group" aria-label="Results">
              {runs.map((r) => {
                const lines = r.tasks
                  .flatMap((t) => (t.status === 'accepted' && t.result ? [t.result] : []))
                  .slice(0, 3)
                return (
                  <button
                    key={r.id}
                    className="row-link"
                    aria-current={r.id === selected?.id ? 'true' : undefined}
                    onClick={() => select(r.id)}
                  >
                    <RunMark status={r.status} />
                    <span className="grow">
                      <span className="goal" title={r.goal}>
                        {r.goal}
                      </span>
                      <small>
                        <b>{statusWords[r.status]}</b>
                        {r.branch && ' · ' + r.branch}
                      </small>
                      {lines.map((l, i) => (
                        <span key={i} className="made-line">
                          <Check aria-hidden />
                          <span>{l}</span>
                        </span>
                      ))}
                    </span>
                  </button>
                )
              })}
            </div>
            {selected && (
              <div className="review">
                <div className="line">
                  <h2>Review</h2>
                  <button
                    className="border"
                    data-run-id={selected.id}
                    onClick={(e) => openRun(selected.id, e.currentTarget)}
                  >
                    Open run
                    <ArrowUpRight />
                  </button>
                </div>
                {panel}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
// Grouped rows, each straight to its destination.
export function Desktop({ team, navigate, phone, settings }: DesktopProps) {
  const pagesOn = desktopPages(team)
  const row = (name: string, icon: React.ReactNode, blurb: string, go: () => void) => (
    <button key={name} data-go={name} className="row-link" onClick={go}>
      {icon}
      <span className="grow">
        <span className="goal">{name}</span>
        <small>{blurb}</small>
      </span>
      <ChevronRight className="go" aria-hidden />
    </button>
  )
  const page = (name: Page) => {
    const d = destinations.find((x) => x.name === name)!
    return row(name, <d.icon className="lead" />, d.blurb, () => navigate(name))
  }
  return (
    <>
      <Title page="Desktop" />
      <small className="machine-line">Local workspace · Windows · {currentPlan().name}</small>
      <div className="groups">
        <div className="group card">{pagesOn.filter((p) => ['Agents', 'Accounts', 'Connections'].includes(p)).map(page)}</div>
        {pagesOn.includes('Team workspace') && <div className="group card">{page('Team workspace')}</div>}
        <div className="group card">
          {pagesOn.filter((p) => !['Agents', 'Accounts', 'Connections', 'Team workspace'].includes(p)).map(page)}
        </div>
        <div className="group card">
          {row('Phone remote', <Smartphone className="lead" />, 'Pair a phone and manage remote access.', phone)}
          {row('Settings', <Gear className="lead" />, 'Appearance, workspace and commands.', settings)}
        </div>
      </div>
    </>
  )
}
export function Agents({
  state,
  cfg,
  current,
  editProfile,
  refresh,
  panel,
}: {
  state: State
  cfg: Settings
  current?: Run
  editProfile: EditProfile
  refresh: React.ReactNode
  panel: React.ReactNode
}) {
  const workerGrid = useRef<HTMLDivElement>(null)
  // Inside a page that is still growing out of its row, the cards are part of the shape: no second entrance.
  useMotion(workerGrid, (el) => void (morphing() || stagger(el.children)), [])
  const active = readyProfiles(state, cfg)
  const working = (t: { status: string }) => ['running', 'reviewing'].includes(t.status)
  // Show the profile the current run actually assigned before falling back to the first eligible one.
  const assigned = (name: Provider) => {
    const id = current?.tasks.find(
      (t) => working(t) && current.profiles.find((p) => p.id === t.worker)?.provider === name,
    )?.worker
    return id ? state.profiles.find((p) => p.id === id) || current!.profiles.find((p) => p.id === id) : undefined
  }
  // The ones Medusa lists from the start, a model someone shares, then the agents the person added (agents.ts).
  const workers = [
    ...coreProviders.filter((name) => name !== 'ChatGPT' && offered(name, state.probes)),
    ...state.profiles.map((p) => p.provider).filter(isMore),
  ].map(
    (name) =>
      assigned(name) ||
      active.find((p) => p.provider === name) ||
      state.profiles.find((p) => p.provider === name)!,
  )
  return (
    <>
      <Title page="Agents">{refresh}</Title>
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
                {p.provider} <code>{isMore(p.provider) ? agents[p.provider].bin : cli[p.provider]}</code>
              </h3>
              <small title={t?.title || why || modelKey(p)}>
                {t?.title || why || p.model || 'Native default'}
              </small>
              <Meter q={p.identity === q?.identity ? q : undefined} />
            </button>
          )
        })}
      </div>
      {panel && <div className="section">{panel}</div>}
    </>
  )
}
export function Accounts({
  state,
  send,
  editProfile,
  refresh,
}: {
  state: State
  send: Send
  editProfile: EditProfile
  refresh: React.ReactNode
}) {
  return (
    <>
      <Title page="Accounts">
        <div className="row">
          {refresh}
          <button className="primary" onClick={() => editProfile()}>
            <Plus />
            Add profile
          </button>
        </div>
      </Title>
      <AccountCards state={state} send={send} edit={editProfile} />
      <p>
        Sign in through each provider’s native application. Refresh after switching accounts.
        Medusa keeps a masked identity and never imports login credentials.
      </p>
      <SharedModels state={state} />
    </>
  )
}
// How Medusa compares with one plain agent call on the same tasks: measured, never estimated (bench.ts).
function Benchmark({ bench, start, stop, save }: { bench?: State['bench']; start: () => void; stop: () => void; save: () => void }) {
  const rows = bench ? lines(bench) : []
  const done = bench?.cases.filter((c) => c.plain && c.medusa).length ?? 0
  return (
    <section className="panel card">
      <h2 className="row">
        Benchmark
        {bench?.running ? (
          <button className="border" onClick={stop}>
            Stop
          </button>
        ) : (
          <button className="primary" onClick={start}>
            {bench ? 'Run again' : 'Run benchmark'}
          </button>
        )}
      </h2>
      <p>
        Coding tasks, most of them changes Medusa itself needed, each done once by one plain agent call and once by a
        full Medusa run, then scored by hidden checks. Cost and time are what your agents report and the clock measures.
      </p>
      {rows.length ? (
        <>
          {rows.map((r) => (
            <div key={r.label} className="line runtime">
              <b>{r.label}</b>
              <span>{r.value}</span>
              <span>{r.detail}</span>
            </div>
          ))}
          <small>
            {bench!.running && 'Working on task ' + (done + 1) + ' · '}
            {done} of {bench!.cases.length} tasks · {bench!.agent} · {bench!.power} power · {date(bench!.at)}
            {bench!.error && ' · ' + bench!.error}
          </small>
          {!bench!.running && (
            <button className="link" onClick={save}>
              Export results
            </button>
          )}
        </>
      ) : (
        <div className="empty">
          <Activity />
          <b>{bench?.running ? 'Measuring the first task' : bench ? 'Nothing measured' : 'No benchmark yet'}</b>
          <small>{bench?.error ?? 'It uses your agents\u2019 usage, and asks before it starts.'}</small>
        </div>
      )}
    </section>
  )
}
export function Intelligence({ state, send, shareRace, review }: { state: State; send: Send; shareRace: () => void; review: () => void }) {
  return (
    <>
      <Title page="Intelligence" />
      <RacePanel state={state} send={send} share={shareRace} review={review} />
      <Benchmark bench={state.bench} start={() => void send('bench')} stop={() => void send('benchStop')} save={() => void send('benchExport')} />
      <section className="panel card section">
        <h2>Model outcomes</h2>
        <p>
          Worker results reflect accepted patches. Architecture and review count valid structured
          responses. These are operational signals, not general intelligence benchmarks.
        </p>
        {Object.keys(state.scores).length ? (
          Object.entries(state.scores).map(([id, v]) => (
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
        {state.history.length ? (
          state.history.map((h, i) => (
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
  )
}
export function Tray({
  state,
  send,
  refresh,
  toast,
}: {
  state: State
  send: Send
  refresh: React.ReactNode
  toast: React.ReactNode
}) {
  return (
    <div className="tray">
      <div className="line">
        <h2 className="row">
          <img src="medusa.svg" width="30" height="30" alt="" />
          Medusa <em>/ Usage</em>
        </h2>
        {refresh}
      </div>
      <AccountCards state={state} send={send} edit={() => void send('show', 'Accounts')} />
      <button className="primary wide" onClick={() => send('show', 'Accounts')}>
        Manage accounts <ArrowUpRight />
      </button>
      {toast}
    </div>
  )
}
// The pages' props, fixed so the shell and the pages can be built side by side.
export type HomeProps = {
  runs: Run[]
  suggestions: boolean
  openRun: OpenRun
  append: (prompt: string) => void
  saved: string[]
  schedules: Schedule[]
  startSaved: (goal: string) => void
  forget: (goal: string) => void
  unschedule: (id: string) => void
  setup?: { checking: boolean; recheck: () => void } // set while no agent CLI is installed
}
export type TasksProps = {
  runs: Run[]
  query: string
  setQuery: (q: string) => void
  expanded: boolean
  setExpanded: (open: boolean) => void
  openRun: OpenRun
}
export type OutputsProps = {
  runs: Run[]
  selected?: Run
  select: (id: string) => void
  openRun: OpenRun
  panel: React.ReactNode
}
export type DesktopProps = {
  team: boolean
  navigate: Navigate
  phone: () => void
  settings: () => void
}
