import { expect, test, vi } from 'vitest'
import { Store } from '../src/store'
import { diagnostics } from '../src/diagnostics'

test('only opted-in, fixed categories reach Sentry and disabling cancels delivery', async () => {
  const store = new Store(':memory:')
  const dsn = 'https://' + 'a'.repeat(32) + '@o1.ingest.us.sentry.io/123'
  const post = vi.fn<typeof fetch>().mockRejectedValue(Error('offline'))
  const start = () => diagnostics(store, dsn, '1.2.1', true, post)
  const app = start()
  await app.report('renderer-error')
  app.markFatal()
  expect(post).not.toHaveBeenCalled()
  app.settings(true)
  const next = start()
  await next.report('private-token' as never)
  await next.report('renderer-error')
  await next.report('renderer-error')
  expect(post).toHaveBeenCalledTimes(1)
  expect(post.mock.calls[0][1]?.body).not.toContain('private-token')
  next.markFatal()
  const restarted = start()
  expect(post).toHaveBeenCalledTimes(2)
  restarted.settings(false)
  expect(post.mock.calls[1][1]?.signal?.aborted).toBe(true)
  expect(start().settings().enabled).toBe(false)
  expect(diagnostics(store, '', '1', false, post).settings(true).enabled).toBe(false)
  store.db.close()
})
