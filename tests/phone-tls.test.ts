import { afterEach, expect, it } from 'vitest'
import { X509Certificate, createHash } from 'node:crypto'
import { request } from 'node:https'
import { connect as tcp, type AddressInfo } from 'node:net'
import { connect, type TLSSocket } from 'node:tls'
import { runInNewContext } from 'node:vm'
import { newIdentity, pinOf, pinShape, proofKey, proofOf } from '../src/phone-tls'
import { Remote, oldPhone } from '../src/remote'
import { pairLink } from '../src/remote-settings'
import { defaults, type State } from '../src/types'

const TOKEN = 'secret-token-123'
const state = (): State => ({ root: 'C:/repo', profiles: [], probes: {}, settings: defaults([]), runs: [], events: [] }) as any
const id = newIdentity()
let open: Remote | undefined
afterEach(() => (open?.stop(), (open = undefined)))
async function serve() {
  const r = (open = new Remote(state, async () => {}, TOKEN))
  r.identity = id
  await r.start(0)
  return { r, port: (r.server!.address() as AddressInfo).port }
}
type Answer = { status: number; body: any; pin: string }
const ask = (port: number, path: string, { headers = {}, body }: { headers?: Record<string, string>; body?: unknown } = {}) =>
  new Promise<Answer>((ok, fail) => {
    const req = request(
      { host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers }, rejectUnauthorized: false, agent: false },
      (res) => {
        const raw = (res.socket as TLSSocket).getPeerCertificate().raw
        let text = ''
        res.on('data', (d) => (text += d)).on('end', () =>
          ok({ status: res.statusCode!, body: JSON.parse(text), pin: createHash('sha256').update(raw).digest('base64url') }),
        )
      },
    )
    req.on('error', fail).end(body ? JSON.stringify(body) : undefined)
  })

it('the certificate is a valid self-signed one, new each time, with a pin that fits the QR code', () => {
  const x = new X509Certificate(id.cert)
  expect(x.verify(x.publicKey)).toBe(true)
  expect(x.subject).toBe('CN=Medusa phone link')
  expect(x.issuer).toBe(x.subject)
  expect(id.pin).toBe(x.fingerprint256 && Buffer.from(x.fingerprint256.replaceAll(':', ''), 'hex').toString('base64url'))
  expect(id.pin).toMatch(pinShape)
  const other = newIdentity()
  expect(other.pin).not.toBe(id.pin)
  expect(pinOf(other.cert.replaceAll('\n', '\r\n'))).toBe(other.pin)
  // Every length field is right for any serial and signature size.
  for (let i = 0; i < 40; i++) {
    const y = new X509Certificate(newIdentity().cert)
    expect(y.verify(y.publicKey)).toBe(true)
  }
})

it('serves the API over TLS 1.3 with the pinned certificate', async () => {
  const { port } = await serve()
  const a = await ask(port, '/api/state', { headers: { authorization: 'Bearer ' + TOKEN } })
  expect(a).toMatchObject({ status: 200, pin: id.pin, body: { app: 'Medusa', root: 'C:/repo' } })
  expect((await ask(port, '/api/state')).status).toBe(401)
  const old = await new Promise<string>((ok) => {
    const s = connect({ host: '127.0.0.1', port, rejectUnauthorized: false, maxVersion: 'TLSv1.2' }, () => ok('connected'))
    s.on('error', (e: NodeJS.ErrnoException) => ok(String(e.code)))
  })
  expect(old).not.toBe('connected')
})

