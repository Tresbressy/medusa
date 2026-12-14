import { expect, it, vi } from 'vitest'

const calls: string[][] = []
vi.mock('../src/providers', () => ({
  locate: () => ({ file: 'node.exe', args: ['C:\\tools\\shim.js'] }),
  command: async (file: string, args: string[]) => (calls.push([file, ...args]), 'ok'),
}))
const { verify } = await import('../src/work')

it('N: a test tool installed as an npm shim runs its script with the test arguments', async () => {
  await verify({ path: '.', settings: { test: 'node --test' } } as any, new AbortController().signal)
  expect(calls[0]).toEqual(['node.exe', 'C:\\tools\\shim.js', '--test'])
})
