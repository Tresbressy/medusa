import { describe, expect, it } from 'vitest'
import { extract, record, section } from '../src/decisions'

describe('shared decisions', () => {
  it('reads DECISION: lines in the forms agents write them', () => {
    const summary = [
      'Added the parser.',
      'DECISION: ids are camelCase',
      '- DECISION: store dates as ISO strings',
      '**Decision:** use zod for validation',
      'decision: use zod for validation',
      'This is not a DECISION: line because it starts with prose',
    ].join('\n')
    expect(extract(summary)).toEqual(['ids are camelCase', 'store dates as ISO strings', 'use zod for validation'])
  })
  it('keeps at most five per summary, one line of at most 200 characters each', () => {
    const many = Array.from({ length: 8 }, (_, i) => 'DECISION: rule ' + i).join('\n')
    expect(extract(many)).toHaveLength(5)
    const long = extract('DECISION: ' + 'x'.repeat(400))[0]
    expect(long.length).toBe(200)
    expect(long.endsWith('…')).toBe(true)
  })
  it('records each decision once, with who made it', () => {
    let list = record(undefined, 'DECISION: ids are camelCase', 'Codex', 't1', 1)
    list = record(list, 'DECISION: IDs are camelCase\nDECISION: one file per route', 'Claude Code', 't2', 2)
    expect(list).toEqual([
      { text: 'ids are camelCase', by: 'Codex', task: 't1', at: 1 },
      { text: 'one file per route', by: 'Claude Code', task: 't2', at: 2 },
    ])
  })
  it('tells every worker how to share a decision, and lists the ones already made', () => {
    expect(section(undefined)).toMatch(/starts with DECISION:/)
    expect(section(undefined)).not.toMatch(/already made/)
    const text = section([{ text: 'ids are camelCase', by: 'Codex', task: 't1', at: 1 }])
    expect(text).toMatch(/already made, accepted by the lead/)
    expect(text).toMatch(/- ids are camelCase \(Codex\)/)
  })
})
