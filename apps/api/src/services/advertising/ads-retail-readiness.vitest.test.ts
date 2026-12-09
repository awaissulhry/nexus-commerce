/**
 * Replenishment plan R1 (PR A3): the ads guard counts a product's units the same way as Replenishment.
 * A Shopify-location row (the echo of what Nexus pushed) and a channel-reserved row add no units.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({
  default: {
    product: {
      findMany: vi.fn(async () => [
        {
          id: 'p1', sku: 'SKU-1', name: 'Jacket', totalStock: 10,
          stockLevels: [
            { available: 10, location: { type: 'WAREHOUSE' } },
            { available: 4, location: { type: 'AMAZON_FBA' } },
            { available: 10, location: { type: 'SHOPIFY_LOCATION' } },
            { available: 2, location: { type: 'CHANNEL_RESERVED' } },
          ],
          channelListings: [],
          buyBoxHistory: [],
        },
      ]),
    },
  },
}))

vi.mock('../stock-pool/sync-ledgers.js', () => ({
  loadSyncLedgers: vi.fn(async () => new Map([['p1', { available: 10, source: { kind: 'own' } }]])),
}))

import { productReadinessReader } from './ads-retail-readiness.service.js'

describe('productReadinessReader — units', () => {
  it('a Shopify mirror row does not add units: warehouse ledger + Amazon FBA only', async () => {
    const read = await productReadinessReader(['p1'])
    const r = read('p1', null)
    expect(r.warehouseQty).toBe(10)
    expect(r.amazonFbaQty).toBe(4)
    expect(r.availableQty).toBe(14)
  })
})