it('over plain HTTP nothing but the pairing page answers, whatever token comes with the request', async () => {
  const { r, port } = await serve()
  const base = 'http://127.0.0.1:' + port
  const { code } = r.issuePair()
  expect((await fetch(base + '/pair')).status).toBe(200)
  const headers = { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' }
  for (const [path, init] of [
    ['/api/state', { headers }],
    ['/api/events?token=' + TOKEN, {}],
    ['/api/action', { method: 'POST', headers, body: '{"op":"pause"}' }],
    ['/api/pair', { method: 'POST', headers, body: JSON.stringify({ code }) }],
    ['/pair?code=' + code, {}],
  ] as const) {
    const res = await fetch(base + path, init)
    expect([path, res.status, await res.json()]).toEqual([path, 426, { error: oldPhone }])
  }
  expect(r.devices).toEqual([])
  expect((await ask(port, '/api/pair', { body: { code } })).status).toBe(200) // the code was not used up
})

it('a phone that typed the code pairs by proof, and gets the PC\'s proof back', async () => {
  const { r, port } = await serve()
  const { code } = r.issuePair()
  const key = await proofKey(code, id.pin)
  const a = await ask(port, '/api/pair', { body: { proof: proofOf(key, 'phone') } })
  expect(a.status).toBe(200)
  expect(a.body.token).toMatch(/^[0-9a-f]{48}$/)
  expect(a.body.proof).toBe(proofOf(key, 'desktop'))
  expect(a.body.proof).not.toBe(proofOf(key, 'phone'))
  expect((await ask(port, '/api/state', { headers: { authorization: 'Bearer ' + a.body.token } })).status).toBe(200)
  expect((await ask(port, '/api/pair', { body: { proof: proofOf(key, 'phone') } })).status).toBe(410)
})

it('proof made for another certificate is refused, as when someone sits between phone and PC', async () => {
  const { r, port } = await serve()
  const { code } = r.issuePair()
  const fooled = proofOf(await proofKey(code, newIdentity().pin), 'phone')
  expect(await ask(port, '/api/pair', { body: { proof: fooled } })).toMatchObject({ status: 401, body: { error: 'invalid_code' } })
  expect(r.devices).toEqual([])
  for (let i = 0; i < 3; i++) expect((await r.consumeProof(fooled)).status).toBe(401)
  expect((await r.consumeProof(fooled)).status).toBe(429)
  for (const bad of ['', 'x', 5, null, 'A'.repeat(64)]) expect((await r.consumeProof(bad)).status).toBe(400)
})

it('two phones with the same proof at once: one pairs', async () => {
  const { r } = await serve()
  const { code } = r.issuePair()
  const proof = proofOf(await proofKey(code, id.pin), 'phone')
  const got = await Promise.all([r.consumeProof(proof), r.consumeProof(proof)])
  expect(got.map((g) => g.status).sort()).toEqual([200, 410])
})

it('switching off closes the port, and a connection that says nothing holds nothing open', async () => {
  const { r, port } = await serve()
  const silent = tcp(port, '127.0.0.1')
  await new Promise((ok) => silent.once('connect', ok))
  expect((await ask(port, '/api/state', { headers: { authorization: 'Bearer ' + TOKEN } })).status).toBe(200)
  const half = tcp(port, '127.0.0.1', () => half.end())
  await new Promise((ok) => half.once('close', ok))
  r.stop()
  await expect(ask(port, '/api/state')).rejects.toThrow()
  silent.destroy()
})

it('the page turns the address after the # into the app link, and only when all of it is right', async () => {
  const { port } = await serve()
  const html = await (await fetch(`http://127.0.0.1:${port}/pair`)).text()
  const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]
  const csp = (await fetch(`http://127.0.0.1:${port}/pair`)).headers.get('content-security-policy')!
  expect(csp).toContain(`'sha256-${createHash('sha256').update(script).digest('base64')}'`)
  const load = (link: string) => {
    const at = new URL(link)
    const el: Record<string, any> = { host: {}, code: {}, open: {}, ready: { hidden: true }, scan: { hidden: false } }
    runInNewContext(script, { URLSearchParams, location: { hash: at.hash, host: at.host }, document: { getElementById: (k: string) => el[k] } })
    return el
  }
  const good = load(pairLink('192.168.1.20:47821', 'K7MW3P', id.pin))
  expect(good.open.href).toBe(`intent://pair?host=192.168.1.20:47821&code=K7MW3P&pin=${id.pin}#Intent;scheme=medusa;package=dev.medusa.remote;end`)
  expect(good.ready.hidden).toBe(false)
  for (const bad of ['http://192.168.1.20:47821/pair', pairLink('evil.example:1', 'K7MW3P', id.pin), pairLink('192.168.1.20:47821', 'K7MW3P', 'x;S.browser_fallback_url=http'), pairLink('192.168.1.20:47821', 'bad', id.pin)])
    expect(load(bad).open.href).toBeUndefined()
})
