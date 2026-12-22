// Encryption for the team folder (checklist #13). Every file the workspace writes there is sealed before it is
// signed, so whoever hosts or can read the shared folder (a cloud drive, a removed member) sees only ciphertext.
// Each member's Ed25519 identity doubles as an X25519 key (the conversion libsodium uses), so no new keys have to
// be swapped: a writer seals one random file key to every reader's X25519 key, and the Ed25519 signature the team
// service adds over the sealed body still proves who wrote it.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto'

const p = 2n ** 255n - 19n
const edPrefix = Buffer.from('302e020100300506032b657004220420', 'hex')
const xPrefix = Buffer.from('302e020100300506032b656e04220420', 'hex')
const xSpki = Buffer.from('302a300506032b656e032100', 'hex')
export const sealVersion = 'medusa-sealed-v1'
// Readers per file: the owner plus the plan's largest team, with room to spare.
const maxReaders = 256

const pow = (b: bigint, e: bigint) => {
  let r = 1n
  for (b %= p; e > 0n; e >>= 1n, b = (b * b) % p) if (e & 1n) r = (r * b) % p
  return r
}
const littleEndian = (b: Buffer) => BigInt('0x' + Buffer.from(b).reverse().toString('hex'))

function seedBytes(seed: string) {
  if (!/^[0-9a-f]{64}$/.test(seed)) throw Error('Invalid team identity')
  return Buffer.from(seed, 'hex')
}

// The Ed25519 public key the team service derives from the same seed (RFC 8032), as hex.
export function identity(seed: string) {
  const key = createPrivateKey({ key: Buffer.concat([edPrefix, seedBytes(seed)]), format: 'der', type: 'pkcs8' })
  return Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x!, 'base64url').toString('hex')
}

// X25519 private key: the clamped Ed25519 scalar, SHA-512(seed)[0..32] (X25519 clamps it itself).
function boxSecret(seed: string) {
  const scalar = createHash('sha512').update(seedBytes(seed)).digest().subarray(0, 32)
  return createPrivateKey({ key: Buffer.concat([xPrefix, scalar]), format: 'der', type: 'pkcs8' })
}

// X25519 public key of an Ed25519 public key: u = (1 + y) / (1 - y). Rejects keys that are not canonical or that
// map to a point an attacker could use to force a known shared secret.
export function boxPublic(edKey: string): KeyObject {
  if (!/^[0-9a-f]{64}$/.test(edKey)) throw Error('Invalid member key')
  const raw = Buffer.from(edKey, 'hex')
  raw[31] &= 0x7f
  const y = littleEndian(raw)
  if (y >= p || y === 1n) throw Error('Invalid member key')
  const u = ((1n + y) * pow((1n - y + p) % p, p - 2n)) % p
  const bytes = Buffer.from(u.toString(16).padStart(64, '0'), 'hex').reverse()
  return createPublicKey({ key: Buffer.concat([xSpki, bytes]), format: 'der', type: 'spki' })
}

function secret(mine: KeyObject, theirs: KeyObject) {
  // OpenSSL refuses an all-zero result, which is what a small-order point gives.
  return diffieHellman({ privateKey: mine, publicKey: theirs })
}

// True when files can be sealed to this key: checked when the owner adds a member, so a bad key fails there and
// not on every later publish.
export function sealable(edKey: string) {
  try {
    secret(boxSecret('00'.repeat(31) + '01'), boxPublic(edKey))
    return true
  } catch {
    return false
  }
}

const label = (parts: string[]) => Buffer.from(parts.join('\0'))

function gcm(key: Buffer, data: Buffer, aad: Buffer) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(aad)
  return Buffer.concat([iv, c.update(data), c.final(), c.getAuthTag()]).toString('base64')
}
function ungcm(key: Buffer, text: unknown, aad: Buffer, limit: number) {
  if (typeof text !== 'string' || text.length > limit || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw Error('bad')
  const b = Buffer.from(text, 'base64')
  if (b.length < 28) throw Error('bad')
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
  d.setAAD(aad)
  d.setAuthTag(b.subarray(b.length - 16))
  return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()])
}

// A file signed by the right writer that holds no key for us: not added yet, or removed.
// `revision` is the clear, signed revision of the manifest it came from, so an old manifest replayed into the folder
// is refused as stale before anyone treats it as "removed".
export class NotShared extends Error {
  constructor(message: string, public revision?: number) {
    super(message)
  }
}

// `file` and `revision` stay readable: they are covered by the writer's signature over the whole sealed body.
export type Sealed = {
  v: typeof sealVersion
  file: string
  revision?: number
  salt: string
  keys: Record<string, string>
  data: string
}

// Seal `body` for `readers` (Ed25519 keys). `file` is the name in the shared folder, so a sealed body copied into
// another file no longer opens.
export function seal(seed: string, file: string, readers: string[], body: unknown, revision?: number): Sealed {
  const from = identity(seed)
  const to = [...new Set(readers)]
  if (!to.length || to.length > maxReaders) throw Error('Invalid readers')
  const mine = boxSecret(seed)
  const salt = randomBytes(32)
  const fileKey = randomBytes(32)
  const keys: Record<string, string> = {}
  for (const r of to) {
    const wrap = Buffer.from(hkdfSync('sha256', secret(mine, boxPublic(r)), salt, label([sealVersion, file, from, r]), 32))
    keys[r] = gcm(wrap, fileKey, label([sealVersion, 'key', file, from, r]))
  }
  const data = gcm(fileKey, Buffer.from(JSON.stringify(body)), label([sealVersion, 'data', file, from]))
  return { v: sealVersion, file, ...(revision === undefined ? {} : { revision }), salt: salt.toString('base64'), keys, data }
}

// Open a body that `from` sealed into `file`, as the holder of `seed`. Throws when it isn't sealed, isn't for us,
// or was changed: the caller treats all three as an unreadable file.
export function open(seed: string, file: string, from: string, sealed: any): any {
  if (
    !sealed ||
    typeof sealed !== 'object' ||
    Array.isArray(sealed) ||
    !['data,file,keys,salt,v', 'data,file,keys,revision,salt,v'].includes(Object.keys(sealed).sort().join()) ||
    sealed.v !== sealVersion ||
    typeof sealed.salt !== 'string' ||
    !sealed.keys ||
    typeof sealed.keys !== 'object' ||
    Array.isArray(sealed.keys)
  )
    throw Error('This team file is not encrypted. Update Medusa on every computer in the team, then sync.')
  if (sealed.file !== file || (sealed.revision !== undefined && !Number.isSafeInteger(sealed.revision)))
    throw Error('Stale or unrelated project')
  const me = identity(seed)
  if (!Object.hasOwn(sealed.keys, me))
    throw new NotShared(
      'The owner hasn\'t shared this team with you yet. Send them your key, then sync after they add you.',
      sealed.revision,
    )
  const salt = Buffer.from(sealed.salt, 'base64')
  try {
    if (salt.length !== 32 || Object.keys(sealed.keys).length > maxReaders) throw Error('bad')
    const wrap = Buffer.from(hkdfSync('sha256', secret(boxSecret(seed), boxPublic(from)), salt, label([sealVersion, file, from, me]), 32))
    const fileKey = ungcm(wrap, sealed.keys[me], label([sealVersion, 'key', file, from, me]), 200)
    if (fileKey.length !== 32) throw Error('bad')
    return JSON.parse(ungcm(fileKey, sealed.data, label([sealVersion, 'data', file, from]), 5_000_000).toString('utf8'))
  } catch {
    throw Error('Invalid shared file')
  }
}
