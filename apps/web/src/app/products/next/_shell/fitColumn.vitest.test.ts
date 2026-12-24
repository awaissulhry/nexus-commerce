import { afterEach, describe, expect, it, vi } from 'vitest'
import { fittedWidth, wholeHeaders, wholeHeaderWidth } from './fitColumn'

describe('the column that takes what is left', () => {
  const at = { others: 1000, min: 280, mine: false }
  it('fills a wider screen and gives way on a narrower one, down to its least width', () => {
    expect(fittedWidth({ ...at, room: 1840, now: 320 })).toBe(840)
    expect(fittedWidth({ ...at, room: 1358, now: 840 })).toBe(358)
    expect(fittedWidth({ ...at, room: 1100, now: 358 })).toBe(280)
  })
  it('a width the person dragged grows into empty room, and is never taken back', () => {
    expect(fittedWidth({ ...at, room: 1840, now: 320, mine: true })).toBe(840)
    expect(fittedWidth({ ...at, room: 1358, now: 600, mine: true })).toBeNull()
  })
  it('nothing moves when it fits already, or before the grid is measured', () => {
    expect(fittedWidth({ ...at, room: 1358.4, now: 358 })).toBeNull()
    expect(fittedWidth({ ...at, room: 0, now: 358 })).toBeNull()
  })
})

describe('a header with a sign beside its word', () => {
  it('grows by what the signs took from its word, and stays when the word is whole', () => {
    // "Price" with the arrow beside it had 13 of the 30 pixels it needs: it read "P.".
    expect(wholeHeaderWidth({ width: 88, needs: 30, has: 13 })).toBe(106)
    expect(wholeHeaderWidth({ width: 112, needs: 40, has: 40 })).toBeNull()
  })
  it('a part of a pixel too little already cuts the last letters: "Status" had 36 of its 36.3 and read "Stat…"', () => {
    expect(wholeHeaderWidth({ width: 112, needs: 36.3, has: 36 })).toBe(114)
  })

  afterEach(() => { vi.unstubAllGlobals() })
  /** Every column is 88 wide and has 12 of the 29 pixels its word needs. */
  const widened = (signs: Record<string, { sorted?: boolean; filtered?: boolean }>): string[] => {
    vi.stubGlobal('CSS', { escape: (text: string) => text })
    const columns = Object.entries(signs).map(([id, sign]) => ({ getColId: () => id, getSort: () => (sign.sorted ? 'asc' : null), isFilterActive: () => !!sign.filtered, getActualWidth: () => 88 }))
    const setColumnWidths = vi.fn()
    wholeHeaders({ isDestroyed: () => false, getAllDisplayedColumns: () => columns, setColumnWidths } as never, { querySelector: () => ({}) } as never, () => ({ needs: 29, has: 12 }))
    return (setColumnWidths.mock.calls[0]?.[0] ?? []).map((one: { key: { getColId: () => string }; newWidth: number }) => `${one.key.getColId()} ${one.newWidth}`)
  }
  it('one rule: sorted, filtered, or both', () => {
    expect(widened({ price: { sorted: true } })).toEqual(['price 106'])
    expect(widened({ price: { filtered: true } })).toEqual(['price 106'])
    expect(widened({ price: { sorted: true, filtered: true }, status: { filtered: true }, tags: {} })).toEqual(['price 106', 'status 106'])
  })
  it('a header without a sign keeps the width the person gave it', () => {
    expect(widened({ price: {}, tags: {} })).toEqual([])
  })
})
