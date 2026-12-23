import { randomUUID } from 'node:crypto'
import type { Store } from './store'

const failures = ['main-exception', 'renderer-crash', 'renderer-error', 'renderer-rejection', 'child-crash'] as const
type Failure = (typeof failures)[number]

// Only fixed categories cross the network. Never accept an error object, message or stack.
export function diagnostics(store: Pick<Store, 'get' | 'put'>, dsn: string, version: string, packaged: boolean, post = fetch) {
  const match = /^https:\/\/([a-f0-9]{32})@([a-z0-9.-]+\.ingest(?:\.[a-z]+)?\.sentry\.io)\/(\d+)$/.exec(dsn)
  let enabled = !!match && store.get('projects', 'diagnostics') === true
  let active = new AbortController()
  const sent = new Set<Failure>()
  const settings = (value?: boolean) => {
    if (typeof value === 'boolean') {
      enabled = !!match && value
      if (!enabled) {
        active.abort()
        active = new AbortController()
      }
      try {
        store.put('projects', 'diagnostics', enabled)
        if (!enabled) store.put('projects', 'pending-crash', null)
      } catch {
        enabled = false
        throw Error('Could not save diagnostics preference')
      }
    }
    return { enabled, available: !!match }
  }
  const report = async (kind: Failure) => {
    if (!enabled || !match || !failures.includes(kind) || sent.has(kind)) return
    sent.add(kind)
    const event_id = randomUUID().replaceAll('-', '')
    const event = { event_id, platform: 'javascript', level: 'error', message: kind,
      release: 'medusa-desktop@' + version, environment: packaged ? 'production' : 'development',
      tags: { os: process.platform, arch: process.arch } }
    const body = [JSON.stringify({ event_id, dsn }), '{"type":"event"}', JSON.stringify(event)].join('\n') + '\n'
    try {
      await post('https://' + match[2] + '/api/' + match[3] + '/envelope/', {
        method: 'POST', headers: { 'Content-Type': 'application/x-sentry-envelope' }, body, redirect: 'error', signal: AbortSignal.any([active.signal, AbortSignal.timeout(4000)]),
      })
    } catch { /* Offline or disabled during delivery. */ }
  }
  const markFatal = () => {
    if (enabled) try { store.put('projects', 'pending-crash', true) } catch { /* exiting */ }
  }
  if (store.get('projects', 'pending-crash') === true) {
    store.put('projects', 'pending-crash', null)
    void report('main-exception')
  }
  return { settings, report, markFatal }
}
