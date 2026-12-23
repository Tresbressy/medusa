import { afterEach, expect, it } from 'vitest'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash, createPrivateKey, createPublicKey, randomBytes } from 'node:crypto'
import { Store } from '../src/store'
import { Workspace } from '../src/team'
import { NotShared, boxPublic, identity, open, seal, sealable } from '../src/seal'

const exe = resolve('team/target/release/medusa-team.exe')
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const seedOf = (s: string) => s.repeat(32)
const [owner, alice, bob] = ['11', '22', '33'].map(seedOf)

it('derives the same Ed25519 key as the team service, and its X25519 key from it', async () => {
  const ws = new Workspace(new Store(':memory:'), exe, tmpdir(), () => owner, {})
  for (let i = 0; i < 20; i++) {
    const seed = i ? randomBytes(32).toString('hex') : owner
    expect(identity(seed)).toBe((await ws.rpc({ op: 'identity', seed })).public)
    // libsodium's conversion of the public key must equal the X25519 key of the clamped secret scalar.
    const scalar = createHash('sha512').update(Buffer.from(seed, 'hex')).digest().subarray(0, 32)
    const x = createPrivateKey({
      key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), scalar]),
      format: 'der',
      type: 'pkcs8',
    })
    expect(boxPublic(identity(seed)).export({ format: 'jwk' }).x).toBe(createPublicKey(x).export({ format: 'jwk' }).x)
  }
})

it('opens only for its readers, only from its writer and only under its own file name', () => {
  const body = { goal: 'secret plan', n: [1, 2, 3] }
  const s = seal(owner, 'medusa-team.json', [identity(owner), identity(alice)], body, 7)
  expect(JSON.stringify(s)).not.toContain('secret plan')
  expect(open(alice, 'medusa-team.json', identity(owner), s)).toEqual(body)
  expect(open(owner, 'medusa-team.json', identity(owner), s)).toEqual(body)
  // Not a reader: NotShared, carrying the signed revision.
  try {
    open(bob, 'medusa-team.json', identity(owner), s)
    expect.unreachable()
  } catch (e) {
    expect(e).toBeInstanceOf(NotShared)
    expect((e as NotShared).revision).toBe(7)
  }
  // Moved to another file, or claimed by another writer.
  expect(() => open(alice, identity(alice) + '.json', identity(owner), s)).toThrow('Stale or unrelated project')
  expect(() => open(alice, 'medusa-team.json', identity(bob), s)).toThrow('Invalid shared file')
  // Any changed byte in the data, a key, the salt or the readers' list.
  const flip = (t: string) => (t[0] === 'A' ? 'B' : 'A') + t.slice(1)
  expect(() => open(alice, 'medusa-team.json', identity(owner), { ...s, data: flip(s.data) })).toThrow('Invalid shared file')
  expect(() => open(alice, 'medusa-team.json', identity(owner), { ...s, salt: flip(s.salt) })).toThrow('Invalid shared file')
  const keys = { ...s.keys, [identity(alice)]: flip(s.keys[identity(alice)]) }
  expect(() => open(alice, 'medusa-team.json', identity(owner), { ...s, keys })).toThrow('Invalid shared file')
  // Alice can't give Bob her slot: his entry would still be wrapped for her.
  const stolen = { ...s, keys: { ...s.keys, [identity(bob)]: s.keys[identity(alice)] } }
  expect(() => open(bob, 'medusa-team.json', identity(owner), stolen)).toThrow('Invalid shared file')
  // A plain (unsealed) body, or one with extra fields.
  expect(() => open(alice, 'medusa-team.json', identity(owner), body)).toThrow('not encrypted')
  expect(() => open(alice, 'medusa-team.json', identity(owner), { ...s, extra: 1 })).toThrow('not encrypted')
})

it('refuses member keys that would give a known shared secret', () => {
  expect(sealable(identity(alice))).toBe(true)
  // y = 0 maps to u = 1 and y = p - 1 to u = 0, both small-order points; y = 1 has no X25519 image.
  expect(sealable('00'.repeat(32))).toBe(false)
  expect(sealable('ec' + 'ff'.repeat(30) + '7f')).toBe(false)
  expect(sealable('01' + '00'.repeat(31))).toBe(false)
  // Non-canonical y (>= p).
  expect(sealable('ef' + 'ff'.repeat(30) + '7f')).toBe(false)
})

function team() {
  const dir = mkdtempSync(join(tmpdir(), 'medusa-seal-'))
  dirs.push(dir)
  const client = (seed: string) =>
    new Workspace(new Store(':memory:'), exe, dir, () => seed, { openai: 'dummy', anthropic: 'dummy' })
  return { dir, o: client(owner), a: client(alice), b: client(bob) }
}

