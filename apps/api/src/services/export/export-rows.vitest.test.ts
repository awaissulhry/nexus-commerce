/**
 * EXP-1b — the rows of a Listings file and of a Stock file (`export-rows.ts`), and both through the export service.
 * Mock Prisma (no database): it records the `where` each read asks for.
 */
import { describe, expect, it } from 'vitest'
import { ExportWizardService } from '../export-wizard.service.js'
import { listingRows, locationTypeWord, productWhere, stockRows } from './export-rows.js'

const LISTING = {
  channel: 'AMAZON', marketplace: 'IT', channelSku: 'A-1-IT', externalListingId: 'B0TEST0001', price: '89.90', salePrice: null,
  quantity: 4, listingStatus: 'ACTIVE', fulfillmentMethod: 'FBM', lastSyncedAt: new Date('2026-12-08T10:00:00Z'),
  product: { sku: 'A-1', name: 'Jacket', brand: 'Acme' },
}
const LEVELS = [
  { quantity: 7, reserved: 2, available: 5, reorderThreshold: 3, lastUpdatedAt: new Date('2026-12-08T09:00:00Z'),
    product: { sku: 'A', name: 'Jacket', brand: 'Acme' }, variation: { sku: 'A-M' }, location: { code: 'IT-MAIN', name: 'Main warehouse', type: 'WAREHOUSE' } },
  { quantity: 12, reserved: 0, available: 12, reorderThreshold: null, lastUpdatedAt: new Date('2026-12-08T09:00:00Z'),
    product: { sku: 'B', name: 'Gloves', brand: 'Acme' }, variation: null, location: { code: 'AMAZON-EU-FBA', name: 'Amazon EU', type: 'AMAZON_FBA' } },
]

function makeDb() {
  const asked: Record<string, unknown> = {}
  return {
    asked,
    channelListing: { findMany: async (args: { where: unknown }) => { asked.listing = args.where; return [LISTING] } },
    stockLevel: { findMany: async (args: { where: unknown }) => { asked.stock = args.where; return LEVELS } },
  }
}

describe('productWhere', () => {
  it('never a product in the recycle bin; brand, type and SKUs; status only when asked', () => {
    expect(productWhere(null, true)).toEqual({ deletedAt: null })
    expect(productWhere({ status: 'ACTIVE', brand: 'Acme', productType: 'JACKET', skuIn: ['A'] }, true))
      .toEqual({ deletedAt: null, status: 'ACTIVE', brand: 'Acme', productType: 'JACKET', sku: { in: ['A'] } })
    expect(productWhere({ status: 'ACTIVE' }, false)).toEqual({ deletedAt: null })
  })
})

describe('listingRows', () => {
  it('one flat row per listing, in words; the listing status filters the listing, brand the product', async () => {
    const db = makeDb()
    const rows = await listingRows(db as never, { listingStatus: 'ACTIVE', brand: 'Acme' })
    expect(db.asked.listing).toEqual({ product: { deletedAt: null, brand: 'Acme' }, listingStatus: 'ACTIVE' })
    expect(rows).toEqual([{
      sku: 'A-1', productName: 'Jacket', brand: 'Acme', channel: 'Amazon', market: 'IT', channelSku: 'A-1-IT', itemId: 'B0TEST0001',
      price: 89.9, salePrice: null, quantity: 4, listingStatus: 'ACTIVE', fulfilment: 'FBM', lastSyncedAt: '2026-12-08T10:00:00.000Z',
    }])
  })
})

describe('stockRows', () => {
  it('one row per SKU × location, a size\'s own SKU, the location type in words (FBA is only read)', async () => {
    const db = makeDb()
    const rows = await stockRows(db as never, { status: 'ACTIVE' })
    expect(db.asked.stock).toEqual({ product: { deletedAt: null, status: 'ACTIVE' } })
    expect(rows.map((r) => [r.sku, r.locationCode, r.locationType, r.quantity, r.reserved, r.available])).toEqual([
      ['A-M', 'IT-MAIN', 'Own warehouse', 7, 2, 5],
      ['B', 'AMAZON-EU-FBA', 'Amazon FBA', 12, 0, 12],
    ])
    expect(locationTypeWord('SHOPIFY_LOCATION')).toBe('Shopify location')
    expect(locationTypeWord('SOMETHING_NEW')).toBe('SOMETHING_NEW')
  })
})

describe('the export service makes Listings and Stock files', () => {
  function serviceDb() {
    const jobs = new Map<string, Record<string, unknown>>()
    return {
      ...makeDb(),
      // The person who made the file owns the business: with business profiles on, an export follows their rights there.
      $queryRaw: async () => [{
        id: 'm1', status: 'active', version: 1, userId: 'u1', createdAt: new Date(),
        user: { status: 'active' }, workspace: { id: 'w1', name: 'W', status: 'active', version: 1 },
        roles: [{ role: { id: 'r1', key: 'OWNER', name: 'Owner', permissions: [] } }],
      }],
      exportJob: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          const job = { id: `job${jobs.size + 1}`, workspaceId: 'w1', createdAt: new Date(), status: 'PENDING', withheldColumns: [], ...data }
          jobs.set(job.id as string, job)
          return job
        },
        findUnique: async ({ where }: { where: { id: string } }) => jobs.get(where.id) ?? null,
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const job = { ...jobs.get(where.id), ...data }
          jobs.set(where.id, job)
          return job
        },
      },
    }
  }

  it('Listings: a CSV with the picked columns, one line per listing', async () => {
    const service = new ExportWizardService(serviceDb() as never)
    const job = await service.create({
      jobName: 'Amazon listings', format: 'csv', targetEntity: 'channelListing', createdBy: 'u1',
      columns: [{ id: 'sku', label: 'SKU' }, { id: 'market', label: 'Market' }, { id: 'price', label: 'Price', format: 'currency' }, { id: 'listingStatus', label: 'Status' }],
      filters: { listingStatus: 'ACTIVE' },
    })
    expect(job.status).toBe('COMPLETED')
    expect(job.rowCount).toBe(1)
    const csv = (await service.download(job.id, null))!.bytes.toString('utf8')
    expect(csv).toContain('SKU,Market,Price,Status')
    expect(csv).toContain('A-1,IT,89.90,ACTIVE')
  })

  it('Stock: a CSV with a row per SKU × location and the location type', async () => {
    const service = new ExportWizardService(serviceDb() as never)
    const job = await service.create({
      jobName: 'Stock', format: 'csv', targetEntity: 'inventory', createdBy: 'u1',
      columns: [{ id: 'sku', label: 'SKU' }, { id: 'locationType', label: 'Location type' }, { id: 'available', label: 'Available', format: 'number' }],
    })
    expect(job.status).toBe('COMPLETED')
    expect(job.rowCount).toBe(2)
    const csv = (await service.download(job.id, null))!.bytes.toString('utf8')
    expect(csv).toContain('A-M,Own warehouse,5')
    expect(csv).toContain('B,Amazon FBA,12')
  })
})
