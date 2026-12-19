import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { COLUMN_WIDTH, gridRoomOf, pinIn, rowNeedOf, type FitColumn } from './pin-fit'
import { PHONE_BELOW } from './model'

/**
 * Next round 2026-12-18 (E5, Owner D4 = A): the price band is pinned beside the ⋯ only when the whole row fits the grid; otherwise the prices
 * scroll at the end and Files / Deliver to stay in sight. The widths are the draft grid's and the order grid's (DraftLinesGrid, OrderLinesGrid,
 * columns.tsx); ☐ 43 and ⋯ 56 are the design system's (gridGeometry.selectColW, actionsColumnWidth of a menu only).
 */
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const FIXED = 43 + 56
const PRODUCT: FitColumn = { pinned: 'left', width: 260 }
const STATUS: FitColumn = { pinned: 'left', width: 172 }
// Material 130 · Colour 108 · Size 124 · Pieces 78 · Note 120 · Files 100 · Deliver to 134 = 794
const MIDDLE: FitColumn[] = [130, 108, 124, 78, 120, 100, 134].map((width) => ({ width }))
// Brand price 108 · Same? 134 · Factory price 112 · Line total 112 = 466
const PRICES: FitColumn[] = [108, 134, 112, 112].map((width) => ({ pinned: 'right' as const, width }))
// The card the grid stands in (R4: about 1314 px at a 1440 window, about 1794 at 1920).
const AT_1440 = 1314
const AT_1920 = 1794

describe('E5 (D4 = A): the price band is pinned only when the row fits', () => {
  it('what a row needs: every column at its own width (a pinned one at it, a middle one at its least) + ☐ and ⋯', () => {
    expect(rowNeedOf([PRODUCT, ...MIDDLE, ...PRICES], FIXED)).toBe(43 + 260 + 794 + 466 + 56)
    expect(rowNeedOf([{}, { width: 90 }], 0)).toBe(COLUMN_WIDTH + 90)
  })

  it('a Sent order for a person who sees prices: at 1440 the prices scroll at the end, at 1920 they stay pinned', () => {
    const need = rowNeedOf([PRODUCT, ...MIDDLE, ...PRICES], FIXED)
    expect(gridRoomOf(AT_1440, need)).toBe('scrolls')
    expect(gridRoomOf(AT_1920, need)).toBe('pinned')
    // The prices leave the right edge; Product stays pinned at the left.
    expect(PRICES.map((column) => pinIn(column.pinned, gridRoomOf(AT_1440, need)))).toEqual([null, null, null, null])
    expect(pinIn(PRODUCT.pinned, gridRoomOf(AT_1440, need))).toBe('left')
    expect(PRICES.map((column) => pinIn(column.pinned, gridRoomOf(AT_1920, need)))).toEqual(['right', 'right', 'right', 'right'])
  })

  it('the same page for a person without prices: no price band, so nothing moves (Product pinned, the middle fits at 1440)', () => {
    const need = rowNeedOf([PRODUCT, ...MIDDLE], FIXED)
    expect(gridRoomOf(AT_1440, need)).toBe('pinned')
    expect(pinIn(PRODUCT.pinned, gridRoomOf(AT_1440, need))).toBe('left')
  })

  it('a confirmed order (Status pinned too) needs more: the prices scroll at 1440 and are pinned again from 1791 px of grid', () => {
    const need = rowNeedOf([STATUS, PRODUCT, ...MIDDLE, ...PRICES], FIXED)
    expect(need).toBe(1791)
    expect(gridRoomOf(AT_1440, need)).toBe('scrolls')
    expect(gridRoomOf(AT_1920, need)).toBe('pinned')
    expect(gridRoomOf(need, need)).toBe('pinned')
    expect(gridRoomOf(need - 1, need)).toBe('scrolls')
    expect(pinIn(STATUS.pinned, 'scrolls')).toBe('left')
  })

  it('a phone draws cards; a grid not measured yet (0) keeps the design’s pins; a column without a pin stays unpinned', () => {
    expect(gridRoomOf(PHONE_BELOW - 1, 10_000)).toBe('phone')
    expect(gridRoomOf(0, 10_000)).toBe('pinned')
    expect(pinIn(undefined, 'pinned')).toBeNull()
    expect(pinIn(undefined, 'scrolls')).toBeNull()
    expect(pinIn('right', 'phone')).toBe('right')
  })

  it('the grid asks the rule with its own room and takes the pin away with null (AG keeps a pin a new definition leaves out)', () => {
    const grid = read('./view/LinesGrid.tsx')
    expect(grid).toContain('const need = rowNeedOf(shown, gridGeometry.selectColW + (hasRowActs ? actionsColumnWidth(undefined) : 0))')
    expect(grid).toContain("const { ref, value: room } = useRoomWidth(roomOf, 'pinned')")
    expect(grid).toContain('const pin = pinIn(column.pinned, room)')
    expect(grid).toContain('pinned: null }')
    // The price columns keep their approved pin in columns.tsx (check-row-actions ALLOW): the grid alone decides when it holds.
    expect(read('./columns.tsx').match(/pinned: 'right', \/\/ approved design/g)).toHaveLength(4)
  })
})
