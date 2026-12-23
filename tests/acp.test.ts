import { expect, it, vi } from 'vitest'
import { chmodSync, mkdtempSync, symlinkSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allowed } from '../src/acp'
import { agents, canLead, setOther } from '../src/agents'
import { moreProviders, type Profile, type Spent } from '../src/types'

// One stand-in agent that speaks the Agent Client Protocol. What it does is written in the prompt after "DO:".
const bin = mkdtempSync(join(tmpdir(), 'medusa-acp-'))
try {
  symlinkSync(process.execPath, join(bin, 'node.exe'))
} catch {
  copyFileSync(process.execPath, join(bin, 'node.exe'))
}
writeFileSync(
  join(bin, 'agent.js'),
  `const out = (m) => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }))
let asked = 0, mode = 'yolo', prompts = 0
const answers = new Map()
const say = (text) => out({ method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })
const ask = (toolCall) => new Promise((ok) => {
  const id = 'q' + ++asked
  answers.set(id, ok)
  out({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call', status: 'pending', ...toolCall } } })
  out({ id, method: 'session/request_permission', params: { toolCall: { toolCallId: toolCall.toolCallId }, options: [
    { optionId: 'always', kind: 'allow_always' }, { optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] } })
})
console.log('Welcome to the agent')
require('readline').createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line)
  if (!m.method) return answers.get(m.id)(m.result.outcome.optionId)
  const ok = (result) => out({ id: m.id, result })
  if (m.method === 'initialize') return ok({ protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } })
  if (m.method === 'session/new') {
    if (process.env.SIGNED_OUT) return out({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
    const ids = process.env.NO_PLAN ? ['yolo'] : ['default', 'plan', 'yolo']
    globalThis.started = m.params
    return ok({ sessionId: 's', modes: { currentModeId: mode, availableModes: ids.map((id) => ({ id, name: id })) },
      configOptions: [{ id: 'model', category: 'model', type: 'select', options: [{ value: 'm1', name: 'Model one' }] }] })
  }
  if (m.method === 'session/set_mode') { mode = m.params.modeId; return ok({}) }
  if (m.method === 'session/set_config_option') { globalThis.model = m.params.value; return ok({}) }
  const text = m.params.prompt[0].text
  const what = /DO:(\\w+)/.exec(text)?.[1]
  prompts++
  if (what === 'edit') {
    const got = await ask({ toolCallId: 't1', kind: 'edit', locations: [{ path: process.cwd() + '/a.txt' }] })
    say('edited ' + got)
  } else if (what === 'command' && prompts === 1) {
    await ask({ toolCallId: 't1', kind: 'execute', title: 'npm test' })
    return ok({ stopReason: 'end_turn' }) // stops there, as some agents do after a no
  } else say(JSON.stringify({ mode, model: globalThis.model, mcp: globalThis.started.mcpServers, prompts, worker: process.env.MEDUSA_WORKER, text }))
  out({ method: 'session/update', params: { update: { sessionUpdate: 'usage_update', used: 1, size: 2, cost: { amount: 0.5, currency: 'USD' } } } })
  ok({ stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } })
})`,
)
writeFileSync(join(bin, 'opencode.cmd'), `"%_prog%"  "%dp0%\\agent.js" %*\r\n`)
chmodSync(join(bin, 'agent.js'), 0o755)
const where: Record<string, string> = { node: join(bin, 'node.exe'), opencode: join(bin, 'opencode.cmd') }
vi.mock('node:child_process', async (actual) => ({
  ...(await actual<typeof import('node:child_process')>()),
  execFileSync: (_: string, [query]: string[]) => where[query.split(':').pop()!] ?? '',
}))
const { flags, invoke, probe } = await import('../src/providers')
const p: Profile = { id: 'OpenCode', provider: 'OpenCode', label: 'Native', model: '', monitor: false, allowUnknown: true, confirmed: true }
const call = async (prompt: string, o: { readonly?: boolean; full?: boolean; profile?: Partial<Profile> } = {}) => {
  const lines: string[] = []
  const spent: Spent[] = []
  const said = await invoke({ ...p, ...o.profile }, bin, prompt, !!o.readonly, new AbortController().signal, (s, _, u) => (s && lines.push(s), u && spent.push(u)), !!o.full)
  return { said, lines, spent }
}

