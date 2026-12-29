import { describe, expect, it } from 'vitest'
import { MARKETS_MIN_WIDTH, withoutMarketsFlex } from './marketsWidth'

describe('the Markets column’s width', () => {
  const product = { colId: 'ag-Grid-AutoColumn', width: 360 }
  it('reads an older saved layout without Markets’ flex, and keeps the width it had', () => {
    expect(withoutMarketsFlex({ columnSizing: { columnSizingModel: [product, { colId: 'markets', flex: 1, width: 900 }] } })?.columnSizing?.columnSizingModel)
      .toEqual([product, { colId: 'markets', width: 900 }])
    expect(withoutMarketsFlex({ columnSizing: { columnSizingModel: [{ colId: 'markets', flex: 1 }] } })?.columnSizing?.columnSizingModel)
      .toEqual([{ colId: 'markets', width: MARKETS_MIN_WIDTH.all }])
  })
  it('leaves every other layout as it is', () => {
    const saved = { columnSizing: { columnSizingModel: [product, { colId: 'markets', width: 500 }] } }
    expect(withoutMarketsFlex(saved)).toBe(saved)
    expect(withoutMarketsFlex(undefined)).toBeUndefined()
  })
})
