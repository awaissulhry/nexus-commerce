import { describe, expect, it } from 'vitest'
import { keptCount, keptPieces } from './sizes-to-follow'

// owr-s2-ov2b (design/finish-audit-2026-12-03 BLOCKS A11, A13 "Sizes to follow"): the amendment carries a line's count. Made-up figures.
describe('the amendment of a line whose sizes follow', () => {
  const line = { kind: 'SIZE_GRID' as const, quantity: 10, sizes: [{ size: '50', quantity: 2, unitPrice: null }] }
  const sized = { ...line, quantity: 2 }

  it('keeps the count: sizes up to it fill it, more raise it; a line whose sizes are its pieces changes as before', () => {
    expect([keptPieces(line, line.sizes), keptCount(line, line.sizes)]).toEqual([10, { pieces: 10 }])
    expect([keptPieces(line, [{ quantity: 4 }, { quantity: 3 }]), keptCount(line, [{ quantity: 4 }, { quantity: 3 }])]).toEqual([10, { pieces: 10 }])
    expect([keptPieces(line, [{ quantity: 6 }, { quantity: 6 }]), keptCount(line, [{ quantity: 6 }, { quantity: 6 }])]).toEqual([12, {}])
    expect([keptPieces(sized, [{ quantity: 1 }]), keptCount(sized, [{ quantity: 1 }])]).toEqual([1, {}])
  })

  it('a split names what the line keeps: its sizes left and every piece still to follow (none of its sizes: the count alone)', () => {
    expect(keptCount(line, [{ quantity: 1 }], 8)).toEqual({ pieces: 8 })
    expect(keptCount(line, [], 7)).toEqual({ pieces: 7 })
  })
})
