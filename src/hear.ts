import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'

// Voice typing for the PC and the phone: medusa-hear (hear/) runs Whisper on this computer. It starts on the first
// recording, gets its model (about 42 MB, once) and stays loaded, so later recordings are written down at once.
// Its protocol: hear/src/main.rs.
export type Getting = { getting: number; of: number }
type Answer = { text?: string; error?: string }

export const hearLimit = 120 * 16000 // two minutes of samples; a longer recording is cut there
// The model's files, as hear/src/lib.rs names them.
const files = ['config-tiny-en.json', 'tokenizer-tiny-en.json', 'model-tiny-en-q80.gguf']
export const FILES_READY = (dir: string) => files.every((f) => existsSync(join(dir, f)))
// Spellings the model should prefer: this app, its agents and the repository's folder name.
export const voiceWords = (root: string) => ['Medusa', 'Claude', 'Codex', ...(root ? [basename(root)] : [])]

export class Hear {
  private proc?: ChildProcess
  private ready?: Promise<void>
  private waiting: ((a: Answer) => void)[] = []
  constructor(
    private exe: string | string[], // the program, or the program and its first arguments (tests run a script)
    private dir: string,
    private progress: (p: Getting) => void = () => {},
  ) {}

  private start() {
    if (this.ready) return this.ready
    const [cmd, ...pre] = [this.exe].flat()
    const proc = spawn(cmd, [...pre, 'serve', this.dir], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    this.proc = proc
    let buf = ''
    const ready = new Promise<void>((ok, fail) => {
      proc.stdout!.setEncoding('utf8').on('data', (d: string) => {
        buf += d
        for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
          const line = buf.slice(0, i)
          buf = buf.slice(i + 1)
          let m: any
          try {
            m = JSON.parse(line)
          } catch {
            continue
          }
          if (typeof m.getting === 'number') this.progress(m)
          else if (m.ready) ok()
          else if (this.waiting.length) this.waiting.shift()!(m)
          else if (m.error) fail(Error("Couldn't get voice typing ready: " + m.error))
        }
      })
      proc.on('error', (e) => fail(Error("Couldn't start voice typing: " + e.message)))
      proc.on('exit', () => {
        fail(Error('Voice typing stopped'))
        this.waiting.splice(0).forEach((w) => w({ error: 'Voice typing stopped' }))
        if (this.proc === proc) [this.proc, this.ready] = [undefined, undefined]
      })
    })
    this.ready = ready
    ready.catch(() => {
      if (this.ready === ready) this.ready = undefined // the next recording tries again
    })
    return ready
  }

  // Starts the model loading (and downloading, the first time) without waiting for it.
  warm() {
    this.start().catch(() => {}) // the recording that follows reports the error
  }

  // What `pcm` (16 kHz mono, -1..1) says. `words` are spellings to prefer, such as the repository's name.
  async hear(pcm: Float32Array, words: string[] = []): Promise<string> {
    if (!pcm.length) return ''
    await this.start()
    const take = pcm.subarray(0, hearLimit)
    const answer = new Promise<Answer>((ok) => this.waiting.push(ok))
    this.proc!.stdin!.write(JSON.stringify({ samples: take.length, words }) + '\n')
    this.proc!.stdin!.write(Buffer.from(take.buffer, take.byteOffset, take.byteLength))
    const a = await answer
    if (a.error !== undefined) throw Error(a.error)
    return a.text ?? ''
  }

  stop() {
    this.proc?.kill()
  }
}

// 16-bit little-endian samples (the phone's recording) to -1..1.
export const fromInt16 = (b: Buffer) => {
  const pcm = new Float32Array(b.length >> 1)
  for (let i = 0; i < pcm.length; i++) pcm[i] = b.readInt16LE(i * 2) / 32768
  return pcm
}
