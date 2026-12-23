import { describe, expect, it } from 'vitest'
import { extract, record, section, settled } from '../src/decisions'
import { REPORT } from '../src/prompts'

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
  it('lists the decisions that bind every agent, and says nothing when there are none', () => {
    expect(section(undefined)).toBe('')
    expect(REPORT).toMatch(/line starting with DECISION:/)
    const text = section([{ text: 'ids are camelCase', by: 'Codex', task: 't1', at: 1 }])
    expect(text).toMatch(/^Agreed for every agent on this goal/)
    expect(text).toMatch(/- ids are camelCase \(Codex\)/)
  })
  it("takes what the lead settled in the plan, and nothing that isn't a short line", () => {
    expect(settled(undefined, 'Lead')).toEqual([])
    expect(settled({ a: 1 }, 'Lead')).toEqual([])
    expect(settled(['round2(x) in money.js,\n owned by t1', 'round2(x) in money.js, owned by t1', 7, ' '], 'Lead', 1)).toEqual([
      { text: 'round2(x) in money.js, owned by t1', by: 'Lead', task: 'plan', at: 1 },
    ])
    expect(settled(Array.from({ length: 20 }, (_, i) => 'x'.repeat(300) + i), 'Lead')).toHaveLength(8)
  })
})
