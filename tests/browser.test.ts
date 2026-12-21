import { afterEach, describe, expect, it } from 'vitest'
import { BrowserHub, PART, type Page, type Reading } from '../src/browser-hub'
import { serve, tools } from '../src/browser-mcp'
import { flags } from '../src/providers'
import { Engine, BROWSER_NOTE } from '../src/engine'
import type { Profile } from '../src/types'

// A stand-in for the Electron page: a tiny web of three pages.
function web(pages: Record<string, Reading>) {
  let at = ''
  const trail: string[] = []
  const page: Page & { loads: number } = {
    loads: 0,
    async load(url) {
      if (!pages[url]) throw Error('404')
      page.loads++
      if (at) trail.push(at)
      at = url
    },
    async read() {
      return { ...pages[at] }
    },
    async back() {
      at = trail.pop() ?? at
    },
  }
  return page
}
const docs: Reading = {
  url: 'https://docs.example.com/',
  title: 'Docs',
  text: 'Install\nRun npm install widget\n\nUsage\nCall widget() with a name.',
  links: [{ text: 'API reference', href: 'https://docs.example.com/api' }],
}
const api: Reading = { url: 'https://docs.example.com/api', title: 'API', text: 'widget(name: string): Widget', links: [] }
const long: Reading = { url: 'https://long.example.com/', title: 'Long', text: ('x'.repeat(99) + '\n').repeat(150), links: [] }
const site = () => web({ [docs.url]: docs, [api.url]: api, [long.url]: long })

describe('shared browser', () => {
  it('shows every agent the same page, and a page already read comes back as one line', async () => {
    const page = site()
    const hub = new BrowserHub(page)
    const first = await hub.open('Claude Code', docs.url)
    expect(first).toContain('npm install widget')
    expect(first).toContain('[1] API reference https://docs.example.com/api')
    // Codex reads the page Claude opened, without loading it again.
    expect(await hub.read('Codex')).toContain('npm install widget')
    expect(await hub.open('Codex', docs.url)).toContain('unchanged since you last read it')
    expect(page.loads).toBe(1)
    const again = await hub.read('Claude Code')
    expect(again).toContain('unchanged since you last read it')
    expect(again.length).toBeLessThan(first.length)
    expect(hub.state.saved).toBeGreaterThan(0)
    expect(hub.state.log.map((e) => [e.agent, e.action, e.saved > 0])).toEqual([
      ['Claude Code', 'read', true],
      ['Codex', 'open', true],
      ['Codex', 'read', false],
      ['Claude Code', 'open', false],
    ])
  })
  it('moves the page for everyone when one agent clicks, and goes back', async () => {
    const hub = new BrowserHub(site())
    await hub.open('Claude Code', docs.url)
    expect(await hub.click('Codex', 1)).toContain('widget(name: string)')
    expect(hub.state).toMatchObject({ url: api.url, title: 'API', version: 2 })
    // The page changed under Claude, so it gets the new page in full.
    expect(await hub.read('Claude Code')).toContain('widget(name: string)')
    expect(await hub.back('Claude Code')).toContain('Docs')
    await expect(hub.click('Codex', 9)).rejects.toThrow(/No link 9/)
  })
  it('finds lines on a page for fewer tokens than reading it', async () => {
    const hub = new BrowserHub(site())
    await hub.open('Codex', docs.url)
    const found = await hub.find('Codex', 'usage')
    expect(found).toContain('Usage')
    expect(found).not.toContain('Install\n')
    expect(await hub.find('Codex', 'nothing like this')).toContain('No text on the page')
    expect(await hub.find('Codex', 'api')).toContain('[1] API reference')
  })
  it('hands a long page out in parts', async () => {
    const hub = new BrowserHub(site())
    const one = await hub.open('Codex', long.url)
    expect(one).toContain('part 1 of 3')
    expect(one).toContain('browser_read with part 2')
    expect(one.length).toBeLessThan(PART + 400)
    expect(await hub.read('Codex', 3)).toContain('part 3 of 3')
  })
  it('opens only web addresses', async () => {
    const hub = new BrowserHub(site())
    for (const url of ['file:///C:/secret.txt', 'javascript:alert(1)', 'https://user:pw@docs.example.com/', 'not a url'])
      await expect(hub.open('Codex', url)).rejects.toThrow(/http and https/)
    expect(await hub.read('Codex')).toContain('no page open yet')
  })
  it('runs one action at a time, in order', async () => {
    const hub = new BrowserHub(site())
    const done: string[] = []
    await Promise.all([
      hub.open('A', docs.url).then(() => done.push('open')),
      hub.click('B', 1).then(() => done.push('click')),
      hub.read('C').then((t) => done.push(t.includes('widget(name') ? 'read api' : 'read docs')),
    ])
    expect(done).toEqual(['open', 'click', 'read api'])
  })
})

