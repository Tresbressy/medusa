import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { exportPatch, localModel, reviewPatch } from '../src/pool-worker'
import { Engine } from '../src/engine'
import { Store } from '../src/store'
import { git } from '../src/work'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('sends context only to a local model and limits output', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ remote_host: 'cloud', details: { format: 'gguf' } }))
  vi.stubGlobal('fetch', fetch)
  await expect(localModel('local', 'task', 'context', AbortSignal.abort())).rejects.toThrow()
  await expect(localModel('model:cloud', 'task', 'secret')).rejects.toThrow('local')
  await expect(localModel('alias', 'task', 'secret')).rejects.toThrow('GGUF')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][1].body).not.toContain('secret')
  for (const response of ['plan', 'x'.repeat(24577)]) {
    fetch
      .mockResolvedValueOnce(Response.json({ details: { format: 'gguf' } }))
      .mockResolvedValueOnce(Response.json({ response, done: true }))
    const answer = localModel('local:7b', 'task', 'context')
    if (response === 'plan') await expect(answer).resolves.toBe('plan')
    else await expect(answer).rejects.toThrow('oversized')
    expect(fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:11434/api/generate',
      expect.objectContaining({ redirect: 'error' }),
    )
  }
})

it('isolates tracked edits and rejects unsafe paths, modes, oversized patches and mismatched commits', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pool-test-'))
  try {
    await git(root, 'init')
    const file = join(root, 'my file.txt')
    await writeFile(file, 'original')
    await git(root, 'add', '.')
    await git(
      root,
      '-c',
      'user.name=Local',
      '-c',
      'user.email=test@example.org',
      'commit',
      '--no-gpg-sign',
      '-m',
      'initial',
    )
    await writeFile(file, 'edited')
    await writeFile(join(root, 'private.txt'), 'secret')
    const { base, patch } = await exportPatch(root)
    expect(patch).not.toContain('secret')
    await git(root, 'restore', '--', 'my file.txt')
    for (const name of ['../outside', '.git/config', 'NUL.txt', 'C:/bad', '.env']) {
      await expect(reviewPatch(root, base, patch.replaceAll('my file.txt', name))).rejects.toThrow('path')
    }
    await expect(reviewPatch(root, base, patch.replace('100644', '120000'))).rejects.toThrow('text')
    await expect(reviewPatch(root, base, patch.repeat(1024))).rejects.toThrow('48 KB')
    await expect(reviewPatch(root, 'bad', patch)).rejects.toThrow('base')
    const embedded = '--- /dev/null\n+++ b/.env\n@@ -0,0 +1 @@\n+private\n'
    await expect(reviewPatch(root, base, patch + embedded)).rejects.toThrow('Unexpected patch path')
    const dir = await reviewPatch(root, base, patch)
    try {
      expect(await readFile(join(dir, 'my file.txt'), 'utf8')).toBe('edited')
      expect(await readFile(file, 'utf8')).toBe('original')
    } finally {
      await git(root, 'worktree', 'remove', '--force', dir)
    }
    const engine = new Engine(new Store(':memory:'), root, () => {})
    engine.state.root = root
    await rm(join(root, 'private.txt'))
    const imported = await engine.importPatch('task', base, patch, 'Sam', 'Manual review')
    try {
      expect(await readFile(file, 'utf8')).toBe('original')
      await engine.merge(engine.state.runs[0])
      expect(await readFile(file, 'utf8')).toBe('edited')
    } finally {
      await git(root, 'worktree', 'remove', '--force', imported)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30000)
