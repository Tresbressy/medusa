// Team key pool (checklist #31): the team's owner keeps one OpenRouter account, and every member gets a key of their
// own with a monthly limit in dollars. OpenRouter enforces the limit, so a member can never spend past it, and taking
// a key away works at once. The owner's management key makes and removes keys; it stays on the owner's PC and can't
// run models itself. OpenRouter shows a new key once: it goes straight into an invite sealed to that member (seal.ts),
// so the text can travel over any chat and only that member's Medusa opens it. The key is not kept here.
export const openRouter = 'https://openrouter.ai/api/v1'
export type PoolKey = { hash: string; limit: number; used: number; left: number; disabled: boolean }
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export const managementShape = /^sk-or-[!-~]{16,300}$/
export const hashShape = /^[0-9a-f]{16,128}$/i

export function dollars(cap: unknown) {
  const n = Number(cap)
  if (!Number.isFinite(n) || n < 1 || n > 10_000) throw Error('Give a monthly limit from $1 to $10,000')
  return Math.round(n * 100) / 100
}

async function call(key: string, path: string, init: { method?: string; body?: unknown } = {}, get: Fetch = fetch) {
  let r: Response
  try {
    r = await get(openRouter + path, {
      method: init.method ?? 'GET',
      headers: { authorization: 'Bearer ' + key, ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    })
  } catch {
    throw Error('Could not reach OpenRouter')
  }
  if (r.ok) return r.json().catch(() => ({}))
  if (r.status === 404) return undefined
  if (r.status === 401 || r.status === 403) throw Error('OpenRouter refused this key. The pool needs a management key.')
  if (r.status === 429) throw Error('OpenRouter is limiting requests. Try again in a minute.')
  throw Error('OpenRouter answered with error ' + r.status)
}
const num = (x: unknown) => (Number.isFinite(Number(x)) ? Number(x) : 0)
const shown = (d: any): PoolKey => ({
  hash: String(d.hash),
  limit: num(d.limit),
  used: num(d.usage_monthly),
  left: Math.max(0, num(d.limit_remaining)),
  disabled: d.disabled === true,
})

// A management key can list keys; an ordinary one can't, so this is the check when the owner saves it.
export const checkManagement = (key: string, get?: Fetch) => call(key, '/keys', {}, get).then(() => undefined)
export async function createKey(key: string, name: string, cap: number, get?: Fetch) {
  const made: any = await call(key, '/keys', { method: 'POST', body: { name, limit: dollars(cap), limit_reset: 'monthly', include_byok_in_limit: true } }, get)
  if (!hashShape.test(made?.data?.hash) || !/^sk-or-[!-~]{16,300}$/.test(made?.key)) throw Error('OpenRouter did not return a key')
  return { info: shown(made.data), key: made.key as string }
}
// Undefined when the key was deleted on OpenRouter's own site.
export async function readKey(key: string, hash: string, get?: Fetch): Promise<PoolKey | undefined> {
  const r: any = await call(key, '/keys/' + hash, {}, get)
  return r?.data ? shown(r.data) : undefined
}
export async function capKey(key: string, hash: string, cap: number, get?: Fetch) {
  const r: any = await call(key, '/keys/' + hash, { method: 'PATCH', body: { limit: dollars(cap), limit_reset: 'monthly' } }, get)
  if (!r?.data) throw Error('That key is gone from OpenRouter. Give a new one.')
  return shown(r.data)
}
export const deleteKey = (key: string, hash: string, get?: Fetch) => call(key, '/keys/' + hash, { method: 'DELETE' }, get).then(() => undefined)
