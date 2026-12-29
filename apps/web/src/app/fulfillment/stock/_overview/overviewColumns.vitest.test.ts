import { describe, expect, it } from 'vitest'
import { DEFAULT_VISIBLE, OVERVIEW_COLUMNS, PRODUCT_MIN, columnsThatFit, productWidth } from './overviewColumns'

describe('Overview columns fill the width', () => {
  it('the columns between the two pinned ones share it, and never go under their own size', () => {
    const middle = OVERVIEW_COLUMNS.filter((c) => !c.pinned)
    expect(middle.length).toBeGreaterThan(8)
    for (const c of middle) expect({ id: c.colId, flex: c.flex, min: c.minWidth }).toEqual({ id: c.colId, flex: c.width, min: c.width })
  })
  it('the name takes the free space first, from its least width up to 440', () => {
    expect(productWidth(1000, 1100)).toBe(PRODUCT_MIN)
    expect(productWidth(1377, 1080)).toBe(293)
    expect(productWidth(1900, 1080)).toBe(440)
  })
  it('never half a column: what does not stand whole beside the row menu waits in "Columns"', () => {
    const beside = 44 + 56
    const middle = (ids: readonly string[]) => OVERVIEW_COLUMNS.filter((c) => !c.pinned && ids.includes(c.colId as string)).reduce((a, c) => a + (c.width as number), 0)
    // 1280, 1366, 1440 and 1920 px windows less the menu and the margins; 962 = 1280 with the side menu open.
    for (const grid of [962, 1182, 1268, 1342, 1822]) expect(PRODUCT_MIN + beside + middle(columnsThatFit(grid, beside)), String(grid)).toBeLessThanOrEqual(grid)
    expect(DEFAULT_VISIBLE.filter((id) => !columnsThatFit(1182, beside).includes(id))).toEqual(['value', 'abc', 'lastMove'])
    expect(columnsThatFit(1822, beside)).toEqual(DEFAULT_VISIBLE)
    // The numbers one comes for always stand: they scroll on a grid that is too small even for them.
    expect(columnsThatFit(400, beside)).toEqual(['product', 'location', 'status', 'onHand', 'reserved', 'available'])
  })
})
