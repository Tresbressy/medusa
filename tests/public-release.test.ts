import { expect, it, vi } from 'vitest'

const script = '../scripts/check-public-release.mjs'
const { checkPublicRelease } = await import(script)
const source = 'Tresbressy/medusa'
const feed = { provider: 'github', owner: 'example', repo: 'downloads' }
const installer = 'Medusa-Setup-1.2.1.exe'
const release = {
  tag_name: 'v1.2.1',
  assets: [installer, installer + '.blockmap', 'latest.yml'].map(name => ({ name, state: 'uploaded', size: 11 })),
}

function fixture(overrides: Record<string, unknown> = {}) {
  const request = vi.fn(async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname
    if (path in overrides) return Response.json(overrides[path])
    if (options.method === 'HEAD') return new Response()
    return Response.json(path.includes('/releases/') ? release : { private: false, license: { spdx_id: 'MIT' } })
  })
  return { includeSource: true, feed, request, report: vi.fn() }
}

it('checks the same stable installer on both destinations without tokens or downloads', async () => {
  const options = fixture()
  await checkPublicRelease('v1.2.1', options)
  const calls = options.request.mock.calls
  expect(calls.filter(([url]) => url.endsWith('/releases/tags/v1.2.1'))).toHaveLength(2)
  expect(calls.filter(([, init]) => init.method === 'HEAD')).toHaveLength(6)
  expect(calls.every(([, init]) => !init.headers && init.credentials === 'omit')).toBe(true)
  expect(options.report).toHaveBeenCalledWith(expect.stringContaining('MIT'))
})

it('keeps license identification separate from anonymous downloads for a single repository', async () => {
  const options = fixture({ ['/repos/' + source]: { private: false, license: null } })
  await checkPublicRelease(undefined, { ...options, feed: { provider: 'github', owner: 'Tresbressy', repo: 'medusa' } })
  expect(options.report).toHaveBeenCalledWith(expect.stringContaining('unidentified'))
  expect(options.request).toHaveBeenCalledTimes(5)
})

it('reports a private source and an unavailable updater in the same run', async () => {
  const options = fixture()
  options.request.mockResolvedValueOnce(Response.json({ private: true }))
  options.request.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await expect(checkPublicRelease(undefined, options)).rejects.toThrow(/not public[\s\S]*404/)
})

it('blocks missing updater metadata and different installer versions', async () => {
  const key = '/repos/example/downloads/releases/latest'
  const missing = fixture({ [key]: { ...release, assets: release.assets.slice(0, 2) } })
  await expect(checkPublicRelease(undefined, missing)).rejects.toThrow('latest.yml')
  const stale = fixture({ [key]: { ...release, tag_name: 'v1.2.0' } })
  await expect(checkPublicRelease(undefined, stale)).rejects.toThrow('expected v1.2.1')
})

it('rejects a listed installer that a visitor cannot download', async () => {
  const options = fixture()
  options.request.mockResolvedValueOnce(Response.json({ private: false }))
  options.request.mockResolvedValueOnce(Response.json(release))
  options.request.mockResolvedValueOnce(new Response(null, { status: 403 }))
  await expect(checkPublicRelease(undefined, options)).rejects.toThrow('403')
})

it('rejects draft releases and mismatched installer digests even if sizes agree', async () => {
  const base = '/repos/' + source + '/releases/latest'
  const remote = '/repos/example/downloads/releases/latest'
  const assetSet = (digest: string) => ({
    ...release,
    assets: release.assets.map(a => a.name === installer ? { ...a, digest } : a),
  })
  await expect(checkPublicRelease(undefined, fixture({ [base]: { ...release, draft: true } })))
    .rejects.toThrow('published stable release')
  await expect(checkPublicRelease(undefined, fixture({ [base]: assetSet('sha256:abc'), [remote]: assetSet('sha256:def') })))
    .rejects.toThrow('Different release assets')
})

it('rejects invalid tags and private feeds before making any requests', async () => {
  const options = fixture()
  await expect(checkPublicRelease('main', options)).rejects.toThrow('stable release tag')
  await expect(checkPublicRelease(undefined, { ...options, feed: { ...feed, private: true } }))
    .rejects.toThrow('public GitHub repository')
  expect(options.request).not.toHaveBeenCalled()
})

it('requires a public APK and never contacts private source for a binary release', async () => {
  const options = { ...fixture(), includeSource: false }
  await expect(checkPublicRelease(undefined, options)).rejects.toThrow('Medusa.apk')
  expect(options.request.mock.calls.every(([url]) => url.includes('/example/downloads'))).toBe(true)
  const complete = fixture({ '/repos/example/downloads/releases/latest': {
    ...release, assets: [...release.assets, { name: 'Medusa.apk', size: 100, state: 'uploaded' }],
  } })
  await checkPublicRelease(undefined, { ...complete, includeSource: false })
  expect(complete.request.mock.calls.filter(([, init]) => init.method === 'HEAD')).toHaveLength(4)
})
