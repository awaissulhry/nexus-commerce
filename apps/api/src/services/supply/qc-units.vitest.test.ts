/**
 * Inbound A2 — QC counts units. A line keeps four counts: passed (in stock), held, failed and scrapped; they add up to
 * received, and only passed units were ever put into stock.
 *
 * Before, a line had one QC label for all its units. A scan after a hold cleared the hold and never stocked the held
 * units; a QC-only change flipped the label and moved no stock; a release stocked the whole received count, even the
 * units already passed (stock counted twice); scrap only changed the label.
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app. The last block runs the
 * migration's fill on old-shaped lines.
 */
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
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
vi.mock('../inbound-events.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../inbound-events.service.js')>()),
  publishInboundEvent: vi.fn(),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

type Json = any
const ids = { warehouse: '', location: '' }
let app: FastifyInstance
let made = 0

async function call(method: 'GET' | 'POST', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url: `/api${url}`, payload: payload as never })
  return { status: response.statusCode, body: response.json() }
}
const receive = (shipmentId: string, itemId: string, quantityReceived: number, extra: Record<string, unknown> = {}) =>
  call('POST', `/fulfillment/inbound/${shipmentId}/receive`, { items: [{ itemId, quantityReceived, ...extra }] })
const release = (shipmentId: string, itemId: string, body: Record<string, unknown> = {}) =>
  call('POST', `/fulfillment/inbound/${shipmentId}/items/${itemId}/release-hold`, body)
const scrap = (shipmentId: string, itemId: string, body: Record<string, unknown> = {}) =>
  call('POST', `/fulfillment/inbound/${shipmentId}/items/${itemId}/scrap`, body)

/** A shipment with one 10-unit line of a new product (stock starts at 0). */
async function shipment(lineData: Record<string, unknown> = {}, productId?: string) {
  return inside(async () => {
    const db = database.client
    made += 1
    const product = productId
      ? await db.product.findUniqueOrThrow({ where: { id: productId } })
      : await db.product.create({ data: { sku: `TEST-SKU-QC-${made}`, name: `Test QC ${made}`, basePrice: '10.00' } })
    const s = await db.inboundShipment.create({
      data: {
        type: 'SUPPLIER', status: 'ARRIVED', reference: `TEST-QC-${made}`, warehouseId: ids.warehouse,
        items: { create: [{ productId: product.id, sku: product.sku, quantityExpected: 10, ...lineData }] },
      } as never,
      include: { items: true },
    })
    return { id: s.id, itemId: s.items[0].id, productId: product.id, sku: product.sku }
  })
}
const stock = (productId: string) => inside(async () => (await database.client.stockLevel.findFirst({ where: { productId, locationId: ids.location } }))?.quantity ?? 0)
const line = (itemId: string) => inside(() => database.client.inboundShipmentItem.findUniqueOrThrow({ where: { id: itemId } }))
/** passed / held / failed / scrapped, and the summary; also checks they add up to received. */
async function counts(itemId: string) {
  const l = await line(itemId)
  expect(l.quantityPassed + l.quantityHeld + l.quantityFailed + l.quantityScrapped).toBe(l.quantityReceived)
  return { passed: l.quantityPassed, held: l.quantityHeld, failed: l.quantityFailed, scrapped: l.quantityScrapped, qc: l.qcStatus }
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.warehouse = (await db.warehouse.create({ data: { code: 'IT-MAIN', name: 'Test main warehouse', isDefault: true } })).id
    ids.location = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Test main warehouse', warehouseId: ids.warehouse } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-qc-units' }; withWorkspace(business, done) })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('receive puts units in the bucket its QC label names', () => {
  it('a scan after a hold adds passed units and keeps the hold (before: the hold was cleared and never stocked)', async () => {
    const s = await shipment()
    expect((await receive(s.id, s.itemId, 4, { qcStatus: 'HOLD' })).status).toBe(200)
    expect(await counts(s.itemId)).toEqual({ passed: 0, held: 4, failed: 0, scrapped: 0, qc: 'HOLD' })
    expect(await stock(s.productId)).toBe(0)
    expect((await receive(s.id, s.itemId, 5)).status).toBe(200)
    expect(await counts(s.itemId)).toEqual({ passed: 1, held: 4, failed: 0, scrapped: 0, qc: 'HOLD' })
    expect(await stock(s.productId)).toBe(1)
  })

  it('a correction takes units back from its own bucket, never more than it holds', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 4, { qcStatus: 'HOLD' })
    await receive(s.id, s.itemId, 5)
    const short = await receive(s.id, s.itemId, 3)
    expect(short.status).toBe(409)
    expect(short.body).toMatchObject({ code: 'BUCKET_SHORT', current: 1 })
    expect(await stock(s.productId)).toBe(1)
    expect((await receive(s.id, s.itemId, 3, { qcStatus: 'HOLD' })).status).toBe(200)
    expect(await counts(s.itemId)).toEqual({ passed: 1, held: 2, failed: 0, scrapped: 0, qc: 'HOLD' })
    expect(await stock(s.productId)).toBe(1)
  })

  it('PASS on held units already counted releases them into stock (before: the label flipped and no stock moved)', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 3, { qcStatus: 'FAIL' })
    expect((await receive(s.id, s.itemId, 3, { qcStatus: 'PASS' })).status).toBe(200)
    expect(await counts(s.itemId)).toEqual({ passed: 3, held: 0, failed: 0, scrapped: 0, qc: 'PASS' })
    expect(await stock(s.productId)).toBe(3)
  })

  it('HOLD on units already passed is refused: they are in stock', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 3)
    const r = await receive(s.id, s.itemId, 3, { qcStatus: 'HOLD' })
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('QC_ALREADY_COUNTED')
    expect(await counts(s.itemId)).toEqual({ passed: 3, held: 0, failed: 0, scrapped: 0, qc: 'PASS' })
  })

  it('a line the old code changed during the deploy heals: the missing units count as passed', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 2)
    // The old release still serving: it moved received (and stock), never the counts.
    await inside(() => database.client.inboundShipmentItem.update({ where: { id: s.itemId }, data: { quantityReceived: 5, qcStatus: 'PASS' } }))
    expect((await receive(s.id, s.itemId, 6)).status).toBe(200)
    expect(await counts(s.itemId)).toEqual({ passed: 6, held: 0, failed: 0, scrapped: 0, qc: 'PASS' })
  })
})

