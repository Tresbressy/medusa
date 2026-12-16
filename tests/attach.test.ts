import { it, expect } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { saveAttachments } from '../src/attach'

it('saves phone attachments under their folder only, and names them in the goal', () => {
  const root = mkdtempSync(join(tmpdir(), 'medusa-attach-'))
  const b64 = (s: string) => Buffer.from(s).toString('base64')
  const goal = saveAttachments(root, [
    { name: 'spec.pdf', data: b64('%PDF') },
    { name: '../../evil\\..\\x.sh', data: b64('no') },
  ])
  const paths = goal.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2))
  expect(paths).toHaveLength(2)
  for (const p of paths) expect(dirname(dirname(p))).toBe(root)
  expect(readFileSync(paths[0], 'utf8')).toBe('%PDF')
  expect(readdirSync(dirname(paths[1]))).toEqual(['0-spec.pdf', '1-x.sh'])
  expect(saveAttachments(root, [])).toBe('')
  expect(() => saveAttachments(root, [1, 2, 3, 4].map(() => ({ name: 'a', data: '' })))).toThrow('up to 3')
  expect(() => saveAttachments(root, [{ name: 'big', data: Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64') }])).toThrow('over 10 MB')
})
