/**
 * The cost layers, lots and bins follow the number (stock-follow.ts): after every movement the layers of a product hold as
 * many pieces as its own shelves, no lot holds more than we own, no bin more than its shelf.
 *
 * Before: 10 pieces at 10 euro and 100 typed in by mistake at 50, taken back: on hand 10, layers 110, lot 100, bin 100, and
 * 5,000 euro too much in the year-end value. A returned piece was sold again at a cost of 0.
 *
 * Real SQL (PGlite with the production schema); the real receive route and the one stock writer.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { layerStepOf } from './stock-follow.js'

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
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))
vi.mock('../supply/supply-change.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), recheckSupply: vi.fn() }))
vi.mock('../inbound-events.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), publishInboundEvent: vi.fn() }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client

type Json = any
const at = { warehouse: '', main: '', second: '', secondWarehouse: '' }
let app: FastifyInstance
let writer: typeof import('../stock-movement.service.js')

async function call(method: 'GET' | 'POST', url: string, payload?: unknown): Promise<Json> {
  const response = await app.inject({ method, url: `/api${url}`, payload: payload as never })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const aProduct = (data: Record<string, unknown> = {}) => inside(() => db().product.create({ data: { sku: `TEST-FOLLOW-${randomUUID().slice(0, 8)}`, name: 'Test boot', basePrice: '10.00', costingMethod: 'FIFO', ...data } as never })) as Promise<Json>
/** One arrival of one line, in euro; each has a shipment of its own, as a delivery has. */
const arrival = (product: Json, expected: number, euro: number) => inside(async () => {
  const s: Json = await db().inboundShipment.create({
    data: {
      type: 'SUPPLIER', status: 'ARRIVED', reference: randomUUID(), warehouseId: at.warehouse, currencyCode: 'EUR',
      items: { create: [{ productId: product.id, sku: product.sku, quantityExpected: expected, unitCostCents: euro * 100 }] },
    } as never,
    include: { items: true },
  })
  return { id: s.id as string, itemId: s.items[0].id as string }
})
const receive = (s: { id: string; itemId: string }, total: number, extra: Record<string, unknown> = {}) =>
  call('POST', `/fulfillment/inbound/${s.id}/receive`, { items: [{ itemId: s.itemId, quantityReceived: total, ...extra }] })
const move = (productId: string, change: number, reason: string, extra: Record<string, unknown> = {}) =>
  inside(() => writer.applyStockMovement({ productId, locationId: at.main, change, reason: reason as never, ...extra })) as Promise<Json>

/** What stands beside the number, and that it agrees with it. */
async function beside(productId: string) {
  return inside(async () => {
    const levels = await db().stockLevel.findMany({ where: { productId, location: { type: 'WAREHOUSE' } }, select: { quantity: true, binQuantities: { select: { quantity: true } } } }) as Json[]
    const layers = await db().stockCostLayer.findMany({ where: { productId }, select: { unitsReceived: true, unitsRemaining: true, unitCost: true, costUnsure: true } }) as Json[]
    const lots = await db().lot.findMany({ where: { productId }, select: { unitsReceived: true, unitsRemaining: true } }) as Json[]
    const sum = (rows: Json[], key: string) => rows.reduce((n, r) => n + r[key], 0)
    return {
      onHand: sum(levels, 'quantity'), layers: sum(layers, 'unitsRemaining'),
      euro: layers.reduce((n, l) => n + l.unitsRemaining * Number(l.unitCost), 0),
      lots: sum(lots, 'unitsRemaining'), bins: levels.reduce((n, l) => n + sum(l.binQuantities, 'quantity'), 0),
      unsure: layers.filter((l) => l.unitsRemaining > 0 && l.costUnsure).map((l) => l.costUnsure),
    }
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    at.warehouse = (await db().warehouse.create({ data: { code: 'IT-MAIN', name: 'Main', isDefault: true } as never })).id
    at.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Main', warehouseId: at.warehouse } })).id
    at.secondWarehouse = (await db().warehouse.create({ data: { code: 'TEST-FOLLOW-2', name: 'Second' } as never })).id
    at.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-FOLLOW-2', name: 'Second', warehouseId: at.secondWarehouse } })).id
    for (const code of ['A-1', 'B-1']) await db().stockBin.create({ data: { locationId: at.main, code } as never })
  })
  writer = await import('../stock-movement.service.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-follow' }; withWorkspace(business, done) })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 240_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('which way the layers go', () => {
  it.each([
    ['SUPPLIER_DELIVERY', -1, 'take-back'], ['RETURN_RESTOCKED', -1, 'take-back'],
    ['INVENTORY_COUNT', -1, 'use-up'], ['MANUAL_ADJUSTMENT', -1, 'use-up'], ['CHANNEL_STOCK_RECONCILIATION', -1, 'use-up'],
    ['INVENTORY_COUNT', 1, 'give-back'], ['RETURN_RESTOCKED', 1, 'give-back'], ['ORDER_CANCELLED', 1, 'give-back'],
    // The writer's own rules do these: a sale, a write-off, a receipt. A transfer and Amazon's number change no layer.
    ['ORDER_PLACED', -1, 'none'], ['WRITE_OFF', -1, 'none'], ['SUPPLIER_DELIVERY', 1, 'none'],
    ['TRANSFER_OUT', -1, 'none'], ['TRANSFER_IN', 1, 'none'], ['SYNC_RECONCILIATION', -1, 'none'],
  ] as const)('%s %i: %s', (reason, change, step) => { expect(layerStepOf(reason, change)).toBe(step) })
})

