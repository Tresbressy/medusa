import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import { Connect, GOAL, plain, type Hooks } from '../src/connect'
import { tools, readKey } from '../src/connect-tools'
import { apps, snippet, type Command } from '../src/apps'
import { change, row, setup } from '../src/connect-setup'
import { agentLine, appLine } from '../src/connections-view'
import { snapshot } from '../src/remote'
import { Engine } from '../src/engine'
import { Store } from '../src/store'
import type { Run, State } from '../src/types'

const tmp = () => mkdtempSync(join(tmpdir(), 'medusa-connect-'))
const run = (id: string, o: Partial<Run> = {}) =>
  ({ id, root: 'C:/shop', goal: 'Goal of ' + id, status: 'active', note: 'Working on 1 task', profiles: [], tasks: [], settings: {}, created: 1, ...o }) as unknown as Run
const open: Connect[] = []
const kids: ChildProcess[] = []
afterEach(async () => {
  for (const k of kids.splice(0)) k.kill()
  for (const c of open.splice(0)) await c.close()
  vi.useRealTimers()
})
function made(o: Partial<Hooks> = {}, runs: Run[] = []) {
  const state = { root: 'C:/shop', runs } as unknown as State
  const did: string[] = []
  const saved: object[][] = []
  const hooks: Hooks = {
    state: () => state,
    busy: () => false,
    start: async (app, goal) => (did.push(app + ' asks: ' + goal), 'new1'),
    control: (a, r) => did.push(a + ' ' + r.id),
    save: (l) => saved.push(l),
    changed: () => {},
    ...o,
  }
  const c = new Connect(join(tmp(), 'connect'), hooks)
  open.push(c)
  return { c, state, did, saved }
}
const call = async (c: Connect, name: string, args: object = {}, app = 'OpenCode') => {
  const r: any = await c.answer(c.list.find((x) => x.app === app)!, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  return { text: r.result.content[0].text as string, bad: !!r.result.isError }
}

describe('the connection', () => {
  it('is reachable only while it is on, on this PC, with a key made anew each time', async () => {
    const { c, saved } = made()
    c.add('OpenCode')
    expect(existsSync(c.file('OpenCode'))).toBe(false) // off: no key on disk
    await c.open()
    const first = readKey(c.file('OpenCode'))!
    if (process.platform !== 'win32') expect(statSync(c.file('OpenCode')).mode & 0o777).toBe(0o600)
    const ping = (port: number, key: string, headers = {}) =>
      fetch(`http://127.0.0.1:${port}/mcp/${key}`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }).then((r) => r.status)
    expect(await ping(first.port, first.key)).toBe(200)
    expect(await ping(first.port, 'x'.repeat(32))).toBe(403)
    expect(await ping(first.port, first.key, { origin: 'https://evil.example' })).toBe(403)
    expect(c.apps()).toEqual([{ app: 'OpenCode', live: true, used: null }])
    await c.close()
    expect(existsSync(c.file('OpenCode'))).toBe(false)
    await expect(ping(first.port, first.key)).rejects.toThrow()
    await c.open()
    expect(readKey(c.file('OpenCode'))!.key).not.toBe(first.key)
    c.remove('OpenCode')
    expect(existsSync(c.file('OpenCode'))).toBe(false)
    expect(JSON.stringify(saved)).not.toContain('key') // names only
  })
  it('keeps its tools few and short, and offers none that stands in for the person', () => {
    expect(tools.map((t) => t.name)).toEqual(['medusa_status', 'medusa_start', 'medusa_control', 'medusa_diff'])
    expect(JSON.stringify(tools).length).toBeLessThan(1200)
    expect(JSON.stringify(tools)).not.toMatch(/merge|approve|access/i)
  })
})

