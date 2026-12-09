import { describe, it, expect } from 'vitest'
import { stockBuckets, summarizeProductStock } from './stock-summary.js'

describe('summarizeProductStock', () => {
  it('W1-9: FBM = own WAREHOUSE only; channel mirrors are in neither (was FBM 10 = 5 + 3 + 2)', () => {
    expect(summarizeProductStock([
      { locationType: 'AMAZON_FBA', quantity: 12 },
      { locationType: 'WAREHOUSE', quantity: 5 },
      { locationType: 'CHANNEL_RESERVED', quantity: 3 },
      { locationType: 'SHOPIFY_LOCATION', quantity: 2 },
    ])).toEqual({ fbaStock: 12, fbmStock: 5, totalStock: 17 })
  })

  it('returns zeros for no levels', () => {
    expect(summarizeProductStock([])).toEqual({ fbaStock: 0, fbmStock: 0, totalStock: 0 })
  })

  it('handles FBA-only', () => {
    expect(summarizeProductStock([{ locationType: 'AMAZON_FBA', quantity: 7 }]))
      .toEqual({ fbaStock: 7, fbmStock: 0, totalStock: 7 })
  })
})

describe('stockBuckets — the numbers contract (plan §2)', () => {
  it('own = WAREHOUSE only; FBA and the channel mirrors come back apart, never summed in', () => {
    expect(stockBuckets([
      { locationType: 'WAREHOUSE', quantity: 50, reserved: 5, available: 45 },
      { locationType: 'WAREHOUSE', quantity: 3, reserved: 0, available: 3 },
      { locationType: 'AMAZON_FBA', quantity: 30, reserved: 2, available: 28 },
      { locationType: 'SHOPIFY_LOCATION', quantity: 7, reserved: 0, available: 7 },
      { locationType: 'CHANNEL_RESERVED', quantity: 1, reserved: 0, available: 1 },
    ])).toEqual({
      own: { onHand: 53, reserved: 5, available: 48 },
      fba: { onHand: 30, reserved: 2, available: 28 },
      mirror: { onHand: 8 },
    })
  })

  it('FBA-only: own shelves are empty (Owner D1)', () => {
    expect(stockBuckets([{ locationType: 'AMAZON_FBA', quantity: 7, reserved: 0, available: 7 }]).own)
      .toEqual({ onHand: 0, reserved: 0, available: 0 })
  })
})
