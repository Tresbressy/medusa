// The phone link's encryption (checklist #10): the PC makes its own certificate once, and the phone trusts that one
// certificate and no other, by the SHA-256 it reads in the QR code (the "pin"). No certificate authority is involved.
import { createHash, createHmac, createSign, generateKeyPairSync, pbkdf2, randomBytes, type KeyObject } from 'node:crypto'
import { createServer as createPlain, type RequestListener } from 'node:http'
import { createServer as createSecure } from 'node:https'
import type { Socket } from 'node:net'

export type Identity = { key: string; cert: string; pin: string }

// The pin: SHA-256 of the whole certificate, base64url, 43 characters.
export const pinOf = (cert: string) =>
  createHash('sha256').update(Buffer.from(cert.replace(/-----[^-]+-----|\s/g, ''), 'base64')).digest('base64url')
export const pinShape = /^[A-Za-z0-9_-]{43}$/

// Just enough DER to write one self-signed certificate; Node can sign but has no way to make one.
const der = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  const n = body.length
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]
  return Buffer.concat([Buffer.from([tag, ...size]), body])
}
const hex = (s: string) => Buffer.from(s, 'hex')
const ecdsaSha256 = der(0x30, hex('06082a8648ce3d040302'))
const name = der(0x30, der(0x31, der(0x30, hex('0603550403'), der(0x0c, Buffer.from('Medusa phone link')))))
// The phone checks the pin, not the dates, so the certificate runs from 2026 to the format's "no expiry" date.
const dates = der(0x30, der(0x17, Buffer.from('260101000000Z')), der(0x18, Buffer.from('99991231235959Z')))

function selfSigned(publicKey: KeyObject, privateKey: KeyObject) {
  const serial = randomBytes(16)
  serial[0] = (serial[0] & 0x7f) | 0x40 // positive, and never a leading zero
  const body = der(
    0x30,
    der(0xa0, hex('020102')), // version 3
    der(0x02, serial),
    ecdsaSha256,
    name,
    dates,
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
  )
  const signature = createSign('sha256').update(body).sign(privateKey)
  return der(0x30, body, ecdsaSha256, der(0x03, Buffer.from([0]), signature))
}

export function newIdentity(): Identity {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const text = selfSigned(publicKey, privateKey).toString('base64').match(/.{1,64}/g)!.join('\n')
  const cert = `-----BEGIN CERTIFICATE-----\n${text}\n-----END CERTIFICATE-----\n`
  return { key: String(privateKey.export({ type: 'pkcs8', format: 'pem' })), cert, pin: pinOf(cert) }
}

// Pairing by a typed code has no pin to check, so each side proves it knows the code, bound to the certificate it
// sees. Someone in the middle shows the phone another certificate, so their proof is wrong here; and working the code
// out from the phone's proof means trying a billion codes at this many rounds each, within the code's five minutes.
export const proofRounds = 600_000
export const proofKey = (code: string, pin: string) =>
  new Promise<Buffer>((ok, fail) =>
    pbkdf2(code, 'medusa-pair-1:' + pin, proofRounds, 32, 'sha256', (e, key) => (e ? fail(e) : ok(key))),
  )
export const proofOf = (key: Buffer, who: 'phone' | 'desktop') => createHmac('sha256', key).update(who).digest('hex')

// One port for both: a phone's first byte is a TLS handshake (22); anything else is a browser that followed the QR
// code, or an old app, and only ever reaches `plain`.
export function secureServer(id: Identity, secure: RequestListener, plain: RequestListener) {
  const server = createSecure({ key: id.key, cert: id.cert, minVersion: 'TLSv1.3' }, secure)
  const web = createPlain({ keepAlive: false, requestTimeout: 10_000 }, plain)
  const handshake = server.listeners('connection') as ((s: Socket) => void)[]
  server.removeAllListeners('connection')
  server.on('connection', (socket: Socket) => {
    if (socket.destroyed) return
    socket.setTimeout(10_000, () => socket.destroy()) // says nothing: gone
    socket.on('error', () => socket.destroy())
    socket.once('readable', () => {
      const first: Buffer | null = socket.read(1)
      if (!first) return socket.destroy()
      socket.unshift(first)
      socket.setTimeout(0)
      socket.removeAllListeners('timeout')
      if (first[0] === 22) for (const start of handshake) start.call(server, socket)
      else web.emit('connection', socket)
    })
  })
  return server
}
