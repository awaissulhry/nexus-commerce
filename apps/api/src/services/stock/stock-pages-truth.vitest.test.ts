/**
 * What the Stock pages say is what happened.
 *
 *   1  a hold with an end that a person typed ends by itself; a hold nobody gave an end stays, damaged goods always stay
 *   2  the ledger keeps the person who changed the number, moved, held or released it, not the name of a screen
 *   3  "Due for a count" gives the best sellers first when more are due than it shows, and says how many are due;
 *      an ignored line stays due
 *   4  a busy database answers 503 with plain words, never with the inside text of the program
 *   5  the tiles count no deleted product; the capital tile adds only pieces that are here, at a cost in euro
 *   6  Apply of a number a channel reported books once, and not at all when the stock moved after the report
 *   7  Pause selling answers what each shelf held, so one press brings it back
 *  10  the search of Overview finds a size by its own SKU or ASIN, not only its family (it answered "No products match")
 *   9  year-end and the cost layers open for the people who may see costs (the real roles), and for nobody else
 *   8  an order that shipped although it was cancelled here, and whose pieces a person counted away, never takes them again
 *
 * Real SQL (PGlite with the production schema); the real route plugins in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { SYSTEM_ROLES } from '@nexus/shared/permissions'

let database: Awaited<ReturnType<typeof formulaDatabase>>
/** Set: every transaction fails as it does when the pool has no free connection. */
const busy = { on: false }
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => {
        if (busy.on && property === '$transaction') {
          return async () => {
            throw new Prisma.PrismaClientKnownRequestError('Transaction API error: Unable to start a transaction in the given time.', { code: 'P2028', clientVersion: 'test' })
          }
        }
        return Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property)
      },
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
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))
vi.mock('../supply/supply-change.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), recheckSupply: vi.fn() }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const PERSON = 'u-anna'
/** Who is signed in; the roles are the shared list's own. */
let signedIn: { id: string; permissionsVersion: number; roleKeys: string[] } = { id: PERSON, permissionsVersion: 1, roleKeys: ['OWNER'] }
const HOUR = 3_600_000

type Json = any
const loc = { main: '', second: '', shop: '' }
let app: FastifyInstance

async function call(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url: `/api${url}`, payload: payload as never })
  return { status: response.statusCode, body: response.json() }
}
async function aProduct(onHand: number, data: Record<string, unknown> = {}) {
  return inside(async () => {
    const product = await db().product.create({ data: { sku: `TEST-TRUTH-${randomUUID().slice(0, 8)}`, name: 'Test glove', basePrice: '10.00', totalStock: onHand, ...data } as never })
    await db().stockLevel.create({ data: { productId: product.id, locationId: loc.main, quantity: onHand, reserved: 0, available: onHand } })
    return product
  })
}
const level = (productId: string, locationId = loc.main) => inside(async () => db().stockLevel.findFirstOrThrow({ where: { productId, locationId }, select: { quantity: true, reserved: true, available: true } }))
const actorsOf = (productId: string) => inside(async () => [...new Set((await db().stockMovement.findMany({ where: { productId }, select: { actor: true } })).map((m) => m.actor))])

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const make = async (code: string, isDefault: boolean) => (await db().warehouse.create({ data: { code, name: code, isDefault } as never })).id
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Main', warehouseId: await make('IT-MAIN', true) } })).id
    loc.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-TRUTH-2', name: 'Second', warehouseId: await make('TEST-TRUTH-2', false) } })).id
    loc.shop = (await db().stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-TRUTH-SHOP', name: 'Shop' } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: typeof signedIn }).authUser = signedIn; withWorkspace(business, done) })
  await app.register((await import('../../routes/stock.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('1 — a hold ends when the person said', () => {
  const hold = (productId: string, reason: string, from: Date, until: Date) => inside(async () => {
    const { reserveStockInTx } = await import('../stock-level.service.js')
    const made = await db().$transaction((tx: Prisma.TransactionClient) => reserveStockInTx(tx, { productId, locationId: loc.main, quantity: 2, reason: reason as never, actor: 'test' }))
    await db().stockReservation.update({ where: { id: made.id }, data: { createdAt: from, expiresAt: until } })
    return made.id
  })
  it('a hold by hand and one for a promotion go back on sale at their end; the others stay', async () => {
    const p = await aProduct(20)
    const now = Date.now()
    const typed = await hold(p.id, 'MANUAL_HOLD', new Date(now - 50 * HOUR), new Date(now - 2 * HOUR))
    const promotion = await hold(p.id, 'PROMOTION', new Date(now - 6 * HOUR), new Date(now - HOUR))
    // Until 24 December every hold by hand got 24 hours that nobody asked for; one without an end has a year.
    const old = await hold(p.id, 'MANUAL_HOLD', new Date('2026-12-01T10:00:00Z'), new Date('2026-12-02T10:00:00.250Z'))
    const endless = await hold(p.id, 'MANUAL_HOLD', new Date(now - 366 * 24 * HOUR), new Date(now - 24 * HOUR))
    const damaged = await hold(p.id, 'DAMAGED', new Date(now - 50 * HOUR), new Date(now - 2 * HOUR))
    // For an order: the order settles it, whatever end somebody typed.
    const order = await inside(() => db().order.create({ data: { channel: 'MANUAL', channelOrderId: randomUUID(), status: 'PENDING', totalPrice: 1, customerName: 'Test', customerEmail: 'test@example.test', shippingAddress: {} } as never }))
    const forOrder = await hold(p.id, 'MANUAL_HOLD', new Date(now - 5 * HOUR), new Date(now - HOUR))
    await inside(() => db().stockReservation.update({ where: { id: forOrder }, data: { orderId: order.id } }))
    const { sweepExpiredReservations } = await import('../stock-level.service.js')
    expect(await inside(() => sweepExpiredReservations())).toBe(2)
    const open = await inside(() => db().stockReservation.findMany({ where: { stockLevel: { productId: p.id }, releasedAt: null }, select: { id: true } }))
    expect(open.map((h: { id: string }) => h.id).sort()).toEqual([old, endless, damaged, forOrder].sort())
    expect(open.map((h: { id: string }) => h.id)).not.toContain(typed)
    expect(open.map((h: { id: string }) => h.id)).not.toContain(promotion)
    expect(await level(p.id)).toEqual({ quantity: 20, reserved: 8, available: 12 })
  })

  it('🔴 a part released of a hold whose end is over: the rest stays held, it does not go on sale a moment later', async () => {
    const p = await aProduct(20)
    const recall = await hold(p.id, 'MANUAL_HOLD', new Date(Date.now() - 20 * 24 * HOUR), new Date(Date.now() - 6 * 24 * HOUR))
    const { releaseHoldUnits } = await import('./stock-hold.service.js')
    const { sweepExpiredReservations } = await import('../stock-level.service.js')
    await inside(() => releaseHoldUnits(recall, { quantity: 1, actor: PERSON }))
    vi.useFakeTimers({ now: Date.now() + 5 * 60_000, toFake: ['Date'] })
    try { expect(await inside(() => sweepExpiredReservations())).toBe(0) } finally { vi.useRealTimers() }
    expect(await level(p.id)).toEqual({ quantity: 20, reserved: 1, available: 19 })
  })

  it('🔴 a hold whose end passed long ago, while nobody ended holds by themselves, waits for a person: its pieces do not go on sale at once', async () => {
    const p = await aProduct(12)
    const now = Date.now()
    // The version before never ended a hold by hand: a recall check of 14 days, and the rest of an old hold of a day, are still held.
    await hold(p.id, 'MANUAL_HOLD', new Date(now - 20 * 24 * HOUR), new Date(now - 6 * 24 * HOUR))
    await hold(p.id, 'PROMOTION', new Date(now - 40 * HOUR), new Date(now - 30 * HOUR))
    const { sweepExpiredReservations } = await import('../stock-level.service.js')
    expect(await inside(() => sweepExpiredReservations())).toBe(0)
    expect(await level(p.id)).toEqual({ quantity: 12, reserved: 4, available: 8 })
  })

  it('the rest of an old hold released in part does not end by itself a moment later', async () => {
    const p = await aProduct(10)
    const old = await hold(p.id, 'MANUAL_HOLD', new Date('2026-12-01T10:00:00Z'), new Date('2026-12-02T10:00:00.250Z'))
    const { releaseHoldUnits } = await import('./stock-hold.service.js')
    const { sweepExpiredReservations } = await import('../stock-level.service.js')
    const part = await inside(() => releaseHoldUnits(old, { quantity: 1, actor: PERSON }))
    expect(part.remaining?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 300 * 24 * HOUR)
    await inside(() => sweepExpiredReservations())
    expect(await level(p.id)).toEqual({ quantity: 10, reserved: 1, available: 9 })
  })
})

describe('2 — the ledger names the person', () => {
  it('set a number, change it, move, hold, release, pause', async () => {
    const p = await aProduct(10)
    const ok = async (answer: Promise<{ status: number; body: Json }>) => { const r = await answer; expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body }
    await ok(call('POST', '/stock/adjust-location', { productId: p.id, locationId: loc.main, value: 12 }))
    await ok(call('POST', '/stock/adjust-locations', { reason: 'INVENTORY_COUNT', changes: [{ productId: p.id, locationId: loc.main, value: 14 }] }))
    await ok(call('POST', '/stock/transfer', { productId: p.id, fromLocationId: loc.main, toLocationId: loc.second, quantity: 2 }))
    const held = await ok(call('POST', '/stock/reserve', { productId: p.id, locationId: loc.main, quantity: 1, reason: 'MANUAL_HOLD' }))
    await ok(call('POST', `/stock/release/${held.reservation.id}`))
    await ok(call('POST', `/fulfillment/stock/${p.id}/adjust`, { change: 1 }))
    const row = await inside(() => db().stockLevel.findFirstOrThrow({ where: { productId: p.id, locationId: loc.main } }))
    await ok(call('PATCH', `/stock/${row.id}`, { change: -1 }))
    await ok(call('POST', '/stock/pause', { productIds: [p.id] }))
    expect(await actorsOf(p.id)).toEqual([PERSON])
  })

  it('a count keeps who started, counted, applied and completed it', async () => {
    const p = await aProduct(5)
    const count = await inside(() => db().cycleCount.create({ data: { locationId: loc.main, items: { create: [{ productId: p.id, sku: p.sku, expectedQuantity: 5 }] } } as never, include: { items: true } }))
    const url = `/fulfillment/cycle-counts/${count.id}`
    const item = (count as Json).items[0].id
    for (const [method, path, body] of [['POST', '/start', {}], ['PATCH', `/items/${item}`, { countedQuantity: 4 }], ['POST', `/items/${item}/reconcile`, {}], ['POST', '/complete', {}]] as const) {
      const r = await call(method, `${url}${path}`, body)
      expect(r.status, JSON.stringify(r.body)).toBe(200)
    }
    const done: Json = await inside(() => db().cycleCount.findUniqueOrThrow({ where: { id: count.id }, include: { items: true } }))
    expect([done.startedByUserId, done.completedByUserId, done.items[0].countedByUserId, done.items[0].reconciledByUserId]).toEqual([PERSON, PERSON, PERSON, PERSON])
    expect(await actorsOf(p.id)).toEqual([PERSON])
  })
})

describe('3 — due for a count', () => {
  it('best sellers first also when more are due than are shown; an ignored line stays due', async () => {
    const { findDueForCount } = await import('../cycle-count-scheduler.service.js')
    const place = await inside(async () => (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-TRUTH-DUE', name: 'Due' } })).id)
    const make = async (abcClass: string | null) => {
      const p = await aProduct(1, { abcClass })
      await inside(() => db().stockLevel.create({ data: { productId: p.id, locationId: place, quantity: 1, reserved: 0, available: 1 } }))
      return p
    }
    for (let i = 0; i < 4; i++) await make('D')
    const best = await make('A')
    const due = await inside(() => findDueForCount({ locationId: place, limit: 2 }))
    expect(due).toHaveLength(2)
    expect(due[0].productId).toBe(best.id)
    const page = await call('GET', '/fulfillment/cycle-counts/due?locationCode=TEST-TRUTH-DUE&limit=2')
    expect(page.status, JSON.stringify(page.body)).toBe(200)
    expect([page.body.due.length, page.body.count]).toEqual([2, 5])

    // Ignored in a completed count: nobody counted it.
    await inside(() => db().cycleCount.create({ data: {
      locationId: place, status: 'COMPLETED', completedAt: new Date(),
      items: { create: [{ productId: best.id, sku: best.sku, expectedQuantity: 1, status: 'IGNORED', reconciledAt: new Date() }] },
    } as never }))
    expect((await inside(() => findDueForCount({ locationId: place, limit: 10 }))).map((d) => d.productId)).toContain(best.id)
  })
})

describe('4 — a busy database', () => {
  it.each([
    ['POST', '/stock/adjust-location', (id: string) => ({ productId: id, locationId: loc.main, value: 3 })],
    ['POST', '/stock/transfer', (id: string) => ({ productId: id, fromLocationId: loc.main, toLocationId: loc.second, quantity: 1 })],
    ['POST', '/stock/reserve', (id: string) => ({ productId: id, locationId: loc.main, quantity: 1, reason: 'MANUAL_HOLD' })],
  ] as const)('%s %s says so in plain words and saves nothing', async (method, url, body) => {
    const p = await aProduct(4)
    busy.on = true
    const r = await call(method, url, body(p.id)).finally(() => { busy.on = false })
    expect(r).toEqual({ status: 503, body: { error: 'Nexus was too busy. Nothing was saved. Try again.', code: 'BUSY' } })
    expect(await level(p.id)).toEqual({ quantity: 4, reserved: 0, available: 4 })
  })
})

describe('5 — tiles', () => {
  it('a deleted product is in no tile', async () => {
    const { readStockKpis } = await import('./stock-kpis.service.js')
    const before: Json = await inside(() => readStockKpis())
    await aProduct(0, { deletedAt: new Date() })
    expect(await inside(() => readStockKpis())).toEqual(before)
  })

  it('working capital: only what is here, in euro, and how many have no cost in euro', async () => {
    const capital = async () => (await call('GET', '/fulfillment/replenishment/command-center/kpis')).body.workingCapital
    const base: Json = { velocity: 1, velocitySource: 'TRAILING_VELOCITY', leadTimeDays: 7, leadTimeSource: 'FALLBACK', safetyDays: 7, reorderPoint: 0, reorderQuantity: 0, urgency: 'LOW', needsReorder: false, status: 'ACTIVE' }
    const add = async (data: Json) => { const p = await aProduct(0); await inside(() => db().replenishmentRecommendation.create({ data: { ...base, productId: p.id, sku: p.sku, ...data } as never })) }
    await add({ totalAvailable: 10, inboundWithinLeadTime: 5, effectiveStock: 15, unitCostCents: 200, landedCostPerUnitCents: 250 })
    await add({ totalAvailable: 4, inboundWithinLeadTime: 0, effectiveStock: 4, unitCostCents: 100 })
    // Dollars are turned into euro with the rate of the suggestion; without a rate they are not added, and named.
    await add({ totalAvailable: 5, inboundWithinLeadTime: 0, effectiveStock: 5, unitCostCents: 1080, unitCostCurrency: 'USD', fxRateUsed: 1.08 })
    await add({ totalAvailable: 7, inboundWithinLeadTime: 0, effectiveStock: 7, unitCostCents: 900, unitCostCurrency: 'CNY' })
    await add({ totalAvailable: 0, inboundWithinLeadTime: 3, effectiveStock: 3 })
    expect(await capital()).toEqual({ totalCents: 10 * 250 + 4 * 100 + 5 * 1000, withoutCost: 1 })
  })
})

describe('6 — a number a channel reported', () => {
  const report = async (onHand: number, says: number) => {
    const p = await aProduct(0)
    await inside(() => db().stockLevel.create({ data: { productId: p.id, locationId: loc.shop, quantity: onHand, reserved: 0, available: onHand } }))
    const { recordChannelStockEvent } = await import('../channel-stock-event.service.js')
    const e = await inside(() => recordChannelStockEvent({ channel: 'SHOPIFY', channelEventId: randomUUID(), productId: p.id, channelReportedQty: says, locationId: loc.shop }))
    expect(e.status).toBe('REVIEW_NEEDED')
    return { productId: p.id, id: e.id }
  }
  it('is applied once; the second press changes nothing', async () => {
    const e = await report(20, 15)
    expect((await call('POST', `/stock/channel-events/${e.id}/apply`)).status).toBe(200)
    expect((await call('POST', `/stock/channel-events/${e.id}/apply`)).body).toMatchObject({ alreadyResolved: true })
    expect((await level(e.productId, loc.shop)).quantity).toBe(15)
    expect(await actorsOf(e.productId)).toEqual([PERSON])
  })
  it('is refused when the stock moved after the report: the difference is not true any more', async () => {
    const e = await report(20, 15)
    const { applyStockMovement } = await import('../stock-movement.service.js')
    await inside(() => applyStockMovement({ productId: e.productId, locationId: loc.shop, change: -5, reason: 'CHANNEL_STOCK_RECONCILIATION', actor: 'test' }))
    const r = await call('POST', `/stock/channel-events/${e.id}/apply`)
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('STOCK_MOVED')
    expect((await level(e.productId, loc.shop)).quantity).toBe(15)
    expect((await inside(() => db().channelStockEvent.findUniqueOrThrow({ where: { id: e.id } }))).status).toBe('REVIEW_NEEDED')
  })
})

describe('7 — Pause selling', () => {
  it('answers the number before and after of each shelf, and the page writes the number before back', async () => {
    const p = await aProduct(9)
    await call('POST', '/stock/reserve', { productId: p.id, locationId: loc.main, quantity: 2, reason: 'MANUAL_HOLD' })
    const paused = await call('POST', '/stock/pause', { productIds: [p.id] })
    expect(paused.body).toMatchObject({ paused: 1, units: 7, levels: [{ productId: p.id, locationId: loc.main, sku: p.sku, before: 9, after: 2 }] })
    expect(await level(p.id)).toEqual({ quantity: 2, reserved: 2, available: 0 })
    const [l] = paused.body.levels
    const back = await call('POST', '/stock/adjust-locations', { reason: 'INVENTORY_COUNT', notes: '[UNDO]', changes: [{ productId: l.productId, locationId: l.locationId, value: l.before, expected: l.after }] })
    expect(back.body.ok).toBe(true)
    expect(await level(p.id)).toEqual({ quantity: 9, reserved: 2, available: 7 })
  })
})

describe('8 — shipped although cancelled here', () => {
  it('the mark moves nothing, and the owed-order pass takes nothing, also when goods come in later', async () => {
    const p = await aProduct(0)
    const order: Json = await inside(() => db().order.create({ data: {
      channel: 'AMAZON', channelOrderId: randomUUID(), status: 'SHIPPED', fulfillmentMethod: 'FBM', shippedAt: new Date(), totalPrice: 1, customerName: 'Test', customerEmail: 'test@example.test', shippingAddress: {},
      items: { create: [{ productId: p.id, sku: p.sku, quantity: 2, price: 1 }] },
    } as never }))
    const { settleOwedWithoutMovementInTx } = await import('../stock-level.service.js')
    const { takeOwedAmazonFbmOrders } = await import('../reservation-reconcile.js')
    const mark = () => inside(() => db().$transaction((tx: Prisma.TransactionClient) => settleOwedWithoutMovementInTx(tx, { orderId: order.id, productId: p.id })))
    expect(await mark()).toBe(2)
    expect(await mark()).toBe(0)
    await call('POST', '/stock/adjust-location', { productId: p.id, locationId: loc.main, value: 10 })
    const pass = await inside(() => takeOwedAmazonFbmOrders())
    expect(pass.taken).toBe(0)
    expect(await level(p.id)).toEqual({ quantity: 10, reserved: 0, available: 10 })
  })
})

describe('9 — who may see what the stock cost', () => {
  beforeAll(() => inside(async () => {
    for (const role of Object.values(SYSTEM_ROLES)) {
      await db().role.upsert({ where: { key: role.key }, create: { key: role.key, name: role.key, permissions: [...role.permissions], isSystem: true }, update: { permissions: [...role.permissions] } })
    }
  }))
  it.each([
    ['OWNER', 200], ['ADMIN', 200], ['FINANCE', 200], ['OPS_MANAGER', 403], ['FULFILLMENT', 403], ['VIEWER', 403],
  ] as const)('%s: %i', async (role, status) => {
    signedIn = { id: `u-${role}`, permissionsVersion: 1, roleKeys: [role] }
    // Still in 2026: the files are a try of the running year. Once the year is over they are the ones that were kept (9b).
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T10:00:00Z') })
    try {
      for (const url of ['/stock/year-end-valuation?year=2026', '/stock/layer-check']) {
        const r = await call('GET', url)
        expect([url, r.status]).toEqual([url, status])
        // A refusal carries no sum.
        if (status === 403) expect(JSON.stringify(r.body)).not.toMatch(/cents/i)
      }
      // The ZIP for the accountant holds every cost: the same people, and nobody else.
      const file = await app.inject({ method: 'GET', url: '/api/stock/year-end-valuation/files?year=2026' })
      expect([file.statusCode, file.headers['content-type']]).toEqual([status, status === 200 ? 'application/zip' : 'application/json; charset=utf-8'])
      if (status === 200) expect(file.headers['content-disposition']).toMatch(/^attachment; filename="year-end_TRY-of-/)
    } finally { vi.useRealTimers(); signedIn = { id: PERSON, permissionsVersion: 1, roleKeys: ['OWNER'] } }
  })
})

describe('9b — the year-end value in the first hour of the new year', () => {
  afterAll(() => { vi.useRealTimers() })
  it('at 00:20 in Rome on 1 January the year 2026 is over: the page gets what was saved at midnight, not the stock of now', async () => {
    const { snapshotYearEndValuation } = await import('../year-end-snapshot.service.js')
    await inside(() => snapshotYearEndValuation(2026, { notes: 'test' }))
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:20:00Z') })
    try {
      expect((await call('GET', '/stock/year-end-valuation?year=2026')).body).toMatchObject({ source: 'snapshot', notes: 'test' })
      expect((await call('GET', '/stock/year-end-valuation')).body).toMatchObject({ year: 2027, source: 'live' })
    } finally { vi.useRealTimers() }
  })
  it('🔴 in January "Save a snapshot now" cannot put the new stock over the old year, and the ZIP is of the old one', async () => {
    const at = (when: string) => inside(() => db().yearEndSnapshot.updateMany({ where: { year: 2026 }, data: { snapshotAt: new Date(when) } }))
    await at('2026-12-31T23:00:00Z')
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-08T10:00:00Z') })
    try {
      const refused = await call('POST', '/stock/year-end-valuation/snapshot', { year: 2026, notes: 'again' })
      expect(refused).toMatchObject({ status: 409, body: { code: 'YEAR_KEPT', error: '2026 is kept already, from the end of the year. Today’s stock would go over it, so nothing was saved.' } })
      const file = await app.inject({ method: 'GET', url: '/api/stock/year-end-valuation/files?year=2026' })
      expect([file.statusCode, file.headers['content-disposition']]).toEqual([200, expect.stringMatching(/filename="year-end_2026_/)])
      // A year nobody kept has no files; a year that a person saved before its end may be saved again.
      expect(await call('GET', '/stock/year-end-valuation/files?year=2025')).toMatchObject({ status: 404, body: { error: 'Nothing was kept for 2025, so there are no files.' } })
      expect((await call('GET', '/stock/year-end-valuation/files?year=soon')).status).toBe(400)
      await at('2026-12-20T10:00:00Z')
      expect((await call('POST', '/stock/year-end-valuation/snapshot', { year: 2026 })).status).toBe(200)
    } finally { vi.useRealTimers() }
  })
})

describe('10 — the search of Overview', () => {
  beforeAll(() => inside(async () => {
    const family = await db().product.create({ data: { sku: 'TRUTH-FAM-BOOT', name: 'Boot of the search test', basePrice: 10, isParent: true } as never })
    for (const [size, asin] of [['39', 'B0TRUTH039'], ['40', 'B0TRUTH040']]) {
      await db().product.create({ data: { sku: `TRUTH-SIZE-${size}`, name: `Size ${size}`, amazonAsin: asin, basePrice: 10, parentId: family.id } as never })
    }
    await db().product.create({ data: { sku: 'TRUTH-SIZE-GONE', name: 'Gone', basePrice: 10, parentId: family.id, deletedAt: new Date() } as never })
  }))
  const find = async (query: string) => {
    const r = await call('GET', `/stock/products?${query}`)
    return { total: r.body.total, search: r.body.search, items: (r.body.items as Json[]).map((p) => [p.sku, p.bySize ?? false]) }
  }
  it('the SKU on a label is a size\'s: its family is found, says that a size brought it, and opens to that size alone', async () => {
    expect(await find('search=truth-size-39')).toEqual({ total: 1, search: 'truth-size-39', items: [['TRUTH-FAM-BOOT', true]] })
    expect((await find('search=B0TRUTH040')).items).toEqual([['TRUTH-FAM-BOOT', true]])
    const family = await inside(() => db().product.findUniqueOrThrow({ where: { workspace_sku: { workspaceId: LEGACY_WORKSPACE_ID, sku: 'TRUTH-FAM-BOOT' } } } as never)) as Json
    expect((await find(`parentId=${family.id}&search=truth-size-39`)).items).toEqual([['TRUTH-SIZE-39', false]])
    expect((await find(`parentId=${family.id}`)).items.map((i) => i[0])).toEqual(['TRUTH-SIZE-39', 'TRUTH-SIZE-40'])
  })
  it('the family by its own words as before; a deleted size and a SKU nobody has find nothing', async () => {
    expect((await find('search=TRUTH-FAM')).items).toEqual([['TRUTH-FAM-BOOT', false]])
    expect((await find('search=TRUTH-SIZE-GONE')).total).toBe(0)
    expect((await find('search=TRUTH-NOBODY')).total).toBe(0)
  })
})
