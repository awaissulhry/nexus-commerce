/** ISR v2 ST-1 — Stock addresses: the Overview state, its old keys, and the product window spec. */
import { describe, expect, it } from 'vitest'
import { parseWindowParam, windowHref } from '../../_area/window/windowParam'
import {
  DEFAULT_OVERVIEW_PARAMS, PRODUCT_WINDOW, clearedOverview, hasLegacyOverviewKeys, hasOverviewState, overviewFiltersOn,
  parseOverviewParams, parseProductTab, serializeOverviewParams,
} from './stockParams'

describe('Overview address', () => {
  it('a plain visit is the default state and writes nothing', () => {
    expect(parseOverviewParams('')).toEqual(DEFAULT_OVERVIEW_PARAMS)
    expect(serializeOverviewParams(DEFAULT_OVERVIEW_PARAMS)).toBe('')
  })

  it('round-trips every filter', () => {
    const state = { ...DEFAULT_OVERVIEW_PARAMS, q: 'GALE', layout: 'matrix' as const, view: 'v1', location: ['IT-MAIN', 'IT-RICCIONE'],
      status: ['CRITICAL' as const, 'LOW' as const], abc: ['A' as const], fulfilment: ['FBM' as const], page: 3, pageSize: 50 }
    expect(parseOverviewParams(serializeOverviewParams(state))).toEqual(state)
  })

  it('reads the old keys and never writes them', () => {
    const old = parseOverviewParams('search=jacket&view=cards&abcClass=A,B&fulfillmentMethod=FBA&outOfStock=true')
    expect(old).toMatchObject({ q: 'jacket', layout: 'cards', view: '', abc: ['A', 'B'], fulfilment: ['FBA'], status: ['OUT_OF_STOCK'] })
    expect(serializeOverviewParams(old, 'search=jacket&outOfStock=true&product=SKU-1')).toBe('product=SKU-1&q=jacket&layout=cards&status=OUT_OF_STOCK&abc=A%2CB&fulfilment=FBA')
    expect(hasLegacyOverviewKeys('search=x')).toBe(true)
    expect(hasLegacyOverviewKeys('view=matrix')).toBe(true)
    expect(hasLegacyOverviewKeys('view=my-view&q=x')).toBe(false)
  })

  it('drops unknown values and bad numbers', () => {
    expect(parseOverviewParams('status=low,nope,out-of-stock,LOW&abc=z&page=-2&pageSize=7&layout=grid')).toMatchObject({
      status: ['LOW', 'OUT_OF_STOCK'], abc: [], page: 1, pageSize: 200, layout: 'table',
    })
  })
})

describe('Product window', () => {
  it('?product=<sku>&tab= opens it; other keys stay', () => {
    expect(parseWindowParam(PRODUCT_WINDOW, 'q=x&product=GALE-M&tab=channels')).toMatchObject({ id: 'GALE-M', tab: 'channels' })
    expect(windowHref(PRODUCT_WINDOW, '/fulfillment/stock?q=x', 'GALE M/BLK', undefined, 'lots')).toBe('/fulfillment/stock?q=x&product=GALE+M%2FBLK&tab=lots')
  })

  it('an unknown tab falls back to Stock', () => {
    expect(parseProductTab('cost')).toBe('cost')
    expect(parseProductTab('reserved')).toBe('reserved')
    expect(parseProductTab('Sizes')).toBe('sizes')
    expect(parseProductTab('nope')).toBe('stock')
    expect(parseProductTab(null)).toBe('stock')
  })
})

describe('Overview sort, filter count and the default view rule (ST-2)', () => {
  it('sort round-trips; the server order is the default and is not written', () => {
    expect(parseOverviewParams('sort=value').sort).toBe('value')
    expect(parseOverviewParams('sort=nope').sort).toBe('product')
    expect(serializeOverviewParams({ ...DEFAULT_OVERVIEW_PARAMS, sort: 'last-move' })).toBe('sort=last-move')
    expect(serializeOverviewParams({ ...DEFAULT_OVERVIEW_PARAMS, sort: 'product' })).toBe('')
  })

  it('ABC and fulfilment count as filters and Clear takes them off', () => {
    const state = { ...DEFAULT_OVERVIEW_PARAMS, q: 'x', abc: ['A' as const], fulfilment: ['FBA' as const], layout: 'matrix' as const, sort: 'value' as const, page: 4 }
    expect(overviewFiltersOn(state)).toBe(3)
    expect(overviewFiltersOn(DEFAULT_OVERVIEW_PARAMS)).toBe(0)
    expect(clearedOverview(state)).toEqual({ ...DEFAULT_OVERVIEW_PARAMS, layout: 'matrix', sort: 'value' })
  })

  it('a default view applies only to a bare address (the window key alone is still bare)', () => {
    expect(hasOverviewState('')).toBe(false)
    expect(hasOverviewState('product=SKU-1&tab=lots')).toBe(false)
    expect(hasOverviewState('abc=A')).toBe(true)
    expect(hasOverviewState('search=old')).toBe(true)
  })
})
