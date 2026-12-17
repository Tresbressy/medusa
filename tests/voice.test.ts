import { expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Remote } from '../src/remote'
import { Hear, fromInt16, hearLimit, voiceWords } from '../src/hear'
import { defaults, type State } from '../src/types'

const TOKEN = 'secret-token-123'
const state = (): State => ({
  profiles: [],
  runs: [],
  root: 'C:/repo',
  settings: defaults([]),
  scores: {},
  probes: {},
  refreshing: false,
  events: [],
  history: [],
})

it("the phone's recording reaches the PC's speech model and the words come back", async () => {
  let got: Float32Array | undefined
  const r = new Remote(state, async () => {}, TOKEN, undefined, async (pcm) => ((got = pcm), 'Fix the login bug.'))
  await r.start(0)
  const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
  try {
    const body = Buffer.from(new Int16Array([16384, -32768, 0]).buffer)
    expect((await fetch(base + '/api/hear', { method: 'POST', body })).status).toBe(401)
    const res = await fetch(base + '/api/hear', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN }, body })
    expect(await res.json()).toEqual({ text: 'Fix the login bug.' })
    expect([...got!]).toEqual([0.5, -1, 0])
    // more than two minutes is refused before it is read
    const { request } = await import('node:http')
    const status = await new Promise<number>((ok, fail) => {
      const headers = { authorization: 'Bearer ' + TOKEN, 'content-length': String(hearLimit * 2 + 2) }
      const req = request(base + '/api/hear', { method: 'POST', headers }, (res) => ok(res.statusCode!))
      req.on('error', fail)
      req.write('xx')
    })
    expect(status).toBe(413)
  } finally {
    r.stop()
  }
})

it('the speech process: progress while it gets the model, then one answer per recording, in order', async () => {
  // A stand-in for medusa-hear speaking its protocol (hear/src/main.rs): it answers with the sample count.
  const dir = mkdtempSync(join(tmpdir(), 'hear-'))
  const fake = join(dir, 'fake.mjs')
  writeFileSync(
    fake,
    `#!/usr/bin/env node
const say = (v) => process.stdout.write(JSON.stringify(v) + '\\n')
say({ getting: 1e6, of: 4e7 }); say({ ready: true })
let buf = Buffer.alloc(0), want = null
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d])
  for (;;) {
    if (!want) { const i = buf.indexOf(10); if (i < 0) return; want = JSON.parse(buf.subarray(0, i)); buf = buf.subarray(i + 1) }
    if (buf.length < want.samples * 4) return
    buf = buf.subarray(want.samples * 4)
    say(want.samples ? { text: want.samples + ' ' + want.words.join(','), ms: 1 } : { error: 'empty' })
    want = null
  }
})`,
  )
  chmodSync(fake, 0o755)
  const seen: number[] = []
  const hear = new Hear(fake, dir, (p) => seen.push(p.getting))
  try {
    const [a, b] = await Promise.all([hear.hear(new Float32Array(3), ['Medusa']), hear.hear(new Float32Array(5))])
    expect([a, b]).toEqual(['3 Medusa', '5 '])
    expect(seen).toEqual([1e6])
    expect(await hear.hear(new Float32Array(0))).toBe('') // nothing recorded: nothing to ask
  } finally {
    hear.stop()
  }
})

it('a missing speech program is reported, and the next recording tries again', async () => {
  const hear = new Hear('/nonexistent/medusa-hear', tmpdir())
  await expect(hear.hear(new Float32Array(1))).rejects.toThrow(/Couldn't start voice typing/)
  await expect(hear.hear(new Float32Array(1))).rejects.toThrow(/Couldn't start voice typing/)
})

it('helpers: 16-bit samples to -1..1, and the spellings to prefer', () => {
  expect([...fromInt16(Buffer.from(new Int16Array([32767, -16384]).buffer))]).toEqual([32767 / 32768, -0.5])
  expect(voiceWords('C:/code/medusa')).toEqual(['Medusa', 'Claude', 'Codex', 'medusa'])
  expect(voiceWords('')).toEqual(['Medusa', 'Claude', 'Codex'])
})
