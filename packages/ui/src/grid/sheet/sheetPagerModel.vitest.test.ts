import { describe, expect, it } from 'vitest'
import { DEFAULT_FAMILY_PAGE_SIZE, FAMILY_PAGE_SIZES, familyRangeLabel } from './sheetPagerModel'

describe('the family pager', () => {
  it('offers 10 · 25 · 50 · 100 families per page, 25 by default (D8)', () => {
    expect(FAMILY_PAGE_SIZES).toEqual([10, 25, 50, 100])
    expect(DEFAULT_FAMILY_PAGE_SIZE).toBe(25)
  })
  it('names the families this page asks for, of all that match', () => {
    expect(familyRangeLabel(1, 25, 340)).toBe('1–25 of 340 products')
    expect(familyRangeLabel(14, 25, 340)).toBe('326–340 of 340 products')
    expect(familyRangeLabel(2, 25, 26)).toBe('26 of 26 products')
    expect(familyRangeLabel(1, 100, 2104)).toBe('1–100 of 2,104 products')
    expect(familyRangeLabel(1, 25, 1)).toBe('1 of 1 product')
  })
  it('says 0 products when nothing matches — never a range of nothing', () => {
    expect(familyRangeLabel(1, 25, 0)).toBe('0 products')
  })
  it('a page past the end still names the last families, not numbers beyond them', () => {
    expect(familyRangeLabel(20, 25, 340)).toBe('340 of 340 products')
  })
})
