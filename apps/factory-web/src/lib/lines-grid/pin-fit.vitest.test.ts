import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { COLUMN_WIDTH, FRAME_ROOM, MIDDLE_GIVES, gridRoomOf, leastOf, minWidthIn, pinIn, rowNeedOf, type FitColumn, type GridRoom } from './pin-fit'
import { PHONE_BELOW } from './model'

/**
 * Next round 2026-12-18 (E5, Owner D4 = A): the price band is pinned beside the ⋯ only when the whole row fits the grid; otherwise the prices
 * scroll at the end and Files / Deliver to stay in sight. The widths are the draft grid's and the order grid's (DraftLinesGrid, OrderLinesGrid,
 * columns.tsx); ☐ 43 and ⋯ 56 are the design system's (gridGeometry.selectColW, actionsColumnWidth of a menu only).
 * Next round look fault (row 12): at 1920 the confirmed order SEED-SO-0107 (Status, Product, the Person column, the four prices) was 49 px too
 * wide for the Owner and 25 px for the brand, so the prices scrolled and the last one showed half cut. A middle column may give a tenth of its
 * width while the prices are pinned; the grid's box keeps room for its frame and a vertical scroll bar.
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
  it('what a row needs: a pinned column at its own width, a middle one at its least (a tenth less), ☐ and ⋯, and the frame', () => {
    expect(MIDDLE_GIVES).toBe(0.1)
    expect([130, 108, 124, 78, 120, 100, 134].map(leastOf)).toEqual([117, 98, 112, 71, 108, 90, 121])
    expect(rowNeedOf([PRODUCT, ...MIDDLE, ...PRICES], FIXED)).toBe(43 + 260 + 717 + 466 + 56 + FRAME_ROOM)
    expect(rowNeedOf([{}, { width: 90 }], 0)).toBe(FRAME_ROOM + leastOf(COLUMN_WIDTH) + leastOf(90))
    expect(rowNeedOf([{ pinned: 'left' }, { pinned: 'right', width: 90 }], 0)).toBe(FRAME_ROOM + COLUMN_WIDTH + 90)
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

  it('a confirmed order (Status pinned too) needs more: the prices scroll at 1440 and are pinned from 1731 px of grid', () => {
    const need = rowNeedOf([STATUS, PRODUCT, ...MIDDLE, ...PRICES], FIXED)
    expect(need).toBe(1731)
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

  it('a column that is not pinned: at its least while the prices are pinned, at its own width while the row scrolls', () => {
    expect(minWidthIn(134, 'pinned')).toBe(121)
    expect(minWidthIn(134, 'scrolls')).toBe(134)
    expect(minWidthIn(112, 'scrolls')).toBe(112) // a price column that let go of its pin scrolls at its own width
  })

  it('the grid asks the rule with its own room and takes the pin away with null (AG keeps a pin a new definition leaves out)', () => {
    const grid = read('./view/LinesGrid.tsx')
    expect(grid).toContain('const need = rowNeedOf(shown, gridGeometry.selectColW + (hasRowActs ? actionsColumnWidth(undefined) : 0))')
    expect(grid).toContain("const { ref, value: room } = useRoomWidth(roomOf, 'pinned')")
    expect(grid).toContain('const pin = pinIn(column.pinned, room)')
    expect(grid).toContain('pinned: null }')
    // Look fault row 12: a column that is not pinned is drawn no narrower than the rule counted it (its least only while the prices are pinned).
    expect(grid).toContain('{ flex: column.width ?? 140, minWidth: minWidthIn(column.width ?? 140, room), pinned: null }')
    // The room is measured on the grid's own box (`.fw-lg`), never the window.
    expect(grid).toContain('<div className="fw-lg" ref={ref}')
    // The price columns keep their approved pin in columns.tsx (check-row-actions ALLOW): the grid alone decides when it holds.
    expect(read('./columns.tsx').match(/pinned: 'right', \/\/ approved design/g)).toHaveLength(4)
  })
})

/**
 * Next round look fault (row 12): the four grids the look measured (the `.fw-lg` box at a 1280, 1440 and 1920 window), with their real
 * columns. At 1920 the prices are pinned on every one; at 1280 and 1440 they scroll for whoever sees prices; and never a column cut by the
 * fit: pinned → the middle fits the room between the pins at its least; scrolls → the row is wider than the room by a real scroll (at least
 * the tenth the middle could not give), never a sliver of the last column.
 */
