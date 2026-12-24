import { describe, expect, it } from 'vitest'
import { parseWriteProjections, writesCell, type WriteProjection } from './writeProjection'

const p = (o: Partial<WriteProjection> = {}): WriteProjection => ({
  perDay: 24, perWeek: 168, byKind: { restore: 70, suppress: 70, placement: 28, base: 0 }, keptServing: 0, campaigns: 3, ...o,
})

describe('about how many changes a day a plan sends', () => {
  it('reads the endpoint and leaves out what it cannot read', () => {
    expect(parseWriteProjections({ items: { g1: p(), bad: { perWeek: 3 }, nul: null } })).toEqual({ g1: p() })
    expect(parseWriteProjections({ items: { g1: { perDay: 2 } } }).g1).toEqual({ perDay: 2, perWeek: 0, keptServing: 0, campaigns: 0, byKind: { restore: 0, suppress: 0, placement: 0, base: 0 } })
    expect(parseWriteProjections(null)).toEqual({})
  })

  it('says "about" and the number, or that a flat plan sends nothing once set', () => {
    expect([writesCell(p()), writesCell(p({ perDay: 1200, perWeek: 8400 })), writesCell(p({ perDay: 0, perWeek: 3 })), writesCell(p({ perDay: 0, perWeek: 0 }))]).toEqual(['about 24', 'about 1,200', 'under 1', 'none'])
  })
})