describe('release', () => {
  it('releases only held units by default, never the whole received count (before: it stocked quantityReceived)', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 6)
    await receive(s.id, s.itemId, 8, { qcStatus: 'HOLD' })
    const r = await release(s.id, s.itemId)
    expect(r.status).toBe(200)
    expect(r.body.taken).toEqual([expect.objectContaining({ from: 'HELD', quantity: 2 })])
    expect(await stock(s.productId)).toBe(8)
    expect(await counts(s.itemId)).toEqual({ passed: 8, held: 0, failed: 0, scrapped: 0, qc: 'PASS' })
    expect((await release(s.id, s.itemId)).body.code).toBe('NOTHING_TO_TAKE')
  })

  it('a partial release, a repeated key and a stale count', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 5, { qcStatus: 'HOLD' })
    expect((await release(s.id, s.itemId, { quantity: 2, idempotencyKey: 'k1', expectedQuantity: 5 })).status).toBe(200)
    const again = await release(s.id, s.itemId, { quantity: 2, idempotencyKey: 'k1', expectedQuantity: 5 })
    expect(again.status).toBe(200)
    expect(again.body.repeated).toBe(true)
    expect(await stock(s.productId)).toBe(2)
    const stale = await release(s.id, s.itemId, { quantity: 1, expectedQuantity: 5 })
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({ code: 'COUNT_MOVED', current: 3 })
    expect((await release(s.id, s.itemId, { quantity: 4 })).body.code).toBe('NOTHING_TO_TAKE')
    expect(await counts(s.itemId)).toEqual({ passed: 2, held: 3, failed: 0, scrapped: 0, qc: 'HOLD' })
    const actions = await inside(() => database.client.inboundQcAction.findMany({ where: { inboundShipmentItemId: s.itemId } }))
    expect(actions).toHaveLength(1)
    expect(actions[0]).toMatchObject({ action: 'RELEASE', fromBucket: 'HELD', quantity: 2 })
  })

  it('held then failed, in one release', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 2, { qcStatus: 'HOLD' })
    await receive(s.id, s.itemId, 5, { qcStatus: 'FAIL' })
    const r = await release(s.id, s.itemId, { quantity: 4 })
    expect(r.body.taken.map((t: Json) => [t.from, t.quantity])).toEqual([['HELD', 2], ['FAILED', 2]])
    expect(await counts(s.itemId)).toEqual({ passed: 4, held: 0, failed: 1, scrapped: 0, qc: 'FAIL' })
    expect(await stock(s.productId)).toBe(4)
  })

  it('a cancelled shipment refuses a release (A1 rule still holds)', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 2, { qcStatus: 'HOLD' })
    await inside(() => database.client.inboundShipment.update({ where: { id: s.id }, data: { status: 'CANCELLED' } }))
    expect((await release(s.id, s.itemId)).status).toBe(409)
    expect(await stock(s.productId)).toBe(0)
  })
})

