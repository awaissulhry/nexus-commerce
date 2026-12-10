/**
 * fulfilmentTag — the Tag an order line shows (FBA · MCF · FBM · Shopify · Own warehouse), beside the fail-closed
 * isAmazonFulfilledOrder it agrees with.
 */
import { describe, expect, it } from 'vitest'
import { fulfilmentTag, isAmazonFulfilledOrder } from './amazon-fulfilled-order.js'

describe('fulfilmentTag', () => {
  it('Amazon orders: FBA / AFN / AMAZON_* are FBA; FBM / MFN are FBM; no merchant evidence is FBA (fail closed)', () => {
    expect(fulfilmentTag({ channel: 'AMAZON', fulfillmentMethod: 'FBA' })).toBe('FBA')
    expect(fulfilmentTag({ channel: 'AMAZON', fulfillmentMethod: ' afn ' })).toBe('FBA')
    expect(fulfilmentTag({ channel: 'AMAZON', fulfillmentMethod: 'AMAZON_EU' })).toBe('FBA')
    expect(fulfilmentTag({ channel: 'AMAZON', fulfillmentMethod: 'FBM' })).toBe('FBM')
    expect(fulfilmentTag({ channel: 'AMAZON', fulfillmentMethod: 'MFN' })).toBe('FBM')
    expect(fulfilmentTag({ channel: 'AMAZON', fulfillmentMethod: null })).toBe('FBA')
  })

  it('MCF: method MCF, or an MCF request still alive, on any channel', () => {
    expect(fulfilmentTag({ channel: 'EBAY', fulfillmentMethod: 'MCF' })).toBe('MCF')
    expect(fulfilmentTag({ channel: 'EBAY', fulfillmentMethod: null }, true)).toBe('MCF')
    expect(fulfilmentTag({ channel: 'SHOPIFY', fulfillmentMethod: null }, true)).toBe('MCF')
  })

  it('orders the business ships: Shopify for the Shopify channel, Own warehouse for every other', () => {
    expect(fulfilmentTag({ channel: 'SHOPIFY', fulfillmentMethod: null })).toBe('Shopify')
    expect(fulfilmentTag({ channel: 'EBAY', fulfillmentMethod: null })).toBe('Own warehouse')
    expect(fulfilmentTag({ channel: 'ETSY', fulfillmentMethod: 'FBM' })).toBe('Own warehouse')
    expect(fulfilmentTag({ channel: 'MANUAL', fulfillmentMethod: undefined })).toBe('Own warehouse')
  })

  it('agrees with isAmazonFulfilledOrder: FBA and MCF exactly when Amazon ships the order', () => {
    const cases: Array<[string, string | null, number]> = [
      ['AMAZON', 'FBA', 0], ['AMAZON', 'FBM', 0], ['AMAZON', null, 0], ['EBAY', null, 1], ['EBAY', null, 0], ['SHOPIFY', null, 0],
    ]
    for (const [channel, fulfillmentMethod, mcf] of cases) {
      const tag = fulfilmentTag({ channel, fulfillmentMethod }, mcf > 0)
      expect(tag === 'FBA' || tag === 'MCF').toBe(isAmazonFulfilledOrder({ channel, fulfillmentMethod }, mcf))
    }
  })
})
