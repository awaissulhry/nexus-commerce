/**
 * The supply numbers in the menu (GET /api/fulfillment/supply/badges, supplyBadgeCounts): counted from the level each SKU was last
 * checked with, never by working the whole shop out, and after every kind of stock change the same as the page's own count
 * (GET /api/fulfillment/supply `countsByPage`, `outByPage`), which does work everything out.
 *
 * Real SQL (PGlite with the production schema), the real writers and the real recheck; only its 5 s of waiting are left out.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null },
  }
})
/** What the read of the suggestions was asked for: null = the whole shop. */
const asked: unknown[] = []
vi.mock('../replenishment/suggestions.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../replenishment/suggestions.service.js')>()
  return { ...real, computeReplenishmentSuggestions: (params: never, only: never) => { asked.push(only ?? null); return real.computeReplenishmentSuggestions(params, only) } }
})

const { listSupplyStatuses, supplyBadgeCounts } = await import('./supply-status.service.js')
const { flushSupplyRechecks, recheckSupplyNow } = await import('./supply-change.service.js')
const { applyStockMovement } = await import('../stock-movement.service.js')
const { releaseReservation, reserveStock } = await import('../stock-level.service.js')
const { createInboundShipment } = await import('./inbound-create.js')
const { updateInboundDetails } = await import('./inbound-edit.js')
const { publishInboundEvent } = await import('../inbound-events.service.js')
const { receiveItems } = await import('../inbound.service.js')

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const DAY = 86_400_000
const day = (n: number) => new Date(new Date(Date.now() + n * DAY).toISOString().slice(0, 10))
const id: Record<string, string> = {}
let own = '', warehouse = ''

const page = () => inside(async () => { const { countsByPage, outByPage } = await listSupplyStatuses({ pageSize: 1 }); return { countsByPage, outByPage } })
const menu = () => inside(() => supplyBadgeCounts())
const product = (key: string) => inside(async () => { id[key] = (await database.client.product.create({ data: { sku: `BADGE-${key}`, name: `Badge ${key}`, basePrice: '50' } as never })).id })
/** 60 pieces, 1 sold a day: OK until something happens. */
const good = async (key: string) => {
  await product(key)
  await inside(async () => {
    await database.client.stockLevel.create({ data: { productId: id[key]!, locationId: own, quantity: 60, available: 60 } as never })
    for (let d = 1; d <= 29; d++) await database.client.dailySalesAggregate.create({ data: { sku: `BADGE-${key}`, channel: 'EBAY', marketplace: 'IT', day: day(-d), unitsSold: 1 } as never })
  })
}
/** The menu before and after `change`: the same as the page both times, and the change did move the number. */
async function follows(change: () => Promise<unknown>) {
  const before = await menu()
  expect(before).toEqual(await page())
  await inside(change)
  await inside(() => flushSupplyRechecks())
  const after = await menu()
  expect(after).toEqual(await page())
  expect(after).not.toEqual(before)
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    warehouse = (await database.client.warehouse.create({ data: { code: 'IT-MAIN', name: 'Main', isDefault: true } as never })).id
    own = (await database.client.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Main', warehouseId: warehouse } as never })).id
  })
  for (const key of ['SOLD', 'HELD', 'TX', 'ARRIVES', 'SEEN', 'LEFT']) await good(key)
  await inside(() => recheckSupplyNow(null))
}, 180_000)
afterAll(async () => { await database?.close() })
beforeEach(() => { asked.length = 0 })