describe('goods nobody decided about yet keep the shipment open', () => {
  const problem = (shipmentId: string, itemId: string, status: string) => inside(() => database.client.inboundDiscrepancy.create({ data: { inboundShipmentId: shipmentId, inboundShipmentItemId: itemId, reasonCode: 'DAMAGED', status, description: 'Test' } as never }))
  const statusOf = (id: string) => inside(async () => (await database.client.inboundShipment.findUniqueOrThrow({ where: { id } })).status)

  it('a solved problem does not finish a shipment with held units; when they are decided it does', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 8, { qcStatus: 'HOLD' })
    await receive(s.id, s.itemId, 10)
    const p = await problem(s.id, s.itemId, 'REPORTED')
    const { updateDiscrepancyStatus } = await import('../inbound.service.js')
    await inside(() => updateDiscrepancyStatus({ discrepancyId: p.id, status: 'RESOLVED' }))
    expect(await statusOf(s.id)).toBe('RECEIVED')
    expect((await release(s.id, s.itemId, { quantity: 5 })).status).toBe(200)
    expect(await statusOf(s.id)).toBe('RECEIVED')
    expect((await release(s.id, s.itemId)).status).toBe(200)
    expect(await stock(s.productId)).toBe(10)
    expect(await statusOf(s.id)).toBe('RECONCILED')
  })

  it('a shipment that was finished too early still lets a person decide about its held units, and takes no new ones', async () => {
    const s = await shipment({ quantityReceived: 10, quantityPassed: 2, quantityHeld: 5, quantityFailed: 3, qcStatus: 'HOLD' })
    await inside(() => database.client.inboundShipment.update({ where: { id: s.id }, data: { status: 'RECONCILED' } }))
    const more = await receive(s.id, s.itemId, 11)
    expect([more.status, more.body.code]).toEqual([409, 'FINISHED'])
    const released = await release(s.id, s.itemId, { quantity: 5 })
    expect(released.status, JSON.stringify(released.body)).toBe(200)
    const scrapped = await scrap(s.id, s.itemId)
    expect(scrapped.status, JSON.stringify(scrapped.body)).toBe(200)
    expect(await counts(s.itemId)).toEqual({ passed: 7, held: 0, failed: 0, scrapped: 3, qc: 'PASS' })
    expect(await stock(s.productId)).toBe(5)
  })
})

