/**
 * Inbound A4 — lot and bin are booked in the receive transaction, and held units keep theirs until release.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - Pass with a lot + bin: stock, lot units and bin units all match, and the receipt stores what was typed.
 *   - Pass with an unknown or switched-off bin: 409 BIN_UNKNOWN / BIN_INACTIVE and NOTHING is booked (no stock, no lot,
 *     no receipt, the line unchanged). Before, the stock stayed and the bin failure was only logged.
 *   - Hold with a lot + bin: no stock, no lot, no bin; the receipt keeps them.
 *   - Release of held units: stock + lot + bin applied in one go; the answer says which lot and bin were used.
 *   - Release with a lot / bin in the request overrides the kept ones; a line with none releases as before.
 *
 * Real PostgreSQL in-process (PGlite), the real fulfilment routes through Fastify inject. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
let app: FastifyInstance
const P = { a: 'lb-a', b: 'lb-b', c: 'lb-c', d: 'lb-d' }

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'lb-wh', code: 'LB-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { id: 'lb-loc', code: 'LB-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: 'lb-wh' } as never })
    await db().stockBin.create({ data: { id: 'lb-bin-a1', locationId: 'lb-loc', code: 'A-01' } as never })
    await db().stockBin.create({ data: { id: 'lb-bin-b2', locationId: 'lb-loc', code: 'B-02' } as never })
    await db().stockBin.create({ data: { id: 'lb-bin-off', locationId: 'lb-loc', code: 'Z-99', isActive: false } as never })
    for (const [key, id] of Object.entries(P)) await db().product.create({ data: { id, sku: `LB-${key.toUpperCase()}`, name: `Test ${key}`, basePrice: 10 } as never })
    await db().inboundShipment.create({
      data: {
        id: 'lb-ship', type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'lb-wh', reference: 'TEST-LB',
        items: { create: Object.entries(P).map(([key, id]) => ({ id: `lb-l-${key}`, productId: id, sku: `LB-${key.toUpperCase()}`, quantityExpected: 10 })) },
      } as never,
    })
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload })
const receive = (item: Record<string, unknown>) => post('/api/fulfillment/inbound/lb-ship/receive', { items: [item] })
const release = (key: string, body: Record<string, unknown> = {}) => post(`/api/fulfillment/inbound/lb-ship/items/lb-l-${key}/release-hold`, body)
const onHand = async (productId: string) =>
  (await scoped(() => db().stockLevel.findFirst({ where: { productId, locationId: 'lb-loc' }, select: { quantity: true } })))?.quantity ?? 0
const lot = (productId: string, lotNumber: string) => scoped(() => db().lot.findFirst({ where: { productId, lotNumber } }))
const inBin = async (productId: string, binId: string) => {
  const level = await scoped(() => db().stockLevel.findFirst({ where: { productId, locationId: 'lb-loc' }, select: { id: true } }))
  if (!level) return 0
  return (await scoped(() => db().stockBinQuantity.findFirst({ where: { stockLevelId: level.id, binId } })))?.quantity ?? 0
}
const receipts = (key: string) => scoped(() => db().inboundReceipt.findMany({ where: { inboundShipmentItemId: `lb-l-${key}` }, orderBy: { receivedAt: 'asc' } }))

describe('Inbound A4 — lot and bin in the receive transaction', () => {
  it('🔴 pass with a lot and a bin: stock, lot and bin match; the receipt stores them', async () => {
    const res = await receive({ itemId: 'lb-l-a', quantityReceived: 4, qcStatus: 'PASS', lotNumber: 'L-2026-01', expiresAt: '2028-01-31', supplierLotRef: 'SUP-77', binCode: 'A-01' })
    expect(res.statusCode, res.body).toBe(200)
    expect(await onHand(P.a)).toBe(4)
    expect(await lot(P.a, 'L-2026-01')).toMatchObject({ unitsReceived: 4, unitsRemaining: 4, supplierLotRef: 'SUP-77', originInboundShipmentId: 'lb-ship' })
    expect(await inBin(P.a, 'lb-bin-a1')).toBe(4)
    const [r] = await receipts('a')
    expect(r).toMatchObject({ quantity: 4, lotNumber: 'L-2026-01', supplierLotRef: 'SUP-77', binCode: 'A-01' })
    expect(r.stockMovementId).toBeTruthy()
  })

  it('🔴 an unknown bin refuses the line: 409, no stock, no lot, no receipt', async () => {
    const res = await receive({ itemId: 'lb-l-b', quantityReceived: 3, qcStatus: 'PASS', lotNumber: 'L-NOPE', binCode: 'NO-SUCH' })
    expect(res.statusCode, res.body).toBe(409)
    expect(res.json()).toMatchObject({ code: 'BIN_UNKNOWN' })
    expect(await onHand(P.b)).toBe(0)
    expect(await lot(P.b, 'L-NOPE')).toBeNull()
    expect(await receipts('b')).toHaveLength(0)
    expect((await scoped(() => db().inboundShipmentItem.findUnique({ where: { id: 'lb-l-b' } })))?.quantityReceived).toBe(0)
  })

  it('a switched-off bin refuses the line with BIN_INACTIVE', async () => {
    const res = await receive({ itemId: 'lb-l-b', quantityReceived: 3, qcStatus: 'PASS', binCode: 'Z-99' })
    expect(res.statusCode, res.body).toBe(409)
    expect(res.json()).toMatchObject({ code: 'BIN_INACTIVE' })
    expect(await onHand(P.b)).toBe(0)
  })

  it('🔴 hold keeps the lot and bin on the receipt only; release applies them', async () => {
    const held = await receive({ itemId: 'lb-l-c', quantityReceived: 5, qcStatus: 'HOLD', lotNumber: 'L-HOLD-9', binCode: 'B-02' })
    expect(held.statusCode, held.body).toBe(200)
    expect(await onHand(P.c)).toBe(0)
    expect(await lot(P.c, 'L-HOLD-9')).toBeNull()
    expect(await inBin(P.c, 'lb-bin-b2')).toBe(0)
    expect((await receipts('c'))[0]).toMatchObject({ qcStatus: 'HOLD', lotNumber: 'L-HOLD-9', binCode: 'B-02', stockMovementId: null })

    const res = await release('c', { quantity: 3 })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().taken).toEqual([expect.objectContaining({ from: 'HELD', quantity: 3, lotNumber: 'L-HOLD-9', binCode: 'B-02' })])
    expect(await onHand(P.c)).toBe(3)
    expect(await lot(P.c, 'L-HOLD-9')).toMatchObject({ unitsReceived: 3, unitsRemaining: 3 })
    expect(await inBin(P.c, 'lb-bin-b2')).toBe(3)
  })

  it('release with a lot and bin in the request overrides the kept ones', async () => {
    const res = await release('c', { quantity: 2, lotNumber: 'L-OTHER', binCode: 'A-01' })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().taken[0]).toMatchObject({ lotNumber: 'L-OTHER', binCode: 'A-01' })
    expect(await lot(P.c, 'L-OTHER')).toMatchObject({ unitsReceived: 2 })
    expect(await lot(P.c, 'L-HOLD-9')).toMatchObject({ unitsReceived: 3 })
    expect(await inBin(P.c, 'lb-bin-a1')).toBe(2)
    expect(await onHand(P.c)).toBe(5)
  })

  it('a line with no lot and no bin holds and releases as before', async () => {
    expect((await receive({ itemId: 'lb-l-d', quantityReceived: 2, qcStatus: 'HOLD' })).statusCode).toBe(200)
    const res = await release('d')
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().taken[0]).toMatchObject({ quantity: 2, lotNumber: null, binCode: null })
    expect(await onHand(P.d)).toBe(2)
    expect(await scoped(() => db().lot.count({ where: { productId: P.d } }))).toBe(0)
  })
})
