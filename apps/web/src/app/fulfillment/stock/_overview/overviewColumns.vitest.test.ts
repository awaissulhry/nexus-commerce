import { describe, expect, it } from 'vitest'
import { OVERVIEW_COLUMNS, PRODUCT_MIN, productWidth } from './overviewColumns'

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
})
