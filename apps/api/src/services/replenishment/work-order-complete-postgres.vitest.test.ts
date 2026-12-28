/**
 * POST /fulfillment/work-orders/:id/complete through the real route, on a REAL multi-connection PostgreSQL: the made pieces go
 * into the stock once, whoever presses at the same moment; an order that is done or cancelled books nothing; and the order is
 * never "done" without its pieces. (On one connection the presses queue up, and the race cannot happen.)
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs); SKIPS without it. Invented rows only.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string] }) }))
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

describe.skipIf(!concurrentDatabaseUrl())(`a work order is completed once (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  let made = 0
  const db = () => database.client as any

  beforeAll(async () => {
    database = await concurrentDatabase({ maxConnections: 16 })
    await inside(async () => {
      await db().stockLocation.create({ data: { code: 'IT-MAIN', name: 'Test main', type: 'WAREHOUSE' } })
      await db().channelConnection.create({ data: { id: 'shop', channelType: 'EBAY', accountLabel: 'TEST-WO', isActive: true } })
    })
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => { await app?.close(); await database?.close() }, 60_000)
  beforeEach(async () => { vi.mocked((await import('../../lib/queue.js')).addJobSafely).mockClear() })

  /** A work order for `quantity` pieces of its own product, which a listing follows. */
  const order = (status: string, quantity = 7) => inside(async () => {
    made += 1
    const product = await db().product.create({ data: { sku: `TEST-WO-${made}`, name: 'Test jacket', basePrice: 100, totalStock: 0 } })
    await db().channelListing.create({ data: { productId: product.id, channelMarket: 'EBAY_IT', channel: 'EBAY', region: 'IT', marketplace: 'IT', channelConnectionId: 'shop', price: 100, followMasterPrice: true, quantity: 0, followMasterQuantity: true, stockBuffer: 0, fulfillmentMethod: 'FBM', externalListingId: `test-${made}`, listingStatus: 'ACTIVE', isPublished: true } })
    return (await db().workOrder.create({ data: { productId: product.id, quantity, status } })) as { id: string; productId: string }
  })
  const complete = (id: string, payload: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: `/api/fulfillment/work-orders/${id}/complete`, payload })
  const state = (wo: { id: string; productId: string }) => inside(async () => {
    const [row, moves, levels] = await Promise.all([
      db().workOrder.findUniqueOrThrow({ where: { id: wo.id } }),
      db().stockMovement.findMany({ where: { productId: wo.productId }, select: { change: true, reason: true, referenceType: true, referenceId: true } }),
      db().stockLevel.findMany({ where: { productId: wo.productId }, select: { quantity: true } }),
    ])
    return { status: row.status, quantity: row.quantity, moves: moves.map((m: any) => `${m.reason} ${m.change} ${m.referenceType}`), own: moves.every((m: any) => m.referenceId === wo.id), stock: levels.reduce((n: number, l: any) => n + l.quantity, 0) }
  })

  it('🔴 eight presses at the same moment: one books the pieces, seven hear in plain words that it is done', async () => {
    for (const status of ['PLANNED', 'IN_PROGRESS', 'PLANNED']) {
      const wo = await order(status)
      const answers = await Promise.all(Array.from({ length: 8 }, () => complete(wo.id)))
      expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 409, 409, 409, 409, 409, 409, 409])
      expect(answers.find((a) => a.statusCode === 409)!.json()).toEqual({ code: 'WORK_ORDER_DONE', error: 'This work order is done already, and its pieces are in the stock. Nothing was booked again.' })
      expect(await state(wo)).toEqual({ status: 'COMPLETED', quantity: 7, moves: ['MANUFACTURING_OUTPUT 7 WorkOrder'], own: true, stock: 7 })
    }
  }, 60_000)

  it('🔴 a press an hour later books nothing and changes nothing on the order; a cancelled order books nothing', async () => {
    const wo = await order('PLANNED')
    expect((await complete(wo.id, { actualQuantity: 5, notes: 'two were torn' })).json()).toMatchObject({ id: wo.id, status: 'COMPLETED', quantity: 5, notes: 'two were torn' })
    expect((await complete(wo.id, { actualQuantity: 9, notes: 'again' })).statusCode).toBe(409)
    expect(await state(wo)).toMatchObject({ quantity: 5, moves: ['MANUFACTURING_OUTPUT 5 WorkOrder'], stock: 5 })
    const off = await order('CANCELLED')
    const answer = await complete(off.id)
    expect([answer.statusCode, answer.json().code]).toEqual([409, 'WORK_ORDER_CANCELLED'])
    expect(await state(off)).toMatchObject({ status: 'CANCELLED', moves: [], stock: 0 })
    expect((await complete('no-such-order')).statusCode).toBe(404)
  }, 60_000)

  it('🔴 a number that is no number of pieces is refused and leaves the order open; 0 pieces is an answer', async () => {
    const wo = await order('PLANNED')
    for (const actualQuantity of [-3, 2.5, '4', 'many', 1e300, true]) {
      const answer = await complete(wo.id, { actualQuantity })
      expect([actualQuantity, answer.statusCode, answer.json().code]).toEqual([actualQuantity, 400, 'BAD_QUANTITY'])
    }
    expect(await state(wo)).toMatchObject({ status: 'PLANNED', quantity: 7, moves: [], stock: 0 })
    // An order that was written with a broken number is not booked as it stands either.
    expect((await complete((await order('PLANNED', -2)).id)).statusCode).toBe(400)
    expect((await complete(wo.id, { actualQuantity: 0 })).statusCode).toBe(200)
    expect(await state(wo)).toMatchObject({ status: 'COMPLETED', quantity: 0, moves: [], stock: 0 })
  }, 60_000)

  it('🔴 when the pieces cannot be booked, the order stays open and can be completed later', async () => {
    // The database refuses this one movement: the order was claimed a moment before, in the same transaction.
    const wo = await order('PLANNED', 13)
    await database.pool.query('ALTER TABLE "StockMovement" ADD CONSTRAINT test_no_13 CHECK (change <> 13)')
    try { expect((await complete(wo.id)).statusCode).toBe(500) } finally { await database.pool.query('ALTER TABLE "StockMovement" DROP CONSTRAINT test_no_13') }
    expect(await state(wo)).toMatchObject({ status: 'PLANNED', moves: [], stock: 0 })
    expect((await complete(wo.id)).statusCode).toBe(200)
    expect(await state(wo)).toMatchObject({ status: 'COMPLETED', stock: 13 })
  }, 60_000)

  it('🔴 pieces that came in through Inbound are not booked a second time; with 0 pieces the order can still be closed', async () => {
    const wo = await order('IN_PROGRESS')
    await inside(async () => db().inboundShipment.create({ data: { type: 'MANUFACTURING', status: 'RECEIVING', workOrderId: wo.id, items: { create: [{ productId: wo.productId, sku: 'TEST', quantityExpected: 7, quantityReceived: 4 }] } } }))
    const answer = await complete(wo.id)
    expect([answer.statusCode, answer.json().code]).toEqual([409, 'WORK_ORDER_RECEIVED'])
    expect(await state(wo)).toMatchObject({ status: 'IN_PROGRESS', moves: [], stock: 0 })
    expect((await complete(wo.id, { actualQuantity: 0 })).statusCode).toBe(200)
    expect(await state(wo)).toMatchObject({ status: 'COMPLETED', moves: [], stock: 0 })
  }, 60_000)

  it('🔴 the pieces go into the warehouse that was picked; Amazon FBA, a closed one and one that does not exist are refused', async () => {
    const at = await inside(async () => {
      const make = (code: string, type: string, isActive = true) => db().stockLocation.create({ data: { code, name: code, type, isActive } })
      return { second: await make('TEST-2', 'WAREHOUSE'), closed: await make('TEST-OLD', 'WAREHOUSE', false), fba: await make('TEST-FBA', 'AMAZON_FBA') }
    })
    const wo = await order('PLANNED')
    for (const locationId of [at.fba.id, at.closed.id, 'no-such-place', '']) {
      const answer = await complete(wo.id, { locationId })
      expect([locationId, answer.statusCode, answer.json().code]).toEqual([locationId, 400, 'BAD_PLACE'])
    }
    expect(await state(wo)).toMatchObject({ status: 'PLANNED', moves: [], stock: 0 })
    expect((await complete(wo.id, { locationId: at.second.id, actualQuantity: 6 })).statusCode).toBe(200)
    expect(await inside(() => db().stockLevel.findMany({ where: { productId: wo.productId }, select: { locationId: true, quantity: true } }))).toEqual([{ locationId: at.second.id, quantity: 6 }])
  }, 60_000)

  it('🔴 the push to the channel goes out once, for a row that is saved', async () => {
    const { addJobSafely } = await import('../../lib/queue.js')
    const seen: unknown[] = []
    vi.mocked(addJobSafely).mockImplementation((async (_queue: unknown, _name: string, data: { queueId: string }) => {
      // From another connection: only what is committed can be read here.
      seen.push((await database.pool.query('SELECT "syncStatus"::text AS status, "syncType"::text AS type FROM "OutboundSyncQueue" WHERE id = $1', [data.queueId])).rows[0])
      return { enqueued: true }
    }) as never)
    const wo = await order('PLANNED')
    expect((await Promise.all([complete(wo.id), complete(wo.id), complete(wo.id)])).map((a) => a.statusCode).sort()).toEqual([200, 409, 409])
    expect(seen).toEqual([{ status: 'PENDING', type: 'QUANTITY_UPDATE' }])
  }, 60_000)
})
