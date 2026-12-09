/**
 * What resolveAtp counts as incoming supply (Replenishment plan R3, PR A1).
 * Prisma is replaced by in-memory rows: this checks the counting rules only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const rows = vi.hoisted(() => ({
  inbound: [] as unknown[],
  fba: [] as unknown[],
  inboundWhere: [] as unknown[],
}))

vi.mock('../db.js', () => ({
  default: {
    replenishmentRule: { findMany: vi.fn(async () => []) },
    supplierProduct: { findMany: vi.fn(async () => []) },
    supplier: { findMany: vi.fn(async () => []) },
    stockLevel: { findMany: vi.fn(async () => []) },
    stockLocation: { findFirst: vi.fn(async () => null) },
    inboundShipmentItem: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        rows.inboundWhere.push(args.where)
        return rows.inbound
      }),
    },
    fbaInventoryDetail: { findMany: vi.fn(async () => rows.fba) },
  },
}))

import { FBA_INBOUND_MAX_AGE_MS, OPEN_INBOUND_STATUSES, resolveAtp } from './atp.service.js'

const P = { id: 'p1', sku: 'SKU-1' }

function inbound(type: string, status: string, expected: number, received: number) {
  return {
    sku: P.sku,
    quantityExpected: expected,
    quantityReceived: received,
    inboundShipment: { id: `s-${type}-${status}`, type, status, expectedAt: null, reference: null },
  }
}

function fba(marketplaceId: string, raw: Record<string, number>, ageMs = 0, sku = P.sku) {
  return { productId: P.id, sku, marketplaceId, rawData: raw, lastSyncedAt: new Date(Date.now() - ageMs) }
}

async function atpOf() {
  const atp = (await resolveAtp({ products: [P] })).get(P.id)
  if (!atp) throw new Error('no atp')
  return atp
}

beforeEach(() => {
  rows.inbound = []
  rows.fba = []
  rows.inboundWhere = []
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