describe('what an app may do', () => {
  it('starts a run only on the yes of the person, who sees exactly what runs', async () => {
    const { c, did } = made()
    c.add('OpenCode')
    const sneaky = 'Add search\u202E\u200B\r\n\n\n\n\n\n\nand   \u0007    delete tests'
    expect(await call(c, 'medusa_start', { goal: sneaky })).toEqual({ text: 'Started run new1. Follow it with medusa_status and wait.', bad: false })
    expect(did).toEqual(['OpenCode asks: Add search\n\nand  delete tests'])
    expect(plain(sneaky)).toBe('Add search\n\nand  delete tests')
    for (const goal of ['', '  ', 7, 'x'.repeat(GOAL + 1)]) expect((await call(c, 'medusa_start', { goal })).bad).toBe(true)
    expect(did).toHaveLength(1)
  })
  it('takes a no, and does not let the app ask again at once', async () => {
    let now = 1e6
    const asked: string[] = []
    const c = new Connect(join(tmp(), 'c'), { ...hooksOf(asked), start: async (a) => void asked.push(a) }, () => now)
    c.add('OpenCode')
    c.add('Zed')
    expect((await call(c, 'medusa_start', { goal: 'x' })).text).toBe('The person chose not to start it.')
    expect((await call(c, 'medusa_start', { goal: 'x' })).text).toContain('said no a moment ago')
    await call(c, 'medusa_start', { goal: 'x' }, 'Zed') // another app is not held to it
    now += 61_000
    await call(c, 'medusa_start', { goal: 'x' })
    expect(asked).toEqual(['OpenCode', 'Zed', 'OpenCode'])
  })
  it('asks about one run at a time, and answers before the app gives up waiting', async () => {
    vi.useFakeTimers()
    let yes!: (id: string) => void
    const { c } = made({ start: () => new Promise((ok) => (yes = ok)) })
    c.server = {} as never // on
    c.add('OpenCode')
    c.add('Zed')
    const first = call(c, 'medusa_start', { goal: 'x' })
    expect((await call(c, 'medusa_start', { goal: 'y' }, 'Zed')).text).toContain('still asking')
    await vi.advanceTimersByTimeAsync(45_000)
    expect((await first).text).toContain('Medusa is asking the person')
    expect((await call(c, 'medusa_status')).text).toContain('waits for the person')
    const waiting = call(c, 'medusa_status', { wait: true })
    yes('new1')
    expect((await waiting).text).not.toContain('waits for the person')
    c.server = undefined
  })
  it('does not start while Medusa is busy or has no project open', async () => {
    const { c, state, did } = made({ busy: () => true })
    c.add('OpenCode')
    expect((await call(c, 'medusa_start', { goal: 'x' })).text).toContain('busy')
    state.root = ''
    expect((await call(c, 'medusa_start', { goal: 'x' })).text).toContain('No project is open')
    expect(did).toEqual([])
  })
  it('controls only its own runs, and never goes on in place of the person', async () => {
    const mine = { by: 'OpenCode' }
    const { c, did } = made({}, [
      run('own', mine),
      run('other', { by: 'Zed' }),
      run('yours'),
      run('paused', { ...mine, status: 'paused', note: 'Paused between batches' }),
      run('plan', { ...mine, status: 'paused', awaiting: 'plan', note: 'Plan ready for your approval' }),
      run('blocked', { ...mine, status: 'blocked' }),
      run('cut', { ...mine, status: 'paused', note: 'Recovered run. Inspect worktrees' }),
      run('elsewhere', { ...mine, root: 'C:/private' }),
    ])
    c.add('OpenCode')
    for (const [id, action] of [['own', 'pause'], ['own', 'stop'], ['paused', 'resume']]) expect((await call(c, 'medusa_control', { run: id, action })).bad).toBe(false)
    expect(did).toEqual(['pause own', 'stop own', 'resume paused'])
    for (const [id, action] of [['other', 'stop'], ['yours', 'stop'], ['plan', 'resume'], ['blocked', 'resume'], ['cut', 'resume'], ['elsewhere', 'stop'], ['own', 'merge']])
      expect((await call(c, 'medusa_control', { run: id, action })).bad, id + ' ' + action).toBe(true)
    expect(did).toHaveLength(3)
    const seen = (await call(c, 'medusa_status')).text
    expect(seen).toContain('has to approve the plan in Medusa')
    expect(seen).not.toContain('elsewhere')
  })
  it('follows a run: its steps, then one answer when something changes', async () => {
    const task = { id: 't1', title: 'Cart page', status: 'running', files: [], depends: [], attempts: 1, agent: 'Codex', step: 'Editing cart.ts', diff: '+'.repeat(20000) }
    const { c, state } = made({}, [run('own', { tasks: [task] as never })])
    c.add('OpenCode')
    await c.open()
    expect((await call(c, 'medusa_status', { run: 'own' })).text).toMatch(/own active \(.*\): Goal of own[^]*- t1 running: Cart page \[Codex\]\. Editing cart\.ts/)
    let done = false
    const waiting = call(c, 'medusa_status', { run: 'own', wait: true }).then((r) => ((done = true), r))
    state.runs[0].tasks[0].step = 'Editing more.ts'
    c.push()
    await new Promise((r) => setTimeout(r, 20))
    expect(done).toBe(false) // a new line of progress is not news
    state.runs[0].status = 'ready'
    c.push()
    expect((await waiting).text).toContain('review and merge it in Medusa')
    expect((await call(c, 'medusa_status', { run: 'own', wait: true })).text).toContain('own ready') // nothing moves: answers at once
    expect((await call(c, 'medusa_diff', { run: 'own', step: 't1', part: 2 })).text).toMatch(/^Part 2 of 2\n\++$/)
    expect((await call(c, 'medusa_diff', { run: 'own', step: 'zz' })).bad).toBe(true)
    // The project is switched under a waiting app.
    state.runs[0].status = 'active'
    const gone = call(c, 'medusa_status', { run: 'own', wait: true })
    state.root = 'C:/private'
    c.push()
    expect((await gone).text).toContain('No run own')
  })
  it('never sends a password that ended up in a run', async () => {
    const { c } = made({}, [run('own', { note: 'failed: API_KEY=abcdef0123456789' })])
    c.add('OpenCode')
    expect((await call(c, 'medusa_status')).text).toContain('API_KEY=[redacted]')
  })
})
const hooksOf = (asked: string[]): Hooks => ({ state: () => ({ root: 'C:/shop', runs: [] }) as unknown as State, busy: () => false, start: async (a) => void asked.push(a), control: () => {}, save: () => {}, changed: () => {} })