describe('the menu number agrees with the page after every kind of stock change', () => {
  it('sold out, and put back', async () => {
    await follows(() => applyStockMovement({ productId: id.SOLD!, locationId: own, change: -60, reason: 'ORDER_PLACED', actor: 'test' } as never))
    expect((await menu()).outByPage.replenishment).toBe(1)
    await follows(() => applyStockMovement({ productId: id.SOLD!, locationId: own, change: 60, reason: 'MANUAL_ADJUSTMENT', actor: 'test' } as never))
  }, 60_000)

  it('all pieces held for an order, and given back', async () => {
    let hold = ''
    await follows(async () => { hold = (await reserveStock({ productId: id.HELD!, locationId: own, quantity: 60, reason: 'MANUAL_HOLD', actor: 'test' })).id })
    await follows(() => releaseReservation(hold, { actor: 'test' }))
  }, 60_000)

  it('a movement inside the caller\'s own transaction (the stock cell of the product pages)', async () => {
    const { default: prisma } = await import('../../db.js')
    await follows(() => prisma.$transaction((tx) => applyStockMovement({ productId: id.TX!, locationId: own, change: -60, reason: 'MANUAL_ADJUSTMENT', actor: 'test', tx } as never)))
  }, 60_000)

  it('a delivery is made, its day moves, it arrives', async () => {
    await inside(() => applyStockMovement({ productId: id.ARRIVES!, locationId: own, change: -57, reason: 'MANUAL_ADJUSTMENT', actor: 'test' } as never))
    await inside(() => flushSupplyRechecks())
    let ship = { id: '', items: [] as Array<{ id: string }> }
    await follows(async () => {
      ship = await createInboundShipment({ type: 'SUPPLIER', warehouseId: warehouse, expectedAt: day(4).toISOString(), items: [{ productId: id.ARRIVES!, sku: 'BADGE-ARRIVES', quantityExpected: 90 }] } as never) as never
      await database.client.inboundShipment.update({ where: { id: ship.id }, data: { status: 'IN_TRANSIT' } as never })
      publishInboundEvent({ type: 'inbound.updated', shipmentId: ship.id, reason: 'transition', ts: Date.now() })
    })
    await follows(() => updateInboundDetails({ shipmentId: ship.id, expectedVersion: 1, changes: { expectedAt: day(80).toISOString() } }))
    await follows(() => receiveItems({ shipmentId: ship.id, actor: 'test', items: [{ itemId: ship.items[0]!.id, quantityReceived: 90 }] } as never))
  }, 90_000)

  it('a SKU nobody checked yet is counted, and a dismissed suggestion waits on no page', async () => {
    await product('NEW')
    expect((await page()).countsByPage.replenishment).toBeGreaterThan(0)
    expect(await menu()).toEqual(await page())
    await inside(() => applyStockMovement({ productId: id.LEFT!, locationId: own, change: -60, reason: 'MANUAL_ADJUSTMENT', actor: 'test' } as never))
    await inside(() => flushSupplyRechecks())
    const before = await menu()
    await inside(() => database.client.replenishmentRecommendation.create({ data: { productId: id.LEFT!, sku: 'BADGE-LEFT', velocity: '1', velocitySource: 'test', leadTimeDays: 14, leadTimeSource: 'test', safetyDays: 0, totalAvailable: 0, inboundWithinLeadTime: 0, effectiveStock: 0, reorderPoint: 14, reorderQuantity: 30, urgency: 'CRITICAL', needsReorder: true, status: 'DISMISSED', dismissedAt: new Date() } as never }))
    expect((await menu()).countsByPage.replenishment).toBe(before.countsByPage.replenishment - 1)
    expect(await menu()).toEqual(await page())
  }, 60_000)

  it('asks for no whole shop: only for the new and the dismissed SKU', async () => {
    await menu()
    expect(asked).toEqual([{ productIds: expect.arrayContaining([id.NEW, id.LEFT]), parentIds: undefined }])
  })

  it('a shop before its first night is worked out once, and that answer serves every tab for some minutes', async () => {
    await inside(() => database.client.product.createMany({ data: Array.from({ length: 201 }, (_, i) => ({ sku: `BADGE-FIRST-${i}`, name: 'First night', basePrice: '5' })) as never }))
    const [a, b] = [await menu(), await menu()]
    expect(a).toEqual(b)
    expect(asked).toEqual([null])
    expect(a).toEqual(await page())
  }, 60_000)
})
