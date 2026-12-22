/**
 * What resolveAtp counts as incoming supply (Replenishment plan R3, PR A1).
 * Prisma is replaced by in-memory rows: this checks the counting rules only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const rows = vi.hoisted(() => ({
  inbound: [] as unknown[],
  fba: [] as unknown[],
  po: [] as unknown[],
  levels: [] as unknown[],
  inboundWhere: [] as unknown[],
  poWhere: [] as unknown[],
  transit: [] as Array<{ destinationLocationId: string; productId: string; variationId: string | null; units: number }>,
}))

vi.mock('./stock/stock-transfer.service.js', () => ({
  inTransitByDestination: vi.fn(async () => rows.transit),
}))

vi.mock('../db.js', () => ({
  default: {
    replenishmentRule: { findMany: vi.fn(async () => []) },
    supplierProduct: { findMany: vi.fn(async () => []) },
    supplier: { findMany: vi.fn(async () => []) },
    stockLevel: { findMany: vi.fn(async () => rows.levels) },
    stockLocation: { findFirst: vi.fn(async () => null) },
    inboundShipmentItem: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        rows.inboundWhere.push(args.where)
        return rows.inbound
      }),
    },
    fbaInventoryDetail: { findMany: vi.fn(async () => rows.fba) },
    purchaseOrderItem: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        rows.poWhere.push(args.where)
        return rows.po
      }),
    },
  },
}))

import { DRAFT_PO_STATUSES, FBA_INBOUND_MAX_AGE_MS, ON_ORDER_PO_STATUSES, OPEN_INBOUND_STATUSES, resolveAtp } from './atp.service.js'

const P = { id: 'p1', sku: 'SKU-1' }

function inbound(type: string, status: string, expected: number, received: number, purchaseOrderItemId: string | null = null) {
  return {
    sku: P.sku,
    quantityExpected: expected,
    quantityReceived: received,
    purchaseOrderItemId,
    inboundShipment: { id: `s-${type}-${status}`, type, status, expectedAt: null, reference: null },
  }
}

function fba(marketplaceId: string, raw: Record<string, number>, ageMs = 0, sku = P.sku) {
  return { productId: P.id, sku, marketplaceId, rawData: raw, lastSyncedAt: new Date(Date.now() - ageMs) }
}

const DAY = 86_400_000

function poLine(id: string, status: string, ordered: number, received: number, expectedInDays: number | null = null, cancelled = 0) {
  return {
    id,
    sku: P.sku,
    quantityOrdered: ordered,
    quantityReceived: received,
    quantityCancelled: cancelled,
    purchaseOrder: {
      id: `po-${id}`,
      poNumber: `PO-${id}`,
      status,
      supplierId: id === 'nosup' ? null : 'sup-a',
      expectedDeliveryDate: expectedInDays == null ? null : new Date(Date.now() + expectedInDays * DAY),
      supplierConfirmedDeliveryDate: null,
    },
  }
}

async function atpOf() {
  const atp = (await resolveAtp({ products: [P] })).get(P.id)
  if (!atp) throw new Error('no atp')
  return atp
}

beforeEach(() => {
  rows.inbound = []
  rows.fba = []
  rows.po = []
  rows.levels = []
  rows.inboundWhere = []
  rows.poWhere = []
  rows.transit = []
})

describe('resolveAtp — inbound supply', () => {
  it('counts SUBMITTED and PARTIALLY_RECEIVED shipments, and skips soft-deleted ones in the query', async () => {
    expect(OPEN_INBOUND_STATUSES).toEqual(
      expect.arrayContaining(['DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED']),
    )
    rows.inbound = [inbound('SUPPLIER', 'PARTIALLY_RECEIVED', 10, 4), inbound('SUPPLIER', 'SUBMITTED', 5, 0)]
    const atp = await atpOf()
    expect(atp.inboundWithinLeadTime).toBe(11)
    expect(atp.totalOpenInbound).toBe(11)
    expect(rows.inboundWhere[0]).toMatchObject({ inboundShipment: { deletedAt: null } })
  })

  it('lists TRANSFER and FBA shipments but does not count them as supply', async () => {
    rows.inbound = [
      inbound('TRANSFER', 'IN_TRANSIT', 7, 0),
      inbound('FBA', 'DRAFT', 3, 0),
      inbound('SUPPLIER', 'IN_TRANSIT', 2, 0),
    ]
    const atp = await atpOf()
    expect(atp.inboundWithinLeadTime).toBe(2)
    expect(atp.totalOpenInbound).toBe(2)
    expect(atp.openShipments).toHaveLength(3)
    expect(atp.openShipments.filter((s) => !s.countsAsSupply).map((s) => s.type).sort()).toEqual(['FBA', 'TRANSFER'])
  })
})

describe('resolveAtp — Amazon FBA inbound', () => {
  it('counts shipped + receiving, not working', async () => {
    rows.fba = [fba('IT', { working: 50, shipped: 8, receiving: 4 })]
    const atp = await atpOf()
    expect(atp.fbaInbound).toBe(12)
    expect(atp.fbaInboundStale).toBe(false)
  })

  it('counts one Pan-EU pool once: the max across marketplaces, seller SKUs summed inside one', async () => {
    rows.fba = [
      fba('DE', { shipped: 10, receiving: 0 }),
      fba('IT', { shipped: 6, receiving: 0 }),
      fba('IT', { shipped: 3, receiving: 2 }, 0, 'SKU-1-B'),
    ]
    const atp = await atpOf()
    expect(atp.fbaInbound).toBe(11)
  })

  it('does not count rows older than 48 h, and flags them', async () => {
    rows.fba = [fba('IT', { shipped: 9, receiving: 1 }, FBA_INBOUND_MAX_AGE_MS + 60_000)]
    const atp = await atpOf()
    expect(atp.fbaInbound).toBe(0)
    expect(atp.fbaInboundStale).toBe(true)
  })

  it('is 0 when there is no Amazon inbound row', async () => {
    const atp = await atpOf()
    expect(atp.fbaInbound).toBe(0)
    expect(atp.fbaInboundStale).toBe(false)
  })
})

describe('resolveAtp — open purchase orders', () => {
  it('asks only for open, undeleted POs', async () => {
    await atpOf()
    expect(rows.poWhere[0]).toMatchObject({
      purchaseOrder: { status: { in: [...ON_ORDER_PO_STATUSES, ...DRAFT_PO_STATUSES] }, deletedAt: null },
    })
    expect(ON_ORDER_PO_STATUSES).not.toContain('RECEIVED')
    expect(ON_ORDER_PO_STATUSES).not.toContain('CANCELLED')
  })

  it('a SUBMITTED PO of 100 with nothing received is 100 on order', async () => {
    rows.po = [poLine('a', 'SUBMITTED', 100, 0)]
    const atp = await atpOf()
    expect(atp.onOrderWithinLeadTime).toBe(100)
    expect(atp.totalOnOrder).toBe(100)
    expect(atp.openPurchaseOrders).toEqual([expect.objectContaining({ poNumber: 'PO-a', remainingUnits: 100, countsAsSupply: true })])
  })

  it('a PARTIAL PO of 100 with 40 received is 60 on order', async () => {
    rows.po = [poLine('a', 'PARTIAL', 100, 40)]
    expect((await atpOf()).totalOnOrder).toBe(60)
  })

  // Inbound close short: the 40 units closed short will not come, so they are not on order.
  it('a PARTIAL PO of 100 with 60 received and 40 closed short is 0 on order', async () => {
    rows.po = [poLine('a', 'PARTIAL', 100, 60, null, 40)]
    expect((await atpOf()).totalOnOrder).toBe(0)
    rows.po = [poLine('a', 'PARTIAL', 100, 60, null, 30)]
    expect((await atpOf()).totalOnOrder).toBe(10)
  })

  it('a PO with an open receipt counts once', async () => {
    rows.po = [poLine('a', 'SUBMITTED', 100, 0)]
    rows.inbound = [inbound('SUPPLIER', 'DRAFT', 100, 0, 'a')]
    const atp = await atpOf()
    expect(atp.inboundWithinLeadTime + atp.onOrderWithinLeadTime).toBe(100)
    expect(atp.totalOnOrder).toBe(0)
  })

  it('a DRAFT or REVIEW PO is shown as draftOnOrder, never counted', async () => {
    rows.po = [poLine('a', 'DRAFT', 30, 0), poLine('b', 'REVIEW', 20, 0)]
    const atp = await atpOf()
    expect(atp.draftOnOrder).toBe(50)
    expect(atp.totalOnOrder).toBe(0)
    expect(atp.onOrderWithinLeadTime).toBe(0)
    expect(atp.openPurchaseOrders.every((r) => !r.countsAsSupply)).toBe(true)
  })

  it('says which supplier an open PO is with; null for a draft nobody can send yet', async () => {
    rows.po = [poLine('a', 'DRAFT', 30, 0), poLine('nosup', 'DRAFT', 1, 0)]
    expect((await atpOf()).openPurchaseOrders.map((r) => [r.poNumber, r.supplierId])).toEqual([['PO-a', 'sup-a'], ['PO-nosup', null]])
  })

  it('a PO due after the lead time is in the total, not within the lead time', async () => {
    rows.po = [poLine('a', 'APPROVED', 50, 0, 60)]
    const atp = await atpOf()
    expect(atp.totalOnOrder).toBe(50)
    expect(atp.onOrderWithinLeadTime).toBe(0)
  })
})

describe('resolveAtp — on hand', () => {
  const level = (type: string, available: number) => ({
    locationId: `l-${type}`,
    productId: P.id,
    quantity: available,
    reserved: 0,
    available,
    reorderThreshold: null,
    reorderQuantity: null,
    location: { id: `l-${type}`, code: type, name: type, type, servesMarketplaces: [], isActive: true },
  })

  it('counts warehouses and Amazon FBA; Shopify-location and channel-reserved rows are mirrors only', async () => {
    rows.levels = [level('WAREHOUSE', 10), level('AMAZON_FBA', 5), level('SHOPIFY_LOCATION', 10), level('CHANNEL_RESERVED', 3)]
    const atp = await atpOf()
    expect(atp.totalAvailable).toBe(15)
    expect(atp.totalQuantity).toBe(15)
    expect(atp.mirrorAvailable).toBe(13)
    expect(atp.byLocation).toHaveLength(4)
  })
})

describe('resolveAtp — stock transfers in transit (Replenishment plan B8)', () => {
  it('counts shipped, unreceived transfer units as incoming per destination, never as on hand', async () => {
    const without = await atpOf()
    rows.transit = [
      { destinationLocationId: 'wh-b', productId: P.id, variationId: null, units: 6 },
      { destinationLocationId: 'wh-c', productId: P.id, variationId: null, units: 4 },
      { destinationLocationId: 'wh-b', productId: 'other', variationId: null, units: 50 },
    ]
    const atp = await atpOf()
    expect(atp.transferInTransit).toBe(10)
    expect(atp.transfersInTransit).toEqual([
      { destinationLocationId: 'wh-b', units: 6 },
      { destinationLocationId: 'wh-c', units: 4 },
    ])
    expect(atp.inboundWithinLeadTime).toBe(without.inboundWithinLeadTime + 10)
    expect(atp.totalOpenInbound).toBe(without.totalOpenInbound + 10)
    expect([atp.totalQuantity, atp.totalAvailable], 'on hand and available stay as they are').toEqual([without.totalQuantity, without.totalAvailable])
  })

  it('no transfer → zero and an empty list', async () => {
    const atp = await atpOf()
    expect([atp.transferInTransit, atp.transfersInTransit]).toEqual([0, []])
  })
})