describe('scrap', () => {
  it('the old body { reason } scraps every held and failed unit, moves no stock and reports it to the supplier', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 3)
    await receive(s.id, s.itemId, 5, { qcStatus: 'HOLD' })
    await receive(s.id, s.itemId, 6, { qcStatus: 'FAIL' })
    const r = await scrap(s.id, s.itemId, { reason: 'Torn seams' })
    expect(r.status).toBe(200)
    expect(await counts(s.itemId)).toEqual({ passed: 3, held: 0, failed: 0, scrapped: 3, qc: 'PASS' })
    expect(await stock(s.productId)).toBe(3)
    const d = await inside(() => database.client.inboundDiscrepancy.findUniqueOrThrow({ where: { id: r.body.discrepancyId } }))
    expect(d).toMatchObject({ reasonCode: 'QUALITY_ISSUE', quantityImpact: 3, inboundShipmentItemId: s.itemId })
  })

  it('the supplier problem carries the money: unit cost x scrapped units, in the shipment currency; no cost = null, not 0', async () => {
    const problemOf = async (unitCostCents: number | null) => {
      const s = await shipment()
      await inside(async () => {
        await database.client.inboundShipment.update({ where: { id: s.id }, data: { currencyCode: 'USD', exchangeRate: 0.921 } })
        await database.client.inboundShipmentItem.update({ where: { id: s.itemId }, data: { unitCostCents } })
      })
      await receive(s.id, s.itemId, 3, { qcStatus: 'HOLD' })
      const r = await scrap(s.id, s.itemId, { from: 'HELD', quantity: 2, reason: 'Wrong spec' })
      return inside(() => database.client.inboundDiscrepancy.findUniqueOrThrow({ where: { id: r.body.discrepancyId } }))
    }
    expect(await problemOf(4615)).toMatchObject({ quantityImpact: 2, costImpactCents: 9230 })
    expect(await problemOf(null)).toMatchObject({ quantityImpact: 2, costImpactCents: null })
  })

  it('from PASSED writes the units off the shelf; units already gone are refused', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 4)
    const r = await scrap(s.id, s.itemId, { from: 'PASSED', quantity: 1, reportToSupplier: false })
    expect(r.status).toBe(200)
    expect(r.body.discrepancyId).toBeNull()
    expect(await stock(s.productId)).toBe(3)
    expect(await counts(s.itemId)).toEqual({ passed: 3, held: 0, failed: 0, scrapped: 1, qc: 'PASS' })
    const move = await inside(() => database.client.stockMovement.findFirstOrThrow({ where: { id: r.body.taken[0].stockMovementId } }))
    expect(move).toMatchObject({ change: -1, reason: 'WRITE_OFF' })
    // Two units sold meanwhile: only one is still on the shelf.
    await inside(() => database.client.stockLevel.updateMany({ where: { productId: s.productId, locationId: ids.location }, data: { quantity: 1, available: 1 } }))
    const gone = await scrap(s.id, s.itemId, { from: 'PASSED', quantity: 3 })
    expect(gone.status).toBe(409)
    expect(gone.body).toMatchObject({ code: 'STOCK_GONE', current: 1 })
    expect(await counts(s.itemId)).toEqual({ passed: 3, held: 0, failed: 0, scrapped: 1, qc: 'PASS' })
  })

  it('all units scrapped → summary SCRAPPED', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 2, { qcStatus: 'FAIL' })
    await scrap(s.id, s.itemId, {})
    expect(await counts(s.itemId)).toEqual({ passed: 0, held: 0, failed: 0, scrapped: 2, qc: 'SCRAPPED' })
  })
})

describe('the QC queue shows the counts', () => {
  it('held and failed units, per line', async () => {
    const s = await shipment()
    await receive(s.id, s.itemId, 2)
    await receive(s.id, s.itemId, 5, { qcStatus: 'HOLD' })
    const q = await call('GET', '/fulfillment/inbound/qc-queue')
    expect(q.body.items.find((i: Json) => i.itemId === s.itemId)).toMatchObject({ quantityPassed: 2, quantityHeld: 3, quantityFailed: 0, qcStatus: 'HOLD' })
  })
})