describe('a receipt that is taken back', () => {
  it('100 typed by mistake and undone: its layer, its lot and its bin are gone, and the next sale costs what the goods cost', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 10, 10), 10, { lotNumber: 'L-OLD', binCode: 'B-1' })
    const wrong = await arrival(p, 100, 50)
    const done = await receive(wrong, 100, { lotNumber: 'L-WRONG', binCode: 'A-1' })
    expect(await beside(p.id)).toMatchObject({ onHand: 110, layers: 110, euro: 5100, lots: 110, bins: 110 })
    const receipt: Json = await inside(() => db().inboundReceipt.findFirstOrThrow({ where: { inboundShipmentItemId: wrong.itemId } }))
    expect(done).toBeTruthy()
    await receive(wrong, 0, { expectedReceived: 100, idempotencyKey: `undo:${receipt.id}` })
    expect(await beside(p.id)).toEqual({ onHand: 10, layers: 10, euro: 100, lots: 10, bins: 10, unsure: [] })
    const bin: Json = await inside(() => db().stockBinQuantity.findFirstOrThrow({ where: { stockLevel: { productId: p.id }, bin: { code: 'B-1' } } }))
    expect(bin.quantity).toBe(10)
    await receive(await arrival(p, 10, 80), 10)
    expect((await move(p.id, -10, 'WRITE_OFF')).cogsCents).toBe(10 * 1000)
    expect((await move(p.id, -10, 'WRITE_OFF')).cogsCents).toBe(10 * 8000)
  })

  it('some of it was sold already: the rest comes out of the oldest layer, and pieces and layers still agree', async () => {
    const p = await aProduct({ costingMethod: 'LIFO' })
    await receive(await arrival(p, 10, 10), 10)
    const second = await arrival(p, 10, 50)
    await receive(second, 10)
    await move(p.id, -4, 'WRITE_OFF')
    await receive(second, 0, { expectedReceived: 10 })
    expect(await beside(p.id)).toMatchObject({ onHand: 6, layers: 6, euro: 60 })
  })
})

describe('counts and numbers set by hand', () => {
  it('down uses up layers, up makes one at the average, and the page\'s Undo gives the same cost back', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 5, 10), 5)
    await receive(await arrival(p, 5, 30), 5)
    const down = await move(p.id, -5, 'INVENTORY_COUNT')
    expect(down.cogsCents).toBe(5000)
    expect(await beside(p.id)).toMatchObject({ onHand: 5, layers: 5, euro: 150 })
    await move(p.id, 5, 'INVENTORY_COUNT', { notes: '[UNDO]' })
    expect(await beside(p.id)).toMatchObject({ onHand: 10, layers: 10, euro: 200 })
    await move(p.id, 2, 'MANUAL_ADJUSTMENT')
    expect(await beside(p.id)).toMatchObject({ onHand: 12, layers: 12, euro: 240, unsure: [] })
  })

  it('the typed cost when nothing lies here; no cost at all is 0 and says so', async () => {
    const typed = await aProduct({ costPrice: '12.50' })
    await move(typed.id, 4, 'MANUAL_ADJUSTMENT')
    expect(await beside(typed.id)).toMatchObject({ onHand: 4, layers: 4, euro: 50, unsure: [] })
    const none = await aProduct()
    await move(none.id, 4, 'INVENTORY_COUNT')
    expect(await beside(none.id)).toMatchObject({ onHand: 4, layers: 4, euro: 0, unsure: ['NO_COST'] })
  })

  it('a step taken back in Change history, up and down', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 6, 20), 6)
    const out = await move(p.id, -2, 'MANUAL_ADJUSTMENT')
    await move(p.id, 2, 'MANUAL_ADJUSTMENT', { referenceType: 'Undo', referenceId: out.id })
    expect(await beside(p.id)).toMatchObject({ onHand: 6, layers: 6, euro: 120 })
    const found = await move(p.id, 3, 'MANUAL_ADJUSTMENT')
    await move(p.id, -3, 'MANUAL_ADJUSTMENT', { referenceType: 'Undo', referenceId: found.id })
    expect(await beside(p.id)).toMatchObject({ onHand: 6, layers: 6, euro: 120 })
  })
})

