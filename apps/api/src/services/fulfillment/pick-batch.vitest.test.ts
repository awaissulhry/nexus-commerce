/**
 * Outbound B1 — pick batches through the routes, on real SQL (PGlite with the production schema and policies): create
 * rules (one warehouse, ≤ 500, eligibility, all-or-nothing), the code, PILE / ORDER, Mark picked (signed-in user, no
 * stock movement), cancel, take out, and a hold / bin / cancel taking a shipment out of its batch. PGlite has one
 * connection; the race of two creates is in pick-batch-race-postgres.vitest.test.ts on the real-PostgreSQL runner.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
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

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const PICKER = 'test-user-picker'

describe('pick batches (Outbound B1)', () => {
  let app: FastifyInstance
  let n = 0
  const c = () => database.client as any
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}) })
  const read = (id: string) => inside(() => c().shipment.findUnique({ where: { id } })) as Promise<any>
  /** A shipment of one or more lines of the test jacket, DRAFT in warehouse A unless told otherwise. */
  const shipment = async (data: Record<string, unknown> = {}, lines = 1) => inside(async () => {
    const key = `b1-${++n}`
    const order = await c().order.create({
      data: { id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { CountryCode: 'IT' } },
    })
    const items = Array.from({ length: lines }, (_, i) => i === 0
      ? { productId: 'test-p-jacket', sku: 'TEST-JACKET', quantity: 2 }
      : { productId: 'test-p-glove', sku: 'TEST-GLOVE', quantity: 1 })
    const s = await c().shipment.create({ data: { id: `test-s-${key}`, orderId: order.id, warehouseId: 'test-wh-a', carrierCode: 'MANUAL', status: 'DRAFT', ...data, items: { create: items } } })
    return s.id as string
  })
  const create = (shipmentIds: string[], extra: Record<string, unknown> = {}) => call('POST', '/fulfillment/pick-batches', { warehouseId: 'test-wh-a', shipmentIds, ...extra })
  const stockSnapshot = () => inside(async () => ({
    levels: await c().stockLevel.findMany({ orderBy: { id: 'asc' }, select: { id: true, quantity: true, reserved: true, available: true } }),
    movements: await c().stockMovement.count(),
    reservations: await c().stockReservation.count(),
  }))

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      await c().warehouse.create({ data: { id: 'test-wh-a', code: 'TEST-A', name: 'Test warehouse A', isDefault: true } })
      await c().warehouse.create({ data: { id: 'test-wh-b', code: 'TEST-B', name: 'Test warehouse B' } })
      await c().stockLocation.create({ data: { id: 'test-loc-a', type: 'WAREHOUSE', code: 'A-SHELF-1', name: 'A shelf 1', warehouseId: 'test-wh-a' } })
      await c().product.create({ data: { id: 'test-p-jacket', sku: 'TEST-JACKET', name: 'Test jacket', basePrice: 100 } })
      await c().product.create({ data: { id: 'test-p-glove', sku: 'TEST-GLOVE', name: 'Test glove', basePrice: 20 } })
      await c().stockLevel.create({ data: { id: 'test-sl-jacket', locationId: 'test-loc-a', productId: 'test-p-jacket', quantity: 50, reserved: 4, available: 46 } })
      await c().userProfile.create({ data: { id: 'test-user-anna', displayName: 'Anna Picker', email: 'anna@example.test' } })
      await c().workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: 'test-user-anna', status: 'active' } })
    })
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: PICKER }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.register((await import('../../routes/pick-batches.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  it('creates a batch of one warehouse: a B-YYMMDD-NN code, OPEN, its shipments taken, counts; the next one gets the next number', async () => {
    const a = await shipment()
    const b = await shipment({ status: 'READY_TO_PICK' })
    const res = await create([a, b], { notes: 'Morning wave' })
    expect(res.statusCode, res.body).toBe(201)
    const batch = res.json().batch
    expect(batch).toMatchObject({ status: 'OPEN', warehouseId: 'test-wh-a', warehouse: { code: 'TEST-A' }, shipments: 2, units: 4, notes: 'Morning wave', createdById: PICKER, version: 1 })
    expect(batch.code).toMatch(/^B-\d{6}-01$/)
    expect((await read(a)).pickBatchId).toBe(batch.id)
    expect((await read(b)).pickBatchId).toBe(batch.id)
    const next = (await create([await shipment()])).json().batch
    expect(next.code).toBe(batch.code.replace(/-01$/, '-02'))
    // The database holds the code unique per business.
    await expect(inside(() => c().pickBatch.create({ data: { code: batch.code, warehouseId: 'test-wh-a' } }))).rejects.toMatchObject({ code: 'P2002' })
  })

  it('refuses the WHOLE create when one shipment is not eligible, and says why for each; nothing is written', async () => {
    const good = await shipment()
    const other = await shipment({ warehouseId: 'test-wh-b' })
    const held = await shipment({ status: 'ON_HOLD', heldAt: new Date(), heldReason: 'test' })
    const binned = await shipment({ deletedAt: new Date() })
    const labelled = await shipment({ status: 'PACKED', labelUrl: 'https://label.example.test/1.pdf' })
    const picked = await shipment({ status: 'PICKED' })
    const taken = await shipment()
    expect((await create([taken])).statusCode).toBe(201)
    const batchesBefore = await inside(() => c().pickBatch.count())
    const res = await create([good, other, held, binned, labelled, picked, taken, 'test-s-missing'])
    expect(res.statusCode, res.body).toBe(409)
    const body = res.json()
    expect(body.code).toBe('NOT_ELIGIBLE')
    expect(body.refused.map((r: any) => [r.shipmentId, r.reason])).toEqual([
      [other, 'OTHER_WAREHOUSE'], [held, 'HELD'], [binned, 'BINNED'], [labelled, 'LABELLED'], [picked, 'STATUS'], [taken, 'IN_OPEN_BATCH'], ['test-s-missing', 'NOT_FOUND'],
    ])
    expect(body.refused[0].why).toMatch(/another warehouse/)
    expect(await inside(() => c().pickBatch.count())).toBe(batchesBefore)
    expect((await read(good)).pickBatchId).toBeNull()
  })

  it('refuses more than 500 shipments, none, an unknown warehouse, a bad mode and an unknown picker', async () => {
    const tooMany = await create(Array.from({ length: 501 }, (_, i) => `test-s-x${i}`))
    expect(tooMany.statusCode).toBe(400)
    expect(tooMany.json()).toMatchObject({ code: 'TOO_MANY_SHIPMENTS', max: 500, sent: 501 })
    expect((await create([])).json().code).toBe('NO_SHIPMENTS')
    expect((await call('POST', '/fulfillment/pick-batches', { warehouseId: 'test-wh-zzz', shipmentIds: [await shipment()] })).json().code).toBe('UNKNOWN_WAREHOUSE')
    expect((await create([await shipment()], { mode: 'ZONE' })).json().code).toBe('BAD_INPUT')
    expect((await create([await shipment()], { assignedToUserId: 'test-user-nobody' })).json().code).toBe('UNKNOWN_PICKER')
  })

  it('starts as PILE when most shipments have one line, else ORDER; the detail sums the pile and lists each shipment as the pick list does', async () => {
    const single = [await shipment(), await shipment(), await shipment({}, 2)]
    const pile = (await create(single)).json().batch
    expect(pile.mode).toBe('PILE')
    const multi = (await create([await shipment({}, 2), await shipment({}, 2), await shipment()])).json().batch
    expect(multi.mode).toBe('ORDER')

    const detail = (await call('GET', `/fulfillment/pick-batches/${pile.id}`)).json()
    expect(detail.batch).toMatchObject({ id: pile.id, shipments: 3, units: 7 })
    expect(detail.pile).toEqual([
      { productId: 'test-p-jacket', sku: 'TEST-JACKET', productName: 'Test jacket', quantity: 6, location: { locationCode: 'A-SHELF-1', binCode: null, onHand: 50, available: 46 }, shipmentIds: single },
      { productId: 'test-p-glove', sku: 'TEST-GLOVE', productName: 'Test glove', quantity: 1, location: null, shipmentIds: [single[2]] },
    ])
    // Pick-lines parity: each shipment row is exactly the pick list's row for that shipment.
    const list = (await call('GET', '/fulfillment/pick-list?warehouseId=test-wh-a&limit=500')).json()
    const listRows = new Map(list.warehouses.flatMap((w: any) => w.shipments).map((s: any) => [s.shipmentId, s]))
    expect(detail.orders.map((o: any) => o.shipmentId)).toEqual(single)
    for (const row of detail.orders) expect(row).toEqual(listRows.get(row.shipmentId))
  })

  it('assigns a picker (name snapshot), switches the mode and starts picking; a stale version is refused', async () => {
    const batch = (await create([await shipment()])).json().batch
    const res = await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: 1, assignedToUserId: 'test-user-anna', mode: 'ORDER', status: 'PICKING' })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().batch).toMatchObject({ assignedToUserId: 'test-user-anna', assignedToName: 'Anna Picker', mode: 'ORDER', status: 'PICKING', version: 2 })
    expect(res.json().batch.startedAt).not.toBeNull()
    const stale = await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: 1, notes: 'late' })
    expect(stale.statusCode).toBe(409)
    expect(stale.json()).toMatchObject({ code: 'STALE_VERSION', version: 2, status: 'PICKING' })
    const unassigned = await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: 2, assignedToUserId: null })
    expect(unassigned.json().batch).toMatchObject({ assignedToUserId: null, assignedToName: null, status: 'PICKING' })
  })

  it('Mark picked moves its DRAFT / READY_TO_PICK shipments to PICKED with the signed-in user, skips the rest, and moves no stock', async () => {
    const a = await shipment()
    const b = await shipment({ status: 'READY_TO_PICK' })
    const c2 = await shipment()
    const batch = (await create([a, b, c2])).json().batch
    // c2 moved on meanwhile (picked and packed from the single pick list).
    await inside(() => c().shipment.update({ where: { id: c2 }, data: { status: 'PACKED' } }))
    const before = await stockSnapshot()
    const versions = { a: (await read(a)).version, b: (await read(b)).version }

    const stale = await call('POST', `/fulfillment/pick-batches/${batch.id}/picked`, { version: 99 })
    expect(stale.statusCode).toBe(409)
    expect((await read(a)).status).toBe('DRAFT')

    const res = await call('POST', `/fulfillment/pick-batches/${batch.id}/picked`, { version: 1, pickedBy: 'someone-else' })
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json()
    expect(body).toMatchObject({ picked: 2, batch: { status: 'PICKED', version: 2 } })
    expect(body.pickedShipmentIds.sort()).toEqual([a, b].sort())
    expect(body.skipped).toEqual([{ shipmentId: c2, status: 'PACKED', reason: 'STATUS' }])
    for (const [id, v] of [[a, versions.a], [b, versions.b]] as const) {
      const s = await read(id)
      expect(s).toMatchObject({ status: 'PICKED', pickedBy: PICKER, pickBatchId: batch.id, version: v + 1 })
      expect(s.pickedAt).not.toBeNull()
    }
    expect(await stockSnapshot()).toEqual(before)
    const event = await inside(() => c().eventOutbox.findFirst({ where: { type: 'pick_batch.changed', subject: batch.id }, orderBy: { createdAt: 'desc' } })) as any
    expect(event?.payload).toEqual({ batchId: batch.id, status: 'PICKED', warehouseId: 'test-wh-a', shipmentIds: expect.arrayContaining([a, b, c2]) })
    // Closed: a second Mark picked is refused.
    expect((await call('POST', `/fulfillment/pick-batches/${batch.id}/picked`, { version: 2 })).json().code).toBe('WRONG_STATUS')
  })

  it('cancel frees its unpicked shipments for a new batch', async () => {
    const a = await shipment()
    const b = await shipment()
    const batch = (await create([a, b])).json().batch
    const res = await call('POST', `/fulfillment/pick-batches/${batch.id}/cancel`, { version: 1 })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toMatchObject({ freed: 2, batch: { status: 'CANCELLED', shipments: 0 } })
    expect((await read(a)).pickBatchId).toBeNull()
    expect((await create([a, b])).statusCode).toBe(201)
  })

  it('take out puts a shipment back in the queue; the last one out closes the batch', async () => {
    const a = await shipment()
    const b = await shipment()
    const batch = (await create([a, b])).json().batch
    const out = await call('POST', `/fulfillment/pick-batches/${batch.id}/remove`, { shipmentIds: [a] })
    expect(out.statusCode, out.body).toBe(200)
    expect(out.json().batch).toMatchObject({ status: 'OPEN', shipments: 1 })
    expect((await read(a)).pickBatchId).toBeNull()
    expect((await call('POST', `/fulfillment/pick-batches/${batch.id}/remove`, { shipmentIds: [a] })).json().code).toBe('NOT_IN_BATCH')
    const last = await call('POST', `/fulfillment/pick-batches/${batch.id}/remove`, { shipmentIds: [b] })
    expect(last.json().batch).toMatchObject({ status: 'CANCELLED', shipments: 0 })
  })

  it('a hold, the bin or a cancel of a shipment takes it out of its batch; released, it can go in a new batch', async () => {
    const { cancelUnlabelledShipment } = await import('./shipment.service.js')
    const held = await shipment()
    const binned = await shipment()
    const cancelled = await shipment()
    const stays = await shipment()
    const batch = (await create([held, binned, cancelled, stays])).json().batch

    expect((await call('POST', `/fulfillment/shipments/${held}/hold`, { reason: 'Address check' })).statusCode).toBe(200)
    expect((await call('POST', '/fulfillment/shipments/bulk-soft-delete', { ids: [binned] })).statusCode).toBe(200)
    expect((await inside(() => cancelUnlabelledShipment(cancelled))).status).toBe(200)

    expect((await read(held)).pickBatchId).toBeNull()
    expect((await read(binned)).pickBatchId).toBeNull()
    expect((await read(cancelled)).pickBatchId).toBeNull()
    expect((await read(stays)).pickBatchId).toBe(batch.id)
    const detail = (await call('GET', `/fulfillment/pick-batches/${batch.id}`)).json()
    expect(detail.orders.map((o: any) => o.shipmentId)).toEqual([stays])

    expect((await call('POST', '/fulfillment/shipments/bulk-release', { shipmentIds: [held] })).statusCode).toBe(200)
    expect((await read(held)).status).toBe('DRAFT')
    expect((await create([held])).statusCode).toBe(201)
  })

  it('a batch says how many of its shipments are on hold now (the Batches tab pill), in the list and the read', async () => {
    const a = await shipment()
    const b = await shipment()
    const batch = (await create([a, b])).json().batch
    expect(batch).toMatchObject({ shipments: 2, held: 0 })
    // Held without the hold route (a rule hold written straight to the row): it stays in the batch, Mark picked skips it.
    await inside(() => c().shipment.update({ where: { id: a }, data: { heldAt: new Date(), heldReason: 'test' } }))
    expect((await call('GET', `/fulfillment/pick-batches/${batch.id}`)).json().batch).toMatchObject({ shipments: 2, units: 4, held: 1 })
    const row = (await call('GET', '/fulfillment/pick-batches?status=OPEN&warehouseId=test-wh-a')).json().rows.find((r: any) => r.id === batch.id)
    expect(row).toMatchObject({ shipments: 2, held: 1 })
  })

  it('lists batches newest first with shipment and unit counts, filtered by status, with counts per status', async () => {
    const res = await call('GET', '/fulfillment/pick-batches?status=PICKED,CANCELLED&warehouseId=test-wh-a')
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json()
    expect(body.rows.length).toBeGreaterThan(0)
    expect(body.rows.every((r: any) => ['PICKED', 'CANCELLED'].includes(r.status))).toBe(true)
    const times = body.rows.map((r: any) => Date.parse(r.createdAt))
    expect([...times].sort((x, y) => y - x)).toEqual(times)
    expect(body.counts.OPEN).toBeGreaterThan(0)
    expect(Object.keys(body.counts)).toEqual(['OPEN', 'PICKING', 'PICKED', 'CANCELLED'])
    expect((await call('GET', '/fulfillment/pick-batches?status=DONE')).json().code).toBe('BAD_INPUT')
  })

  // Outbound v2 (api-batch-reads)
  it('pickers: the active members of this business by name (never an e-mail); a member gone inactive is not listed; each listed one can be assigned', async () => {
    await inside(async () => {
      await c().userProfile.create({ data: { id: 'test-user-bruno', displayName: '  ', email: 'bruno@example.test' } })
      await c().workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: 'test-user-bruno', status: 'active' } })
      await c().userProfile.create({ data: { id: 'test-user-gone', displayName: 'Gone Picker', email: 'gone@example.test' } })
      await c().workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: 'test-user-gone', status: 'suspended' } })
    })
    const res = await call('GET', '/fulfillment/pick-batches/pickers')
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json()
    expect(body.pickers).toEqual([
      { userId: 'test-user-anna', name: 'Anna Picker' },
      // No display name: never the e-mail (privacy ruling) — "Team member" and the id's last 4 characters.
      { userId: 'test-user-bruno', name: 'Team member runo' },
    ])
    expect(body.total).toBe(2)
    const batch = (await create([await shipment()])).json().batch
    for (const [i, p] of body.pickers.entries()) {
      const r = await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: i + 1, assignedToUserId: p.userId })
      expect(r.json().batch).toMatchObject({ assignedToUserId: p.userId, assignedToName: p.name })
    }
    expect((await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: 3, assignedToUserId: 'test-user-gone' })).json().code).toBe('UNKNOWN_PICKER')
  })

  it('notes: the PATCH saves them, an empty text clears them; a closed batch keeps its notes', async () => {
    const batch = (await create([await shipment()])).json().batch
    const set = await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: 1, notes: '  Fragile first  ' })
    expect(set.json().batch).toMatchObject({ notes: 'Fragile first', version: 2 })
    // More than 200 characters is refused (never cut), nothing changes; exactly 200 is kept.
    const long = await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: 2, notes: 'x'.repeat(201) })
    expect(long.statusCode).toBe(400)
    expect(long.json()).toMatchObject({ code: 'BAD_INPUT', error: 'Notes hold at most 200 characters (201 sent).' })
    expect((await create([await shipment()], { notes: 'y'.repeat(201) })).statusCode).toBe(400)
    const cleared = await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: 2, notes: '' })
    expect(cleared.json().batch).toMatchObject({ notes: null, version: 3 })
    await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: 3, notes: 'Last word' })
    expect((await call('POST', `/fulfillment/pick-batches/${batch.id}/cancel`, { version: 4 })).statusCode).toBe(200)
    const closed = await call('PATCH', `/fulfillment/pick-batches/${batch.id}`, { version: 5, notes: 'too late' })
    expect(closed.statusCode).toBe(409)
    expect((await call('GET', `/fulfillment/pick-batches/${batch.id}`)).json().batch.notes).toBe('Last word')
  })

  it('the batch orders read says held + heldReason per shipment (Mark picked skips it as HELD); others read held: false', async () => {
    const a = await shipment()
    const b = await shipment()
    const batch = (await create([a, b])).json().batch
    // A hold through the routes takes the shipment out of the batch (state table); a row held in place (an older writer)
    // must still read as held, so the screen says it before Mark picked does.
    await inside(() => c().shipment.update({ where: { id: b }, data: { heldAt: new Date(), heldReason: 'Address check' } }))
    const detail = (await call('GET', `/fulfillment/pick-batches/${batch.id}`)).json()
    const byId = Object.fromEntries(detail.orders.map((o: any) => [o.shipmentId, o]))
    expect(byId[a]).toMatchObject({ held: false, heldReason: null })
    expect(byId[b]).toMatchObject({ held: true, heldReason: 'Address check' })
    const picked = (await call('POST', `/fulfillment/pick-batches/${batch.id}/picked`, { version: 1 })).json()
    expect(picked.skipped).toEqual([{ shipmentId: b, status: 'DRAFT', reason: 'HELD' }])
  })
})
