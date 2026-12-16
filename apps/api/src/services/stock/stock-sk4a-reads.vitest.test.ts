/**
 * ISR v2 K (SK-4a) — five small Stock reads (no schema change):
 *
 *   2  GET /stock/insights allocationGaps: own WAREHOUSE → WAREHOUSE only, filtered BEFORE the cap of 8.
 *   3  brand + variant words on GET /stock rows and GET /stock/by-product (variant-words.ts).
 *   4  GET /stock/bins?allProducts=1 (every product of a bin) and GET /stock/bins/unbinned (SKUs with units in no bin).
 *   5  GET /stock/transfer-orders/by-number/:number and the list's `q` (number, reference, line SKU).
 *   6  GET /fulfillment/cycle-counts/:id lines carry on hand now + what they booked; /due rows carry names (the services).
 *
 * Real SQL (PGlite with the production schema); the real route plugins in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { brandOf, variantWords } from './variant-words.js'
import { readCycleCount } from './stock-read.service.js'
import { findDueForCount } from '../cycle-count-scheduler.service.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property),
    }),
  }
})
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
vi.mock('../advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client

type Json = any
const loc = { main: '', second: '', fba: '', shop: '' }
let app: FastifyInstance

const get = async (url: string): Promise<{ status: number; body: Json }> => {
  const response = await app.inject({ method: 'GET', url })
  return { status: response.statusCode, body: response.json() }
}

async function aProduct(levels: Array<[string, number]>, sku = `TEST-SK4A-${randomUUID().slice(0, 8)}`) {
  return inside(async () => {
    const product = await db().product.create({ data: { sku, name: 'Test jacket', basePrice: '10.00', totalStock: levels.reduce((s, [, q]) => s + q, 0) } as never })
    for (const [locationId, quantity] of levels) await db().stockLevel.create({ data: { productId: product.id, locationId, quantity, reserved: 0, available: quantity } })
    return product.id
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK4A-MAIN', name: 'Main warehouse' } })).id
    loc.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK4A-SECOND', name: 'Second warehouse' } })).id
    loc.fba = (await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-SK4A-FBA', name: 'Amazon FBA' } })).id
    loc.shop = (await db().stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-SK4A-SHOP', name: 'Shopify' } })).id
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/stock.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/stock-transfers.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('2 — Suggested moves: own warehouses only, before the cap', () => {
  it('ten FBA / Shopify gaps sort first, yet the one WAREHOUSE → WAREHOUSE gap is still returned; no gap touches FBA or Shopify', async () => {
    // SKUs that sort before the own one: before the fix they filled the cap of 8 with FBA / Shopify gaps.
    for (let i = 0; i < 10; i++) await aProduct([[i % 2 ? loc.fba : loc.shop, 100], [loc.main, 0]], `TEST-SK4A-A${i}`)
    const own = await aProduct([[loc.main, 100], [loc.second, 1], [loc.fba, 0]], 'TEST-SK4A-Z-OWN')
    const { status, body } = await get('/api/stock/insights')
    expect(status).toBe(200)
    const codes = new Set(['TEST-SK4A-MAIN', 'TEST-SK4A-SECOND'])
    for (const gap of body.allocationGaps) {
      expect(codes.has(gap.surplusLocation.code)).toBe(true)
      expect(codes.has(gap.deficitLocation.code)).toBe(true)
    }
    const mine = body.allocationGaps.find((g: Json) => g.productId === own)
    expect(mine).toMatchObject({ surplusLocation: { code: 'TEST-SK4A-MAIN', quantity: 100 }, deficitLocation: { code: 'TEST-SK4A-SECOND', quantity: 1 } })
    expect(mine.suggestedTransfer).toBeGreaterThan(0)
  })
})

describe('3 — brand and variant words on the stock reads', () => {
  it('variantWords: the child\'s values in the parent\'s axis order (synonyms matched); legacy store when the new one is empty', () => {
    expect(variantWords({ categoryAttributes: { variations: { Size: 'L', Colour: 'Black' } } }, { variationAxes: ['Color', 'Size'] })).toBe('Black · L')
    expect(variantWords({ categoryAttributes: {}, variantAttributes: { Size: 'M' } }, null)).toBe('M')
    expect(variantWords({ categoryAttributes: null, variantAttributes: null }, null)).toBeNull()
  })
  it('🔴 R-23 is per axis: the legacy bag fills an axis the store lacks, and never beats the store', () => {
    expect(variantWords({ categoryAttributes: { variations: { Size: 'L' } }, variantAttributes: { Colore: 'Nero' } }, { variationAxes: ['Color', 'Size'] })).toBe('Nero · L')
    expect(variantWords({ categoryAttributes: { variations: { Size: 'XXL' } }, variantAttributes: { Taglia: 'XS' } }, { variationAxes: ['Size'] })).toBe('XXL')
  })
  it('brandOf: the product\'s own, else its parent\'s', () => {
    expect(brandOf({ brand: ' ' }, { brand: 'Xavia' })).toBe('Xavia')
    expect(brandOf({ brand: 'Gale' }, { brand: 'Xavia' })).toBe('Gale')
    expect(brandOf({ brand: null }, null)).toBeNull()
  })

  it('GET /stock and /stock/by-product carry brand (own, else the parent\'s) and variantWords; the raw attribute bags stay out', async () => {
    const child = await inside(async () => {
      const parent = await db().product.create({ data: { sku: 'TEST-SK4A-PARENT', name: 'Gale jacket', basePrice: '10.00', isParent: true, brand: 'Gale', variationAxes: ['Color', 'Size'] } as never })
      const c = await db().product.create({ data: { sku: 'TEST-SK4A-GALE-BLK-L', name: 'Gale jacket', basePrice: '10.00', parentId: parent.id, totalStock: 4, categoryAttributes: { variations: { Size: 'L', Color: 'Black' } } } as never })
      await db().stockLevel.create({ data: { productId: c.id, locationId: loc.main, quantity: 4, reserved: 0, available: 4 } })
      return c.id
    })
    const plain = await aProduct([[loc.main, 2]], 'TEST-SK4A-PLAIN')
    // The product window reads its words from the same rule.
    const opened = await get(`/api/stock/product/${child}?family=true`)
    expect(opened.body.product).toMatchObject({ sku: 'TEST-SK4A-GALE-BLK-L', variantWords: 'Black · L' })
    expect(opened.body.product).not.toHaveProperty('categoryAttributes')
    expect(opened.body.product).not.toHaveProperty('variantAttributes')
    expect(opened.body.product).not.toHaveProperty('parent')
    const rows = await get('/api/stock?search=TEST-SK4A-GALE&pageSize=200')
    expect(rows.status).toBe(200)
    const row = rows.body.items.find((i: Json) => i.product.id === child)
    expect(row.product).toMatchObject({ brand: 'Gale', variantWords: 'Black · L', sku: 'TEST-SK4A-GALE-BLK-L' })
    expect(row.product).not.toHaveProperty('categoryAttributes')
    expect(row.product).not.toHaveProperty('variantAttributes')
    const byProduct = await get('/api/stock/by-product?search=TEST-SK4A-&pageSize=200')
    expect(byProduct.status).toBe(200)
    expect(byProduct.body.products.find((p: Json) => p.id === child)).toMatchObject({ brand: 'Gale', variantWords: 'Black · L' })
    expect(byProduct.body.products.find((p: Json) => p.id === plain)).toMatchObject({ brand: null, variantWords: null })
    expect(byProduct.body.products[0]).not.toHaveProperty('categoryAttributes')
  })
})

describe('4 — bins: every product, and the SKUs in no bin', () => {
  it('allProducts=1 lists every product of a bin (the default stays the top 3); unbinned = on hand − bin units, loose only', async () => {
    const { whId, ids } = await inside(async () => {
      const whId = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK4A-BINS', name: 'Bins warehouse' } })).id
      const bin = await db().stockBin.create({ data: { locationId: whId, code: 'A-01' } })
      const off = await db().stockBin.create({ data: { locationId: whId, code: 'Z-99', isActive: false } })
      const ids: string[] = []
      // five products: 10, 9, 8, 7, 6 units on hand; 5, 5, 8, 7, 6 of them in A-01; the first also has 2 in the switched-off bin.
      for (const [i, [onHand, inBin]] of ([[10, 5], [9, 5], [8, 8], [7, 7], [6, 6]] as const).entries()) {
        const p = await db().product.create({ data: { sku: `TEST-SK4A-BIN-${i}`, name: `Bin product ${i}`, basePrice: '1.00', totalStock: onHand } as never })
        const level = await db().stockLevel.create({ data: { productId: p.id, locationId: whId, quantity: onHand, reserved: 0, available: onHand } })
        await db().stockBinQuantity.create({ data: { stockLevelId: level.id, binId: bin.id, quantity: inBin } })
        if (i === 0) await db().stockBinQuantity.create({ data: { stockLevelId: level.id, binId: off.id, quantity: 2 } })
        ids.push(p.id)
      }
      // one product with no bin at all
      const none = await db().product.create({ data: { sku: 'TEST-SK4A-BIN-NONE', name: 'No bin', basePrice: '1.00', totalStock: 3 } as never })
      await db().stockLevel.create({ data: { productId: none.id, locationId: whId, quantity: 3, reserved: 0, available: 3 } })
      ids.push(none.id)
      return { whId, ids }
    })
    const top = await get(`/api/stock/bins?locationId=${whId}`)
    expect(top.status).toBe(200)
    const a01 = top.body.items.find((b: Json) => b.code === 'A-01')
    expect(a01).toMatchObject({ productCount: 5, units: 31 })
    expect(a01.products).toHaveLength(3)
    const all = await get(`/api/stock/bins?locationId=${whId}&allProducts=1&activeOnly=0`)
    const full = all.body.items.find((b: Json) => b.code === 'A-01')
    expect(full.products.map((p: Json) => p.sku)).toEqual(['TEST-SK4A-BIN-2', 'TEST-SK4A-BIN-3', 'TEST-SK4A-BIN-4', 'TEST-SK4A-BIN-0', 'TEST-SK4A-BIN-1'])
    const loose = await get(`/api/stock/bins/unbinned?locationId=${whId}`)
    expect(loose.status).toBe(200)
    expect(loose.body).toEqual({
      loose: 10,
      items: [
        { productId: ids[1], variationId: null, sku: 'TEST-SK4A-BIN-1', name: 'Bin product 1', onHand: 9, inBins: 5, loose: 4 },
        // the switched-off bin's 2 units count as in a bin (the bins list counts them too)
        { productId: ids[0], variationId: null, sku: 'TEST-SK4A-BIN-0', name: 'Bin product 0', onHand: 10, inBins: 7, loose: 3 },
        { productId: ids[5], variationId: null, sku: 'TEST-SK4A-BIN-NONE', name: 'No bin', onHand: 3, inBins: 0, loose: 3 },
      ],
    })
    expect((await get('/api/stock/bins/unbinned')).status).toBe(400)
  })
})

describe('5 — transfers: by number, and q on the server', () => {
  it('finds an older number beyond the newest page; q matches number, reference or a line SKU, case ignored', async () => {
    const productId = await aProduct([[loc.main, 50]], 'TEST-SK4A-TR-HELMET')
    await inside(async () => {
      await db().stockTransfer.create({ data: { number: 'TR-000001', reference: 'Pallet 7', sourceLocationId: loc.main, destinationLocationId: loc.second, createdAt: new Date('2026-01-01T00:00:00Z'),
        lines: { create: [{ productId, quantity: 3 }] } } as never })
      for (let i = 2; i <= 6; i++) {
        await db().stockTransfer.create({ data: { number: `TR-00000${i}`, sourceLocationId: loc.main, destinationLocationId: loc.second } as never })
      }
    })
    // the newest page of 2 does not hold TR-000001 …
    const newest = await get('/api/stock/transfer-orders?limit=2')
    expect(newest.body.items.map((t: Json) => t.number)).not.toContain('TR-000001')
    // … the number read and q find it
    const one = await get('/api/stock/transfer-orders/by-number/tr-000001')
    expect(one.status).toBe(200)
    expect(one.body.transfer).toMatchObject({ number: 'TR-000001', reference: 'Pallet 7' })
    expect(one.body.transfer.lines[0]).toMatchObject({ productId, quantity: 3 })
    expect((await get('/api/stock/transfer-orders/by-number/TR-999999')).body).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    const numbers = async (q: string) => (await get(`/api/stock/transfer-orders?limit=2&q=${encodeURIComponent(q)}`)).body.items.map((t: Json) => t.number)
    expect(await numbers('000001')).toEqual(['TR-000001'])
    expect(await numbers('pallet')).toEqual(['TR-000001'])
    expect(await numbers('tr-helmet')).toEqual(['TR-000001'])
    expect(await numbers('nothing-like-this')).toEqual([])
    expect((await get('/api/stock/transfer-orders?q=TR-00000&locationId=' + loc.main + '&limit=200')).body.items).toHaveLength(6)
  })
})

describe('6 — counts: on hand now, booked, and names on the due list', () => {
  it('each line carries on hand now at the count location (0 with no level), what it booked (its movement), and the photo; the count its net', async () => {
    const { countId, ids, whId } = await inside(async () => {
      const whId = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK4A-COUNT', name: 'Count warehouse' } })).id
      const make = async (sku: string, onHand: number | null) => {
        const p = await db().product.create({ data: { sku, name: `Name ${sku}`, basePrice: '1.00', totalStock: onHand ?? 0, images: { create: [{ url: `https://img.test/${sku}.jpg`, type: 'MAIN' }] } } as never })
        if (onHand != null) await db().stockLevel.create({ data: { productId: p.id, locationId: whId, quantity: onHand, reserved: 0, available: onHand } })
        return p.id
      }
      const ids = { sold: await make('TEST-SK4A-CNT-SOLD', 7), applied: await make('TEST-SK4A-CNT-APPLIED', 4), gone: await make('TEST-SK4A-CNT-GONE', null) }
      const count = await db().cycleCount.create({ data: { locationId: whId, status: 'IN_PROGRESS' } as never })
      const moved = await db().stockMovement.create({ data: { productId: ids.applied, locationId: whId, change: -2, balanceAfter: 4, reason: 'INVENTORY_COUNT', referenceType: 'CycleCount', referenceId: count.id } as never })
      await db().cycleCountItem.createMany({ data: [
        { cycleCountId: count.id, productId: ids.sold, sku: 'TEST-SK4A-CNT-SOLD', expectedQuantity: 9 },
        { cycleCountId: count.id, productId: ids.applied, sku: 'TEST-SK4A-CNT-APPLIED', expectedQuantity: 6, countedQuantity: 4, status: 'RECONCILED', reconciledMovementId: moved.id },
        { cycleCountId: count.id, productId: ids.gone, sku: 'TEST-SK4A-CNT-GONE', expectedQuantity: 1 },
      ] as never })
      return { countId: count.id, ids, whId }
    })
    const count: Json = await inside(() => readCycleCount(countId))
    const line = (id: string) => count.items.find((i: Json) => i.productId === id)
    expect(line(ids.sold)).toMatchObject({ expectedQuantity: 9, onHandNow: 7, booked: null, productName: 'Name TEST-SK4A-CNT-SOLD', thumbnailUrl: 'https://img.test/TEST-SK4A-CNT-SOLD.jpg' })
    expect(line(ids.applied)).toMatchObject({ onHandNow: 4, booked: { change: -2 } })
    expect(line(ids.applied).booked.movementId).toBeTruthy()
    expect(line(ids.gone)).toMatchObject({ onHandNow: 0, booked: null })
    expect(count.bookedNet).toBe(-2)

    const due: Json = await inside(() => findDueForCount({ locationId: whId, limit: 50 }))
    expect(due.find((d: Json) => d.productId === ids.sold)).toMatchObject({ sku: 'TEST-SK4A-CNT-SOLD', name: 'Name TEST-SK4A-CNT-SOLD', thumbnailUrl: 'https://img.test/TEST-SK4A-CNT-SOLD.jpg', quantity: 7 })
  })
})