describe('pieces that come back', () => {
  const anOrder = (p: Json) => inside(() => db().order.create({ data: {
    channel: 'EBAY', channelOrderId: randomUUID(), status: 'PENDING', totalPrice: 1, customerName: 'Test', customerEmail: 'test@example.test', shippingAddress: {},
    items: { create: [{ productId: p.id, sku: p.sku, quantity: 1, price: 1 }] },
  } as never })) as Promise<Json>

  it('a returned piece keeps the cost it was sold with, and is sold again at that cost (it was 0)', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 1, 40), 1)
    const order = await anOrder(p)
    expect((await move(p.id, -1, 'ORDER_PLACED', { orderId: order.id })).cogsCents).toBe(4000)
    const back: Json = await inside(() => db().return.create({ data: { orderId: order.id, channel: 'EBAY', status: 'RECEIVED' } as never }))
    await move(p.id, 1, 'RETURN_RESTOCKED', { referenceType: 'Return', referenceId: back.id })
    expect(await beside(p.id)).toMatchObject({ onHand: 1, layers: 1, euro: 40 })
    // The check is taken back, and made again.
    await move(p.id, -1, 'RETURN_RESTOCKED', { referenceType: 'Return', referenceId: back.id })
    expect(await beside(p.id)).toMatchObject({ onHand: 0, layers: 0 })
    await move(p.id, 1, 'RETURN_RESTOCKED', { referenceType: 'Return', referenceId: back.id })
    expect((await move(p.id, -1, 'WRITE_OFF')).cogsCents).toBe(4000)
  })

  it('an eBay sale leaves through the lot that ends first, a recall finds the order, and a cancel gives lot and cost back', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 5, 10), 5, { lotNumber: 'L-LATE', expiresAt: '2028-01-01' })
    await receive(await arrival(p, 5, 30), 5, { lotNumber: 'L-SOON', expiresAt: '2027-01-01' })
    const order = await anOrder(p)
    const { takeOrderUnitsInTx, giveBackTakesInTx } = await import('../stock-level.service.js')
    const taken: Json[] = await inside(() => db().$transaction((tx: Json) => takeOrderUnitsInTx(tx, { orderId: order.id, productId: p.id, quantity: 6, actor: 'test' })))
    expect(taken.map((t) => t.movement.change)).toEqual([-5, -1])
    const lot = async (lotNumber: string) => (await inside(() => db().lot.findFirstOrThrow({ where: { productId: p.id, lotNumber } })) as Json)
    expect([(await lot('L-SOON')).unitsRemaining, (await lot('L-LATE')).unitsRemaining]).toEqual([0, 4])
    expect(taken[0].movement.lotId).toBe((await lot('L-SOON')).id)
    expect(await beside(p.id)).toMatchObject({ onHand: 4, layers: 4, lots: 4 })
    await inside(() => db().$transaction((tx: Json) => giveBackTakesInTx(tx, { orderId: order.id, productId: p.id, actor: 'test', why: 'Test' })))
    expect([(await lot('L-SOON')).unitsRemaining, (await lot('L-LATE')).unitsRemaining]).toEqual([5, 5])
    expect(await beside(p.id)).toMatchObject({ onHand: 10, layers: 10, lots: 10, euro: 200 })
  })

  it('a sale with too few pieces is refused whole: nothing of it is written, also with lots', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 3, 10), 3, { lotNumber: 'L-1' })
    const order = await anOrder(p)
    const { takeOrderUnitsInTx } = await import('../stock-level.service.js')
    await expect(inside(() => db().$transaction((tx: Json) => takeOrderUnitsInTx(tx, { orderId: order.id, productId: p.id, quantity: 4, actor: 'test' })))).rejects.toBeInstanceOf(writer.InsufficientStockError)
    expect(await beside(p.id)).toMatchObject({ onHand: 3, layers: 3, lots: 3 })
  })
})