describe('the migration fill (20261209i_inbound_qc_quantities, part 4)', () => {
  const fill = readFileSync(new URL('../../../../../packages/database/prisma/migrations/20261209i_inbound_qc_quantities/migration.sql', import.meta.url), 'utf8')
    .split('-- (4) The fill')[1]
  // As the migration runs: as the owner, outside any business (PGlite itself, no row-level security).
  const runFill = () => database.db.exec(fill.slice(fill.indexOf('\n') + 1))

  /** An old line: counters at 0, receipts and movements as the old code wrote them. */
  async function oldLine(o: { received: number; qc: string | null; receipts: Array<{ q: number; qc: string | null; moved: boolean }>; released?: number; productId?: string; noProduct?: boolean }) {
    const s = await shipment({ quantityReceived: o.received, qcStatus: o.qc }, o.productId)
    await inside(async () => {
      const db = database.client
      if (o.noProduct) await db.inboundShipmentItem.update({ where: { id: s.itemId }, data: { productId: null } })
      for (const r of o.receipts) {
        const m = r.moved ? await db.stockMovement.create({ data: { productId: s.productId, locationId: ids.location, change: r.q, balanceAfter: 0, reason: 'SUPPLIER_DELIVERY', referenceType: 'InboundShipment', referenceId: s.id } }) : null
        await db.inboundReceipt.create({ data: { inboundShipmentItemId: s.itemId, quantity: r.q, qcStatus: r.qc, stockMovementId: m?.id ?? null } })
      }
      if (o.released) await db.stockMovement.create({ data: { productId: s.productId, locationId: ids.location, change: o.released, balanceAfter: 0, reason: 'INBOUND_RECEIVED', referenceType: 'InboundShipment', referenceId: s.id, notes: `QC release: ${o.released} units from HOLD hold` } })
    })
    return s
  }

  it('passed = what really reached stock; the rest goes to the bucket the label names', async () => {
    const pass = await oldLine({ received: 5, qc: 'PASS', receipts: [{ q: 5, qc: 'PASS', moved: true }] })
    const partlyReleased = await oldLine({ received: 4, qc: 'HOLD', receipts: [{ q: 4, qc: 'HOLD', moved: false }], released: 1 })
    const flippedLabel = await oldLine({ received: 3, qc: 'PASS', receipts: [{ q: 3, qc: 'HOLD', moved: false }] })
    const beforeReceipts = await oldLine({ received: 2, qc: null, receipts: [] })
    const scrapped = await oldLine({ received: 2, qc: 'SCRAPPED', receipts: [{ q: 2, qc: 'FAIL', moved: false }] })
    const failed = await oldLine({ received: 3, qc: 'FAIL', receipts: [{ q: 1, qc: 'PASS', moved: true }, { q: 2, qc: 'FAIL', moved: false }] })
    const noProduct = await oldLine({ received: 2, qc: 'PASS', receipts: [{ q: 2, qc: 'PASS', moved: false }], noProduct: true })
    // Two lines of one product on one shipment: the old releases cannot be split, so the rest stays passed.
    const twin = await oldLine({ received: 2, qc: 'HOLD', receipts: [{ q: 2, qc: 'HOLD', moved: false }] })
    await inside(() => database.client.inboundShipmentItem.create({ data: { inboundShipmentId: twin.id, productId: twin.productId, sku: twin.sku, quantityExpected: 1 } }))

    await runFill()
    expect(await counts(pass.itemId)).toEqual({ passed: 5, held: 0, failed: 0, scrapped: 0, qc: 'PASS' })
    expect(await counts(partlyReleased.itemId)).toEqual({ passed: 1, held: 3, failed: 0, scrapped: 0, qc: 'HOLD' })
    expect(await counts(flippedLabel.itemId)).toEqual({ passed: 0, held: 3, failed: 0, scrapped: 0, qc: 'HOLD' })
    expect(await counts(beforeReceipts.itemId)).toEqual({ passed: 2, held: 0, failed: 0, scrapped: 0, qc: 'PASS' })
    expect(await counts(scrapped.itemId)).toEqual({ passed: 0, held: 0, failed: 0, scrapped: 2, qc: 'SCRAPPED' })
    expect(await counts(failed.itemId)).toEqual({ passed: 1, held: 0, failed: 2, scrapped: 0, qc: 'FAIL' })
    expect(await counts(noProduct.itemId)).toEqual({ passed: 2, held: 0, failed: 0, scrapped: 0, qc: 'PASS' })
    expect(await counts(twin.itemId)).toEqual({ passed: 2, held: 0, failed: 0, scrapped: 0, qc: 'PASS' })

    // Re-runnable: a line already filled (and then changed by the new code) is left alone.
    await release(partlyReleased.id, partlyReleased.itemId, { quantity: 1 })
    await runFill()
    expect(await counts(partlyReleased.itemId)).toEqual({ passed: 2, held: 2, failed: 0, scrapped: 0, qc: 'HOLD' })
  })
})