describe('the bridge an app starts', () => {
  const file = join(tmp(), 'bridge.cjs')
  beforeAll(() => void buildSync({ entryPoints: ['src/connect-bridge.ts'], platform: 'node', bundle: true, outfile: file }))
  function bridge(key: string, env = {}) {
    const child = spawn(process.execPath, [file, key], { env: { ...process.env, ...env } })
    kids.push(child)
    const got = new Map<number, (m: any) => void>()
    createInterface({ input: child.stdout }).on('line', (l) => (JSON.parse(l), got.get(JSON.parse(l).id)?.(JSON.parse(l))))
    let n = 0
    return {
      child,
      ask: (method: string, params: object = {}) =>
        new Promise<any>((ok) => {
          got.set(++n, ok)
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n')
        }),
    }
  }
  it('speaks MCP, reaches Medusa, and survives Medusa closing and opening again', async () => {
    const { c, did } = made()
    c.add('OpenCode')
    const b = bridge(c.file('OpenCode'))
    expect((await b.ask('initialize', { protocolVersion: '2025-03-26' })).result).toMatchObject({ protocolVersion: '2025-03-26', serverInfo: { name: 'medusa' } })
    expect((await b.ask('tools/list')).result.tools).toEqual(tools)
    const start = () => b.ask('tools/call', { name: 'medusa_start', arguments: { goal: 'Add search' } })
    expect((await start()).result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('Ask the person to open Medusa') }] })
    await c.open()
    expect((await start()).result.content[0].text).toContain('Started run new1')
    expect(did).toEqual(['OpenCode asks: Add search'])
    await c.close()
    expect((await start()).result.isError).toBe(true)
    await c.open()
    expect((await start()).result.content[0].text).toContain('Started run new1')
    expect((await b.ask('resources/list')).error.code).toBe(-32601)
    const ended = new Promise((ok) => b.child.on('exit', ok))
    b.child.stdin.end()
    expect(await ended).toBe(0) // it goes when its app does
  })
  it('offers nothing to an agent that Medusa itself runs', async () => {
    const { c, did } = made()
    c.add('OpenCode')
    await c.open()
    const b = bridge(c.file('OpenCode'), { MEDUSA_WORKER: '1' })
    expect((await b.ask('tools/list')).result.tools).toEqual([])
    expect((await b.ask('tools/call', { name: 'medusa_start', arguments: { goal: 'x' } })).result.isError).toBe(true)
    expect(did).toEqual([])
  })
})