describe('bins and lots', () => {
  it('loose pieces leave first, then the bin with the most', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 4, 10), 4, { binCode: 'A-1' })
    await receive(await arrival(p, 6, 10), 6, { binCode: 'B-1' })
    await move(p.id, 2, 'MANUAL_ADJUSTMENT')
    const bins = () => inside(async () => Object.fromEntries((await db().stockBinQuantity.findMany({ where: { stockLevel: { productId: p.id } }, select: { quantity: true, bin: { select: { code: true } } } }) as Json[]).map((b) => [b.bin.code, b.quantity])))
    await move(p.id, -2, 'WRITE_OFF')
    expect(await bins()).toEqual({ 'A-1': 4, 'B-1': 6 })
    await move(p.id, -3, 'WRITE_OFF')
    expect(await bins()).toEqual({ 'A-1': 4, 'B-1': 3 })
  })

  it('a move to the other warehouse leaves the bin and stays in its lot; a count down leaves the lot', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 8, 10), 8, { lotNumber: 'L-9', binCode: 'A-1' })
    const { transferStock } = await import('../stock-level.service.js')
    await inside(() => transferStock({ productId: p.id, fromLocationId: at.main, toLocationId: at.second, quantity: 3, actor: 'test' } as never))
    expect(await beside(p.id)).toMatchObject({ onHand: 8, layers: 8, lots: 8, bins: 5, euro: 80 })
    await move(p.id, -5, 'INVENTORY_COUNT')
    expect(await beside(p.id)).toMatchObject({ onHand: 3, layers: 3, lots: 3, bins: 0 })
  })
})

describe('the price floor reads real deliveries only', () => {
  it('not a receipt that was taken back, and not the layer of a count or a return', async () => {
    const p = await aProduct({ costPrice: '1.00' })
    await receive(await arrival(p, 5, 20), 5)
    const wrong = await arrival(p, 5, 90)
    await receive(wrong, 5)
    await receive(wrong, 0, { expectedReceived: 5 })
    await move(p.id, 3, 'INVENTORY_COUNT')
    const layers = await inside(() => db().stockCostLayer.findMany({ where: { productId: p.id }, orderBy: { receivedAt: 'asc' }, select: { unitsReceived: true, notes: true } })) as Json[]
    expect(layers.map((l) => [l.unitsReceived, l.notes])).toEqual([[5, 'auto-layer: SUPPLIER_DELIVERY'], [0, 'auto-layer: SUPPLIER_DELIVERY'], [3, 'No receipt: counted']])
    const { latestLandedCost } = await import('../pricing-engine.service.js')
    expect(await inside(() => latestLandedCost(db() as never, p.id))).toBe(20)
    // Its only delivery was taken back: no cost is known, and that is null, never 0.
    const none = await aProduct()
    const only = await arrival(none, 5, 90)
    await receive(only, 5)
    await receive(only, 0, { expectedReceived: 5 })
    expect(await inside(() => latestLandedCost(db() as never, none.id))).toBeNull()
  }, 60_000)
})

describe('an import that is taken back', () => {
  const importFile = (product: Json, quantity: number, unitCost?: number) => inside(async () => {
    const { applyImport } = await import('../stock-import.service.js')
    const result = await applyImport({
      locationCode: 'IT-MAIN', mode: 'ADJUST', target: 'WAREHOUSE',
      rows: [{ raw: product.sku, quantity, productId: product.id, productName: 'Test boot', resolvedSku: product.sku, tier: 'EXACT', candidates: [], currentWarehouseQty: null, wouldBeWarehouseQty: null,
        currentChannelQty: null, wouldBeChannelQty: null, channelListings: [], warnings: [], error: null, ...(unitCost === undefined ? {} : { unitCost }) }],
    })
    expect(result.failed, JSON.stringify(result)).toBe(0)
    return result.jobId
  })
  const back = (jobId: string) => inside(async () => (await import('../stock-import.service.js')).revertImport(jobId))
  const layersOf = (productId: string) => inside(async () => ((await db().stockCostLayer.findMany({ where: { productId }, orderBy: { receivedAt: 'asc' } })) as Json[]).map((l) => [l.unitsReceived, l.unitsRemaining, Number(l.unitCost)]))

  it('a file typed with a wrong cost: its own layer goes, the older delivery keeps its pieces and its price', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 10, 10), 10)
    const job = await importFile(p, 5, 90)
    expect(await layersOf(p.id)).toEqual([[10, 10, 10], [5, 5, 90]])
    await back(job)
    expect(await layersOf(p.id)).toEqual([[10, 10, 10], [0, 0, 90]])
    expect(await beside(p.id)).toMatchObject({ onHand: 10, layers: 10, euro: 100 })
  })

  it('a file that took pieces away by mistake: they come back at what they cost', async () => {
    const p = await aProduct()
    await receive(await arrival(p, 10, 10), 10)
    await receive(await arrival(p, 10, 30), 10)
    await back(await importFile(p, -4))
    expect(await beside(p.id)).toMatchObject({ onHand: 20, layers: 20, euro: 400 })
  })
})
