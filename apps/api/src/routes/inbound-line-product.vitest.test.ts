/**
 * Inbound lines show the product (title, variant, photo) and the list + QC queue show the supplier.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - A variant with no photo of its own shows its parent's photo and "Black · M"; its own photo wins when it has one.
 *   - A line with no productId gets nulls (the screen shows the SKU alone).
 *   - GET list, GET :id, GET qc-queue and GET receive-candidates all carry `product` on every line.
 *   - The list carries purchaseOrder.supplier and the QC queue carries shipment.supplier.
 *   - 30 lines read the products and the photos in one query each (no query per line).
 *
 * Real PostgreSQL in-process (PGlite), the real fulfilment routes through Fastify inject. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const reads = { product: 0, productImage: 0 }
vi.mock('../db.js', () => ({
  default: new Proxy({}, {
    get: (_target, property) => {
      if (property === 'product' || property === 'productImage') reads[property] += 1
      return Reflect.get(database.client, property)
    },
  }),
}))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { variantLabel } from '../services/supply/inbound-line-product.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
let app: FastifyInstance

const PARENT_PHOTO = 'https://img.test/parent.jpg'
const OWN_PHOTO = 'https://img.test/own.jpg'

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'lp-wh', code: 'LP-MAIN', name: 'Test main', isDefault: true } as never })
    await db().supplier.create({ data: { id: 'lp-sup', name: 'Test Supplier One' } as never })
    await db().purchaseOrder.create({ data: { id: 'lp-po', poNumber: 'PO-LP-1', status: 'SUBMITTED', supplierId: 'lp-sup', warehouseId: 'lp-wh' } as never })
    await db().product.create({ data: { id: 'lp-parent', sku: 'JKT', name: 'Air jacket', basePrice: 100 } as never })
    await db().product.create({ data: { id: 'lp-black-m', sku: 'JKT-BLK-M', name: 'Air jacket Black M', basePrice: 100, parentId: 'lp-parent', variantAttributes: { Color: 'Black', Size: 'M' } } as never })
    await db().product.create({ data: { id: 'lp-red-l', sku: 'JKT-RED-L', name: 'Air jacket Red L', basePrice: 100, parentId: 'lp-parent', variantAttributes: { Color: 'Red', Size: 'L' } } as never })
    await db().productImage.create({ data: { productId: 'lp-parent', url: 'https://img.test/parent-alt.jpg', type: 'ALT', sortOrder: 1 } as never })
    await db().productImage.create({ data: { productId: 'lp-parent', url: PARENT_PHOTO, type: 'MAIN', sortOrder: 0 } as never })
    await db().productImage.create({ data: { productId: 'lp-red-l', url: OWN_PHOTO, type: 'MAIN', sortOrder: 0 } as never })
    await db().inboundShipment.create({
      data: {
        id: 'lp-ship', type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'lp-wh', purchaseOrderId: 'lp-po', reference: 'TEST-LP',
        items: { create: [
          { id: 'lp-i1', productId: 'lp-black-m', sku: 'JKT-BLK-M', quantityExpected: 5 },
          { id: 'lp-i2', productId: 'lp-red-l', sku: 'JKT-RED-L', quantityExpected: 5, quantityReceived: 2, quantityHeld: 2, qcStatus: 'HOLD' },
          { id: 'lp-i3', productId: null, sku: 'LOOSE-SKU', quantityExpected: 1 },
        ] },
      } as never,
    })
    await db().inboundShipment.create({
      data: {
        id: 'lp-big', type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'lp-wh', reference: 'TEST-LP-BIG',
        items: { create: Array.from({ length: 30 }, (_, n) => ({ id: `lp-big-${n}`, productId: n % 2 ? 'lp-black-m' : 'lp-red-l', sku: `B-${n}`, quantityExpected: 1 })) },
      } as never,
    })
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const get = async (url: string) => {
  const res = await app.inject({ method: 'GET', url })
  expect(res.statusCode, res.body).toBe(200)
  return res.json()
}
const BLACK_M = { title: 'Air jacket Black M', variant: 'Black · M', thumbnailUrl: PARENT_PHOTO }
const RED_L = { title: 'Air jacket Red L', variant: 'Red · L', thumbnailUrl: OWN_PHOTO }
const NONE = { title: null, variant: null, thumbnailUrl: null }

describe('Inbound lines carry the product; list and QC queue carry the supplier', () => {
  it('variantLabel joins the values and ignores what is not a value', () => {
    expect(variantLabel({ Color: 'Black', Size: 'M' })).toBe('Black · M')
    expect(variantLabel({ Size: 'M', Material: 'Mesh', Color: 'Black' })).toBe('Black · M · Mesh')
    expect(variantLabel({ Size: 42, Empty: '', Nested: { a: 1 } })).toBe('42')
    expect(variantLabel(null)).toBeNull()
    expect(variantLabel(['Black'])).toBeNull()
  })

  it('🔴 detail: parent photo fallback, own photo wins, no product → nulls', async () => {
    const body = await get('/api/fulfillment/inbound/lp-ship')
    const byId = Object.fromEntries(body.items.map((i: { id: string; product: unknown }) => [i.id, i.product]))
    expect(byId['lp-i1']).toEqual(BLACK_M)
    expect(byId['lp-i2']).toEqual(RED_L)
    expect(byId['lp-i3']).toEqual(NONE)
  })

  it('🔴 list: every line has product, the PO has the supplier', async () => {
    const body = await get('/api/fulfillment/inbound?search=TEST-LP')
    const ship = body.items.find((s: { id: string }) => s.id === 'lp-ship')
    expect(ship.purchaseOrder.supplier).toEqual({ id: 'lp-sup', name: 'Test Supplier One' })
    expect(ship.items.find((i: { id: string }) => i.id === 'lp-i1').product).toEqual(BLACK_M)
    const big = body.items.find((s: { id: string }) => s.id === 'lp-big')
    expect(big.purchaseOrder).toBeNull()
    expect(big.items.every((i: { product: { title: string } }) => i.product.title)).toBe(true)
  })

  it('🔴 QC queue: product on the line, supplier on the shipment', async () => {
    const body = await get('/api/fulfillment/inbound/qc-queue')
    const row = body.items.find((i: { itemId: string }) => i.itemId === 'lp-i2')
    expect(row.product).toEqual(RED_L)
    expect(row.productName).toBe('Air jacket Red L')
    expect(row.shipment.supplier).toEqual({ id: 'lp-sup', name: 'Test Supplier One' })
  })

  it('🔴 receive candidates: product on every row', async () => {
    const body = await get('/api/fulfillment/inbound/receive-candidates?sku=JKT-BLK-M')
    expect(body.candidates[0].product).toEqual(BLACK_M)
    expect(body.candidates[0].productName).toBe('Air jacket Black M')
  })

  it('🔴 30 lines: one product query and one photo query', async () => {
    reads.product = 0
    reads.productImage = 0
    const body = await get('/api/fulfillment/inbound/lp-big')
    expect(body.items).toHaveLength(30)
    expect(reads).toEqual({ product: 1, productImage: 1 })
  })
})