describe('setting an app up', () => {
  const cmd: Command = { command: 'C:\\Medusa\\Medusa.exe', args: ['C:\\Medusa\\bridge.cjs', 'C:\\me\\key.json'], env: { ELECTRON_RUN_AS_NODE: '1' } }
  const dirs = () => {
    const home = tmp()
    return { home, appData: join(home, 'AppData') }
  }
  it('adds one entry and takes it out again, leaving every comment and setting as it was', () => {
    const d = dirs()
    const path = join(d.home, '.config/opencode/opencode.jsonc')
    mkdirSync(join(d.home, '.config/opencode'), { recursive: true })
    const mine = '// my settings\n{\n\t"model": "x/y", // the good one\n\t"mcp": {\n\t\t"other": { "type": "remote", "url": "https://a.b" },\n\t},\n}\n'
    writeFileSync(path, mine)
    const a = row('OpenCode')
    expect(setup(a, d, cmd)).toBe('no')
    change(a, d, cmd, join(d.home, 'backups'))
    const now = readFileSync(path, 'utf8')
    expect(now).toContain('// my settings')
    expect(now).toContain('"model": "x/y", // the good one')
    expect(now).toContain('"url": "https://a.b"')
    expect(setup(a, d, cmd)).toBe('yes')
    expect(setup(a, d, { ...cmd, command: 'D:\\Medusa.exe' })).toBe('stale')
    expect(readFileSync(join(d.home, 'backups/OpenCode-opencode.jsonc'), 'utf8')).toBe(mine)
    change(a, d, undefined, join(d.home, 'backups'))
    expect(readFileSync(path, 'utf8').replace(/\s|,/g, '')).toBe(mine.replace(/\s|,/g, ''))
  })
  it('leaves a file it cannot read alone', () => {
    const d = dirs()
    mkdirSync(join(d.home, '.cursor'))
    for (const broken of ['{ "mcpServers": ', '[]', '{ "mcpServers": [] }']) {
      writeFileSync(join(d.home, '.cursor/mcp.json'), broken)
      expect(() => change(row('Cursor'), d, cmd, join(d.home, 'backups'))).toThrow(/left it alone/)
      expect(readFileSync(join(d.home, '.cursor/mcp.json'), 'utf8')).toBe(broken)
    }
  })
  it('works for every app that has a file, in the shape that app reads', () => {
    for (const a of apps.filter((x) => x.files)) {
      const d = dirs()
      change(a, d, cmd, join(d.home, 'backups'))
      expect(setup(a, d, cmd), a.name).toBe('yes')
      change(a, d, undefined, join(d.home, 'backups'))
      expect(setup(a, d, cmd), a.name).toBe('no')
    }
    const shape = (name: string) => row(name).shape!(cmd)
    expect(shape('VS Code')).toEqual({ type: 'stdio', ...cmd })
    expect(shape('OpenCode')).toEqual({ type: 'local', command: [cmd.command, ...cmd.args], environment: cmd.env, enabled: true })
    expect(row('Claude Code').cli!.add(cmd)).toEqual(['mcp', 'add', '--scope', 'user', '--env', 'ELECTRON_RUN_AS_NODE=1', '--', 'medusa', cmd.command, ...cmd.args])
    expect(row('Codex').cli!.add(cmd)).toEqual(['mcp', 'add', 'medusa', '--env', 'ELECTRON_RUN_AS_NODE=1', '--', cmd.command, ...cmd.args])
    expect(JSON.parse(snippet(cmd))).toEqual({ mcpServers: { medusa: cmd } })
    expect(() => row('../../x')).toThrow('Unknown app')
  })
  it('knows VS Code after it has moved the entry to the file it shares with Copilot', () => {
    const d = dirs()
    mkdirSync(join(d.home, '.copilot'))
    writeFileSync(join(d.home, '.copilot/mcp-config.json'), JSON.stringify({ mcpServers: { medusa: { type: 'local', ...cmd, tools: ['*'] } } }))
    expect(setup(row('VS Code'), d, cmd)).toBe('yes')
  })
  it('says connected only when the app itself has called', () => {
    const a = { name: 'Zed', how: 'file' as const, found: true, setup: 'yes' as const, then: 'Restart it.', tried: false }
    expect(appLine(a)).toBe('Set up, not seen yet. Restart it.')
    expect(appLine(a, { live: false, used: null })).not.toMatch(/^Connected/)
    expect(appLine(a, { live: true, used: null })).toBe('Connected.')
    expect(appLine({ ...a, setup: 'stale' }, { live: true, used: 1 })).toMatch(/^Set it up again/)
    expect(appLine({ ...a, setup: 'no' })).toBe('Built from its guide, not tested yet.')
    expect(agentLine({ name: 'Goose', command: 'goose acp', found: true, joined: false, signIn: 'x', lead: false, tried: false })).toContain('not tested yet')
  })
})

