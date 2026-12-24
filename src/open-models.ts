// Open models: the "Open model" provider runs the Codex CLI on a model that someone shares with you, either on a
// friend's graphics card over Tailscale (gpu-share.ts) or through the team's OpenRouter pool (key-pool.ts). This file
// holds both ends: what this PC shares, and the one place it borrows from. Keys are encrypted with Windows' own store
// and never reach the window, the phone or a command line.
import { seal, open } from './seal'
import {
  GpuShare, localModels, modelShape, newGuest, noShare, sharePort, tailscaleAddress, tailscaleIP, usedToday,
  type LocalModel, type Share,
} from './gpu-share'
import {
  capKey, checkManagement, createKey, deleteKey, dollars, hashShape, managementShape, openRouter, readKey,
  type Fetch,
} from './key-pool'
import type { Store } from './store'
import type { Probe } from './types'

export type Borrowed = { kind: 'gpu' | 'team'; url: string; models: string[]; key: string }
type Saved = Omit<Borrowed, 'key'> & { key: string }
type Vault = { lock: (text: string) => string; unlock: (text: string) => string }
export type TeamView = { owner: string; key: string; members: { key: string; name: string }[] }
type Pool = { key: string; members: Record<string, { hash: string; name: string }> }

const friendKey = /^[A-Za-z0-9_-]{43}$/
const teamKey = /^sk-or-[!-~]{16,300}$/
const modelList = (x: unknown) => {
  const list = Array.isArray(x) ? [...new Set(x)] : []
  if (!list.length || list.length > 30 || !list.every((m) => typeof m === 'string' && modelShape.test(m))) throw Error('This invite names no model')
  return list as string[]
}
const pack = (kind: string, body: unknown) => kind + Buffer.from(JSON.stringify(body)).toString('base64url')
function unpack(text: string, kind: string) {
  try {
    return JSON.parse(Buffer.from(text.slice(kind.length), 'base64url').toString('utf8'))
  } catch {
    throw Error('That invite is incomplete. Copy all of it and paste again.')
  }
}
const gpuInvite = 'medusa-gpu:'
const teamInvite = 'medusa-key:'
const sealName = 'openrouter-key'

export const friendInvite = (address: string, port: number, key: string, models: string[]) =>
  pack(gpuInvite, { url: `http://${address}:${port}/v1`, key, models })
// An address from an invite is only ever a Tailscale one, so an invite can't point the agent at another server.
export function readFriendInvite(text: string): Borrowed {
  const d = unpack(text, gpuInvite)
  const host = /^http:\/\/([\d.]+):(\d{2,5})\/v1$/.exec(d?.url ?? '')
  if (!host || !tailscaleIP(host[1]) || Number(host[2]) > 65535 || !friendKey.test(d.key)) throw Error('That is not a Medusa invite')
  return { kind: 'gpu', url: d.url, key: d.key, models: modelList(d.models) }
}
export const memberInvite = (seed: string, member: string, key: string, models: string[]) =>
  pack(teamInvite, seal(seed, sealName, [member], { key, models }))
// Opens only for the member it was sealed to, and only when the team's owner sealed it.
export function readMemberInvite(text: string, seed: string, owner: string): Borrowed {
  const sealed = unpack(text, teamInvite)
  let d: any
  try {
    d = open(seed, sealName, owner, sealed)
  } catch {
    throw Error('This key was made for another member or team. Open the team’s repository, or ask the owner for a new one.')
  }
  if (!teamKey.test(d?.key)) throw Error('That is not a Medusa invite')
  return { kind: 'team', url: openRouter, key: d.key, models: modelList(d.models) }
}

// What the borrowed model's owner says is left: requests today for a friend's PC, dollars this month for a team key.
export async function checkBorrowed(b: Borrowed, get: Fetch = fetch): Promise<Pick<Probe, 'status' | 'limits' | 'models'>> {
  const team = b.kind === 'team'
  let r: Response
  try {
    r = await get(team ? b.url + '/key' : b.url + '/models', {
      headers: { authorization: 'Bearer ' + b.key },
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    })
  } catch {
    return { status: 'Offline', limits: [], models: b.models }
  }
  if (r.status === 401 || r.status === 403) return { status: 'Access removed', limits: [], models: b.models }
  const d: any = r.ok ? await r.json().catch(() => undefined) : undefined
  if (!d) return { status: 'Offline', limits: [], models: b.models }
  const part = (left: unknown, all: unknown) =>
    Number(all) > 0 ? Math.max(0, Math.min(100, Math.floor((100 * Number(left)) / Number(all)))) || 0 : 0
  if (team) {
    const { limit, limit_remaining: left } = d.data ?? {}
    return {
      status: 'Team key',
      models: b.models,
      limits: [limit == null
        ? { name: 'Month', left: 100, detail: 'No limit set' }
        : { name: 'Month', left: part(left, limit), detail: `$${Math.max(0, Number(left) || 0).toFixed(2)} of $${Number(limit).toFixed(2)} left` }],
    }
  }
  const { limit, remaining, resetsAt } = d.medusa ?? {}
  // The friend may have changed which models they share since the invite.
  const models = (Array.isArray(d.data) ? d.data : []).map((m: any) => m?.id).filter((m: unknown) => typeof m === 'string' && modelShape.test(m))
  return {
    status: models.length ? 'Friend’s PC' : 'Nothing shared',
    models,
    limits: [{ name: 'Today', left: part(remaining, limit), detail: `${Number(remaining) || 0} requests left`, reset: Number(resetsAt) || undefined }],
  }
}

