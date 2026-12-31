import { execFile, spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { join, dirname, isAbsolute } from 'node:path'
import { existsSync, readFileSync, statSync } from 'node:fs'
import type { Provider, Profile, Limit, Probe, Spent } from './types'
import type { Borrowed } from './open-models'
import { SERVER, tools as browserTools } from './browser-mcp'
import { acp } from './acp'
import { agents, isMore } from './agents'

export function locate(name: string): { file: string; args: string[] } | undefined {
  try {
    const file = execFileSync('where.exe', ['$PATH:' + name], { windowsHide: true, encoding: 'utf8' })
      .split(/\r?\n/)
      .find((s) => /\.(exe|cmd)$/i.test(s))
    if (!file || !isAbsolute(file)) return
    if (/\.exe$/i.test(file)) return { file, args: [] as string[] }
    // Run npm shims as their own target so prompts never pass through cmd.exe.
    const shim = readFileSync(file, 'utf8')
    // The last %dp0% path is the target; node.exe is only the interpreter it may use.
    const target = [...shim.matchAll(/"%~?dp0%?\\([^"]+)"/gi)]
      .map((m) => m[1])
      .filter((t) => !/(^|\\)node\.exe$/i.test(t))
      .at(-1)
    // Node scripts end in .js, .cjs or .mjs or have no extension; skip shell and other targets.
    if (!target || !/\.(?:[cm]?js|exe)$|(^|\\)[^.\\]+$/i.test(target)) return
    const entry = join(dirname(file), target)
    if (!existsSync(entry)) return
    if (/\.exe$/i.test(entry)) return { file: entry, args: [] as string[] }
    const node = locate('node')
    if (node) return { file: node.file, args: [entry] }
  } catch {}
}
// Which of these commands are on PATH, asked in one go: a page that lists many agents never starts a process for each.
export async function installed(names: string[]) {
  const out = await new Promise<string>((ok) =>
    execFile('where.exe', names.map((n) => '$PATH:' + n), { windowsHide: true, encoding: 'utf8', timeout: 10_000 }, (_, s) => ok(s ?? '')),
  )
  const have = new Set(out.split(/\r?\n/).map((p) => /([^\\/]+)\.(exe|cmd)$/i.exec(p.trim())?.[1].toLowerCase()))
  return names.filter((n) => have.has(n.toLowerCase()))
}
// PATH as it is now, with the folders Windows has saved since Medusa started added at the end: an agent CLI installed
// meanwhile (its installer adds its folder for new programs only) is then found without restarting Medusa.
export function mergePath(current: string, saved: string) {
  const key = (d: string) => d.toLowerCase().replace(/\\+$/, '') // Windows folders ignore case and a last slash
  const seen = new Set<string>()
  return [...current.split(';'), ...saved.split(';')]
    .map((d) => d.trim())
    .filter((d) => d && !seen.has(key(d)) && !!seen.add(key(d)))
    .join(';')
}
export function freshPath() {
  if (process.platform !== 'win32') return
  try {
    const saved = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"],
      { windowsHide: true, encoding: 'utf8', timeout: 10_000 },
    )
    process.env.PATH = mergePath(process.env.PATH ?? '', saved.trim())
  } catch {} // keeps the PATH Medusa started with
}
export function cli(provider: Provider) {
  const name = isMore(provider) ? agents[provider].bin : adapters[provider]?.bin
  return name ? locate(name) : undefined
}
function stop(child: ReturnType<typeof spawn>) {
  if (child.exitCode !== null || !child.pid) return
  if (process.platform === 'win32')
    spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }).on(
      'error',
      () => child.kill(),
    )
  else child.kill()
}
export function command(
  file: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
  input = '',
  timeout = 900000,
  onLine?: (s: string) => void,
  env?: Record<string, string>, // added to Medusa's own environment
) {
  return new Promise<string>((resolve, reject) => {
    signal?.throwIfAborted()
    // MEDUSA_WORKER: a connected app's bridge started in here offers no tools (connect-bridge.ts).
    const child = spawn(file, args, { cwd, windowsHide: true, stdio: 'pipe', env: { ...process.env, MEDUSA_WORKER: '1', ...env } })
    let out = '',
      err = '',
      failure = ''
    const abort = () => {
      failure = 'Stopped'
      stop(child)
    }
    const timer = setTimeout(() => {
      failure = 'Timed out'
      stop(child)
    }, timeout)
    signal?.addEventListener('abort', abort, { once: true })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.stdout.setEncoding('utf8').on('data', (s) => {
      if (out.length < 12000000) out += s
      else if (!failure) {
        failure = 'Output too large'
        stop(child)
      }
    })
    if (onLine) createInterface({ input: child.stdout }).on('line', onLine)
    child.stderr.setEncoding('utf8').on('data', (s) => (err = (err + s).slice(-3000)))
    child.on('error', (e) => (failure = e.message))
    child.on('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (failure || code !== 0)
        reject(new Error(failure || err.trim() || out.slice(-1200) || 'Process exited ' + code))
      else resolve(out)
    })
  })
}
export function fingerprint(id: string) {
  const mask = id.includes('@') ? id[0] + '•••@' + id.split('@').pop() : 'Profile'
  return mask + ' · ' + createHash('sha256').update(id.toLowerCase()).digest('hex').slice(0, 8)
}
function reset(value: any) {
  const n = Number(value)
  if (!value) return
  return Number.isFinite(n) ? n * (n < 1e12 ? 1000 : 1) : Date.parse(value) || undefined
}
export function quota(data: any): Limit[] {
  const limits: Limit[] = []
  function visit(x: any, key: string) {
    if (!x || typeof x !== 'object') return
    const used = x.usedPercent ?? x.used_percentage ?? x.usedPercentage
    const left = x.remainingPercent ?? x.remaining_percentage ?? x.remainingPercentage
    const fraction = x.remainingFraction ?? x.remaining_fraction
    const n =
      used != null
        ? 100 - Number(used)
        : left != null
          ? Number(left)
          : fraction != null
            ? 100 * fraction
            : typeof x.remaining === 'number' && x.limit > 0
              ? (100 * x.remaining) / x.limit
              : null
    const time = reset(x.resetsAt ?? x.resets_at ?? x.resetTime ?? x.reset_time ?? x.resetAt)
    if (n !== null || time || x.remaining != null) {
      const mins = x.windowDurationMins
      const unit =
        mins === 300 ? '5h' : mins === 10080 ? '7d' : mins ? mins + 'm' : (x.window ?? x.limitType ?? '')
      const name = [x.modelGroup || x.group || x.name || key, unit].filter(Boolean).join(' ')
      limits.push({
        name,
        left: n !== null && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.floor(n) : null,
        reset: time,
        detail: x.remaining != null ? String(x.remaining) + ' left' : undefined,
      })
    }
    for (const [k, v] of Object.entries(x))
      if (typeof v === 'object')
        visit(
          v,
          Array.isArray(x)
            ? key
            : [key, k]
                .filter((s) => s && !['primary', 'secondary', 'rateLimits'].includes(s))
                .join(' ') || k,
        )
  }
  visit(data, '')
  return limits
}
async function codexInfo(bin: Bin, cwd: string) {
  const child = spawn(bin.file, [...bin.args, 'app-server'], { cwd, windowsHide: true })
  const pending = new Map<number, (r: any) => void>()
  const fail = () => {
    for (const cb of pending.values()) cb(null)
    pending.clear()
  }
  const timer = setTimeout(() => {
    fail()
    stop(child)
  }, 15000)
  child.on('error', fail)
  child.on('close', fail)
  child.stdin.on('error', fail)
  child.stderr.resume()
  createInterface({ input: child.stdout }).on('line', (s) => {
    try {
      const m = JSON.parse(s)
      pending.get(m.id)?.(m.result)
      pending.delete(m.id)
    } catch {}
  })
  function send(id: number, method: string, params: object) {
    return new Promise<any>((resolve) => {
      if (child.exitCode !== null || child.stdin.destroyed) return resolve(null)
      pending.set(id, resolve)
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    })
  }
  try {
    if (!(await send(1, 'initialize', { clientInfo: { name: 'medusa', version: '1.0.0' } })))
      throw Error('Codex unavailable')
    child.stdin.write('{"method":"initialized"}\n')
    const [a, q, m] = await Promise.all([
      send(2, 'account/read', { refreshToken: false }),
      send(3, 'account/rateLimits/read', {}),
      send(4, 'model/list', {}),
    ])
    const account = a?.account
    return {
      identity: account?.email ? fingerprint(account.email) : undefined,
      status: !account
        ? 'Signed out'
        : account.type === 'apiKey'
          ? 'API billing'
          : account.planType || 'Connected',
      limits: quota(
        q?.rateLimitsByLimitId && Object.keys(q.rateLimitsByLimitId).length
          ? q.rateLimitsByLimitId
          : q?.rateLimits,
      ),
      models: (m?.data || []).map((item: any) => item.model || item.id),
    }
  } finally {
    clearTimeout(timer)
    child.stdin.end()
    stop(child)
  }
}
export async function probe(provider: Provider, cwd: string, old?: Probe): Promise<Probe> {
  const bin = cli(provider)
  const q: Probe = {
    installed: !!bin,
    limits: [],
    models: [],
    updated: Date.now(),
    status: provider === 'ChatGPT' ? 'Manual handoff' : bin ? 'Native login' : 'CLI unavailable',
  }
  const adapter = adapters[provider]
  if (provider === 'Open model' && !shared.borrowed?.()) q.status = 'Not connected'
  // The agents of agents.ts give no way to read an account or its limits, so the probe stops at "installed".
  if (!bin || !adapter) return q
  const run = (args: string[]) => command(bin.file, [...bin.args, ...args], cwd, undefined, '', 15000)
  try {
    await adapter.probe(q, run, { bin, cwd, old })
  } catch {
    q.status = adapter.probeFailed ?? 'Signed out'
  }
  return q
}
const base = (path: unknown) => String(path ?? '').split(/[\\/]/).filter(Boolean).pop() || 'files'
const files = (paths: unknown[]) => {
  const names = [...new Set(paths.map(base))]
  return names.slice(0, 2).join(', ') + (names.length > 2 ? ' and ' + (names.length - 2) + ' more' : '')
}
// A shell command as the user would read it: no "bash -lc" or "powershell -Command" wrapper, no outer quotes.
function shown(command: unknown) {
  let s = (Array.isArray(command) ? command.join(' ') : String(command ?? '')).replace(/\s+/g, ' ').trim()
  s = s.replace(/^(?:\S*[\\/])?(?:bash|sh|zsh|pwsh|powershell|cmd)(?:\.exe)?\s+(?:-\w+\s+)*(?:-c|-lc|-Command|\/c)\s+/i, '')
  s = s.replace(/^(['"])(.*)\1$/, '$2')
  return s.length > 60 ? s.slice(0, 59) + '…' : s
}
// One progress line for what an agent CLI's stream says it is doing now, or undefined for anything else:
// Codex's `item.started` events and Claude Code's tool calls.
export function activity(m: any): string | undefined {
  if (!m || typeof m !== 'object') return
  if (m.type === 'item.started' || (m.type === 'item.completed' && m.item?.type === 'file_change')) {
    const item = m.item || {}
    switch (item.type) {
      case 'command_execution':
        return item.command ? 'Running ' + shown(item.command) : 'Running a command'
      case 'file_change':
        return Array.isArray(item.changes) && item.changes.length
          ? 'Editing ' + files(item.changes.map((c: any) => c?.path))
          : 'Editing files'
      case 'web_search':
        return 'Searching the web'
      case 'mcp_tool_call':
        return 'Using ' + (item.tool || 'a tool')
      case 'todo_list':
        return 'Planning the steps'
      default:
        return m.type === 'item.started' ? String(item.type || 'Working').replaceAll('_', ' ') : undefined
    }
  }
  if (m.type === 'assistant' && Array.isArray(m.message?.content)) {
    const use = m.message.content.filter((c: any) => c?.type === 'tool_use').pop()
    if (!use) return
    const input = use.input || {}
    const name = String(use.name || '')
    if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(name)) return 'Editing ' + files([input.file_path ?? input.notebook_path])
    if (name === 'Read') return 'Reading ' + files([input.file_path])
    if (name === 'Bash') return input.command ? 'Running ' + shown(input.command) : 'Running a command'
    if (/^(Grep|Glob|LS)$/.test(name)) return 'Searching the code'
    if (/^Web(Fetch|Search)$/.test(name)) return 'Searching the web'
    if (name === 'TodoWrite') return 'Planning the steps'
    if (name === 'Task' || name === 'Agent') return 'Handing a part to a subagent'
    return name ? 'Using ' + name.replace(/^mcp__\w+__/, '').replaceAll('_', ' ') : undefined
  }
}
// One call's reading, split so cache reads (cheap) and cache writes show apart from full-price input.
// Claude Code counts cached input beside input_tokens; Codex counts it inside input_tokens, reads as cached_input_tokens
// and, in newer versions, writes as cache_write_input_tokens.
export function usage(u: any, usd?: unknown): Spent {
  const n = (k: string) => Number(u?.[k]) || 0
  const codex = u?.cached_input_tokens !== undefined
  return {
    usd: Number(usd) || 0,
    tokens: n('input_tokens') + n('output_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens'),
    input: codex ? Math.max(0, n('input_tokens') - n('cached_input_tokens') - n('cache_write_input_tokens')) : n('input_tokens'),
    output: n('output_tokens'),
    cacheRead: codex ? n('cached_input_tokens') : n('cache_read_input_tokens'),
    cacheWrite: codex ? n('cache_write_input_tokens') : n('cache_creation_input_tokens'),
    calls: 1,
  }
}
export async function invoke(
  p: Profile,
  cwd: string,
  prompt: string,
  readonly: boolean,
  signal: AbortSignal,
  progress: (s: string, limit?: Limit, spent?: Spent) => void,
  full = false, // Full access: the worker may use the internet and any file, with no prompts
  raw?: (line: string) => void, // every line the CLI prints, for the benchmark's logs
) {
  const bin = cli(p.provider)
  if (!bin) throw Error('CLI unavailable')
  if (isMore(p.provider)) {
    const row = agents[p.provider]
    return acp({
      ...bin,
      args: [...bin.args, ...row.args],
      env: row.env?.(full && !readonly, readonly),
      cwd,
      prompt,
      readonly,
      full: full && !readonly,
      model: p.model,
      browser: p.browser ? { name: SERVER, url: p.browser } : undefined,
      signIn: row.signIn,
      signal,
      stop,
      progress,
      spent: (s) => progress('', undefined, s),
    })
  }
  const adapter = adapters[p.provider]
  if (!adapter) throw Error('Manual handoff only')
  let result = '',
    failure = ''
  const onLine = (line: string) => {
    raw?.(line)
    let m: any
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (m.type === 'item.completed' && m.item?.type === 'agent_message') result = m.item.text
    const doing = activity(m)
    if (doing) progress(doing)
    if (m.type === 'result') {
      result = m.result || ''
      if (m.is_error) failure = result || (m.subtype === 'error_max_turns' ? 'Stopped at the turn limit for a read-only call' : 'Agent failed')
    }
    // Claude Code's result line prices the call; Codex's turn.completed only counts tokens.
    const u = m.type === 'result' || m.type === 'turn.completed' ? m.usage : undefined
    if (u || m.total_cost_usd) progress('', undefined, usage(u, m.total_cost_usd))
    if (m.type === 'turn.failed') failure = m.error?.message || 'Turn failed'
    // Newer Claude versions list every window; older ones put a single one at the top.
    const rate = m.rate_limit_info
    for (const [name, w] of Object.entries<any>(rate?.unifiedWindows ?? { [rate?.rateLimitType || 'Claude']: rate }))
      if (w?.utilization != null)
        progress('Usage updated', {
          name,
          left: Math.max(0, Math.floor(100 * (1 - w.utilization))),
          reset: reset(w.resetsAt),
        })
  }
  const once = async (q: Profile) => {
    result = failure = ''
    const { args, input } = adapter.args(q, readonly, prompt, full && !readonly)
    const out = await command(bin.file, [...bin.args, ...args], cwd, signal, input, 1800000, onLine, adapter.env?.())
    if (adapter.read) {
      const r = adapter.read(out)
      ;({ result, failure } = r)
      if (r.spent) progress('', undefined, r.spent)
    }
    if (failure || !result) throw Error(failure || 'Agent returned no final response')
    return String(result)
  }
  try {
    return await once(p)
  } catch (e) {
    let error = e
    const again = () => !signal.aborted && refused.test(String((error as Error)?.message))
    // Medusa's own flags (lean, leanCodex) can be ones an older CLI does not know: the call goes once more without them.
    if (again() && !p.plain && /Claude Code|Codex/.test(p.provider) && !badModel.test(String((e as Error)?.message))) {
      progress('Retrying without the token-saving flags')
      p = { ...p, plain: true }
      try {
        return await once(p)
      } catch (e) {
        error = e
      }
    }
    // The model or effort the thinking power picked can be one this CLI version or account cannot run. Then the
    // call goes once more on the provider's own default, so a run never stops over the level alone.
    if (!again() || !p.power) throw error
    progress('Using the default model of ' + p.provider)
    return once({ ...p, model: '', effort: '', fallback: undefined, power: undefined })
  }
}
// How the CLIs say they cannot take a model or a flag: an unknown option, or a model that is unknown, retired or
// not on the account.
export const refused =
  /unknown (option|argument)|unrecognized|error loading config|invalid (model|value|effort|choice)|model\b.{0,80}\b(not found|not available|does not exist|not supported|unsupported|no access)|do not have access to (the )?model/i
// The part of those that is about the model or its effort.
const badModel = /invalid (model|value|effort|choice)|model\b.{0,80}\b(not found|not available|does not exist|not supported|unsupported|no access)|do not have access to (the )?model/i

const model = (p: Profile) => (p.model ? ['--model', p.model] : [])
// The most turns a read-only call (planning, review) may take: a cap on the costly tail, not on normal work.
// shortcut: one cap for both roles, set without measurements; tune it from the split meter's turn counts.
export const READ_TURNS = 40
// Tools that a call with nobody at the keyboard never needs: subagents (each is one more session on the same plan, and
// Medusa already splits the work), schedules, worktrees and questions. Taking them out takes their descriptions out of
// every turn. Named one by one, so the editing, search and shell tools stay whatever each system and version calls
// them; a name the CLI doesn't know is ignored.
export const UNUSED =
  'Agent,Task,Workflow,ScheduleWakeup,ListAgents,SendMessage,ReportFindings,CronCreate,CronDelete,CronList,EnterWorktree,ExitWorktree,EnterPlanMode,ExitPlanMode,AskUserQuestion,Monitor'
// Neither how to commit (agents may not) nor Claude Code's built-in skills. The project's and the person's own skills stay.
const quiet = JSON.stringify({ includeGitInstructions: false, disableBundledSkills: true })
const readTools = 'Read,Grep,Glob'
// Flags that keep Claude Code calls small. The system prompt stays the same in every worktree, so a later call on the
// same model reads the cache an earlier one wrote. Read-only calls have only the read tools, take no MCP servers
// from the person's own config and stop at READ_TURNS. Left out (plain) when the CLI refuses them.
// docs/TOKENS.md has what each one saves.
const lean = (p: Profile, readonly: boolean) =>
  p.plain
    ? []
    : [
        '--exclude-dynamic-system-prompt-sections',
        '--settings',
        quiet,
        ...(readonly
          ? ['--max-turns', String(READ_TURNS), '--tools', readTools, '--strict-mcp-config']
          : ['--disallowedTools', UNUSED]),
      ]
// A read-only call. With only the read tools there is nothing to hold back, so it runs without plan mode, whose
// instructions (write a plan file, ask the person) contradict Medusa's own. Plan mode allows reading anywhere, so the
// read tools are allowed here too. A CLI that refused the flags has its writing tools, so there plan mode holds it.
const claudeMode = (p: Profile, readonly: boolean, full: boolean) =>
  readonly ? (p.plain ? 'plan' : 'default') : full ? 'bypassPermissions' : 'acceptEdits'
// Codex: with nobody to ask, it isn't told how to ask for more rights (exec turns every such request down), and it
// gets no tools for starting agents of its own.
const leanCodex = (p: Profile) => (p.plain ? [] : ['-c', 'approval_policy="never"', '-c', 'agents.enabled=false'])
// Whether the CLI reads the repository's AGENTS.md by itself. Codex does, up to 32 KiB, unless AGENTS.override.md
// takes its place. Claude Code does only from 2.1.277 and only without a CLAUDE.md, so it is still sent the text.
export function loadsRules(provider: Provider, root: string) {
  if (provider !== 'Codex' || existsSync(join(root, 'AGENTS.override.md'))) return false
  const size = statSync(join(root, 'AGENTS.md'), { throwIfNoEntry: false })?.size ?? 0
  return size > 0 && size <= 32768
}
// The shared browser (browser-mcp.ts) for the CLIs that take an MCP server by address.
export const browsable = (provider: Provider) => provider === 'Claude Code' || provider === 'Codex' || isMore(provider)
const claudeBrowser = (p: Profile) =>
  p.browser ? ['--mcp-config', JSON.stringify({ mcpServers: { [SERVER]: { type: 'http', url: p.browser } } })] : []
// What a call may use without asking: the shared browser, the read tools of a read-only call, and for a worker the
// folder of the run's attached files, which lies outside its worktree.
const claudeAllowed = (p: Profile, readonly: boolean) => {
  const allow = [
    ...(readonly && !p.plain ? [readTools] : []),
    ...(p.browser ? browserTools.map((t) => `mcp__${SERVER}__${t.name}`) : []),
    ...(p.files && !readonly ? [`Read(${rulePath(p.files)}/**)`] : []),
  ]
  return allow.length ? ['--allowedTools', allow.join(',')] : []
}
// A folder as Claude Code's permission rules write it: //c/Users/me on Windows, //home/me elsewhere.
export const rulePath = (dir: string) =>
  '/' + dir.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d: string) => '/' + d.toLowerCase()).replace(/\/+$/, '')
