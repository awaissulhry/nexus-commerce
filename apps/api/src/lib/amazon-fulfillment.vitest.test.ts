/**
 * SAFE-1 (Bulk Operations, 2026-12-08) — `isFbaCoordinate` fails closed on the product's `fulfillmentChannel` too.
 *
 * 🔴 WHAT THIS GUARDS. The verdict read the product's `fulfillmentMethod` and not its `fulfillmentChannel`. With FBA
 * stock 0, no active FBA offer and a stale FBM marker on the listing (the case `outbound-sync.service.ts` calls real),
 * a cleared `fulfillmentMethod` turned an FBA product into one that is sent a merchant quantity — and a merchant
 * quantity turns the offer into FBM. Pure function, no database.
 */
import { describe, expect, it } from 'vitest'
import { BULK_FULFILMENT_REFUSAL, isFbaCoordinate } from './amazon-fulfillment.js'

const staleFbmListing = { fulfillmentMethod: 'FBM', platformAttributes: {} }
const noEvidence = { fbaStockQty: 0, hasActiveFbaOffer: false }

describe('isFbaCoordinate', () => {
  it('🔴 a product whose fulfilment channel is FBA is FBA, even with its method cleared and a stale FBM listing', () => {
    expect(isFbaCoordinate(staleFbmListing, { fulfillmentMethod: null, fulfillmentChannel: 'FBA' }, noEvidence)).toBe(true)
    expect(isFbaCoordinate(staleFbmListing, { fulfillmentMethod: 'FBM', fulfillmentChannel: 'fba' }, noEvidence)).toBe(true)
  })

  it('the product read from the listing counts the same way', () => {
    expect(isFbaCoordinate({ ...staleFbmListing, product: { fulfillmentMethod: null, fulfillmentChannel: 'FBA' } })).toBe(true)
  })

  it('control: FBM everywhere and no FBA evidence stays FBM', () => {
    expect(isFbaCoordinate(staleFbmListing, { fulfillmentMethod: 'FBM', fulfillmentChannel: 'FBM' }, noEvidence)).toBe(false)
    expect(isFbaCoordinate(staleFbmListing, { fulfillmentMethod: null, fulfillmentChannel: null }, noEvidence)).toBe(false)
  })

  it('the four older signals still count', () => {
    expect(isFbaCoordinate({ fulfillmentMethod: 'FBA' }, null)).toBe(true)
    expect(isFbaCoordinate(staleFbmListing, { fulfillmentMethod: 'FBA' })).toBe(true)
    expect(isFbaCoordinate(staleFbmListing, null, { fbaStockQty: 3 })).toBe(true)
    expect(isFbaCoordinate(staleFbmListing, null, { hasActiveFbaOffer: true })).toBe(true)
  })

  it('the refusal sentence names the Matrix action', () => {
    expect(BULK_FULFILMENT_REFUSAL).toContain('Set fulfilment…')
  })
})