export type OpenInfo = {
  borrowed?: { kind: 'gpu' | 'team'; models: string[] }
  share: {
    on: boolean
    address?: string // set while friends can connect
    tailscale: boolean
    ollama: boolean
    models: (LocalModel & { shared: boolean })[]
    guests: { id: string; name: string; cap: number; used: number; last?: number }[]
    error?: string
  }
  pool?: {
    owner: boolean
    ready: boolean // the owner saved a management key
    members: { key: string; name: string; gone?: boolean; limit?: number; used?: number; left?: number; missing?: boolean }[]
    error?: string
  }
}

export class OpenModels {
  gateway: GpuShare
  private error?: string
  constructor(
    private store: Store,
    private vault: Vault,
    private seed: () => string,
    private team: () => TeamView | undefined,
    private root: () => string,
    private opened: (model?: string) => unknown, // tells the engine a model was connected, or that none is
    private get: Fetch = fetch,
    private local: typeof localModels = localModels,
    private address: () => string | undefined = () => tailscaleAddress(),
    gateway?: (share: () => Share, changed: () => void) => GpuShare,
  ) {
    const changed = () => this.store.put('projects', 'gpu-share', this.share)
    this.share = store.get<Share>('projects', 'gpu-share') ?? { ...noShare }
    this.gateway = gateway ? gateway(() => this.share, changed) : new GpuShare(() => this.share, changed)
  }
  share: Share
  private keep() {
    this.store.put('projects', 'gpu-share', this.share)
  }
  borrowed(): Borrowed | undefined {
    const s = this.store.get<Saved>('projects', 'open-model')
    if (!s) return
    try {
      return { ...s, key: this.vault.unlock(s.key) }
    } catch {} // another Windows account: the key can't be read, so nothing is connected
  }
  probe = () => {
    const b = this.borrowed()
    return b && checkBorrowed(b, this.get)
  }
  // Called at start and every half minute: Tailscale may come up after Medusa, or change this PC's address.
  async keepSharing() {
    const at = this.share.on ? this.address() : undefined
    if (!at) return this.gateway.stop()
    try {
      await this.gateway.start(at)
      this.error = undefined
    } catch (e) {
      this.error = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Another program uses port ${sharePort} on this PC` : 'Could not start sharing'
    }
  }
  private poolId = () => 'key-pool:' + this.root()
  private pool() {
    return this.store.get<Pool>('projects', this.poolId()) ?? { key: '', members: {} }
  }
  private savePool(p: Pool) {
    this.store.put('projects', this.poolId(), p)
  }
  private ownerPool() {
    const t = this.team()
    if (!t || t.owner !== t.key) throw Error('Only the team’s owner can change the key pool')
    const p = this.pool()
    if (!p.key) throw Error('Save a management key first')
    return { t, p, key: this.vault.unlock(p.key) }
  }
  private async poolInfo(): Promise<OpenInfo['pool']> {
    const t = this.team()
    if (!t) return
    if (t.owner !== t.key) return { owner: false, ready: false, members: [] }
    const p = this.pool()
    const members: NonNullable<OpenInfo['pool']>['members'] = t.members.map(({ key, name }) => ({ key, name }))
    if (!p.key) return { owner: true, ready: false, members }
    // Someone who left the team still holds a working key until the owner takes it away, so they stay listed.
    for (const [key, m] of Object.entries(p.members)) if (!members.some((x) => x.key === key)) members.push({ key, name: m.name, gone: true })
    let error: string | undefined
    const secret = this.vault.unlock(p.key)
    await Promise.all(
      members.map(async (m) => {
        const has = p.members[m.key]
        if (!has) return
        try {
          const k = await readKey(secret, has.hash, this.get)
          if (k) Object.assign(m, { limit: k.limit, used: k.used, left: k.left })
          else m.missing = true
        } catch (e) {
          error = (e as Error).message
          m.limit = 0
        }
      }),
    )
    return { owner: true, ready: true, members, error }
  }
  async info(): Promise<OpenInfo> {
    const b = this.borrowed()
    const [found, pool] = await Promise.all([
      this.local().then((models) => ({ ollama: true, models }), () => ({ ollama: false, models: [] as LocalModel[] })),
      this.poolInfo().catch((e) => ({ owner: true, ready: false, members: [], error: (e as Error).message })),
    ])
    return {
      borrowed: b && { kind: b.kind, models: b.models },
      share: {
        on: this.share.on,
        address: this.gateway.address,
        tailscale: !!this.address(),
        ollama: found.ollama,
        models: found.models.map((m) => ({ ...m, shared: this.share.models.includes(m.name) })),
        guests: this.share.guests.map((g) => ({ id: g.id, name: g.name, cap: g.cap, used: usedToday(g), last: g.last })),
        error: this.error,
      },
      pool,
    }
  }
  // One change from the window. Returns what the window shows next, plus an invite to hand over when one was made.
  async act(op: string, d: any = {}): Promise<OpenInfo & { invite?: string }> {
    let invite: string | undefined
    switch (op) {
      case 'get':
        break
      case 'share': {
        this.share.on = d.on === true
        if (this.share.on && !this.share.models.length) this.share.models = (await this.local().catch(() => [])).slice(0, 1).map((m) => m.name)
        this.keep()
        await this.keepSharing()
        break
      }
      case 'shareModel': {
        const name = String(d.model ?? '')
        if (d.on && !(await this.local()).some((m) => m.name === name)) throw Error('Ollama does not have that model')
        this.share.models = [...this.share.models.filter((m) => m !== name), ...(d.on ? [name] : [])]
        this.keep()
        break
      }
      case 'invite': {
        await this.keepSharing()
        if (!this.gateway.address) throw Error('Turn on sharing first')
        if (!this.share.models.length) throw Error('Pick a model to share first')
        if (this.share.guests.length >= 20) throw Error('You already share with 20 friends. Remove one first.')
        const { guest, key } = newGuest(String(d.name ?? ''), Number(d.cap))
        this.share.guests.push(guest)
        this.keep()
        invite = friendInvite(this.gateway.address, this.gateway.port, key, this.share.models)
        break
      }
      case 'unshare':
        this.share.guests = this.share.guests.filter((g) => g.id !== d.id)
        this.keep()
        this.gateway.drop(String(d.id))
        break
      case 'connect': {
        const text = String(d.text ?? '').replace(/\s+/g, '')
        let b: Borrowed
        if (text.length > 20_000) throw Error('That is not a Medusa invite')
        if (text.startsWith(gpuInvite)) b = readFriendInvite(text)
        else if (text.startsWith(teamInvite)) {
          const t = this.team()
          if (!t) throw Error('Open the repository of the team that sent you this key first')
          b = readMemberInvite(text, this.seed(), t.owner)
        } else throw Error('That is not a Medusa invite')
        this.store.put('projects', 'open-model', { ...b, key: this.vault.lock(b.key) } satisfies Saved)
        await this.opened(b.models[0])
        break
      }
      case 'pick': {
        const b = this.borrowed()
        const known = [...(b?.models ?? []), ...((await this.probe())?.models ?? [])]
        if (!known.includes(d.model)) throw Error('That model is not shared with you')
        await this.opened(d.model)
        break
      }
      case 'disconnect':
        this.store.db.prepare('DELETE FROM projects WHERE id=?').run('open-model')
        await this.opened()
        break
      case 'poolKey': {
        const t = this.team()
        if (!t || t.owner !== t.key) throw Error('Only the team’s owner can change the key pool')
        const key = String(d.key ?? '').trim()
        if (!managementShape.test(key)) throw Error('Paste a management key from OpenRouter. It starts with sk-or-.')
        await checkManagement(key, this.get)
        this.savePool({ ...this.pool(), key: this.vault.lock(key) })
        break
      }
      case 'poolForget': {
        const { p } = this.ownerPool()
        if (Object.keys(p.members).length) throw Error('Take away every member’s key first, so none keeps working unseen')
        this.savePool({ ...p, key: '' })
        break
      }
      case 'poolGive': {
        const { t, p, key } = this.ownerPool()
        const member = t.members.find((m) => m.key === d.member)
        if (!member) throw Error('That person is not in this team')
        const models = modelList(String(d.models ?? '').split(/[\s,]+/).filter(Boolean))
        const made = await createKey(key, 'Medusa · ' + member.name, dollars(d.cap), this.get)
        const old = p.members[member.key]
        try {
          invite = memberInvite(this.seed(), member.key, made.key, models)
          p.members[member.key] = { hash: made.info.hash, name: member.name }
          this.savePool(p)
        } catch (e) {
          await deleteKey(key, made.info.hash, this.get).catch(() => {})
          throw e
        }
        // The key it replaces stops working. If that fails the owner hears it, since the old key still spends.
        if (old && hashShape.test(old.hash))
          await deleteKey(key, old.hash, this.get).catch(() => {
            this.savePool({ ...p, members: { ...p.members, ['old-' + old.hash]: { hash: old.hash, name: member.name + ' (old key)' } } })
          })
        break
      }
      case 'poolCap': {
        const { p, key } = this.ownerPool()
        const has = p.members[d.member]
        if (!has) throw Error('That person has no key yet')
        await capKey(key, has.hash, dollars(d.cap), this.get)
        break
      }
      case 'poolTake': {
        const { p, key } = this.ownerPool()
        const has = p.members[d.member]
        if (!has) break
        await deleteKey(key, has.hash, this.get) // throws when OpenRouter can't be reached, so the key stays listed
        delete p.members[d.member]
        this.savePool(p)
        break
      }
      default:
        throw Error('Unknown command')
    }
    return { ...(await this.info()), ...(invite ? { invite } : {}) }
  }
}