it('keeps every file in the shared folder unreadable to anyone outside the team', async () => {
  const { dir, o, a, b } = team()
  const h = (op: string, d?: any) => o.act('p', op, d)
  const m = (op: string, d?: any) => a.act('c', op, d)
  const host = await h('create', { dir })
  const joined = await m('join', { dir, owner: host.key })
  // Joining first is the usual order: connected, but nothing of the team is shown.
  expect(joined.message).toContain("hasn't shared this team")
  expect(joined.team!.jobs).toEqual([])
  await expect(h('member', { name: 'Bad', key: '00'.repeat(32), cap: 1 })).rejects.toThrow('valid public key')
  await h('member', { name: 'Alice', key: joined.key, cap: 3 })
  await h('policy', { context: 'PROJECT-CONTEXT-MARKER', cap: 5 })
  await m('sync')
  await m('submit', { goal: 'GOAL-MARKER build it' })
  await h('submit', { goal: 'OWNER-MARKER task' })
  const synced = await h('sync')
  expect(synced.team!.jobs.map((j) => j.goal).sort()).toEqual(['GOAL-MARKER build it', 'OWNER-MARKER task'])
  expect((await m('sync')).team!.context).toBe('PROJECT-CONTEXT-MARKER')

  // Nothing readable on disk, and Bob (not a member) can't open any of it.
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'))
  expect(files.length).toBeGreaterThanOrEqual(3)
  for (const f of files) {
    const raw = readFileSync(join(dir, f), 'utf8')
    for (const marker of ['MARKER', 'Alice', 'build it']) expect(raw).not.toContain(marker)
    const env = JSON.parse(raw)
    const signer = f === 'medusa-team.json' ? host.key : f.slice(0, 64)
    expect(() => open(bob, f, signer, JSON.parse(env.body))).toThrow(NotShared)
  }
  // A member's own request is for the owner only, not for other members.
  const request = JSON.parse(JSON.parse(readFileSync(join(dir, joined.key + '.json'), 'utf8')).body)
  expect(Object.keys(request.keys)).toEqual([host.key])
  const outsider = await b.act('x', 'join', { dir, owner: host.key })
  expect(outsider.team!.jobs).toEqual([])
  expect(outsider.team!.context).toBe('')
})

it('cuts a removed member off from the next publish and ignores replays of older files', async () => {
  const { dir, o, a } = team()
  const h = (op: string, d?: any) => o.act('p', op, d)
  const m = (op: string, d?: any) => a.act('c', op, d)
  const host = await h('create', { dir })
  const manifest = join(dir, 'medusa-team.json')
  const beforeAlice = readFileSync(manifest)
  const joined = await m('join', { dir, owner: host.key })
  await h('member', { name: 'Alice', key: joined.key, cap: 3 })
  await h('policy', { context: 'notes v1', cap: 5 })
  expect((await m('sync')).team!.context).toBe('notes v1')
  // A manifest from before she was added, put back by someone with folder access, is stale: it must not make her
  // drop her copy of the team.
  const now = readFileSync(manifest)
  writeFileSync(manifest, beforeAlice)
  await expect(m('sync')).rejects.toThrow('Stale or unrelated project')
  expect((await m('get')).team!.context).toBe('notes v1')
  writeFileSync(manifest, now)
  const shared = join(dir, 'old-shared.bak')
  copyFileSync(manifest, shared)

  // Removed: the next manifest has no key for Alice, so her copy of the team is dropped and she can't act.
  await h('member', { name: 'Alice', key: joined.key, cap: 0 })
  await h('policy', { context: 'notes v2 after removal', cap: 5 })
  const removed = await m('sync')
  expect(removed.message).toContain("hasn't shared this team")
  expect(removed.team!.context).toBe('')
  expect(removed.team!.members.find((x) => x.key === joined.key)).toBeUndefined()
  await expect(m('submit', { goal: 'still here?' })).rejects.toThrow('membership')
  expect(readFileSync(manifest, 'utf8')).not.toContain('notes v2')

  // Replaying the manifest she could still read doesn't bring the team back: it is older than what she last saw.
  const current = readFileSync(manifest)
  copyFileSync(shared, manifest)
  await expect(m('sync')).rejects.toThrow('Stale or unrelated project')
  writeFileSync(manifest, current)

  // Added back, she reads the current state again.
  await h('member', { name: 'Alice', key: joined.key, cap: 3 })
  expect((await m('sync')).team!.context).toBe('notes v2 after removal')
})

it('refuses an unencrypted file even when the owner really signed it', async () => {
  const { dir, o, a } = team()
  const h = (op: string, d?: any) => o.act('p', op, d)
  const m = (op: string, d?: any) => a.act('c', op, d)
  const host = await h('create', { dir })
  const joined = await m('join', { dir, owner: host.key })
  await h('member', { name: 'Alice', key: joined.key, cap: 3 })
  const synced = await m('sync')
  // What an older Medusa (or a tampered one) would write: a signed manifest in the clear, one revision ahead.
  const plain = { ...synced.team!, dir: '', key: host.key, revision: synced.team!.revision + 1, context: 'forged' }
  const env = await o.rpc({ op: 'sign', body: plain, seed: owner })
  writeFileSync(join(dir, 'medusa-team.json'), JSON.stringify(env))
  await expect(m('sync')).rejects.toThrow('not encrypted')
  expect((await m('get')).team!.context).not.toBe('forged')
})
