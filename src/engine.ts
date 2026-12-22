import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdirSync, existsSync, writeFileSync, rmSync } from 'node:fs'
import { Store } from './store'
import { reviewPatch } from './pool-worker'
import { AttachmentFiles } from './attachment-files'
import type { RunAttachment } from './attachments'
import { currentPlan } from './plan'
import { reviewer, tune, type Role } from './power'
import { browsable, invoke, loadsRules, probe, promptLimit } from './providers'
import { isMore } from './agents'
import { record, settled } from './decisions'
import { direct } from './direct'
import { planPrompt, reviewPrompt, workPrompt } from './prompts'
import { lineCount, MAX_STONES, PREFIX, settable, stoneOf, type Stone } from './stone'
import { carve, cracks, note as stoneNote, StoneError, survey } from './stone-guard'
import { agentName, redact, resultLine, stepLine, withoutPatch } from './checklist'
import { claimed, clean, commit, dirty, git, head, inspect, integrate, parse, plan, ranked, recover, rules, RULES_BUDGET, tree, trim, verify } from './work'
import {
  providers,
  skills,
  scoreKey,
  reasonUnavailable,
  tests,
  type Probe,
  type Profile,
  type Provider,
  type Run,
  type CallRole,
  type Settings,
  addSpent,
  type State,
  type Task,
  type Skill,
  accessLevels,
  powers,
} from './types'
const msg = (e: unknown) => String(e instanceof Error ? e.message : e).slice(-1600)
// What the file headings of AGENTS.md and TASKS.md take in the plan prompt even when both are trimmed away.
const RULES_FLOOR = 200
// A patch for a lead whose CLI takes the prompt as an argument: past `room`, its start and a marker the lead must heed.
export function fit(patch: string, room: number) {
  if (patch.length <= room) return patch
  const mark = (n: number) =>
    `\n[patch clipped: ${n} more characters not shown. Pass only if what is shown proves the task is done; otherwise fail and say the patch was too large to review.]\n`
  const keep = Math.max(0, room - mark(patch.length).length)
  const cut = patch.lastIndexOf('\n', keep)
  const start = patch.slice(0, cut > keep / 2 ? cut : keep)
  return start + mark(patch.length - start.length)
}
// A bare 429 is only a rate limit as an HTTP status, not as the end of a line number such as cli.js:2429.
const limited = (s: string) =>
  /rate.limit|quota exceeded|usage limit|too many requests|key limit|budget limit|\b(?:status|code|error|http)\W{0,3}(?:429|402)\b/i.test(s)
// What a worker left in its worktree when its usage ran out: the patch so far, if it is one a review could take.
async function unfinished(t: Task, base: string): Promise<Task['handoff']> {
  if (!t.path || !existsSync(t.path)) return undefined
  const diff = await inspect(t, base).catch(() => '')
  return diff ? { from: (t.agent || 'Another agent').split(' · ')[0], diff } : undefined
}
// Puts a handed-off change into a fresh worktree. Returns the line for the next agent's prompt, or '' when the
// change no longer applies (other tasks moved the base), in which case the next agent starts clean.
async function carry(dir: string, home: string, h: NonNullable<Task['handoff']>) {
  const file = join(home, 'handoff-' + randomUUID() + '.patch')
  try {
    writeFileSync(file, h.diff)
    await git(dir, 'apply', '--3way', '--whitespace=nowarn', file)
    if (h.why)
      return `${h.from}'s patch for this task was turned down (${h.why}). That patch is already in your worktree: read it first, keep what is right and fix what the review found, instead of starting over.`
    return `${h.from} started this task and ran out of usage before finishing. Its unfinished changes are already in your worktree: read them first, keep what is right, fix what is not, and finish the task.`
  } catch {
    await git(dir, 'reset', '--hard').catch(() => {})
    await git(dir, 'clean', '-fd').catch(() => {})
    return ''
  } finally {
    rmSync(file, { force: true })
  }
}
// A list of goals (or things with a goal) that fits: at most `most`, each goal 1 to 7,000 characters.
function goals<T>(list: T[], most: number, goal: (x: T) => unknown, ok: (x: T) => boolean = () => true) {
  return (
    Array.isArray(list) &&
    list.length <= most &&
    list.every((x) => {
      const g = goal(x)
      return typeof g === 'string' && g.trim().length > 0 && g.length <= 7000 && ok(x)
    })
  )
}
// Told to every agent that has the shared browser for a call (browser-mcp.ts).
export const BROWSER_NOTE =
  'For web pages use the medusa-browser tools instead of fetching: the other agents see the same page, and a page you already read comes back as one line.'
// The one line Medusa may add to the history, only to a merge commit it makes itself and only when the person asks for
// it in the merge question. Workers' commits and everyone else's are never touched.
export const CREDIT = 'Orchestrated-by: Medusa'
// The merge is the person's own act, so it carries their Git name; Medusa's stands in only where Git has none.
const committer = async (root: string) =>
  (await git(root, 'config', 'user.email').catch(() => '')).trim() ? [] : ['-c', 'user.name=Medusa', '-c', 'user.email=medusa@localhost']
