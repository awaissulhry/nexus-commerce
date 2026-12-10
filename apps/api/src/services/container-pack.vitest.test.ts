import { describe, expect, it } from 'vitest'
import {
  optimizeContainerFill,
  TOP_UP_MAX_COVER_DAYS,
  type PackItem,
  type ShippingProfile,
} from './container-pack.service.js'

const fcl40: ShippingProfile = {
  mode: 'SEA_FCL_40',
  costPerCbmCents: null,
  costPerKgCents: null,
  fixedCostCents: 600000,
  currencyCode: 'EUR',
  containerCapacityCbm: 76,
  containerMaxWeightKg: 28800,
}

function item(over: Partial<PackItem>): PackItem {
  return {
    productId: 'P',
    sku: 'SKU',
    unitsQty: 100,
    cbmPerUnit: 0.1,
    kgPerUnit: 1,
    unitCostCents: 1000,
    urgency: 'HIGH',
    casePack: 10,
    dailyDemand: 1,
    ...over,
  }
}

describe('container top-up demand cap', () => {
  it('uses a 90-day cap by default', () => {
    expect(TOP_UP_MAX_COVER_DAYS).toBe(90)
  })

  it('caps a small, slow item at 90 days of demand minus ordered, in whole case packs', () => {
    // Big bulky line fills ~50 %; the key ring is tiny and sells 0.5/day.
    const items = [
      item({ productId: 'BULK', sku: 'BULK', unitsQty: 380, cbmPerUnit: 0.1, urgency: 'CRITICAL', casePack: 10, dailyDemand: 4.4 }),
      item({ productId: 'KEY', sku: 'KEY', unitsQty: 0, cbmPerUnit: 0.0004, urgency: 'HIGH', casePack: 50, dailyDemand: 3.3 }),
    ]
    const r = optimizeContainerFill({ items, profile: fcl40 })
    const bulk = r.topUpSuggestions.find((s) => s.sku === 'BULK')
    const key = r.topUpSuggestions.find((s) => s.sku === 'KEY')
    // BULK: floor(4.4 × 90) = 396 − 380 = 16 → 1 case of 10
    expect(bulk?.addUnits).toBe(10)
    // KEY: floor(3.3 × 90) = 297 − 0 → 5 cases of 50 (not the ~94,000 that fit)
    expect(key?.addUnits).toBe(250)
  })

  it('gives no top-up to a line without demand', () => {
    const r = optimizeContainerFill({
      items: [item({ unitsQty: 380, dailyDemand: null })],
      profile: fcl40,
    })
    expect(r.topUpSuggestions).toEqual([])
  })

  it('gives no top-up when the order already covers 90 days', () => {
    const r = optimizeContainerFill({
      items: [item({ unitsQty: 380, dailyDemand: 4 })], // 4 × 90 = 360 ≤ 380
      profile: fcl40,
    })
    expect(r.topUpSuggestions).toEqual([])
  })

  it('leaves the space a capped line does not use to the next eligible line', () => {
    const items = [
      item({ productId: 'A', sku: 'A', unitsQty: 200, cbmPerUnit: 0.1, urgency: 'CRITICAL', casePack: 10, dailyDemand: 3 }),
      item({ productId: 'B', sku: 'B', unitsQty: 180, cbmPerUnit: 0.1, urgency: 'MEDIUM', casePack: 10, dailyDemand: 5 }),
    ]
    const r = optimizeContainerFill({ items, profile: fcl40 })
    // A: 270 − 200 = 70 → 70; B: 450 − 180 = 270 → 270 (space: 38 cbm free, uses 34)
    expect(r.topUpSuggestions.map((s) => [s.sku, s.addUnits])).toEqual([
      ['A', 70],
      ['B', 270],
    ])
  })

  it('still skips LOW-urgency lines', () => {
    const r = optimizeContainerFill({
      items: [item({ unitsQty: 380, urgency: 'LOW', dailyDemand: 100 })],
      profile: fcl40,
    })
    expect(r.topUpSuggestions).toEqual([])
  })
})