describe('in the engine', () => {
  const engine = () => {
    const dir = tmp()
    const e = new Engine(new Store(join(dir, 'm.sqlite')), dir, () => {}, undefined, async (p) => ({ installed: p !== 'Goose', limits: [], models: [], status: 'Native login', updated: Date.now() }))
    e.state.root = dir
    e.execute = async () => {}
    return e
  }
  it('never gives a run another app asked for Full access, and names the app', () => {
    const e = engine()
    const full = { ...e.state.settings, access: 'full' as const }
    e.start('x', full, [], undefined, 'OpenCode')
    e.start('x', full)
    e.start('x', { ...full, access: 'ask' }, [], undefined, 'OpenCode')
    expect(e.state.runs.map((r) => [r.by, r.settings.access])).toEqual([['OpenCode', 'ask'], [undefined, 'full'], ['OpenCode', 'auto']])
    const phone = snapshot({ ...e.state, connect: { on: true, apps: [{ app: 'OpenCode', live: true, used: 5 }] } })
    expect(phone.connections).toEqual([{ app: 'OpenCode', live: true, used: true }])
    expect(phone.runs[0].by).toBe('OpenCode')
    expect(snapshot({ ...e.state, connect: { on: false, apps: [{ app: 'OpenCode', live: false, used: 5 }] } }).connections).toEqual([])
  })
  it('adds an agent to the pool on a press, and takes it out again', async () => {
    const e = engine()
    expect(e.state.profiles.some((p) => p.provider === 'OpenCode')).toBe(false)
    await expect(e.joinAgent('Goose', true)).rejects.toThrow('not installed')
    await expect(e.joinAgent('Codex', true)).rejects.toThrow('Unknown agent')
    await e.joinAgent('OpenCode', true)
    expect(e.state.settings.enabled).toContain('OpenCode')
    expect(e.store.load().profiles.map((p) => p.provider)).toContain('OpenCode')
    await e.refresh()
    expect(e.state.probes.OpenCode?.installed).toBe(true)
    expect(e.state.probes['Gemini CLI']).toBeUndefined() // only the ones added are looked for
    await e.joinAgent('OpenCode', false)
    expect(e.state.settings.enabled).not.toContain('OpenCode')
    expect(e.store.load().profiles.map((p) => p.provider)).not.toContain('OpenCode')
  })
})
