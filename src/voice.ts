import { useEffect, useRef, useState } from 'react'

// Voice typing in the composer: records at 16 kHz, has the PC's own speech model (src/hear.ts) write it down,
// and adds the words to the task. A second press stops; a minute is the most one recording keeps.
export type Voice = { listening: boolean; busy: boolean; note: string; press: () => void }
const most = 60 * 16000

export function useVoice(goal: string, write: (goal: string) => void): Voice {
  const [state, setState] = useState<'idle' | 'listening' | 'busy'>('idle')
  const [note, setNote] = useState('')
  const rec = useRef<{ stop: () => Float32Array } | null>(null)
  const latest = useRef({ goal, write })
  latest.current = { goal, write }

  useEffect(
    () =>
      window.medusa.listen('hear', (p: { getting: number; of: number }) =>
        setNote(`Getting the voice model (${mb(p.getting)} of ${mb(p.of)} MB)…`),
      ) || undefined,
    [],
  )
  useEffect(() => () => void rec.current?.stop(), [])

  async function start() {
    setNote('')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      })
    } catch {
      return setNote('Medusa can’t use the microphone. Allow it in your computer’s privacy settings.')
    }
    const audio = new AudioContext({ sampleRate: 16000 })
    const source = audio.createMediaStreamSource(stream)
    // shortcut: ScriptProcessor is deprecated but needs no extra file; move to an AudioWorklet if Chromium drops it.
    const tap = audio.createScriptProcessor(4096, 1, 1)
    const parts: Float32Array[] = []
    let size = 0
    tap.onaudioprocess = (e) => {
      if (size >= most) return void (rec.current && finish())
      const part = new Float32Array(e.inputBuffer.getChannelData(0))
      parts.push(part)
      size += part.length
    }
    source.connect(tap)
    tap.connect(audio.destination)
    rec.current = {
      stop: () => {
        tap.disconnect()
        source.disconnect()
        stream.getTracks().forEach((t) => t.stop())
        void audio.close()
        const pcm = new Float32Array(Math.min(size, most))
        let at = 0
        for (const p of parts) {
          if (at >= pcm.length) break
          pcm.set(p.subarray(0, pcm.length - at), at)
          at += p.length
        }
        return pcm
      },
    }
    setState('listening')
    void window.medusa.send('hear', { warm: true }).catch(() => {}) // loads the model while they talk
  }

  async function finish() {
    const pcm = rec.current!.stop()
    rec.current = null
    setState('busy')
    try {
      const text = (await window.medusa.send('hear', { pcm })) as string
      setNote(text ? '' : 'I didn’t catch any words. Try again a little closer to the microphone.')
      if (text) {
        const { goal, write } = latest.current
        write(goal.trim() ? goal.replace(/\s*$/, ' ') + text : text)
      }
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally {
      setState('idle')
    }
  }

  function press() {
    if (state === 'busy') return
    if (rec.current) void finish()
    else void start()
  }

  return {
    listening: state === 'listening',
    busy: state === 'busy',
    note: note || (state === 'listening' ? 'Listening… press the microphone again to stop.' : state === 'busy' ? 'Writing it down…' : ''),
    press,
  }
}

const mb = (bytes: number) => Math.round(bytes / 1e6)
