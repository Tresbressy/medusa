import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { join, dirname, isAbsolute } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import type { Provider, Profile, Limit, Probe } from './types'

export function locate(name: string): { file: string; args: string[] } | undefined {
  try {
    const file = execFileSync('where.exe', ['$PATH:' + name], { windowsHide: true, encoding: 'utf8' })
      .split(/\r?\n/)
      .find((s) => /\.(exe|cmd)$/i.test(s))
    if (!file || !isAbsolute(file)) return
    if (/\.exe$/i.test(file)) return { file, args: [] as string[] }
    // Run npm shims as their own target so prompts never pass through cmd.exe.
    const shim = readFileSync(file, 'utf8')
    // The last %dp0% path is the target; node.exe is only the interpreter it may use.
    const target = [...shim.matchAll(/"%~?dp0%?\\([^"]+)"/gi)]
      .map((m) => m[1])
      .filter((t) => !/(^|\\)node\.exe$/i.test(t))
      .at(-1)
    // Node scripts end in .js, .cjs or .mjs or have no extension; skip shell and other targets.
    if (!target || !/\.(?:[cm]?js|exe)$|(^|\\)[^.\\]+$/i.test(target)) return
    const entry = join(dirname(file), target)
    if (!existsSync(entry)) return
    if (/\.exe$/i.test(entry)) return { file: entry, args: [] as string[] }
    const node = locate('node')
    if (node) return { file: node.file, args: [entry] }
  } catch {}
}
const binaries: Partial<Record<Provider, string>> = {
  'Claude Code': 'claude',
  Codex: 'codex',
  Antigravity: 'agy',
  Cursor: 'cursor-agent',
}
export function cli(provider: Provider) {
  const name = binaries[provider]
  return name ? locate(name) : undefined
}
function stop(child: ReturnType<typeof spawn>) {
  if (child.exitCode !== null || !child.pid) return
  if (process.platform === 'win32')
    spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }).on(
      'error',
      () => child.kill(),
    )
  else child.kill()
}
export function command(
  file: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
  input = '',
  timeout = 900000,
  onLine?: (s: string) => void,
) {
  return new Promise<string>((resolve, reject) => {
    signal?.throwIfAborted()
    const child = spawn(file, args, { cwd, windowsHide: true, stdio: 'pipe' })
    let out = '',
      err = '',
      failure = ''
    const abort = () => {
      failure = 'Stopped'
      stop(child)
    }
    const timer = setTimeout(() => {
      failure = 'Timed out'
      stop(child)
    }, timeout)
    signal?.addEventListener('abort', abort, { once: true })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.stdout.setEncoding('utf8').on('data', (s) => {
      if (out.length < 12000000) out += s
      else if (!failure) {
        failure = 'Output too large'
        stop(child)
      }
    })
    if (onLine) createInterface({ input: child.stdout }).on('line', onLine)
    child.stderr.setEncoding('utf8').on('data', (s) => (err = (err + s).slice(-3000)))
    child.on('error', (e) => (failure = e.message))
    child.on('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (failure || code !== 0)
        reject(new Error(failure || err.trim() || out.slice(-1200) || 'Process exited ' + code))
      else resolve(out)
    })
  })
}
export function fingerprint(id: string) {
  const mask = id.includes('@') ? id[0] + '•••@' + id.split('@').pop() : 'Profile'
  return mask + ' · ' + createHash('sha256').update(id.toLowerCase()).digest('hex').slice(0, 8)
}
function reset(value: any) {
  const n = Number(value)
  if (!value) return
  return Number.isFinite(n) ? n * (n < 1e12 ? 1000 : 1) : Date.parse(value) || undefined
}
export function quota(data: any): Limit[] {
  const limits: Limit[] = []
  function visit(x: any, key: string) {
    if (!x || typeof x !== 'object') return
    const used = x.usedPercent ?? x.used_percentage ?? x.usedPercentage
    const left = x.remainingPercent ?? x.remaining_percentage ?? x.remainingPercentage
    const n =
      used != null
        ? 100 - Number(used)
        : left != null
          ? Number(left)
          : x.remainingFraction != null
            ? 100 * x.remainingFraction
            : typeof x.remaining === 'number' && x.limit > 0
              ? (100 * x.remaining) / x.limit
              : null
    const time = reset(x.resetsAt ?? x.resets_at ?? x.resetTime ?? x.reset_time ?? x.resetAt)
    if (n !== null || time || x.remaining != null) {
      const mins = x.windowDurationMins
      const unit =
        mins === 300 ? '5h' : mins === 10080 ? '7d' : mins ? mins + 'm' : (x.window ?? x.limitType ?? '')
      const name = [x.modelGroup || x.group || x.name || key, unit].filter(Boolean).join(' ')
      limits.push({
        name,
        left: n !== null && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.floor(n) : null,
        reset: time,
        detail: x.remaining != null ? String(x.remaining) + ' left' : undefined,
      })
    }
    for (const [k, v] of Object.entries(x))
      if (typeof v === 'object')
        visit(
          v,
          Array.isArray(x)
            ? key
            : [key, k]
                .filter((s) => s && !['primary', 'secondary', 'rateLimits'].includes(s))
                .join(' ') || k,
        )
  }
  visit(data, '')
  return limits
}
async function codexInfo(bin: NonNullable<ReturnType<typeof cli>>, cwd: string) {
  const child = spawn(bin.file, [...bin.args, 'app-server'], { cwd, windowsHide: true })
  const pending = new Map<number, (r: any) => void>()
  const fail = () => {
    for (const cb of pending.values()) cb(null)
    pending.clear()
  }
  const timer = setTimeout(() => {
    fail()
    stop(child)
  }, 15000)
  child.on('error', fail)
  child.on('close', fail)
  child.stdin.on('error', fail)
  child.stderr.resume()
  createInterface({ input: child.stdout }).on('line', (s) => {
    try {
      const m = JSON.parse(s)
      pending.get(m.id)?.(m.result)
      pending.delete(m.id)
    } catch {}
  })
  function send(id: number, method: string, params: object) {
    return new Promise<any>((resolve) => {
      if (child.exitCode !== null || child.stdin.destroyed) return resolve(null)
      pending.set(id, resolve)
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    })
  }
  try {
    if (!(await send(1, 'initialize', { clientInfo: { name: 'medusa', version: '1.0.0' } })))
      throw Error('Codex unavailable')
    child.stdin.write('{"method":"initialized"}\n')
    const [a, q, m] = await Promise.all([
      send(2, 'account/read', { refreshToken: false }),
      send(3, 'account/rateLimits/read', {}),
      send(4, 'model/list', {}),
    ])
    const account = a?.account
    return {
      identity: account?.email ? fingerprint(account.email) : undefined,
      status: !account
        ? 'Signed out'
        : account.type === 'apiKey'
          ? 'API billing'
          : account.planType || 'Connected',
      limits: quota(
        q?.rateLimitsByLimitId && Object.keys(q.rateLimitsByLimitId).length
          ? q.rateLimitsByLimitId
          : q?.rateLimits,
      ),
      models: (m?.data || []).map((item: any) => item.model || item.id),
    }
  } finally {
    clearTimeout(timer)
    child.stdin.end()
    stop(child)
  }
}
export async function probe(provider: Provider, cwd: string, old?: Probe): Promise<Probe> {
  const bin = cli(provider)
  const q: Probe = {
    installed: !!bin,
    limits: [],
    models: [],
    updated: Date.now(),
    status: provider === 'ChatGPT' ? 'Manual handoff' : bin ? 'Native login' : 'CLI unavailable',
  }
  if (!bin) return q
  const run = (args: string[]) => command(bin.file, [...bin.args, ...args], cwd, undefined, '', 15000)
  try {
    if (provider === 'Codex') Object.assign(q, await codexInfo(bin, cwd))
    if (provider === 'Claude Code') {
      const a = JSON.parse(await run(['auth', 'status', '--json']))
      q.status = !a.loggedIn
        ? 'Signed out'
        : /api.key/i.test(a.authMethod)
          ? 'API billing'
          : a.subscriptionType || 'Connected'
      if (a.email) q.identity = fingerprint(a.email)
      if (q.identity && old?.identity === q.identity) {
        q.limits = old.limits.filter((l) => l.reset && l.reset > Date.now())
        q.updated = old.updated
      }
    }
    if (provider === 'Antigravity') {
      const data = JSON.parse(await run(['usage', '--json']))
      q.limits = quota(data)
      if (data.email) q.identity = fingerprint(data.email)
    }
    if (provider === 'Cursor') {
      const status = await run(['status'])
      const email = status.match(/[\w.+-]+@[\w.-]+/)
      if (email) q.identity = fingerprint(email[0])
      if (/not logged|not authenticated/i.test(status)) q.status = 'Signed out'
    }
  } catch {
    q.status = provider === 'Antigravity' ? 'Usage unavailable' : 'Signed out'
  }
  return q
}
export async function invoke(
  p: Profile,
  cwd: string,
  prompt: string,
  readonly: boolean,
  signal: AbortSignal,
  progress: (s: string, limit?: Limit) => void,
) {
  const bin = cli(p.provider)
  if (!bin) throw Error('CLI unavailable')
  const model = p.model ? ['--model', p.model] : []
  let result = '',
    failure = ''
  const onLine = (line: string) => {
    let m: any
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (m.type === 'item.completed' && m.item?.type === 'agent_message') result = m.item.text
    if (m.type === 'item.started') progress(String(m.item?.type || 'Working').replaceAll('_', ' '))
    if (m.type === 'result') {
      result = m.result || ''
      if (m.is_error) failure = result || 'Agent failed'
    }
    if (m.type === 'turn.failed') failure = m.error?.message || 'Turn failed'
    const rate = m.rate_limit_info
    if (rate?.utilization != null)
      progress('Usage updated', {
        name: rate.rateLimitType || 'Claude',
        left: Math.max(0, Math.floor(100 * (1 - rate.utilization))),
        reset: reset(rate.resetsAt),
      })
  }
  const call = (args: string[], input = '') =>
    command(bin.file, [...bin.args, ...args], cwd, signal, input, 1800000, onLine)
  switch (p.provider) {
    case 'Codex':
      await call(
        [
          'exec',
          '--json',
          '--ephemeral',
          '-s',
          readonly ? 'read-only' : 'workspace-write',
          ...model,
          ...(p.effort ? ['-c', 'model_reasoning_effort="' + p.effort + '"'] : []),
          '-',
        ],
        prompt,
      )
      break
    case 'Claude Code':
      await call(
        [
          '-p',
          '--verbose',
          '--output-format',
          'stream-json',
          '--permission-mode',
          readonly ? 'plan' : 'acceptEdits',
          ...model,
          ...(p.effort ? ['--effort', p.effort] : []),
        ],
        prompt,
      )
      break
    case 'Antigravity':
    case 'Cursor': {
      if (prompt.length > 27000) throw Error('Prompt too large for the CLI')
      const out = await call([
        '-p',
        prompt,
        '--output-format',
        'json',
        ...model,
        ...(readonly ? ['--mode', 'plan'] : []),
      ])
      const data = JSON.parse(out)
      result = data.response || data.result || data.text
      if (data.is_error || data.error) failure = String(data.error?.message || data.error || result)
      break
    }
    default:
      throw Error('Manual handoff only')
  }
  if (failure || !result) throw Error(failure || 'Agent returned no final response')
  return String(result)
}