const codexBrowser = (p: Profile) => (p.browser ? ['-c', `mcp_servers.medusa_browser.url="${p.browser}"`] : [])
type Bin = NonNullable<ReturnType<typeof locate>>
// One entry per agent CLI. To add a provider, add its name to `coreProviders` in types.ts, an entry
// here and its mark in logo.tsx. ChatGPT has no entry: it is monitor-only. An agent that speaks the Agent Client
// Protocol needs none of this, only a row in agents.ts.
type Adapter = {
  bin: string // command name looked up on PATH
  // Arguments for one call, and the prompt on stdin when the CLI reads it there.
  args: (p: Profile, readonly: boolean, prompt: string, full: boolean) => { args: string[]; input?: string }
  // Secrets for one call, passed in the environment so they never show in the list of running programs.
  env?: () => Record<string, string>
  // For CLIs that print one JSON result instead of streaming events.
  read?: (out: string) => { result: string; failure: string; spent?: Spent }
  // Fills in sign-in status, identity and usage limits.
  probe: (
    q: Probe,
    run: (args: string[]) => Promise<string>,
    ctx: { bin: Bin; cwd: string; old?: Probe },
  ) => Promise<void>
  probeFailed?: string // status shown when the probe throws; 'Signed out' if unset
  maxPrompt?: number // longest prompt the CLI accepts; unset when it reads the prompt from stdin
}
// Planning fits its context into this, so a long prompt never stops a run.
export const promptLimit = (provider: Provider) => adapters[provider]?.maxPrompt ?? Infinity
// Antigravity and Cursor share the same one-shot JSON interface.
// They take the prompt as a command-line argument, which Windows caps at 32767 characters in all.
const argPrompt = 27000
const oneShot: Pick<Adapter, 'args' | 'read' | 'maxPrompt'> = {
  maxPrompt: argPrompt,
  args: (p, readonly, prompt) => {
    if (prompt.length > argPrompt) throw Error('Prompt too large for the CLI')
    return {
      args: [
        '-p',
        prompt,
        '--output-format',
        'json',
        ...model(p),
        ...(readonly ? ['--mode', 'plan'] : []),
      ],
    }
  },
  read: (out) => {
    const data = JSON.parse(out)
    const result = data.response || data.result || data.text
    // Cursor reports usage here only (camelCase); Antigravity reports none.
    const u = data.usage
    const spent = u && {
      usd: 0,
      tokens: ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'].reduce((n, k) => n + (Number(u[k]) || 0), 0),
      input: Number(u.inputTokens) || 0,
      output: Number(u.outputTokens) || 0,
      cacheRead: Number(u.cacheReadTokens) || 0,
      cacheWrite: Number(u.cacheWriteTokens) || 0,
      calls: 1,
    }
    return {
      result,
      spent,
      failure:
        data.is_error || data.error ? String(data.error?.message || data.error || result) : '',
    }
  },
}
// The model someone shares with this PC, set by main (open-models.ts).
export const shared: {
  borrowed?: () => Borrowed | undefined
  probe?: () => Promise<Pick<Probe, 'status' | 'limits' | 'models'>> | undefined
} = {}
const KEY = 'MEDUSA_MODEL_KEY'
const toml = (s: string) => JSON.stringify(s)
const adapters: Partial<Record<Provider, Adapter>> = {
  Codex: {
    bin: 'codex',
    args: (p, readonly, prompt, full) => ({
      args: [
        'exec',
        '--json',
        '--ephemeral',
        '-s',
        readonly ? 'read-only' : full ? 'danger-full-access' : 'workspace-write',
        ...model(p),
        ...(p.effort ? ['-c', 'model_reasoning_effort="' + p.effort + '"'] : []),
        ...leanCodex(p),
        ...codexBrowser(p),
        '-',
      ],
      input: prompt,
    }),
    probe: async (q, _, { bin, cwd }) => void Object.assign(q, await codexInfo(bin, cwd)),
  },
  'Claude Code': {
    bin: 'claude',
    args: (p, readonly, prompt, full) => ({
      args: [
        '-p',
        '--verbose',
        '--output-format',
        'stream-json',
        '--permission-mode',
        claudeMode(p, readonly, full),
        ...model(p),
        ...(p.fallback ? ['--fallback-model', p.fallback] : []),
        ...(p.effort ? ['--effort', p.effort] : []),
        ...lean(p, readonly),
        ...claudeBrowser(p),
        ...claudeAllowed(p, readonly),
      ],
      input: prompt,
    }),
    probe: async (q, run, { old }) => {
      const a = JSON.parse(await run(['auth', 'status', '--json']))
      q.status = !a.loggedIn
        ? 'Signed out'
        : /api.key/i.test(a.authMethod)
          ? 'API billing'
          : a.subscriptionType || 'Connected'
      if (a.email) q.identity = fingerprint(a.email)
      if (q.identity && old?.identity === q.identity) {
        q.limits = old.limits.filter((l) => l.reset && l.reset > Date.now())
        q.updated = old.updated
      }
    },
  },
  Antigravity: {
    bin: 'agy',
    ...oneShot,
    probe: async (q, run) => {
      const data = JSON.parse(await run(['usage', '--json']))
      q.limits = quota(data.command?.data ?? data)
      if (data.email) q.identity = fingerprint(data.email)
    },
    probeFailed: 'Usage unavailable',
  },
  // The Codex CLI on another server's model. Nothing here needs an OpenAI account.
  'Open model': {
    bin: 'codex',
    args: (p, readonly, prompt, full) => {
      const b = shared.borrowed?.()
      if (!b) throw Error('No shared model is connected')
      const set = (key: string, value: string) => ['-c', key + '=' + value]
      return {
        args: [
          'exec',
          '--json',
          '--ephemeral',
          '-s',
          readonly ? 'read-only' : full ? 'danger-full-access' : 'workspace-write',
          '--model',
          p.model || b.models[0],
          ...set('model_provider', toml('medusa')),
          ...set('model_providers.medusa.name', toml('Medusa')),
          ...set('model_providers.medusa.base_url', toml(b.url)),
          ...set('model_providers.medusa.env_key', toml(KEY)),
          ...set('model_providers.medusa.wire_api', toml('responses')),
          // A friend's PC answers one request at a time, so a call may wait for its turn.
          ...set('model_providers.medusa.stream_idle_timeout_ms', '900000'),
          ...set('web_search', toml('disabled')), // OpenAI's own search, which other servers don't have
          // Commands the agent runs don't see the key.
          ...set('shell_environment_policy.set.' + KEY, toml('')),
          '-',
        ],
        input: prompt,
      }
    },
    env: () => ({ [KEY]: shared.borrowed?.()?.key ?? '' }),
    probe: async (q) => {
      const b = shared.borrowed?.()
      if (!b) return
      q.identity = fingerprint(b.kind + b.key)
      Object.assign(q, await shared.probe!())
    },
  },
  Cursor: {
    bin: 'cursor-agent',
    ...oneShot,
    probe: async (q, run) => {
      const status = await run(['status'])
      const email = status.match(/[\w.+-]+@[\w.-]+/)
      if (email) q.identity = fingerprint(email[0])
      if (/not logged|not authenticated/i.test(status)) q.status = 'Signed out'
    },
  },
}
// The command-line flags one call of `p` gets, as invoke passes them (for tests and diagnostics).
export const flags = (p: Profile, readonly = true) => adapters[p.provider]?.args(p, readonly, '', false).args ?? []
