/**
 * ISR v2 SK-1 — checked stock writes (boards S01b, S02, S02b, S02c, S06a, S06c).
 *
 *   SK-1a  One press = one write: the Stock page's writes honour the Idempotency-Key (lib/command-idempotency.ts), so a
 *          resend after a lost answer replays it and never moves stock twice.
 *   SK-1b  Bulk move: a quantity per row, at most what is FREE at the source (on hand − reserved); Amazon FBA and
 *          Shopify are never a destination; every row is answered (saved / notSaved with the code and `free` / skipped).
 *   SK-1c  PATCH /stock/:id: only the reasons a person chooses; `expected` (the on-hand the person saw) → a moved number
 *          answers 409 STALE_ON_HAND with the number now and saves nothing.
 *   SK-1d  The batch of counts: a refused row carries the numbers it holds now (on hand, reserved).
 *
 * Real SQL (PGlite with the production schema); the real route plugin and the real idempotency hooks in a Fastify app.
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
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client

type Json = any
const loc = { main: '', second: '', fba: '', shop: '' }
let app: FastifyInstance

async function call(method: 'POST' | 'PATCH', url: string, payload: unknown, key?: string): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, payload: payload as never, ...(key ? { headers: { 'idempotency-key': key } } : {}) })
  return { status: response.statusCode, body: response.json() }
}
const levelOf = (productId: string, locationId: string) =>
  inside(async () => db().stockLevel.findFirst({ where: { productId, locationId }, select: { id: true, quantity: true, reserved: true, available: true } }))
const movementsOf = (productId: string) => inside(() => db().stockMovement.findMany({ where: { productId }, select: { reason: true, change: true, locationId: true } }))

/** A product with `atMain` units at the main warehouse, `reserved` of them reserved; optional FBA and Shopify levels. */
async function aProduct(atMain: number, reserved = 0, extra: { fba?: number; shop?: number } = {}) {
  return inside(async () => {
    const product = await db().product.create({ data: { sku: `TEST-SK1-${randomUUID().slice(0, 8)}`, name: 'Test jacket', basePrice: '10.00', totalStock: atMain } as never })
    await db().stockLevel.create({ data: { productId: product.id, locationId: loc.main, quantity: atMain, reserved, available: atMain - reserved } })
    if (extra.fba !== undefined) await db().stockLevel.create({ data: { productId: product.id, locationId: loc.fba, quantity: extra.fba, reserved: 0, available: extra.fba } })
    if (extra.shop !== undefined) await db().stockLevel.create({ data: { productId: product.id, locationId: loc.shop, quantity: extra.shop, reserved: 0, available: extra.shop } })
    return product.id
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const warehouse = await db().warehouse.create({ data: { code: 'TEST-SK1-WH', name: 'Main', isDefault: true } as never })
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK1-MAIN', name: 'Main warehouse', warehouseId: warehouse.id } })).id
    loc.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK1-SECOND', name: 'Second warehouse' } })).id
    loc.fba = (await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-SK1-FBA', name: 'Amazon FBA' } })).id
    loc.shop = (await db().stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-SK1-SHOP', name: 'Shopify shop' } })).id
  })
  const { registerCommandIdempotency } = await import('../../lib/command-idempotency.js')
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(business, done) })
  registerCommandIdempotency(app)
  await app.register((await import('../../routes/stock.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('SK-1a — one press, one stock write', () => {
  it('every Stock write route honours the key (transfer-order create, receive and close already did)', async () => {
    const { COMMAND_SCOPE_ROUTES, METHOD_COMMAND_SCOPE_ROUTES } = await import('../../lib/command-idempotency.js')
    for (const route of [
      '/api/stock/adjust-location', '/api/stock/adjust-locations', '/api/stock/transfer', '/api/stock/bulk-transfer',
      '/api/stock/reserve', '/api/stock/release/:reservationId', '/api/stock/pause',
      '/api/stock/transfer-orders', '/api/stock/transfer-orders/:id/receive', '/api/stock/transfer-orders/:id/close',
    ]) expect(COMMAND_SCOPE_ROUTES).toContain(route)
    expect(METHOD_COMMAND_SCOPE_ROUTES).toContain('PATCH /api/stock/:id')
  })

  it('a count sent twice with one key: one movement, the same answer replayed', async () => {
    const p = await aProduct(9)
    const body = { productId: p, locationId: loc.main, value: 7, expected: 9, reason: 'WRITE_OFF' }
    const first = await call('POST', '/api/stock/adjust-location', body, 'sk1-count-1')
    const again = await call('POST', '/api/stock/adjust-location', body, 'sk1-count-1')
    expect(first.status).toBe(200)
    expect(again).toEqual(first)
    expect(await movementsOf(p)).toEqual([{ reason: 'WRITE_OFF', change: -2, locationId: loc.main }])
    expect((await levelOf(p, loc.main))?.quantity).toBe(7)
  })

  it('🔴 a move from one bin to another sent twice with one key (the page heard no answer): the pieces move once', async () => {
    const p = await aProduct(10)
    const bins = await inside(async () => {
      const [from, to] = await Promise.all(['A', 'B'].map((n) => db().stockBin.create({ data: { locationId: loc.main, code: `SK1-${n}-${randomUUID().slice(0, 6)}` } as never })))
      const level = await db().stockLevel.findFirstOrThrow({ where: { productId: p, locationId: loc.main } })
      await db().stockBinQuantity.create({ data: { binId: from.id, stockLevelId: level.id, quantity: 8 } as never })
      return { from: from.id, to: to.id }
    })
    const body = { productId: p, fromBinId: bins.from, toBinId: bins.to, quantity: 3 }
    const first = await call('POST', '/api/stock/bins/move', body, 'sk1-bin')
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(await call('POST', '/api/stock/bins/move', body, 'sk1-bin')).toEqual(first)
    const held = async (binId: string) => (await inside(() => db().stockBinQuantity.findFirst({ where: { binId }, select: { quantity: true } })))?.quantity
    expect([await held(bins.from), await held(bins.to)]).toEqual([5, 3])
  })

  it('a move, a bulk move, a reserve, a release and an Adjust sent twice with one key: each runs once', async () => {
    const p = await aProduct(10)
    const move = { productId: p, fromLocationId: loc.main, toLocationId: loc.second, quantity: 2 }
    expect((await call('POST', '/api/stock/transfer', move, 'sk1-move')).status).toBe(200)
    expect((await call('POST', '/api/stock/transfer', move, 'sk1-move')).status).toBe(200)
    const bulk = { toLocationId: loc.second, items: [{ productId: p, fromLocationId: loc.main, quantity: 1 }] }
    expect((await call('POST', '/api/stock/bulk-transfer', bulk, 'sk1-bulk')).body.succeeded).toBe(1)
    expect((await call('POST', '/api/stock/bulk-transfer', bulk, 'sk1-bulk')).body.succeeded).toBe(1)
    expect(await levelOf(p, loc.second)).toMatchObject({ quantity: 3 })
    expect(await levelOf(p, loc.main)).toMatchObject({ quantity: 7 })

    const hold = { productId: p, locationId: loc.main, quantity: 2, reason: 'MANUAL_HOLD' }
    const held = await call('POST', '/api/stock/reserve', hold, 'sk1-hold')
    expect(await call('POST', '/api/stock/reserve', hold, 'sk1-hold')).toEqual(held)
    expect(await levelOf(p, loc.main)).toMatchObject({ reserved: 2 })
    const id = held.body.reservation.id as string
    const released = await call('POST', `/api/stock/release/${id}`, {}, 'sk1-release')
    expect(released.status).toBe(200)
    expect(await call('POST', `/api/stock/release/${id}`, {}, 'sk1-release')).toEqual(released)

    const level = await levelOf(p, loc.main)
    const adjust = { change: -1, reason: 'WRITE_OFF', notes: '[DAMAGE] TEST', expected: 7 }
    expect((await call('PATCH', `/api/stock/${level!.id}`, adjust, 'sk1-adjust')).status).toBe(200)
    expect((await call('PATCH', `/api/stock/${level!.id}`, adjust, 'sk1-adjust')).status).toBe(200)
    expect(await levelOf(p, loc.main)).toMatchObject({ quantity: 6, reserved: 0 })
    expect((await movementsOf(p)).filter((m) => m.reason === 'WRITE_OFF')).toHaveLength(1)
  })

  it('a refused write releases its key: Retry with the same key runs again', async () => {
    const p = await aProduct(5)
    const stale = { productId: p, locationId: loc.main, value: 4, expected: 6 }
    expect((await call('POST', '/api/stock/adjust-location', stale, 'sk1-retry')).status).toBe(409)
    // The 409 released the key: the same key with the fixed number runs (it is not a replay of the refusal).
    expect((await call('POST', '/api/stock/adjust-location', { ...stale, expected: 5 }, 'sk1-retry')).status).toBe(200)
  })
})

describe('SK-1b — bulk move: a quantity per row, free units only, own warehouses only', () => {
  it('a row that asks for more than is free is refused with the number free now; the other rows move', async () => {
    const a = await aProduct(9, 3) // free 6
    const b = await aProduct(4, 1) // free 3
    const out = await call('POST', '/api/stock/bulk-transfer', {
      toLocationId: loc.second,
      items: [
        { productId: a, fromLocationId: loc.main, quantity: 7 },
        { productId: b, fromLocationId: loc.main, quantity: 3 },
        { productId: b, fromLocationId: loc.main, quantity: 0 },
      ],
    })
    expect(out.status).toBe(200)
    expect(out.body).toMatchObject({ succeeded: 1, failed: 1, requested: 3 })
    expect(out.body.notSaved).toEqual([expect.objectContaining({ productId: a, fromLocationId: loc.main, quantity: 7, code: 'INSUFFICIENT_AVAILABLE', free: 6 })])
    expect(out.body.saved).toEqual([expect.objectContaining({ productId: b, fromLocationId: loc.main, quantity: 3, transferId: expect.any(String) })])
    expect(out.body.skipped).toEqual([{ productId: b, fromLocationId: loc.main, code: 'NOTHING_TO_MOVE', reason: 'The row asks for 0 units.' }])
    expect(out.body.errors).toHaveLength(1)
    // Reserved units never moved; the refused row moved nothing.
    expect(await levelOf(a, loc.main)).toMatchObject({ quantity: 9, reserved: 3 })
    expect(await levelOf(b, loc.main)).toMatchObject({ quantity: 1, reserved: 1 })
    expect(await levelOf(b, loc.second)).toMatchObject({ quantity: 3 })
    // Exactly the free units move.
    const six = await call('POST', '/api/stock/bulk-transfer', { toLocationId: loc.second, items: [{ productId: a, fromLocationId: loc.main, quantity: 6 }] })
    expect(six.body).toMatchObject({ succeeded: 1, failed: 0 })
    expect(await levelOf(a, loc.main)).toMatchObject({ quantity: 3, reserved: 3 })
  })

  it('Amazon FBA and Shopify are never a destination; an unknown one is refused; nothing moves', async () => {
    const p = await aProduct(5, 0, { fba: 4, shop: 2 })
    const items = [{ productId: p, fromLocationId: loc.main, quantity: 1 }]
    expect(await call('POST', '/api/stock/bulk-transfer', { toLocationId: loc.fba, items })).toMatchObject({ status: 400, body: { code: 'FBA_READ_ONLY' } })
    expect(await call('POST', '/api/stock/bulk-transfer', { toLocationId: loc.shop, items })).toMatchObject({ status: 400, body: { code: 'SHOPIFY_SYNCED_READ_ONLY' } })
    expect(await call('POST', '/api/stock/bulk-transfer', { toLocationId: 'nope', items })).toMatchObject({ status: 404, body: { code: 'NO_LOCATION' } })
    expect(await call('POST', '/api/stock/bulk-transfer', { toLocationId: loc.second, items: [] })).toMatchObject({ status: 400 })
    // Out of FBA: refused per row with its own words.
    const fromFba = await call('POST', '/api/stock/bulk-transfer', { toLocationId: loc.second, items: [{ productId: p, fromLocationId: loc.fba, quantity: 1 }] })
    expect(fromFba.body.notSaved).toEqual([expect.objectContaining({ code: 'FBA_READ_ONLY' })])
    expect(await levelOf(p, loc.fba)).toMatchObject({ quantity: 4 })
    expect(await levelOf(p, loc.shop)).toMatchObject({ quantity: 2 })
    expect(await levelOf(p, loc.main)).toMatchObject({ quantity: 5 })
    expect(await movementsOf(p)).toEqual([])
  })
})

describe('SK-1c — PATCH /stock/:id: allowed reasons, the number the person saw', () => {
  it('a channel reason is refused; a moved number answers 409 with the number now; the seen number saves', async () => {
    const p = await aProduct(9)
    const level = await levelOf(p, loc.main)
    expect(await call('PATCH', `/api/stock/${level!.id}`, { change: -1, reason: 'SYNC_RECONCILIATION' }))
      .toEqual({ status: 400, body: { error: 'Reason SYNC_RECONCILIATION is not one a person can choose here.', code: 'REASON_NOT_ALLOWED' } })
    const stale = await call('PATCH', `/api/stock/${level!.id}`, { change: -2, reason: 'WRITE_OFF', expected: 10 })
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({ code: 'STALE_ON_HAND', current: 9 })
    expect(await movementsOf(p)).toEqual([])
    const saved = await call('PATCH', `/api/stock/${level!.id}`, { change: -2, reason: 'WRITE_OFF', expected: 9 })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ ok: true, movement: { change: -2, reason: 'WRITE_OFF' } })
    // Without `expected`, as before; without a reason, MANUAL_ADJUSTMENT as before.
    expect((await call('PATCH', `/api/stock/${level!.id}`, { change: 1 })).body).toMatchObject({ ok: true, movement: { change: 1, reason: 'MANUAL_ADJUSTMENT' } })
    expect(await levelOf(p, loc.main)).toMatchObject({ quantity: 8 })
  })

  it('FBA and Shopify levels are never changed through it', async () => {
    const p = await aProduct(3, 0, { fba: 4, shop: 2 })
    const fba = await levelOf(p, loc.fba)
    const shop = await levelOf(p, loc.shop)
    expect(await call('PATCH', `/api/stock/${fba!.id}`, { change: -1 })).toMatchObject({ status: 400, body: { code: 'FBA_READ_ONLY' } })
    expect(await call('PATCH', `/api/stock/${shop!.id}`, { change: -1, reason: 'MANUAL_ADJUSTMENT' })).toMatchObject({ status: 400, body: { code: 'PROTECTED_LOCATION' } })
    expect(await levelOf(p, loc.fba)).toMatchObject({ quantity: 4 })
    expect(await levelOf(p, loc.shop)).toMatchObject({ quantity: 2 })
  })
})

describe('SK-1d — the batch of counts says what each refused row holds now', () => {
  it('a stale row and a row under its reserved units carry on hand and reserved now', async () => {
    const a = await aProduct(8)
    const b = await aProduct(5, 4)
    const out = await call('POST', '/api/stock/adjust-locations', {
      reason: 'WRITE_OFF',
      changes: [
        { productId: a, locationId: loc.main, value: 6, expected: 9 },
        { productId: b, locationId: loc.main, value: 3, expected: 5 },
      ],
    })
    expect(out.status).toBe(200)
    expect(out.body.results).toEqual([
      expect.objectContaining({ productId: a, ok: false, code: 'STALE_ON_HAND', current: 8, reserved: 0 }),
      expect.objectContaining({ productId: b, ok: false, code: 'BELOW_RESERVED', current: 5, reserved: 4 }),
    ])
  })
})
