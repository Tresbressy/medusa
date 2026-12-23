// One client for every coding agent that speaks the Agent Client Protocol (ACP, agentclientprotocol.com): JSON-RPC, a
// message a line, over the agent's stdin and stdout. The agents themselves are rows of a table in agents.ts, so
// another one costs a row and no code here.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { isAbsolute, relative, resolve } from 'node:path'
import type { Spent } from './types'

export type AcpCall = {
  file: string
  args: string[]
  env?: Record<string, string> // on top of Medusa's own environment, for agents that take their rules that way
  cwd: string // the worktree the agent works in, and the only place it may change
  prompt: string
  readonly: boolean // planning and reviewing
  full: boolean // Full access, chosen by the person for the project
  model?: string
  browser?: { name: string; url: string } // the shared browser's tools (browser-mcp.ts)
  signIn: string // what the person runs to sign in, for the error that asks for it
  signal: AbortSignal
  timeout?: number
  stop: (child: ReturnType<typeof spawn>) => void
  progress: (line: string) => void
  spent: (s: Spent) => void
}

const outside = (cwd: string, path: string) => {
  const r = relative(cwd, resolve(cwd, path))
  return r === '..' || /^\.\.[\\/]/.test(r) || isAbsolute(r)
}
// Every path a tool call names, wherever the agent puts it: ACP's own fields first, then the usual argument names.
function paths(call: any): string[] {
  const raw = call?.rawInput && typeof call.rawInput === 'object' ? call.rawInput : {}
  return [
    ...(Array.isArray(call?.locations) ? call.locations.map((l: any) => l?.path) : []),
    ...(Array.isArray(call?.content) ? call.content.map((c: any) => (c?.type === 'diff' ? c.path : undefined)) : []),
    ...['file_path', 'filePath', 'path', 'absolute_path', 'notebook_path'].map((k) => raw[k]),
  ].filter((p): p is string => typeof p === 'string' && !!p)
}
// Medusa's answer when an agent asks before a tool call. It is the same line the other agents run under: read
// anything in the worktree, change files in it while working, and no commands, internet or paths outside it unless the
// person chose Full access. A change that names no path is refused, since nobody could say where it lands.
export function allowed(call: any, o: Pick<AcpCall, 'cwd' | 'readonly' | 'full' | 'browser'>): boolean {
  const at = paths(call)
  if (o.readonly) return ['read', 'search', 'think'].includes(call?.kind) && !at.some((p) => outside(o.cwd, p))
  if (o.full) return true
  if (at.some((p) => outside(o.cwd, p))) return false
  if (['read', 'search', 'think'].includes(call?.kind)) return true
  if (['edit', 'delete', 'move'].includes(call?.kind)) return at.length > 0
  return !!o.browser && /(^|[^a-z])browser_(open|read|find|click|back)\b/.test(String(call?.name ?? '') + ' ' + String(call?.title ?? ''))
}
// What the agent is doing now, as the checklist shows it.
export function doing(call: any): string {
  const name = paths(call).map((p) => p.split(/[\\/]/).filter(Boolean).pop())[0]
  const title = String(call?.title ?? '').replace(/\s+/g, ' ').trim()
  switch (call?.kind) {
    case 'read':
      return name ? 'Reading ' + name : 'Reading files'
    case 'edit':
      return name ? 'Editing ' + name : 'Editing files'
    case 'delete':
    case 'move':
      return name ? 'Changing ' + name : 'Changing files'
    case 'search':
      return 'Searching the code'
    case 'execute':
      return title ? 'Running ' + (title.length > 60 ? title.slice(0, 59) + '…' : title) : 'Running a command'
    case 'fetch':
      return 'Searching the web'
    case 'think':
      return 'Planning the steps'
  }
  return 'Using a tool'
}
// The setting an agent offers under `category`: a mode or a model. Newer agents list them as options of the session,
// older ones in a field of their own.
function choice(session: any, category: 'mode' | 'model') {
  const option = (session?.configOptions ?? []).find((c: any) => c?.category === category || c?.id === category)
  const flat = (option?.options ?? []).flatMap((x: any) => x?.options ?? [x])
  if (flat.length) return { config: option.id as string, ids: flat.map((x: any) => String(x.value)), names: flat.map((x: any) => String(x.name ?? '')) }
  const list = category === 'mode' ? session?.modes?.availableModes : session?.models?.availableModels
  if (!Array.isArray(list) || !list.length) return
  return { ids: list.map((x: any) => String(x.id ?? x.modelId)), names: list.map((x: any) => String(x.name ?? '')) }
}
const isPlan = (id: string) => /(^|[#/])plan$/i.test(id)

export function acp(o: AcpCall): Promise<string> {
  return new Promise((done, fail) => {
    o.signal.throwIfAborted()
    const child = spawn(o.file, o.args, { cwd: o.cwd, windowsHide: true, stdio: 'pipe', env: { ...process.env, MEDUSA_WORKER: '1', ...o.env } })
    const waiting = new Map<number, { ok: (r: any) => void; no: (e: Error) => void }>()
    let next = 0
    let err = ''
    let over = false
    let text = '' // the agent's words since its last tool call: the closing summary once it stops
    let all = ''
    let cost: number | undefined // the session's total so far, as the agent reports it
    let charged = 0
    let refused = false // Medusa said no to a tool call since the last prompt
    const calls = new Map<string, any>()
    const finish = (e?: unknown, result = '') => {
      if (over) return
      over = true
      clearTimeout(timer)
      o.signal.removeEventListener('abort', abort)
      child.stdin.end()
      o.stop(child)
      for (const w of waiting.values()) w.no(Error('Stopped'))
      waiting.clear()
      if (e) fail(e instanceof Error ? e : Error(String(e)))
      else done(result)
    }
    const abort = () => finish(Error('Stopped'))
    const timer = setTimeout(() => finish(Error('Timed out')), o.timeout ?? 1_800_000)
    o.signal.addEventListener('abort', abort, { once: true })
    child.stdin.on('error', () => {})
    child.stderr.setEncoding('utf8').on('data', (s) => (err = (err + s).slice(-1500)))
    child.on('error', (e) => finish(e))
    child.on('close', (code) => finish(Error(err.trim() || 'Agent stopped before it answered (' + code + ')')))
    const write = (m: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
    const ask = (method: string, params: object) =>
      new Promise<any>((ok, no) => {
        const id = ++next
        waiting.set(id, { ok, no })
        write({ id, method, params })
      })
    // Requests from the agent. Medusa offers no files or terminal of its own, so permission is the only one it answers.
    const request = (m: any) => {
      if (m.method !== 'session/request_permission')
        return write({ id: m.id, error: { code: -32601, message: 'Method not found' } })
      const call = { ...calls.get(m.params?.toolCall?.toolCallId), ...m.params?.toolCall }
      const options: any[] = Array.isArray(m.params?.options) ? m.params.options : []
      // Only ever this once: an "always" would outlive this call in the agent's own settings.
      const yes = allowed(call, o)
      if (!yes) refused = true
      const pick = options.find((x) => x?.kind === (yes ? 'allow_once' : 'reject_once'))
      write({ id: m.id, result: { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } } })
    }
    const update = (u: any) => {
      switch (u?.sessionUpdate) {
        case 'agent_message_chunk':
          if (u.content?.type === 'text' && all.length < 2_000_000) {
            text += u.content.text ?? ''
            all += u.content.text ?? ''
          }
          return
        case 'tool_call':
        case 'tool_call_update': {
          const call = { ...calls.get(u.toolCallId), ...Object.fromEntries(Object.entries(u).filter(([, v]) => v != null)) }
          calls.set(u.toolCallId, call)
          if (u.sessionUpdate === 'tool_call') text = ''
          if (call.status !== 'completed' && call.status !== 'failed') o.progress(doing(call))
          return
        }
        case 'usage_update':
          if (u.cost?.currency === 'USD') cost = Number(u.cost.amount) || 0
      }
    }
    createInterface({ input: child.stdout }).on('line', (line) => {
      let m: any
      try {
        m = JSON.parse(line)
      } catch {
        return // a banner or a log line some agents print first
      }
      if (over || !m || typeof m !== 'object') return
      if (m.method) return m.id !== undefined && m.id !== null ? request(m) : m.method === 'session/update' ? update(m.params?.update) : undefined
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      if (m.error) w?.no(Object.assign(Error(String(m.error.data?.details ?? m.error.message ?? 'Agent failed')), { code: m.error.code }))
      else w?.ok(m.result)
    })
    void (async () => {
      const hello = await ask('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'medusa', title: 'Medusa', version: '1' },
      })
      if (hello?.protocolVersion !== 1) throw Error('This agent speaks another version of the Agent Client Protocol')
      const web = o.browser && hello.agentCapabilities?.mcpCapabilities?.http
      const session = await ask('session/new', {
        cwd: o.cwd,
        mcpServers: web ? [{ type: 'http', name: o.browser!.name, url: o.browser!.url, headers: [] }] : [],
      })
      const sessionId = session?.sessionId
      const set = (kind: 'mode' | 'model', of: { config?: string }, value: string) =>
        of.config
          ? ask('session/set_config_option', { sessionId, configId: of.config, value })
          : ask('session/set_' + kind, { sessionId, [kind + 'Id']: value })
      const modes = choice(session, 'mode')
      if (o.readonly) {
        const plan = modes?.ids.find(isPlan)
        if (!plan) throw Error('This agent has no read-only mode, so it cannot plan or review. Choose another lead.')
        await set('mode', modes!, plan)
      } else {
        // Agents that can wave their own tool calls through start in the mode that asks, whatever the person's own
        // setting is; with Full access Medusa answers yes to each one.
        if (modes?.ids.includes('default')) await set('mode', modes, 'default')
      }
      if (o.model) {
        const models = choice(session, 'model')
        const i = models ? models.ids.findIndex((id: string, i: number) => id === o.model || models.names[i] === o.model) : -1
        if (i < 0) throw Error('invalid model: ' + o.model + ' is not one this agent offers')
        await set('model', models!, models!.ids[i])
      }
      let prompt = o.full || o.readonly ? o.prompt : o.prompt + '\n\n' + NO_COMMANDS
      // Some agents end their turn when a tool call is refused, often with the work already done. They are told what
      // is off and asked to finish, instead of the whole attempt counting as failed.
      for (let turn = 1; ; turn++) {
        refused = false
        text = ''
        const end = await ask('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] })
        const u = end?.usage
        if (u || cost)
          o.spent({
            usd: Math.max(0, (cost ?? 0) - charged),
            tokens: Number(u?.totalTokens) || (Number(u?.inputTokens) || 0) + (Number(u?.outputTokens) || 0),
            input: Number(u?.inputTokens) || 0,
            output: Number(u?.outputTokens) || 0,
            cacheRead: Number(u?.cachedReadTokens) || 0,
            cacheWrite: Number(u?.cachedWriteTokens) || 0,
            calls: turn === 1 ? 1 : 0,
          })
        charged = cost ?? 0
        if (refused && !text.trim() && turn < 4) {
          prompt = o.readonly ? READ_ONLY : NO_COMMANDS + ' Finish the task without them, then summarize it.'
          continue
        }
        if (end?.stopReason !== 'end_turn') throw Error(stops[end?.stopReason] ?? 'Agent stopped: ' + end?.stopReason)
        break
      }
      // Gemini CLI writes its mode into its own words.
      const result = (text.trim() || all.trim()).replace(/^\[MODE_UPDATE\] \w*?(?=[^a-z]|$)/, '').trim()
      if (!result) throw Error('Agent returned no final response')
      finish(undefined, result)
    })().catch((e) => finish(e?.code === -32000 ? Error('Signed out. Run ' + o.signIn + ' in a terminal, then try again.') : e))
  })
}
const NO_COMMANDS = 'Commands, the internet and files outside this folder are off here: use your file tools only.'
const READ_ONLY = 'This step is read only: change nothing. Answer from what you can read.'
const stops: Record<string, string> = {
  max_tokens: 'Agent ran out of tokens before it finished',
  max_turn_requests: 'Agent reached its turn limit before it finished',
  refusal: 'Agent refused the task',
  cancelled: 'Agent cancelled the task',
}