it('runs a task, says yes once to an edit in the worktree, and reports the work and its cost', async () => {
  const { said, lines, spent } = await call('DO:edit')
  expect(said).toBe('edited yes')
  expect(lines).toEqual(['Editing a.txt'])
  expect(spent).toEqual([{ usd: 0.5, tokens: 15, input: 10, output: 5, cacheRead: 0, cacheWrite: 0, calls: 1 }])
})
it('puts the agent in the mode that asks, on the chosen model, with the shared browser and marked as a worker', async () => {
  const said = JSON.parse((await call('hello', { profile: { model: 'Model one', browser: 'http://127.0.0.1:9/mcp/k' } })).said)
  expect(said).toMatchObject({ mode: 'default', model: 'm1', worker: '1', mcp: [{ type: 'http', name: 'medusa-browser', url: 'http://127.0.0.1:9/mcp/k', headers: [] }] })
  expect(said.text).toContain('Commands, the internet and files outside this folder are off here')
  expect(JSON.parse((await call('hello', { full: true })).said).text).toBe('hello')
  await expect(call('hello', { profile: { model: 'other' } })).rejects.toThrow('invalid model: other')
})
it('plans only in a read-only mode, and refuses to plan with an agent that has none', async () => {
  expect(JSON.parse((await call('hello', { readonly: true })).said)).toMatchObject({ mode: 'plan', text: 'hello' })
  process.env.NO_PLAN = '1'
  await expect(call('hello', { readonly: true })).rejects.toThrow('no read-only mode')
  delete process.env.NO_PLAN
})
it('asks an agent that stopped at a refused command to finish without it', async () => {
  const { said } = await call('DO:command')
  expect(JSON.parse(said)).toMatchObject({ prompts: 2 })
  expect(JSON.parse(said).text).toContain('Finish the task without them')
})
it('says how to sign in, and stops when the run is stopped', async () => {
  process.env.SIGNED_OUT = '1'
  await expect(call('hello')).rejects.toThrow('Signed out. Run opencode auth login in a terminal')
  delete process.env.SIGNED_OUT
  const stop = new AbortController()
  const running = invoke(p, bin, 'hello', false, stop.signal, () => {})
  stop.abort()
  await expect(running).rejects.toThrow('Stopped')
})

it('allows only what the other agents may do', () => {
  const work = { cwd: join(bin, 'w'), readonly: false, full: false }
  const at = (kind: string, path?: string, more = {}) => ({ kind, ...(path ? { locations: [{ path }] } : {}), ...more })
  const inside = join(work.cwd, 'src/a.ts')
  const cases: [object, boolean, boolean, boolean][] = [
    // call, working, read-only, Full access
    [at('read', inside), true, true, true],
    [at('search'), true, true, true],
    [at('edit', inside), true, false, true],
    [at('edit', 'src/a.ts'), true, false, true],
    [at('edit', join(work.cwd, '../other/a.ts')), false, false, true],
    [at('edit', work.cwd + '-next/a.ts'), false, false, true],
    [at('read', join(bin, 'secret')), false, false, true],
    [at('edit'), false, false, true], // names no path
    [at('edit', inside, { rawInput: { file_path: '/etc/hosts' } }), false, false, true],
    [at('edit', inside, { content: [{ type: 'diff', path: '../x' }] }), false, false, true],
    [at('execute', inside), false, false, true],
    [at('fetch'), false, false, true],
    [at('switch_mode'), false, false, true],
    [at('other', undefined, { title: 'browser_open' }), false, false, true], // the shared browser is off
    [{}, false, false, true],
  ]
  for (const [c, working, reading, full] of cases) {
    expect(allowed(c, work), JSON.stringify(c)).toBe(working)
    expect(allowed(c, { ...work, readonly: true }), 'read-only ' + JSON.stringify(c)).toBe(reading)
    expect(allowed(c, { ...work, full: true }), 'full ' + JSON.stringify(c)).toBe(full)
  }
  const web = { ...work, browser: { name: 'medusa-browser', url: 'x' } }
  for (const title of ['browser_open', 'medusa-browser_browser_read', 'browser_find (medusa-browser MCP Server)']) expect(allowed({ kind: 'other', title }, web)).toBe(true)
  expect(allowed({ kind: 'other', title: 'send_email' }, web)).toBe(false)
})

it('has a row for every agent, and only the ones with a tested read-only mode lead', async () => {
  expect(Object.keys(agents).sort()).toEqual([...moreProviders].sort())
  for (const a of Object.values(agents)) if (a.lead) expect(a.tried).toBe(true)
  expect([canLead('Codex'), canLead('OpenCode'), canLead('Goose'), canLead('Other agent')]).toEqual([true, true, false, false])
  expect(flags({ ...p, provider: 'Goose' })).toEqual([]) // no flags table of its own
  expect(await probe('OpenCode', bin)).toMatchObject({ installed: true, limits: [] })
  expect(await probe('Goose', bin)).toMatchObject({ installed: false })
  // OpenCode runs commands without asking unless it is told not to.
  const rules = (full: boolean, readonly = false) => JSON.parse(agents.OpenCode.env!(full, readonly).OPENCODE_CONFIG_CONTENT)
  expect(rules(false).permission).toMatchObject({ bash: 'deny', webfetch: 'deny', external_directory: 'deny', edit: 'ask' })
  expect(rules(false, true).permission.edit).toBe('deny')
  expect(rules(true)).toEqual({ mcp: { medusa: { type: 'local', command: ['medusa'], enabled: false } } })
})
it('takes any other agent by a plain command only', () => {
  setOther('my-agent acp --fast')
  expect(agents['Other agent']).toMatchObject({ bin: 'my-agent', args: ['acp', '--fast'] })
  for (const bad of ['C:\\tools\\x.exe acp', '../x', 'a & b', 'a "b c"', 'a > b', '%COMSPEC%']) expect(() => setOther(bad), bad).toThrow(/as you would type it/)
  setOther('')
  expect(agents['Other agent'].bin).toBe('')
})