describe('look fault row 12: the grids at 1280, 1440 and 1920 — pinned at 1920, never a half-cut column', () => {
  const left = (width: number): FitColumn => ({ pinned: 'left', width })
  // OrderLinesGrid: Status (office 172, portal 148), Product 250; the Person column is shown on an order by person (SEED-SO-0107).
  const ORDER_MIDDLE: FitColumn[] = [130, 108, 124, 78, 120, 130, 100, 134].map((width) => ({ width }))
  // DraftLinesGrid: Product 260; Person hidden at first.
  const DRAFT_MIDDLE = MIDDLE
  const cases: { name: string; columns: FitColumn[]; at: Record<1280 | 1440 | 1920, number>; prices: boolean }[] = [
    { name: 'office, confirmed SEED-SO-0107, Owner', columns: [left(172), left(250), ...ORDER_MIDDLE, ...PRICES], at: { 1280: 1214, 1440: 1374, 1920: 1854 }, prices: true },
    { name: 'portal, confirmed SEED-SO-0107, brand', columns: [left(148), left(250), ...ORDER_MIDDLE, ...PRICES], at: { 1280: 1214, 1440: 1374, 1920: 1854 }, prices: true },
    { name: 'office, Sent request, Owner', columns: [left(260), ...DRAFT_MIDDLE, ...PRICES], at: { 1280: 1154, 1440: 1314, 1920: 1794 }, prices: true },
    { name: 'portal, Sent request, brand', columns: [left(260), ...DRAFT_MIDDLE, ...PRICES], at: { 1280: 1184, 1440: 1344, 1920: 1824 }, prices: true },
    { name: 'office, confirmed SEED-SO-0107, Sales (no prices)', columns: [left(172), left(250), ...ORDER_MIDDLE], at: { 1280: 1214, 1440: 1374, 1920: 1854 }, prices: false },
  ]
  const widthOf = (column: FitColumn): number => column.width ?? COLUMN_WIDTH
  /** How a grid lays its row out in a room: the pins at their widths, the rest (middle, and the prices once unpinned) at minWidthIn. */
  const layoutOf = (columns: readonly FitColumn[], box: number, room: GridRoom) => {
    const pinned = columns.filter((column) => pinIn(column.pinned, room) !== null).reduce((sum, column) => sum + widthOf(column), 0)
    const rest = columns.filter((column) => pinIn(column.pinned, room) === null).reduce((sum, column) => sum + minWidthIn(widthOf(column), room), 0)
    // The room between the pins, with the frame's edges and a vertical scroll bar taken off (the worst case).
    const between = box - FIXED - FRAME_ROOM - pinned
    // How far the row at its own widths passes the box (the frame and a scroll bar left out: the least it scrolls).
    const overflow = FIXED + columns.reduce((sum, column) => sum + widthOf(column), 0) - box
    return { rest, between, overflow }
  }

  for (const { name, columns, at, prices } of cases) {
    it(name, () => {
      const need = rowNeedOf(columns, FIXED)
      const rooms = { 1280: gridRoomOf(at[1280], need), 1440: gridRoomOf(at[1440], need), 1920: gridRoomOf(at[1920], need) }
      expect(rooms[1920]).toBe('pinned')
      if (prices) expect([rooms[1280], rooms[1440]]).toEqual(['scrolls', 'scrolls'])
      for (const window of [1280, 1440, 1920] as const) {
        const room = rooms[window]
        const { rest, between, overflow } = layoutOf(columns, at[window], room)
        if (room === 'pinned') {
          // Pinned: what lies between the pins fits there at its least, even beside a vertical scroll bar — no column is cut.
          expect(rest, `${window}`).toBeLessThanOrEqual(between)
        } else {
          // Scrolls: a real scroll — more than the tenth the middle could have given, less the frame's room; never a sliver of one column.
          const gives = columns.filter((column) => !column.pinned).reduce((sum, column) => sum + widthOf(column) - leastOf(widthOf(column)), 0)
          expect(overflow, `${window}`).toBeGreaterThan(gives - FRAME_ROOM)
          expect(overflow, `${window}`).toBeGreaterThan(55)
        }
      }
      // The prices are pinned at 1920 whole; nothing of them scrolls there.
      if (prices) expect(columns.filter((column) => column.pinned === 'right').map((column) => pinIn(column.pinned, rooms[1920]))).toEqual(['right', 'right', 'right', 'right'])
    })
  }

  it('the Owner’s SEED-SO-0107 at 1920: 1911 px at full widths did not fit 1854 (the look’s 49 px); with a tenth given it needs 1838', () => {
    const columns = [left(172), left(250), ...ORDER_MIDDLE, ...PRICES]
    const full = FIXED + columns.reduce((sum, column) => sum + widthOf(column), 0)
    expect(full).toBe(1911)
    expect(rowNeedOf(columns, FIXED)).toBe(1838)
    expect(gridRoomOf(1854, rowNeedOf(columns, FIXED))).toBe('pinned')
  })
})