export class Engine {
  state: State
  readonly attachments: AttachmentFiles
  controller?: AbortController
  refreshing?: Promise<void>
  waiting = false
  constructor(
    public store: Store,
    public home: string,
    public notify: () => void,
    public call = invoke,
    public check = probe,
  ) {
    this.state = store.load()
    this.attachments = new AttachmentFiles(home)
    this.state.stones = this.stored()
  }
  save(run: Run, message?: string) {
    this.store.put('runs', run.id, run)
    // The same line twice in a row for one run (a quick resume, a double start) is one event.
    const last = message && this.state.events.find((e) => e.run === run.id)
    if (message && !(last && last.message === redact(message) && Date.now() - last.at < 60000)) {
      // Events are kept, listed on the desktop and sent to the phone over plain HTTP: never with a credential in them.
      const event = { at: Date.now(), run: run.id, message: redact(message) }
      this.state.events.unshift(event)
      this.state.events.length = Math.min(200, this.state.events.length)
      this.store.db.prepare('INSERT INTO events VALUES(?,?,?)').run(event.at, run.id, event.message)
    }
    this.notify()
  }
  // Set in stone (stone.ts): the finished work of the selected repository that no agent may change.
  private stored() {
    return this.state.root ? (this.store.get<Stone[]>('projects', 'stones:' + this.state.root) ?? []) : []
  }
  private keepStones(stones: Stone[]) {
    this.state.stones = stones
    this.store.put('projects', 'stones:' + this.state.root, stones)
    this.notify()
  }
  private addStone(stone: Omit<Stone, 'id' | 'at' | 'lines' | 'held'>) {
    const stones = this.state.stones ?? []
    if (stones.length >= MAX_STONES) throw Error(`You can set ${MAX_STONES} things in stone. Release one first.`)
    const made: Stone = { ...stone, id: randomUUID().slice(0, 8), at: Date.now(), lines: lineCount(stone.files), held: 0 }
    this.keepStones([made, ...stones])
    return made
  }
  // Freezes what one finished step wrote, as it stands now: in the project once merged, in the run's branch before.
  async setInStone(r: Run, task: string) {
    this.mine(r)
    const t = r.tasks.find((x) => x.id === task)
    if (!t || !settable(r, t)) throw Error('Only finished work can be set in stone')
    const files = await (r.status === 'merged' ? carve(r.root, 'HEAD', t) : carve(r.path, r.head, t))
    this.mine(r)
    if (stoneOf(this.state.stones, r.id, t.id)) return
    if (!files.length) throw Error('Nothing of this step is left to set in stone: later work changed its lines')
    this.addStone({ title: t.title, files, run: r.id, task: t.id })
    this.save(r, 'Set in stone · ' + t.title)
  }
  // Whole files, for work made before Medusa or by hand. `paths` are relative to the repository, with forward slashes.
  async setFilesInStone(paths: string[]) {
    const root = this.state.root
    if (!root) throw Error('Select a repository first')
    for (const path of paths) {
      if ((this.state.stones ?? []).some((s) => s.files.some((f) => !f.blocks && f.path === path))) continue
      await git(root, 'cat-file', '-e', 'HEAD:' + path).catch(() => {
        throw Error(path + ' is not in your last commit. Commit it first.')
      })
      if (root !== this.state.root) throw Error('Repository changed')
      this.addStone({ title: path.split('/').pop()!, files: [{ path }] })
    }
  }
  release(id: string) {
    const stones = this.state.stones ?? []
    const stone = stones.find((s) => s.id === id)
    if (!stone) throw Error('Already released')
    this.keepStones(stones.filter((s) => s !== stone))
    for (const r of this.state.runs)
      if (r.root === this.state.root && r.status === 'ready' && r.note.startsWith(PREFIX)) {
        r.note = 'Awaiting your merge approval'
        this.save(r)
      }
    const r = this.state.runs.find((x) => x.id === stone.run)
    if (r) this.save(r, 'Released from stone · ' + stone.title)
  }
  // Refuses a change that breaks a stone, before it costs a review and again before it is accepted.
  private async guard(r: Run, t: Task, base: string) {
    const found = await cracks(t.path!, this.state.stones ?? [], base)
    if (!found.length) return
    const hit = [...new Set(found.map((c) => c.stone.id))]
    const by = (t.agent || 'An agent').split(' · ')[0]
    t.stopped = hit
    this.keepStones((this.state.stones ?? []).map((s) => (hit.includes(s.id) ? { ...s, held: s.held + 1, last: { at: Date.now(), by } } : s)))
    this.save(r, `${by} tried to change ${[...new Set(found.map((c) => `"${c.stone.title}"`))].join(', ')}. The stone held.`)
    throw new StoneError(found)
  }
  // Marks the stones whose lines are no longer in the project, say because you changed them: they hold nothing, and say so.
  async weather() {
    const { root, stones = [] } = this.state
    if (!stones.length || !(await head(root).catch(() => ''))) return
    const where = await survey(root, 'HEAD', stones)
    if (root !== this.state.root) return
    let changed = false
    const next = (this.state.stones ?? []).map((s) => {
      if (!stones.includes(s)) return s // set or released while Git was read
      const run = this.state.runs.find((r) => r.id === s.run)
      // Work still waiting in a run's branch is not in the project yet.
      const worn = (!run || run.status === 'merged') && !where.some((w) => w.stone === s)
      if (worn === !!s.worn) return s
      changed = true
      return { ...s, worn: worn || undefined }
    })
    if (changed) this.keepStones(next)
  }
  // Live progress (a step's activity line, a streamed usage reading) changes what the views show but nothing worth
  // keeping: no event, no write, and at most one notification every 250 ms however chatty the agent CLI is.
  ticking?: NodeJS.Timeout
  tick() {
    if (this.ticking) return
    this.ticking = setTimeout(() => {
      this.ticking = undefined
      this.notify()
    }, 250)
    this.ticking.unref?.()
  }
  refresh() {
    if (this.refreshing) return this.refreshing
    const s = this.state
    s.refreshing = true
    this.notify()
    this.refreshing = Promise.all(
      providers.filter((x) => !isMore(x) || s.profiles.some((p) => p.provider === x)).map(async (provider) => {
        const q = await this.check(provider, this.home, s.probes[provider])
        // Read after the probe so a limit hit while it ran still counts.
        const old = s.probes[provider]
        if (old && old.updated > q.updated) return
        if (
          old?.status === 'Usage limit reached' &&
          old.identity === q.identity &&
          old.updated > Date.now() - 300000
        )
          ((q.status = old.status), (q.updated = old.updated))
        this.usage(provider, q)
        const native = s.profiles.find((p) => p.id === provider)
        if (native && !native.identity && q.identity) {
          native.identity = q.identity
          this.store.put('accounts', native.id, native)
        }
      }),
    )
      .then(() => this.weather())
      .finally(() => {
        s.refreshing = false
        this.refreshing = undefined
        this.notify()
      })
    return this.refreshing
  }
  // Every probe change goes through here: an older reading never replaces a newer one,
  // and each new reading of limits (or of another account) is kept in the usage history.
  usage(provider: Provider, q: Probe) {
    const s = this.state,
      old = s.probes[provider]
    if (old && old.updated > q.updated) return
    s.probes[provider] = q
    if (
      q.limits.length &&
      (old?.identity !== q.identity || JSON.stringify(old?.limits) !== JSON.stringify(q.limits))
    ) {
      s.history.unshift({ at: q.updated, provider, identity: q.identity, limits: q.limits })
      s.history = s.history.slice(0, 100)
      this.store.db
        .prepare('INSERT INTO usage_snapshots VALUES(?,?,?,?)')
        .run(q.updated, provider, q.identity || null, JSON.stringify(q.limits))
    }
  }
  account(data: Profile, link: boolean) {
    if (this.controller) throw Error('Finish the current batch before editing accounts')
    if (
      !providers.includes(data.provider) ||
      !data.label.trim() ||
      data.label.length > 64 ||
      !/^([a-zA-Z0-9][\w.:/-]{0,100})?$/.test(data.model) ||
      !['', 'low', 'medium', 'high'].includes(data.effort || '')
    )
      throw Error('Invalid profile or model ID')
    const s = this.state,
      prev = s.profiles.find((p) => p.id === data.id),
      q = s.probes[data.provider]
    if (prev && prev.provider !== data.provider) throw Error('Provider mismatch')
    const identity = link ? q?.identity : prev?.identity
    const p: Profile = {
      id: prev?.id || randomUUID(),
      provider: data.provider,
      label: data.label.trim(),
      model: data.model,
      effort: data.effort,
      monitor: data.monitor || data.provider === 'ChatGPT',
      allowUnknown: !!data.allowUnknown,
      identity,
      confirmed: link ? !!q?.installed : prev?.confirmed,
    }
    if (prev) Object.assign(prev, p)
    else s.profiles.push(p)
    this.store.put('accounts', p.id, p)
    this.notify()
  }
  // One of the agents of agents.ts joins or leaves the pool: a press on the Connections page. It is ready at once in
  // the selected repository, which is what the press asks for; others start with it off, like any new profile.
  async joinAgent(provider: Provider, on: boolean) {
    if (this.controller) throw Error('Finish the current batch before editing accounts')
    if (!isMore(provider)) throw Error('Unknown agent')
    const s = this.state
    if (on) {
      this.usage(provider, await this.check(provider, this.home))
      if (!s.probes[provider]?.installed) throw Error(provider + ' is not installed on this PC')
      if (!s.profiles.some((p) => p.provider === provider)) {
        // These agents report no limits, so waiting for a reading would keep them out for good.
        const p: Profile = { id: provider, provider, label: 'Native', model: '', monitor: false, allowUnknown: true, confirmed: true }
        s.profiles.push(p)
        this.store.put('accounts', p.id, p)
      }
      if (s.root && !s.settings.enabled.includes(provider)) this.settings({ ...s.settings, enabled: [...s.settings.enabled, provider] }, true)
    } else {
      const gone = s.profiles.filter((p) => p.provider === provider)
      s.profiles = s.profiles.filter((p) => p.provider !== provider)
      for (const p of gone) this.store.drop('accounts', p.id)
      const enabled = s.settings.enabled.filter((id) => s.profiles.some((p) => p.id === id))
      if (s.root && enabled.length && enabled.length < s.settings.enabled.length) this.settings({ ...s.settings, enabled }, true)
      delete s.probes[provider]
    }
    this.notify()
  }
  // A shared model was connected (its name), or the one there was is gone: the Open model profile follows, and the
  // project on screen may use it from the next run.
  async opened(model = '') {
    if (this.controller) throw Error('Finish the current run before changing the shared model')
    const s = this.state,
      p = s.profiles.find((x) => x.id === 'Open model')!
    Object.assign(p, { model, identity: undefined })
    this.store.put('accounts', p.id, p)
    if (model && s.root && !s.settings.enabled.includes(p.id)) {
      s.settings = { ...s.settings, enabled: [...s.settings.enabled, p.id] }
      this.store.put('projects', s.root, s.settings)
    }
    delete s.probes['Open model']
    await this.refreshing // a check already under way read the old connection
    await this.refresh()
  }
  async project(dir: string) {
    if (this.controller) throw Error('Pause the active run first')
    const root = (await git(dir, 'rev-parse', '--show-toplevel')).trim()
    await head(root)
    // A run or merge may have started (e.g. from the phone) while git was checked.
    if (this.controller || this.merging) throw Error('Pause the active run first')
    this.state.root = root
    this.store.put('projects', 'last', root)
    this.state.settings = this.store.settings(root, this.state.profiles)
    this.state.stones = this.stored()
    await this.weather()
    this.notify()
  }
  settings(value: Settings, persist: boolean) {
    if (
      !tests.includes(value.test) ||
      !Number.isInteger(value.parallel) ||
      value.parallel < 1 ||
      value.parallel > currentPlan().workers ||
      ![0, 5, 10, 20].includes(value.reserve) ||
      !accessLevels.includes(value.access ?? 'auto') ||
      !powers.includes(value.power ?? 'high') ||
      !goals(value.saved ?? [], 12, (g) => g) ||
      !goals(value.schedules ?? [], 10, (x) => x?.goal, (x) => typeof x.id === 'string' && Number.isFinite(x.at) && typeof x.daily === 'boolean')
    )
      throw Error('Invalid settings')
    // Drop deleted or unknown profiles, and the lead once it is no longer allowed.
    const enabled = value.enabled.filter((id) => this.state.profiles.some((p) => p.id === id))
    value = { ...value, access: value.access ?? 'auto', power: value.power ?? 'high', enabled, lead: enabled.includes(value.lead) ? value.lead : '' }
    if (!enabled.length) throw Error('Choose allowed profiles including the lead')
    if (persist) {
      this.state.settings = value
      this.store.put('projects', this.state.root, value)
      this.notify()
    }
    return value
  }
  // The run's agents as `role` runs them at the run's thinking power (power.ts): the lead stays on a strong model,
  // workers get lighter ones at lower levels. Ranking reads these, so each is scored by the model it really ran.
  as(r: Run, role: Role): Run {
    return { ...r, profiles: r.profiles.map((p) => tune(p, r.settings.power ?? 'high', this.state.probes[p.provider], role)) }
  }
  // `from` is 'team' when the goal came from a Team workspace draft: another member wrote it, so the run always
  // waits for your approval of its plan before any worker starts, whatever the approvals pill says (checklist #12).
  // `by` names the connected app that asked for the run. The person said yes to its goal, not to letting words from
  // another program work without limits, so such a run never has Full access.
  start(goal: string, settings: Settings, files: unknown = [], from?: 'team', by?: string) {
    const s = this.state
    if (this.controller || this.merging || !s.root || !goal.trim() || goal.length > 8000)
      throw Error('Select a repository and enter an objective while idle')
    // a run keeps neither list: they belong to the repository
    const value = this.settings(
      { ...settings, saved: undefined, schedules: undefined, ...(from === 'team' ? { access: 'ask' as const } : by && settings.access === 'full' ? { access: 'auto' as const } : {}) },
      false,
    )
    const attachments = this.attachments.manifest(files)
    const id = randomUUID().slice(0, 12),
      dir = join(this.home, 'work', id)
    const run: Run = {
      id,
      root: s.root,
      goal,
      settings: value,
      base: '',
      branch: 'medusa/' + id,
      path: join(dir, 'integration'),
      profiles: structuredClone(s.profiles),
      lead: '',
      head: '',
      created: Date.now(),
      status: 'planning',
      tasks: [],
      note: 'Checking the repository and accounts',
      ...(from === 'team' ? { from } : {}),
      ...(by ? { by } : {}),
    }
    if (attachments.length) {
      this.store.saveAttachedRun(run, attachments)
      this.attachments.keep(attachments.map(({ id }) => id))
    }
    s.runs.unshift(run)
    this.execute(run)
    return id
  }
  // Saved goals and schedules belong to the selected repository, kept with its settings.
  private keepSettings(change: Partial<Settings>) {
    if (!this.state.root) throw Error('Select a repository first')
    return this.settings({ ...this.state.settings, ...change }, true)
  }
  keep(goal: string, on: boolean) {
    goal = goal.trim()
    if (on && !goal) throw Error('Write the goal first')
    const saved = (this.state.settings.saved ?? []).filter((g) => g !== goal)
    if (on) saved.unshift(goal)
    if (saved.length > 12) throw Error('You can keep 12 saved goals. Remove one first.')
    return this.keepSettings({ saved })
  }
  schedule(goal: string, at: number, daily: boolean) {
    goal = goal.trim()
    if (!goal || goal.length > 7000 || !Number.isFinite(at)) throw Error('Give the goal and a time')
    const schedules = [...(this.state.settings.schedules ?? []), { id: randomUUID().slice(0, 8), goal, at, daily }]
    if (schedules.length > 10) throw Error('You can schedule 10 runs. Remove one first.')
    return this.keepSettings({ schedules: schedules.sort((a, b) => a.at - b.at) })
  }
  unschedule(id: string) {
    return this.keepSettings({ schedules: (this.state.settings.schedules ?? []).filter((x) => x.id !== id) })
  }
  // Called every 30 s: starts the earliest due goal once nothing is running. A daily one moves to its next day
  // (days the PC was off are skipped); a one-off is removed first, so a start that fails never repeats.
  // shortcut: only the selected repository's schedules run; keep them per repository if people ask for more.
  due(now = Date.now()) {
    const list = this.state.settings.schedules ?? []
    const next = list.find((x) => x.at <= now)
    if (!next || this.controller || this.merging || !this.state.root) return
    const rest = list.filter((x) => x !== next)
    if (next.daily) {
      const days = Math.floor((now - next.at) / 86_400_000) + 1
      rest.push({ ...next, at: next.at + days * 86_400_000 })
    }
    this.keepSettings({ schedules: rest.sort((a, b) => a.at - b.at) })
    try {
      this.start(next.goal, this.state.settings)
    } catch (e) {
      console.warn('Scheduled run did not start: ' + (e as Error).message)
    }
  }
  // The UI only shows runs of the selected repository, so only those may change.
  mine(r: Run) {
    if (r.root !== this.state.root) throw Error('Run belongs to another repository')
  }
  resume(r: Run) {
    this.mine(r)
    if (this.controller || this.merging || !['blocked', 'paused'].includes(r.status))
      throw Error('Run is busy or closed')
    for (const task of r.tasks)
      if (task.status === 'blocked') {
        task.status = 'queued'
        task.attempts = 0
      }
    r.status = r.tasks.length ? 'active' : 'planning'
    r.awaiting = undefined
    this.execute(r)
  }
  // Accept a patch the lead turned down, once: the run picks it up from its worktree without asking the lead.
  approve(r: Run, id: string) {
    this.mine(r)
    if (this.controller || this.merging || !['blocked', 'paused'].includes(r.status)) throw Error('Run is busy or closed')
    const t = r.tasks.find((x) => x.id === id)
    if (!t || t.status !== 'blocked' || t.rejected === undefined) throw Error('Nothing to approve for this task')
    t.reviewPending = t.rejected
    t.rejected = undefined
    t.approved = true
    t.pin = t.worker
    this.resume(r)
  }
  pause(r: Run) {
    this.mine(r)
    if (!this.controller || this.current !== r || !['active', 'planning'].includes(r.status))
      throw Error('No active batch')
    this.waiting = true
    r.note = 'Pausing after the current batch'
    this.save(r, r.note)
  }
  cancel(r: Run) {
    this.mine(r)
    if (this.merging) throw Error('Merge in progress')
    if (['merged', 'cancelled'].includes(r.status)) throw Error('Run closed')
    if (this.current === r) this.controller?.abort()
    r.status = 'cancelled'
    r.note = 'Cancelled. Worktrees retained for inspection.'
    // Its work never reaches the project, so there is nothing for its stones to hold.
    if (this.state.stones?.some((s) => s.run === r.id)) this.keepStones(this.state.stones.filter((s) => s.run !== r.id))
    this.save(r, r.note)
  }
  // Only an explicit desktop review can import a signed patch. Sync never runs project code.
  async importPatch(goal: string, base: string, patch: string, agent: string, test: string) {
    const { root, settings } = this.state
    if (!root || this.controller || this.merging || !tests.includes(test))
      throw Error('Select a project and finish the active run first')
    this.merging = true
    try {
      const branchBase = (await git(root, 'symbolic-ref', '--short', 'HEAD')).trim()
      const path = await reviewPatch(root, base, patch)
      const id = randomUUID().slice(0, 12)
      try {
        const files = (await git(path, 'diff', '--cached', '--no-renames', '--name-only', '-z'))
          .split('\0')
          .filter(Boolean)
        await git(
          path,
          '-c',
          'user.name=Medusa',
          '-c',
          'user.email=medusa@localhost',
          'commit',
          '--no-gpg-sign',
          '-m',
          'Team patch ' + id,
        )
        const sha = await head(path)
        const created = Date.now()
        const run: Run = {
          id,
          root,
          base,
          branchBase,
          branch: 'Detached review',
          path,
          goal,
          settings: { ...settings, test },
          profiles: [],
          lead: '',
          created,
          head: sha,
          status: 'ready',
          note: 'Team patch ready for manual review',
          tasks: [
            {
              id: 't1',
              title: goal,
              files,
              depends: [],
              check: test,
              skill: 'Review',
              minutes: 0,
              status: 'accepted',
              agent,
              attempts: 1,
              started: created,
              finished: created,
              path,
              diff: patch,
              commit: sha,
              result: 'Imported into an isolated worktree.',
            },
          ],
        }
        run.testLog = (await verify(run, new AbortController().signal)).slice(-4000)
        if ((await head(path)) !== sha) throw Error('Review commit changed during verification')
        await clean(path)
        this.state.runs.unshift(run)
        this.save(run, run.note)
        return path
      } catch (e) {
        throw Error(msg(e) + ' · Review kept at ' + path)
      }
    } finally {
      this.merging = false
    }
  }
  merging = false
  benching?: AbortController // the benchmark under way (bench.ts), on an engine of its own
  racing?: AbortController // the race under way (racing.ts), which works beside the engine's own runs
  // `credit`: the person ticked the box for Medusa's line, which needs a merge commit to stand on (CREDIT).
  async merge(r: Run, credit = false) {
    this.mine(r)
    if (this.controller || this.merging || r.status !== 'ready') throw Error('Run is not ready')
    // Held across the awaits below so no second merge, start, resume or cancel interleaves.
    this.merging = true
    try {
      await clean(r.path)
      if ((await head(r.root)) !== r.base || (await head(r.path)) !== r.head)
        throw Error('Repository changed since review')
      const branch = (await git(r.root, 'symbolic-ref', '--short', 'HEAD')).trim()
      if (branch !== r.branchBase) throw Error('Switch back to ' + r.branchBase)
      // The last gate, whatever made the change: a run, a race or a teammate's patch.
      const found = await cracks(r.root, this.state.stones ?? [], r.base, r.head)
      if (found.length) {
        r.note = PREFIX + 'this run changes ' + [...new Set(found.map((c) => `"${c.stone.title}"`))].join(', ') + '. Release it to merge.'
        this.save(r, r.note)
        throw Error(r.note)
      }
      // Uncommitted changes in the project stay put: git refuses, changing nothing, only when the merge would
      // overwrite one of them.
      const how = credit
        ? [...(await committer(r.root)), 'merge', '--no-ff', '--no-gpg-sign', '-m', 'Merge Medusa run ' + r.id, '-m', CREDIT, r.head]
        : ['merge', '--ff-only', r.head]
      await git(r.root, ...how).catch((e) => {
        if (/would be overwritten|untracked working tree files/.test(msg(e)))
          throw Error('Your uncommitted changes touch files this run changed. Commit or move them, then merge again.')
        throw e
      })
      r.status = 'merged'
      r.note = 'Merged into ' + branch
      this.save(r, r.note)
      await this.weather().catch(() => {}) // the merge itself is done
    } finally {
      this.merging = false
    }
  }
  score(p: Profile, skill: Skill, pass: boolean, started: number) {
    const id = scoreKey(p, skill),
      s = (this.state.scores[id] ??= { passed: 0, total: 0, minutes: 0 })
    s.passed += Number(pass)
    s.total++
    s.minutes += (Date.now() - started) / 60000
    this.store.put('model_scores', id, s)
  }
  // `task` is the checklist step the call works on: its meaningful progress lines become the step's live line.
  // `web` says whether a worker gets the shared browser.
  async ask(r: Run, p: Profile, path: string, prompt: string, read: boolean, signal: AbortSignal, task?: Task, role: CallRole = read ? 'review' : 'work', web = !read) {
    signal.throwIfAborted()
    const q = this.state.probes[p.provider]
    const reason = reasonUnavailable(p, q, r.settings.reserve)
    if (reason) throw Error(p.provider + ' · ' + reason)
    // Only workers get the shared browser: planning and review read the repository, and its tools would cost tokens.
    const link = web && browsable(p.provider) ? this.browser?.(p.label || p.provider) : undefined
    if (link) {
      p = { ...p, browser: link }
      prompt += '\n\n' + BROWSER_NOTE
    }
    try {
      const result = await this.call(p, path, prompt, read, signal, (text, limit, spent) => {
        if (spent) {
          r.spent = addSpent(r.spent, spent)
          r.spentBy = { ...r.spentBy, [role]: addSpent(r.spentBy?.[role], spent) }
        }
        const live = this.state.probes[p.provider]
        if (limit && live)
          this.usage(p.provider, {
            ...live,
            updated: Date.now(),
            limits: [...live.limits.filter((l) => l.name !== limit.name), limit],
          })
        // Each tool call of the agent is a progress line: it only moves the step's live line. Milestones (started,
        // review requested, accepted …) are the events.
        const line = task?.status === 'running' ? stepLine(text) : undefined
        if (line) task!.step = line
        if (line || limit || spent) this.tick()
      }, r.settings.access === 'full')
      signal.throwIfAborted()
      return result
    } catch (e) {
      const live = this.state.probes[p.provider]
      if (limited(msg(e)) && live)
        this.usage(p.provider, { ...live, status: 'Usage limit reached', updated: Date.now() })
      throw e
    }
  }
  // The shared browser (browser-hub.ts): the address of its tools for one agent, while it is switched on.
  browser?: (agent: string) => string | undefined
  current?: Run
  async execute(r: Run) {
    this.current = r
    this.controller = new AbortController()
    this.waiting = false
    const { signal } = this.controller
    try {
      const references = this.attachments.prompt(this.store.get<RunAttachment[]>('run_attachments', r.id) ?? [])
      this.save(r, 'Preparing run')
      await this.refresh()
      signal.throwIfAborted()
      if (r.pending) {
        const t = r.tasks.find((x) => x.id === r.pending!.task)!
        const landed = await recover(r)
        if (landed) {
          r.head = landed
          t.commit = r.pending.sha
          t.status = 'accepted'
          t.feedback = t.lastReason = undefined
          t.reviewPending = undefined
          t.step = undefined
          t.finished ??= Date.now()
        }
        r.pending = undefined
        this.save(r, landed ? 'Recovered accepted · ' + t.title : undefined)
      }
      const eligible = ranked(this.state, this.as(r, 'lead'), 'Architecture', [], true)
      const lead = eligible.find((c) => !r.settings.lead || c.p.id === r.settings.lead)?.p
      // A run with every task accepted only has verification left, which needs no lead.
      const verifyOnly = r.tasks.length > 0 && r.tasks.every((t) => t.status === 'accepted')
      if (!lead && !verifyOnly)
        throw Error('No eligible lead. Check account links, usage and run settings.')
      if (lead) [r.lead, r.leadAgent] = [lead.id, agentName(lead)]
      if (!r.base) {
        // The run works in its own worktree from the last commit, so uncommitted changes in the project never block
        // it and are never touched: no commit, stash or checkout of them.
        if (await dirty(r.root)) this.save(r, 'Started from the last commit; your uncommitted changes stay as they are')
        r.branchBase = (await git(r.root, 'symbolic-ref', '--short', 'HEAD')).trim()
        const base = await head(r.root)
        mkdirSync(join(this.home, 'work', r.id), { recursive: true })
        await git(r.root, 'worktree', 'add', '-b', r.branch, r.path, base)
        r.base = r.head = base
      }
      await clean(r.path)
      if ((await head(r.path)) !== r.head)
        throw Error('Integration branch changed. Inspect the worktree.')
      const listing = r.tasks.length ? '' : await git(r.path, 'ls-files')
      if (!r.tasks.length) {
        // Not when the person asked to approve a plan or for the most thinking, and not with attachments, which the
        // lead reads first.
        const small = r.settings.access === 'ask' || r.settings.power === 'max' || references ? undefined : direct(r.goal, listing.split('\n').filter(Boolean))
        if (small) {
          r.tasks = [small]
          r.status = 'active'
          this.save(r, 'Small goal: straight to one agent, no planning call')
        }
      }
      if (!r.tasks.length) {
        const start = Date.now()
        r.note = [lead!.provider, lead!.model, lead!.effort, 'is planning'].filter(Boolean).join(' ')
        this.save(r, r.note)
        const files = `\nFiles:\n${tree(listing, 4500)}\n${stoneNote(await survey(r.path, r.head, this.state.stones ?? []))}`
        const limit = promptLimit(lead!.provider)
        // Codex puts AGENTS.md in front of the prompt itself, so its text isn't sent a second time.
        const loaded = loadsRules(lead!.provider, r.path)
        const about = `${loaded ? '' : "AGENTS.md holds the repository's rules. "}TASKS.md is shared work: leave paths it assigns to someone else alone unless the objective asks for them. ${loaded ? 'It' : 'Either'} may be trimmed below; read the file for the rest.`
        const prompt = (goal: string) => planPrompt(goal, skills, r.settings.parallel, about)
        // Whatever the lead's CLI can take: an objective too long for it is trimmed around a marker (keeping room
        // for the file headings AGENTS.md and TASKS.md leave even at a budget of 0), never refused.
        let ask = prompt(r.goal)
        const over = ask.length + files.length + references.length + 100 + RULES_FLOOR - limit
        if (over > 0) {
          const goal = trim(r.goal, Math.max(0, r.goal.length - over))
          ask = prompt(goal)
          this.save(r, 'Objective trimmed to ' + goal.length + ' of ' + r.goal.length + ' characters for planning')
        }
        // Then long AGENTS.md or TASKS.md files are trimmed to what is left, never refused.
        const room = limit - ask.length - files.length - references.length - 100
        const doc = rules(r.path, Math.max(0, Math.min(RULES_BUDGET, room)), loaded)
        if (doc.notes.length) this.save(r, doc.notes.join(' · '))
        const raw = await this.ask(
          r,
          lead!,
          r.path,
          ask + doc.text + files + references,
          true,
          signal,
          undefined,
          'plan',
        )
        try {
          r.tasks = plan(raw)
          r.decisions = settled(parse(raw).shared, 'Lead')
          this.score(lead!, 'Architecture', true, start)
        } catch (e) {
          this.score(lead!, 'Architecture', false, start)
          throw e
        }
        r.status = 'active'
        this.save(r, 'Planned ' + r.tasks.length + ' tasks')
        // TASKS.md no longer stops planning, so say plainly when the plan takes paths it gives to someone else.
        const clashes = claimed(r.path, r.tasks, r.goal)
        if (clashes.length) {
          r.warning = 'TASKS.md assigns planned paths to someone else: ' + clashes.join('; ')
          this.save(r, r.warning)
        }
        // Ask for approval: no worker starts until the user has read the plan and approved it (resume).
        if (r.settings.access === 'ask') {
          r.status = 'paused'
          r.awaiting = 'plan'
          r.note = 'Plan ready for your approval'
          this.save(r, r.note)
          return
        }
      }
      while (r.tasks.some((t) => t.status !== 'accepted')) {
        signal.throwIfAborted()
        if (this.waiting) {
          r.status = 'paused'
          r.note = 'Paused between batches'
          this.save(r, r.note)
          return
        }
        const batch: { t: Task; p: Profile }[] = []
        const ready = r.tasks
          .filter(
            (t) =>
              t.status === 'queued' &&
              t.depends.every((id) => r.tasks.some((d) => d.id === id && d.status === 'accepted')),
          )
          .sort((a, b) => b.minutes - a.minutes)
        for (const t of ready) {
          if (batch.length >= r.settings.parallel) break
          const candidates = ranked(
            this.state,
            this.as(r, 'worker'),
            t.skill,
            batch.map((c) => c.p.provider),
          ).filter((c) => !t.pin || c.p.id === t.pin)
          // A patch awaiting review stays with its worker; a retry goes elsewhere if it can.
          const chosen =
            candidates.find((c) => (t.reviewPending === undefined ? c.p.id !== t.worker : c.p.id === t.worker)) ||
            candidates[0]
          if (!chosen) continue
          if (chosen.p.id !== t.worker) t.reviewPending = t.approved = undefined
          t.reason = chosen.why
          t.lastReason = ''
          t.stopped = undefined
          t.worker = chosen.p.id
          t.agent = agentName(chosen.p)
          t.status = 'running'
          t.step = 'Starting work'
          t.result = t.finished = undefined
          t.started = Date.now()
          t.attempts++
          batch.push({ t, p: chosen.p })
        }
        if (!batch.length)
          throw Error(
            r.tasks.find((t) => t.status === 'blocked')?.feedback ||
              'No eligible worker. Check limits or reassign pending tasks.',
          )
        r.note = 'Working on ' + batch.length + ' task' + (batch.length > 1 ? 's' : '')
        this.save(r, r.note)
        const base = r.head
        const reviewing = lead!.provider + ' is reviewing the change'
        const stones = await survey(r.path, base, this.state.stones ?? [])
        const results = await Promise.allSettled(
          batch.map(async ({ t, p }) => {
            const reviewed = t.reviewPending
            t.reviewPending = undefined
            // Review again without a worker call while its worktree still holds the same patch on the same base.
            if (reviewed !== undefined && existsSync(t.path!) && (await inspect(t, base).catch(() => '')) === t.diff) {
              signal.throwIfAborted()
              t.status = 'reviewing'
              t.step = reviewing
              this.save(r, 'Review requested again · ' + t.title)
              return reviewed
            }
            // A new patch: what you approved or what the lead turned down was the old one.
            t.approved = t.rejected = undefined
            const dir = join(this.home, 'work', r.id, t.id + '-' + randomUUID().slice(0, 6))
            t.path = dir
            this.save(r, p.provider + ' → ' + t.title)
            await git(r.root, 'worktree', 'add', '--detach', dir, base)
            const from = t.handoff?.from
            const why = t.handoff?.why
            const carried = t.handoff ? await carry(dir, this.home, t.handoff) : ''
            t.handoff = undefined
            t.relay = carried ? from : undefined
            t.relayFix = carried && why ? true : undefined
            if (carried) {
              t.step = why ? `Fixing ${from}'s turned-down patch` : `Continuing ${from}'s unfinished work`
              this.save(r, why ? `${p.provider} fixes ${from}'s turned-down patch · ${t.title}` : `${p.provider} picks up ${from}'s unfinished work · ${t.title}`)
            }
            const summary = await this.ask(
              r,
              references ? { ...p, files: this.attachments.directory } : p,
              dir,
              // A task made straight from a small goal owns no paths yet ('.'), so it hears about every stone.
              workPrompt(r, t, r.settings.access ?? 'auto', carried, stoneNote(stones, t.files[0] === '.' ? undefined : t.files)) +
                references,
              false,
              signal,
              t,
            )
            t.step = 'Checking the change'
            this.notify()
            t.diff = await inspect(t, base)
            await this.guard(r, t, base)
            signal.throwIfAborted()
            t.status = 'reviewing'
            t.step = reviewing
            this.save(r, 'Review requested · ' + t.title)
            return summary
          }),
        )
        signal.throwIfAborted()
        let leadDown = ''
        for (const [i, { t, p }] of batch.entries()) {
          const result = results[i]
          const reviewStart = Date.now()
          let leadFault = false
          try {
            if (result.status === 'rejected') throw result.reason
            let review: any = { pass: true, reason: 'Approved by you' }
            if (!t.approved) {
              leadFault = true
              const ask = reviewPrompt(r, t, r.settings.access ?? 'auto', withoutPatch(result.value).slice(0, 2000))
              const own = r.profiles.find((x) => x.id === lead!.id) ?? lead!
              const judge = reviewer(own, lead!, r.settings.power ?? 'high', t.diff ?? '')
              const raw = await this.ask(r, judge, r.path, ask + fit(t.diff!, promptLimit(judge.provider) - ask.length - 100), true, signal)
              try {
                review = parse(raw)
              } catch {
                review = {}
              }
              if (typeof review?.pass !== 'boolean') throw Error('Lead returned an invalid review')
              leadFault = false
              this.score(judge, 'Review', true, reviewStart)
              // Kept so you can accept this very patch from its worktree if the lead got it wrong.
              if (review.pass !== true) t.rejected = result.value
            }
            t.approved = undefined
            if (review.pass !== true) throw Error('Review: ' + String(review.reason || 'Rejected'))
            signal.throwIfAborted()
            await this.guard(r, t, base) // again: it may have been set in stone during the review
            t.commit = await commit(t, base)
            // Written before the cherry-pick so a crash recovered on resume keeps it; shown once accepted.
            t.result = resultLine(result.value, typeof review.reason === 'string' ? review.reason : '')
          } catch (e) {
            signal.throwIfAborted()
            t.feedback = t.lastReason = msg(e)
            t.step = undefined
            if (leadFault) {
              // The worker is not at fault: keep its attempt and stop until the lead can review.
              t.attempts--
              t.status = 'queued'
              t.reviewPending = (result as PromiseFulfilledResult<string>).value
              leadDown = t.feedback
              if (!limited(t.feedback)) this.score(lead!, 'Review', false, reviewStart)
            } else if (result.status === 'rejected' && limited(t.feedback)) {
              // The agent ran out of usage, which is not the task's fault: the attempt doesn't count, and its
              // unfinished change goes to the next agent instead of being thrown away.
              t.attempts--
              t.status = 'queued'
              t.handoff = await unfinished(t, base)
            } else {
              t.status = t.attempts < 2 ? 'queued' : 'blocked'
              if (!limited(t.feedback)) this.score(p, t.skill, false, t.started!)
              // A patch the review turned down goes to the retry, which fixes it instead of starting over.
              // So does one a stone stopped, to put the held lines back.
              if (t.status === 'queued' && t.diff && (t.rejected !== undefined || e instanceof StoneError))
                t.handoff = { from: (t.agent || p.provider).split(' · ')[0], diff: t.diff, why: e instanceof StoneError ? 'it changes lines set in stone, listed in the feedback above' : t.feedback.replace(/^Review: /, '') }
            }
            this.save(r, e instanceof StoneError ? undefined : t.title + ' · ' + t.feedback)
            continue
          }
          signal.throwIfAborted()
          // Saved first so a crash between the cherry-pick and the next save is recovered on resume.
          r.pending = { task: t.id, sha: t.commit, base: r.head }
          this.save(r)
          await integrate(r, t.commit, signal)
          r.pending = undefined
          // Once the cherry-pick ran, record it even if the run was cancelled meanwhile.
          t.status = 'accepted'
          // Only an accepted change's decisions bind the later workers.
          r.decisions = record(r.decisions, (results[i] as PromiseFulfilledResult<string>).value, t.agent ?? p.provider, t.id)
          t.feedback = t.lastReason = undefined
          t.step = undefined
          t.finished = Date.now()
          this.score(p, t.skill, true, t.started!)
          this.save(r, 'Accepted · ' + t.title)
        }
        if (leadDown) throw Error('The lead could not review. Resume to retry. ' + leadDown)
        if (r.tasks.some((t) => t.status === 'blocked'))
          throw Error('A task needs you: approve it once, retry it, or give it to another agent.')
        await this.refresh()
      }
      signal.throwIfAborted()
      if (this.waiting) {
        r.status = 'paused'
        r.note = 'Paused before verification'
        this.save(r, r.note)
        return
      }
      r.status = 'testing'
      r.note = 'Verifying integration'
      this.save(r, r.note)
      r.testLog = (await verify(r, signal)).slice(-4000)
      await clean(r.path)
      if ((await head(r.path)) !== r.head) throw Error('Integration history changed during tests')
      signal.throwIfAborted()
      r.status = 'ready'
      r.note = 'Awaiting your merge approval'
      this.save(r, r.note)
    } catch (e) {
      if (!signal.aborted) {
        r.status = 'blocked'
        r.note = redact(msg(e))
      }
      // A step cut short says so, not the review notes `feedback` keeps from an earlier try.
      for (const t of r.tasks)
        if (['running', 'reviewing'].includes(t.status)) {
          t.status = 'blocked'
          t.lastReason = 'Stopped'
          t.step = undefined
        }
      // The failure may be the store itself (disk full, database locked). A second throw here would reject a
      // promise nobody awaits, an unhandled rejection in the main process; the run stays blocked in memory and
      // the UI still hears about it below.
      try {
        this.save(r, r.note)
      } catch (e) {
        console.error('Medusa could not save run', r.id + ':', msg(e))
      }
    } finally {
      this.controller = undefined
      this.current = undefined
      this.notify()
    }
  }
}