describe('shared browser tools for the agents', () => {
  let close: (() => Promise<void>) | undefined
  afterEach(async () => {
    await close?.()
    close = undefined
  })
  const rpc = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })

  it('answers MCP: initialize, list tools, call a tool', async () => {
    const hub = new BrowserHub(site())
    const server = await serve(hub)
    close = server.close
    const url = server.url(hub.key('Codex'))
    const init = await (await rpc(url, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })).json()
    expect(init.result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'medusa-browser' } })
    expect((await rpc(url, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
    const list = await (await rpc(url, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json()
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(tools.map((t) => t.name))
    const call = await (
      await rpc(url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'browser_open', arguments: { url: docs.url } } })
    ).json()
    expect(call.result.content[0].text).toContain('npm install widget')
    expect(hub.state.log[0]).toMatchObject({ agent: 'Codex', action: 'open' })
    const bad = await (
      await rpc(url, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'browser_open', arguments: { url: 'file:///x' } } })
    ).json()
    expect(bad.result.isError).toBe(true)
  })
  it('refuses a request without the agent secret, from a web page, or under another host name', async () => {
    const hub = new BrowserHub(site())
    const server = await serve(hub)
    close = server.close
    const good = server.url(hub.key('Codex'))
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' }
    expect((await rpc(good, ping)).status).toBe(200)
    expect((await rpc(good.replace(/[^/]+$/, 'x'.repeat(24)), ping)).status).toBe(403)
    expect((await rpc(good, ping, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await rpc(good.replace('127.0.0.1', 'localhost'), ping)).status).toBe(403)
    expect((await fetch(good)).status).toBe(405)
  })
})

describe('agents get the shared browser', () => {
  const p = (provider: Profile['provider']) =>
    ({ id: provider, provider, label: provider, model: '', monitor: false, allowUnknown: true, confirmed: true, browser: 'http://127.0.0.1:9/mcp/k' }) as Profile
  it('as an MCP server for Claude Code and Codex', () => {
    const claude = flags(p('Claude Code'))
    const config = JSON.parse(claude[claude.indexOf('--mcp-config') + 1])
    expect(config).toEqual({ mcpServers: { 'medusa-browser': { type: 'http', url: 'http://127.0.0.1:9/mcp/k' } } })
    expect(claude[claude.indexOf('--allowedTools') + 1]).toContain('mcp__medusa-browser__browser_open')
    expect(flags(p('Codex'))).toContain('mcp_servers.medusa_browser.url="http://127.0.0.1:9/mcp/k"')
    expect(flags({ ...p('Codex'), browser: undefined }).join(' ')).not.toContain('mcp_servers')
  })
  it('with a line in the prompt, only while it is on', async () => {
    const seen: { prompt: string; browser?: string }[] = []
    const engine = Object.create(Engine.prototype) as Engine
    const probe = { installed: true, status: 'Max', limits: [], updated: Date.now() }
    Object.assign(engine, {
      state: { probes: { 'Claude Code': probe, Cursor: probe } },
      tick() {},
      call: async (q: Profile, _path: string, prompt: string) => (seen.push({ prompt, browser: q.browser }), 'ok'),
    })
    const run = { settings: { reserve: 0, access: 'auto' } } as never
    const claude = { ...p('Claude Code'), browser: undefined }
    await engine.ask(run, claude, '.', 'Do it', false, new AbortController().signal)
    engine.browser = (agent) => 'http://127.0.0.1:9/mcp/' + agent.length
    await engine.ask(run, claude, '.', 'Do it', false, new AbortController().signal)
    await engine.ask(run, { ...p('Cursor'), browser: undefined }, '.', 'Do it', false, new AbortController().signal)
    expect(seen[0]).toEqual({ prompt: 'Do it', browser: undefined })
    expect(seen[1]).toEqual({ prompt: 'Do it\n\n' + BROWSER_NOTE, browser: 'http://127.0.0.1:9/mcp/11' })
    expect(seen[2]).toEqual({ prompt: 'Do it', browser: undefined })
  })
})
