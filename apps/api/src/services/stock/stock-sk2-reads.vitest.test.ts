/**
 * ISR v2 SK-2 — Stock reads and small fixes (boards S00, S00P, S01c, S07a, S07s, S13, S16, S18, S18b).
 *
 *   SK-2a  GET /stock/by-product?locationId= — Matrix and Cards follow the Location chip.
 *   SK-2b  GET /stock/nav-counts — the menu's badges in one read.
 *   SK-2c  A count line's Ignore: it belongs to the count, the count is in progress, compare-and-swap, once.
 *   SK-2d  Excel History rows name the listing (or the shared membership), as the page's actions do.
 *   SK-2e  A "Sells from"-only policy row is not a policy.
 *
 * Real SQL (PGlite with the production schema); the real route plugins in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { formulaDatabase } from '../../test-support/formula-database.js'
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
vi.mock('../product-read-cache.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client

type Json = any
const loc = { main: '', second: '' }
let app: FastifyInstance

const get = async (url: string): Promise<{ status: number; body: Json }> => {
  const response = await app.inject({ method: 'GET', url })
  return { status: response.statusCode, body: response.json() }
}

async function aProduct(levels: Array<[string, number]>) {
  return inside(async () => {
    const product = await db().product.create({ data: { sku: `TEST-SK2-${randomUUID().slice(0, 8)}`, name: 'Test jacket', basePrice: '10.00', totalStock: levels.reduce((s, [, q]) => s + q, 0) } as never })
    for (const [locationId, quantity] of levels) await db().stockLevel.create({ data: { productId: product.id, locationId, quantity, reserved: 0, available: quantity } })
    return product.id
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const warehouse = await db().warehouse.create({ data: { code: 'TEST-SK2-WH', name: 'Main', isDefault: true } as never })
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK2-MAIN', name: 'Main warehouse', warehouseId: warehouse.id } })).id
    loc.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK2-SECOND', name: 'Second warehouse' } })).id
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/stock.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/stock-nav.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/control-tower.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('SK-2a — Matrix and Cards follow the Location chip', () => {
  it('locationId keeps only products stocked there, each with all its levels; without it, every product as before', async () => {
    const both = await aProduct([[loc.main, 3], [loc.second, 2]])
    const mainOnly = await aProduct([[loc.main, 5]])
    const atSecond = await get(`/api/stock/by-product?locationId=${loc.second}&pageSize=200`)
    expect(atSecond.status).toBe(200)
    const ids = atSecond.body.products.map((p: Json) => p.id)
    expect(ids).toContain(both)
    expect(ids).not.toContain(mainOnly)
    expect(atSecond.body.locationId).toBe(loc.second)
    expect(atSecond.body.products.find((p: Json) => p.id === both).stockLevels).toHaveLength(2)
    const all = await get('/api/stock/by-product?pageSize=200')
    expect(all.body.products.map((p: Json) => p.id)).toEqual(expect.arrayContaining([both, mainOnly]))
    expect(all.body).not.toHaveProperty('locationId')
  })
})

describe('SK-2b — the menu badges in one read', () => {
  it('reserved, transfers in transit, counts due, open recalls, SKUs out and push failures', async () => {
    const before = (await get('/api/stock/nav-counts')).body
    expect(before).toEqual({
      reserved: expect.any(Number), transfersInTransit: expect.any(Number), countsDue: expect.any(Number), countsDueCapped: false,
      recallsOpen: expect.any(Number), skusOut: expect.any(Number), pushFailures: expect.any(Number),
    })
    const p = await aProduct([[loc.main, 4]])
    const out = await aProduct([[loc.main, 0]])
    await inside(async () => {
      const level = await db().stockLevel.findFirstOrThrow({ where: { productId: p, locationId: loc.main } })
      await db().stockReservation.create({ data: { stockLevelId: level.id, quantity: 1, reason: 'MANUAL_HOLD', expiresAt: new Date(Date.now() + 3600e3) } as never })
      await db().stockReservation.create({ data: { stockLevelId: level.id, quantity: 1, reason: 'MANUAL_HOLD', expiresAt: new Date(Date.now() + 3600e3), releasedAt: new Date() } as never })
      await db().stockTransfer.create({ data: { number: `TEST-TR-${randomUUID().slice(0, 6)}`, sourceLocationId: loc.main, destinationLocationId: loc.second, status: 'IN_TRANSIT' } as never })
      await db().stockTransfer.create({ data: { number: `TEST-TR-${randomUUID().slice(0, 6)}`, sourceLocationId: loc.main, destinationLocationId: loc.second, status: 'RECEIVED' } as never })
      const listing = (over: object) => db().channelListing.create({ data: { productId: p, channel: 'EBAY', channelMarket: 'EBAY_IT', marketplace: 'IT', region: 'IT', price: 10, quantity: 4, isPublished: true, ...over } as never })
      // The channel says "error", and both pushes failed: one SKU that needs a person, not two.
      const failed = await listing({ listingStatus: 'ERROR' })
      await db().outboundSyncQueue.create({ data: { productId: p, channelListingId: failed.id, targetChannel: 'EBAY', syncType: 'QUANTITY_UPDATE', syncStatus: 'FAILED', payload: { quantity: 4 } } as never })
      await db().outboundSyncQueue.create({ data: { productId: p, channelListingId: failed.id, targetChannel: 'EBAY', syncType: 'PRICE_UPDATE', syncStatus: 'FAILED', isDead: true, payload: { price: 1 } } as never })
      // An ended listing sells nothing: its old failed push needs nobody.
      const ended = await db().channelListing.create({ data: { productId: out, channel: 'EBAY', channelMarket: 'EBAY_DE', marketplace: 'DE', region: 'DE', price: 10, quantity: 0, listingStatus: 'ENDED' } as never })
      await db().outboundSyncQueue.create({ data: { productId: out, channelListingId: ended.id, targetChannel: 'EBAY', syncType: 'QUANTITY_UPDATE', syncStatus: 'FAILED', payload: { quantity: 0 } } as never })
    })
    const after = (await get('/api/stock/nav-counts')).body
    expect(after.reserved).toBe(before.reserved + 1)
    expect(after.transfersInTransit).toBe(before.transfersInTransit + 1)
    expect(after.pushFailures).toBe(before.pushFailures + 1)
    // The list behind the badge names exactly those SKUs.
    const list = (await get('/api/inventory-sync/control-tower?pageSize=200')).body
    expect((list.summary.DEAD ?? 0) + (list.summary.FAILED ?? 0)).toBe(after.pushFailures)
    expect(list.rows.find((r: Json) => r.productId === p)).toMatchObject({ worstStatus: 'DEAD', channels: [{ channel: 'EBAY', marketplace: 'IT', status: 'DEAD' }] })
    expect(list.rows.some((r: Json) => r.productId === out)).toBe(false)
    expect(after.skusOut).toBe(before.skusOut + 1)
    expect(after.countsDue).toBe(before.countsDue + 2) // two never-counted products at our warehouse
    expect(after.recallsOpen).toBe(before.recallsOpen)
    void out
  })
})

describe('SK-2c — Ignore a count line: its count, in progress, once', () => {
  async function aCount(status: string) {
    const p = await aProduct([[loc.main, 6]])
    return inside(async () => {
      const count = await db().cycleCount.create({ data: { locationId: loc.main, status } as never })
      const item = await db().cycleCountItem.create({ data: { cycleCountId: count.id, productId: p, sku: 'TEST-SK2-LINE', expectedQuantity: 6 } as never })
      return { countId: count.id, itemId: item.id }
    })
  }

  it('ignores a line of a count in progress, with the person; a second Ignore is refused and changes nothing', async () => {
    const { ignoreItem, CycleCountConflictError } = await import('../cycle-count.service.js')
    const { countId, itemId } = await aCount('IN_PROGRESS')
    const done = await inside(() => ignoreItem({ itemId, cycleCountId: countId, reconciledByUserId: 'user-sara', notes: 'shelf being moved' }))
    expect(done).toMatchObject({ status: 'IGNORED', reconciledByUserId: 'user-sara', notes: 'shelf being moved' })
    await expect(inside(() => ignoreItem({ itemId, cycleCountId: countId, reconciledByUserId: 'user-marco' }))).rejects.toBeInstanceOf(CycleCountConflictError)
    expect(await inside(() => db().cycleCountItem.findUnique({ where: { id: itemId } }))).toMatchObject({ reconciledByUserId: 'user-sara' })
  })

  it('a line of another count is not found; a count not in progress changes no line', async () => {
    const { ignoreItem, CycleCountConflictError } = await import('../cycle-count.service.js')
    const a = await aCount('IN_PROGRESS')
    const b = await aCount('IN_PROGRESS')
    await expect(inside(() => ignoreItem({ itemId: a.itemId, cycleCountId: b.countId }))).rejects.toThrow(/not found/)
    const cancelled = await aCount('CANCELLED')
    await expect(inside(() => ignoreItem({ itemId: cancelled.itemId, cycleCountId: cancelled.countId }))).rejects.toBeInstanceOf(CycleCountConflictError)
    expect(await inside(() => db().cycleCountItem.findUnique({ where: { id: cancelled.itemId } }))).toMatchObject({ status: 'PENDING' })
  })

  it('compare-and-swap: two Ignores of one line at once — one writes, the other is refused', async () => {
    const { ignoreItem } = await import('../cycle-count.service.js')
    const { countId, itemId } = await aCount('IN_PROGRESS')
    const results = await Promise.allSettled([
      inside(() => ignoreItem({ itemId, cycleCountId: countId, reconciledByUserId: 'user-a' })),
      inside(() => ignoreItem({ itemId, cycleCountId: countId, reconciledByUserId: 'user-b' })),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })
})

describe('SK-2d — Excel History rows name the listing', () => {
  it('a listing row → one LISTING row per listing written; a shared row → its memberships; nothing named → the old key', async () => {
    const { excelAuditScopes } = await import('./sync-excel-audit.service.js')
    expect(await excelAuditScopes({ lane: 'LISTING', productId: 'p1', channel: 'EBAY', marketplace: 'IT' }, async () => ['cl-1', 'cl-2']))
      .toEqual([{ scopeType: 'LISTING', scopeId: 'cl-1' }, { scopeType: 'LISTING', scopeId: 'cl-2' }])
    expect(await excelAuditScopes({ lane: 'LISTING', productId: 'p1', channel: 'EBAY', marketplace: 'IT' }, async () => []))
      .toEqual([{ scopeType: 'LISTING', scopeId: 'p1:EBAY:IT' }])
    const membership = await inside(() => db().sharedListingMembership.create({ data: {
      marketplace: 'IT', sku: 'TEST-SK2-SHARED-M', itemId: 'TEST-ITEM-1', parentSku: 'TEST-SK2-SHARED', variationSpecifics: { Size: 'M' },
    } as never }))
    expect(await inside(() => excelAuditScopes({ lane: 'SHARED', productId: 'p2', channel: 'EBAY', marketplace: 'IT', itemId: 'TEST-ITEM-1', sku: 'TEST-SK2-SHARED-M' }, async () => ['never-used'])))
      .toEqual([{ scopeType: 'MEMBERSHIP', scopeId: membership.id }])
  })
})

describe('SK-2e — a "Sells from"-only row is not a policy', () => {
  it('only a row with nothing but a Sells from list is left out', async () => {
    const { isSellsFromOnly } = await import('../../routes/sync-control.routes.js')
    expect(isSellsFromOnly({ pushesPaused: false, newListingDefaultMode: 'FOLLOW', sourceLocationCodes: ['IT-MAIN'] })).toBe(true)
    expect(isSellsFromOnly({ pushesPaused: true, newListingDefaultMode: 'FOLLOW', sourceLocationCodes: ['IT-MAIN'] })).toBe(false)
    expect(isSellsFromOnly({ pushesPaused: false, newListingDefaultMode: 'PAUSED', sourceLocationCodes: ['IT-MAIN'] })).toBe(false)
    expect(isSellsFromOnly({ pushesPaused: false, newListingDefaultMode: 'FOLLOW', sourceLocationCodes: [] })).toBe(false)
  })
})
