import { afterEach, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import { randomBytes } from 'node:crypto'
import { Store } from '../src/store'
import { Engine } from '../src/engine'
import { GpuShare, localModels, newGuest, tailscaleAddress, tailscaleIP, usedToday, type Share } from '../src/gpu-share'
import {
  OpenModels, checkBorrowed, friendInvite, memberInvite, readFriendInvite, readMemberInvite, type TeamView,
} from '../src/open-models'
import { identity } from '../src/seal'
import { flags, probe, shared } from '../src/providers'
import { offered, reasonUnavailable, type Profile } from '../src/types'
import { guestLine, memberLine, sharingHint } from '../src/shared-models'

const closers: (() => unknown)[] = []
afterEach(() => {
  for (const c of closers.splice(0)) c()
  delete shared.borrowed
  delete shared.probe
})
const seeds = ['11', '22', '33'].map((s) => s.repeat(32))
const [ownerId, aliceId, bobId] = seeds.map(identity)
const vault = { lock: (s: string) => Buffer.from(s).toString('base64'), unlock: (s: string) => Buffer.from(s, 'base64').toString() }

// A stand-in for Ollama: it lists models and answers /v1/responses, holding each answer until it is let go.
async function ollama(hold = false) {
  const asked: any[] = []
  const paths: string[] = []
  const waiting: (() => void)[] = []
  let running = 0
  let most = 0
  const server: Server = createServer(async (req, res) => {
    paths.push(req.method + ' ' + req.url)
    if (req.url === '/api/tags')
      return void res.end(JSON.stringify({ models: [
        { name: 'qwen3-coder:30b', size: 18e9 },
        { name: 'gpt-oss:20b', size: 13e9 },
        { name: 'gpt-oss:120b-cloud', size: 1, remote_host: 'https://ollama.com' },
      ] }))
    let body = ''
    for await (const c of req) body += c
    asked.push({ ...JSON.parse(body), auth: req.headers.authorization })
    most = Math.max(most, ++running)
    res.on('close', () => running--)
    if (hold) await new Promise<void>((go) => waiting.push(go))
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('event: response.created\ndata: {}\n\n')
    res.end('event: response.completed\ndata: {}\n\n')
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  closers.push(() => (server.closeAllConnections(), server.close()))
  return { base: 'http://127.0.0.1:' + (server.address() as any).port, asked, paths, waiting, most: () => most }
}
async function gateway(share: Share, base: string, changed = () => {}) {
  const g = new GpuShare(() => share, changed, base, () => true)
  await g.start('127.0.0.1', 0)
  closers.push(() => g.stop())
  const url = `http://127.0.0.1:${g.port}/v1`
  const ask = (key: string, body: object, path = '/responses') =>
    fetch(url + path, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(body) })
  return { g, url, ask }
}

it('shares only on a Tailscale address', () => {
  expect(['100.64.0.1', '100.101.102.103', '100.127.255.255', '::ffff:100.80.1.1'].every(tailscaleIP)).toBe(true)
  expect(['100.63.0.1', '100.128.0.1', '192.168.1.5', '10.0.0.1', '127.0.0.1', '8.8.8.8', '', undefined].some(tailscaleIP)).toBe(false)
  const net = (address: string) => [{ address, family: 'IPv4', internal: false }] as any
  expect(tailscaleAddress({ 'Wi-Fi': net('192.168.1.5'), Tailscale: net('100.80.1.2') })).toBe('100.80.1.2')
  // an internet provider that uses the same range is not Tailscale
  expect(tailscaleAddress({ Cellular: net('100.80.1.2') })).toBeUndefined()
})

it('turns away anyone whose address is not on Tailscale before reading a key', async () => {
  const o = await ollama()
  const g = new GpuShare(() => ({ on: true, models: ['a'], guests: [] }), () => {}, o.base)
  await g.start('127.0.0.1', 0)
  closers.push(() => g.stop())
  await expect(fetch(`http://127.0.0.1:${g.port}/v1/models`)).rejects.toThrow()
})

it('a friend with a key reaches the shared models and nothing else', async () => {
  const o = await ollama()
  const { guest, key } = newGuest(' Alice  B ', 5)
  expect(guest.name).toBe('Alice B')
  expect(JSON.stringify(guest)).not.toContain(key)
  const share: Share = { on: true, models: ['qwen3-coder:30b'], guests: [guest] }
  const { url, ask } = await gateway(share, o.base)
  expect((await fetch(url + '/models')).status).toBe(401)
  expect((await ask('x'.repeat(43), { model: 'qwen3-coder:30b' })).status).toBe(401)
  const list = await (await fetch(url + '/models', { headers: { authorization: 'Bearer ' + key } })).json()
  expect(list.data.map((m: any) => m.id)).toEqual(['qwen3-coder:30b'])
  expect(list.medusa).toMatchObject({ limit: 5, remaining: 5 })
  expect((await ask(key, { model: 'gpt-oss:20b' })).status).toBe(404)
  for (const path of ['/chat/completions', '/../api/pull', '/../api/delete']) expect((await ask(key, { model: 'qwen3-coder:30b' }, path)).status).toBe(404)
  expect(o.paths).toEqual([])
  const r = await ask(key, { model: 'qwen3-coder:30b', input: 'hi', store: true })
  expect(r.headers.get('content-type')).toBe('text/event-stream')
  expect(await r.text()).toContain('response.completed')
  // The friend's key stays at the gateway, and nothing is kept on the server.
  expect(o.asked).toEqual([{ model: 'qwen3-coder:30b', input: 'hi', store: false, auth: undefined }])
  expect(usedToday(guest)).toBe(1)
})

it('stops a friend at the daily limit, and a new day starts again', async () => {
  const o = await ollama()
  const { guest, key } = newGuest('Al', 1)
  const saved = vi.fn()
  const { ask } = await gateway({ on: true, models: ['m'], guests: [guest] }, o.base, saved)
  expect((await ask(key, { model: 'm' })).status).toBe(200)
  const no = await ask(key, { model: 'm' })
  expect([no.status, (await no.json()).error.message]).toEqual([429, expect.stringContaining('Usage limit reached')])
  expect(saved).toHaveBeenCalledTimes(1)
  guest.day = '2000-1-1'
  expect(usedToday(guest)).toBe(0)
  expect((await ask(key, { model: 'm' })).status).toBe(200)
})

it('answers one request at a time, and removing a friend stops theirs', async () => {
  const o = await ollama(true)
  const [a, b] = [newGuest('A', 9), newGuest('B', 9)]
  const share: Share = { on: true, models: ['m'], guests: [a.guest, b.guest] }
  const { g, ask } = await gateway(share, o.base)
  const first = ask(a.key, { model: 'm' }).then((r) => r.text(), () => 'cut')
  await vi.waitFor(() => expect(o.asked.length).toBe(1))
  const second = ask(b.key, { model: 'm' }).then((r) => r.text(), () => 'cut')
  const third = ask(a.key, { model: 'm' }).then((r) => r.text(), () => 'cut')
  await new Promise((r) => setTimeout(r, 50))
  expect(o.asked.length).toBe(1)
  share.guests = [b.guest]
  g.drop(a.guest.id)
  expect(await first).toBe('cut')
  expect(await third).toBe('cut')
  await vi.waitFor(() => expect(o.asked.length).toBe(2))
  o.waiting[1]()
  expect(await second).toContain('response.completed')
  expect(usedToday(b.guest)).toBe(1)
})

it('says so when Ollama is not running', async () => {
  const { guest, key } = newGuest('Al', 5)
  const { ask } = await gateway({ on: true, models: ['m'], guests: [guest] }, 'http://127.0.0.1:9')
  const r = await ask(key, { model: 'm' })
  expect([r.status, (await r.json()).error.message]).toEqual([502, expect.stringContaining('Ollama is not running')])
})

it('leaves out Ollama models that run in the cloud on the owner’s account', async () => {
  const o = await ollama()
  expect((await localModels(o.base)).map((m) => m.name)).toEqual(['qwen3-coder:30b', 'gpt-oss:20b'])
})

it('an invite can only point at a Tailscale address', () => {
  const key = randomBytes(32).toString('base64url')
  const text = friendInvite('100.80.1.2', 47822, key, ['m'])
  expect(readFriendInvite(text)).toEqual({ kind: 'gpu', url: 'http://100.80.1.2:47822/v1', key, models: ['m'] })
  for (const [address, port] of [['192.168.1.2', 80], ['8.8.8.8', 80], ['100.80.1.2', 99999], ['100.80.1.2:1@evil.test', 80]] as const)
    expect(() => readFriendInvite(friendInvite(address, port, key, ['m']))).toThrow('not a Medusa invite')
  expect(() => readFriendInvite(friendInvite('100.80.1.2', 1000, key, ['--bad']))).toThrow('names no model')
  expect(() => readFriendInvite(text.slice(0, 30))).toThrow('incomplete')
})

it('a member’s key opens only for that member, and only from the team’s owner', () => {
  const key = 'sk-or-v1-' + 'a'.repeat(40)
  const text = memberInvite(seeds[0], aliceId, key, ['qwen/qwen3-coder'])
  expect(Buffer.from(text.split(':')[1], 'base64url').toString()).not.toContain(key)
  expect(readMemberInvite(text, seeds[1], ownerId)).toMatchObject({ kind: 'team', key, url: 'https://openrouter.ai/api/v1' })
  expect(() => readMemberInvite(text, seeds[2], ownerId)).toThrow('another member')
  expect(() => readMemberInvite(memberInvite(seeds[2], aliceId, key, ['m']), seeds[1], ownerId)).toThrow('another member')
})

// OpenRouter's key calls, in memory.
function openRouter() {
  const keys = new Map<string, any>()
  const calls: string[] = []
  let n = 0
  const state = { down: false }
  const get = async (url: string, init: any = {}) => {
    if (state.down) throw Error('offline')
    const path = new URL(url).pathname.replace('/api/v1', '')
    calls.push((init.method ?? 'GET') + ' ' + path)
    const auth = init.headers.authorization
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
    if (path === '/key') {
      const k = [...keys.values()].find((k) => 'Bearer ' + k.secret === auth)
      return k ? json(200, { data: k }) : json(401, {})
    }
    if (auth !== 'Bearer sk-or-v1-management-key-00') return json(401, {})
    if (path === '/keys' && init.method === 'POST') {
      const body = JSON.parse(init.body)
      const hash = (++n).toString(16).padStart(64, '0')
      const k = { hash, ...body, limit_remaining: body.limit, usage_monthly: 0, disabled: false, secret: 'sk-or-v1-member-' + hash }
      keys.set(hash, k)
      return json(201, { data: k, key: k.secret })
    }
    if (path === '/keys') return json(200, { data: [] })
    const k = keys.get(path.slice(6))
    if (!k) return json(404, {})
    if (init.method === 'DELETE') return keys.delete(k.hash), json(200, { deleted: true })
    if (init.method === 'PATCH') Object.assign(k, JSON.parse(init.body))
    return json(200, { data: k })
  }
  return { keys, calls, get: get as any, state }
}
function pc(seed: string, team: TeamView | undefined, get: any, opened = vi.fn(), store = new Store(':memory:')) {
  const m = new OpenModels(store, vault, () => seed, () => team, () => '/repo', opened, get, async () => [], () => undefined)
  return { m, store, opened }
}

it('the owner gives, caps, replaces and takes away a member’s key', async () => {
  const team = { owner: ownerId, key: ownerId, members: [{ key: ownerId, name: 'Owner' }, { key: aliceId, name: 'Alice' }] }
  const or = openRouter()
  const { m, store } = pc(seeds[0], team, or.get)
  expect((await m.act('get')).pool).toMatchObject({ owner: true, ready: false })
  await expect(m.act('poolKey', { key: 'nonsense' })).rejects.toThrow('management key')
  await expect(m.act('poolKey', { key: 'sk-or-v1-just-a-normal-key' })).rejects.toThrow('refused')
  await m.act('poolKey', { key: ' sk-or-v1-management-key-00 ' })
  const row = store.get<any>('projects', 'key-pool:/repo')
  expect(JSON.stringify(row)).not.toContain('sk-or-')

  const given = await m.act('poolGive', { member: aliceId, cap: 15, models: 'qwen/qwen3-coder, z-ai/glm-4.7' })
  const first = [...or.keys.values()][0]
  expect(first).toMatchObject({ limit: 15, limit_reset: 'monthly', name: 'Medusa · Alice' })
  expect(given.pool!.members[1]).toMatchObject({ name: 'Alice', limit: 15, left: 15 })
  // The answer the window gets holds the sealed invite and never the key itself.
  expect(JSON.stringify(given)).not.toContain(first.secret)
  expect(JSON.stringify(store.get('projects', 'key-pool:/repo'))).not.toContain(first.secret)

  const alice = pc(seeds[1], { ...team, key: aliceId }, or.get)
  expect((await alice.m.act('connect', { text: given.invite })).borrowed).toEqual({ kind: 'team', models: ['qwen/qwen3-coder', 'z-ai/glm-4.7'] })
  expect(alice.opened).toHaveBeenCalledWith('qwen/qwen3-coder')
  Object.assign(first, { limit_remaining: 6, usage_monthly: 9 })
  expect(await alice.m.probe()).toMatchObject({ status: 'Team key', limits: [{ left: 40, detail: '$6.00 of $15.00 left' }] })
  expect((await alice.m.act('get')).pool).toEqual({ owner: false, ready: false, members: [] })
  await expect(alice.m.act('poolGive', { member: aliceId, cap: 500, models: 'm' })).rejects.toThrow('owner')

  expect((await m.act('poolCap', { member: aliceId, cap: 20 })).pool!.members[1].limit).toBe(20)
  await expect(m.act('poolCap', { member: aliceId, cap: 0 })).rejects.toThrow('monthly limit')
  // A new key replaces the old one, which stops working.
  await m.act('poolGive', { member: aliceId, cap: 5, models: 'm' })
  expect(or.keys.size).toBe(1)
  expect(await alice.m.probe()).toMatchObject({ status: 'Access removed' })

  // Someone who leaves the team keeps showing until their key is gone.
  team.members.pop()
  expect((await m.act('get')).pool!.members[1]).toMatchObject({ name: 'Alice', gone: true, limit: 5 })
  await expect(m.act('poolForget')).rejects.toThrow('Take away')
  or.state.down = true
  await expect(m.act('poolTake', { member: aliceId })).rejects.toThrow('reach OpenRouter')
  or.state.down = false
  expect((await m.act('poolTake', { member: aliceId })).pool!.members).toHaveLength(1)
  expect(or.keys.size).toBe(0)
  expect((await m.act('poolForget')).pool!.ready).toBe(false)
})

it('a replaced key that could not be deleted stays listed, so it is never forgotten', async () => {
  const team = { owner: ownerId, key: ownerId, members: [{ key: ownerId, name: 'Owner' }, { key: bobId, name: 'Bob' }] }
  const or = openRouter()
  const { m } = pc(seeds[0], team, ((url: string, init: any) => (init?.method === 'DELETE' ? Promise.reject(Error('x')) : or.get(url, init))) as any)
  await m.act('poolKey', { key: 'sk-or-v1-management-key-00' })
  await m.act('poolGive', { member: bobId, cap: 5, models: 'm' })
  const r = await m.act('poolGive', { member: bobId, cap: 5, models: 'm' })
  expect(r.pool!.members.map((x) => [x.name, x.gone])).toEqual([['Owner', undefined], ['Bob', undefined], ['Bob (old key)', true]])
})

it('reads what is left on a friend’s PC, and why it can’t be used', async () => {
  const b = { kind: 'gpu', url: 'http://100.80.1.2:47822/v1', key: 'k', models: ['m'] } as const
  const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as any
  expect(await checkBorrowed({ ...b, models: ['m'] }, answer(200, { data: [{ id: 'n' }], medusa: { limit: 200, remaining: 50, resetsAt: 9 } }))).toEqual({
    status: 'Friend’s PC', models: ['n'], limits: [{ name: 'Today', left: 25, detail: '50 requests left', reset: 9 }],
  })
  expect((await checkBorrowed({ ...b, models: ['m'] }, answer(401, {}))).status).toBe('Access removed')
  expect((await checkBorrowed({ ...b, models: ['m'] }, answer(200, { data: [] }))).status).toBe('Nothing shared')
  expect((await checkBorrowed({ ...b, models: ['m'] }, (async () => { throw Error('x') }) as any)).status).toBe('Offline')
})

it('the provider stays hidden until a model is connected, then runs Codex on it without showing the key', async () => {
  expect((await probe('Open model', process.cwd())).status).toBe('Not connected')
  expect(offered('Open model', {})).toBe(false)
  expect(offered('Codex', {})).toBe(true)
  const p = { id: 'Open model', provider: 'Open model', label: '', model: '', monitor: false, allowUnknown: false } as Profile
  expect(() => flags(p)).toThrow('No shared model')
  shared.borrowed = () => ({ kind: 'gpu', url: 'http://100.80.1.2:47822/v1', key: 'SECRET', models: ['qwen3-coder:30b'] })
  const args = flags(p)
  expect(args.join(' ')).not.toContain('SECRET')
  expect(args).toEqual(expect.arrayContaining(['qwen3-coder:30b', 'model_provider="medusa"', 'model_providers.medusa.base_url="http://100.80.1.2:47822/v1"', 'model_providers.medusa.env_key="MEDUSA_MODEL_KEY"']))
  expect(flags({ ...p, model: 'other' })).toContain('other')
  const q = { installed: true, identity: 'x', models: [], updated: Date.now(), limits: [{ name: 'Today', left: 50 }] }
  const mine = { ...p, identity: 'x' }
  expect(reasonUnavailable(mine, { ...q, status: 'Friend’s PC' }, 10)).toBe('')
  for (const status of ['Offline', 'Access removed', 'Nothing shared']) expect(reasonUnavailable(mine, { ...q, status }, 10)).toBe(status)
  expect(reasonUnavailable(mine, { ...q, status: 'Not connected', installed: false }, 10)).toBe('Not connected')
})

it('connecting names the model on the profile and lets the project use it', async () => {
  const store = new Store(':memory:')
  const engine = new Engine(store, process.cwd(), () => {}, undefined as any, async () => ({ installed: true, identity: 'id-1', limits: [], models: [], status: 'x', updated: Date.now() }))
  engine.state.root = '/repo'
  engine.state.settings = { ...engine.state.settings, enabled: ['Codex'] }
  await engine.opened('m1')
  const p = engine.state.profiles.find((x) => x.id === 'Open model')!
  expect([p.model, p.identity]).toEqual(['m1', 'id-1'])
  expect(engine.state.settings.enabled).toEqual(['Codex', 'Open model'])
  await engine.opened()
  expect(p.model).toBe('')
})

it('words each row plainly', () => {
  expect(guestLine({ used: 3, cap: 500 })).toBe('3 of 500 requests today')
  expect(memberLine({ key: '', name: '' })).toBe('No key yet')
  expect(memberLine({ key: '', name: '', limit: 15, used: 2.5 })).toBe('$2.50 of $15 this month')
  expect(memberLine({ key: '', name: '', missing: true })).toBe('Key deleted on OpenRouter')
  const s = { on: false, tailscale: false, ollama: false, models: [], guests: [] }
  expect(sharingHint(s)).toContain('Ollama')
  expect(sharingHint({ ...s, ollama: true, models: [{ name: 'm', size: 1, shared: true }] })).toContain('Tailscale')
})
