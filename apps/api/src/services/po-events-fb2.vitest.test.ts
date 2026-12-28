/**
 * FB-2 — auto-PO drafts publish po.created; the PO status sync after a receive publishes po.transitioned when it
 * moves a PO, and nothing when it does not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  published: [] as Array<Record<string, unknown>>,
  po: null as null | { id: string; poNumber: string; status: string; items: Array<{ quantityOrdered: number; quantityReceived: number; quantityCancelled: number }> },
  poUpdates: [] as unknown[],
}))

vi.mock('./po-events.service.js', () => ({
  publishPoEvent: vi.fn((e: Record<string, unknown>) => { state.published.push(e) }),
}))

vi.mock('../db.js', () => ({
  default: {
    autoPoRunLog: {
      create: vi.fn(async () => ({ id: 'run-1' })),
      update: vi.fn(async () => ({})),
    },
    replenishmentRecommendation: {
      findMany: vi.fn(async () => [{
        id: 'rec-1', productId: 'p1', sku: 'SKU-1', reorderQuantity: 10, unitCostCents: 500,
        unitCostCurrency: 'EUR', fxRateUsed: null, preferredSupplierId: 'sup-1', isManufactured: false,
      }]),
    },
    $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({ replenishmentRecommendation: { updateMany: vi.fn(async () => ({ count: 1 })) } })),
    replenishmentRule: { findMany: vi.fn(async () => []) },
    supplier: {
      findMany: vi.fn(async () => [{
        id: 'sup-1', name: 'Supplier One', autoTriggerEnabled: true,
        autoTriggerMaxQtyPerPo: null, autoTriggerMaxCostCentsPerPo: null, defaultCurrency: 'EUR',
      }]),
    },
    purchaseOrder: {
      findUnique: vi.fn(async () => state.po),
      update: vi.fn(async (args: unknown) => { state.poUpdates.push(args); return {} }),
    },
    purchaseOrderItem: {
      // productsWithDraftPo: no draft lines. syncPoState: the PO the shipment's lines belong to.
      findMany: vi.fn(async (args: { where: { id?: unknown } }) => (args.where.id ? [{ purchaseOrderId: 'po-1' }] : [])),
    },
    inboundShipmentItem: { findMany: vi.fn(async () => [{ purchaseOrderItemId: 'poi-1' }]) },
  },
}))

vi.mock('./buying/make-order.js', async () => {
  const { publishPoEvent } = await import('./po-events.service.js')
  return {
    makeOrder: vi.fn(async () => ({ order: { id: 'po-auto-1', poNumber: 'PO-1', totalCents: 5000 }, made: true })),
    announceOrder: (o: { id: string; poNumber: string }) => publishPoEvent({ type: 'po.created', poId: o.id, poNumber: o.poNumber, ts: Date.now() }),
  }
})
vi.mock('./replenishment/suggestions.service.js', () => ({
  recomputeStoredRecommendations: vi.fn(async () => ({ products: 1, stored: 1 })),
}))
vi.mock('./stock-pool/pool-demand.js', () => ({
  pooledProductIds: vi.fn(async () => ({ ids: new Set<string>(), lenders: [] })),
}))
vi.mock('./replenishment-recommendation.service.js', () => ({
  attachPoToRecommendation: vi.fn(async () => ({})),
}))

import { runAutoPoSweep } from './auto-po.service.js'
import { syncPoState } from './inbound.service.js'

beforeEach(() => {
  state.published = []
  state.poUpdates = []
  // Only this test process: the auto-PO switch (RP-3) must read "on" for a real sweep. The cron is never started.
  vi.stubEnv('NEXUS_ENABLE_AUTO_PO_CRON', '1')
})
afterEach(() => { vi.unstubAllEnvs() })

describe('FB-2 — auto-PO draft publishes po.created', () => {
  it('one draft PO made → one po.created with its id and number', async () => {
    const r = await runAutoPoSweep({ triggeredBy: 'manual', dryRun: false })
    expect(r.posCreated).toBe(1)
    expect(r.createdPoIds).toEqual(['po-auto-1'])
    expect(state.published).toHaveLength(1)
    expect(state.published[0]).toMatchObject({ type: 'po.created', poId: 'po-auto-1', poNumber: 'PO-1' })
  })

  it('a dry run makes no PO and publishes nothing', async () => {
    const r = await runAutoPoSweep({ triggeredBy: 'manual', dryRun: true })
    expect(r.posCreated).toBe(1)
    expect(r.createdPoIds).toEqual([])
    expect(state.published).toEqual([])
  })
})

describe('FB-2 — syncPoState publishes po.transitioned only on a change', () => {
  it('SUBMITTED → PARTIAL publishes one po.transitioned', async () => {
    state.po = { id: 'po-1', poNumber: 'PO-0001', status: 'SUBMITTED', items: [{ quantityOrdered: 10, quantityReceived: 4, quantityCancelled: 0 }] }
    await syncPoState('ship-1')
    expect(state.poUpdates).toHaveLength(1)
    expect(state.published).toEqual([
      expect.objectContaining({ type: 'po.transitioned', poId: 'po-1', poNumber: 'PO-0001', fromStatus: 'SUBMITTED', toStatus: 'PARTIAL' }),
    ])
  })

  it('PARTIAL that stays PARTIAL: no update, no event', async () => {
    state.po = { id: 'po-1', poNumber: 'PO-0001', status: 'PARTIAL', items: [{ quantityOrdered: 10, quantityReceived: 6, quantityCancelled: 0 }] }
    await syncPoState('ship-1')
    expect(state.poUpdates).toHaveLength(0)
    expect(state.published).toEqual([])
  })

  it('nothing received yet: no update, no event', async () => {
    state.po = { id: 'po-1', poNumber: 'PO-0001', status: 'SUBMITTED', items: [{ quantityOrdered: 10, quantityReceived: 0, quantityCancelled: 0 }] }
    await syncPoState('ship-1')
    expect(state.poUpdates).toHaveLength(0)
    expect(state.published).toEqual([])
  })
})
