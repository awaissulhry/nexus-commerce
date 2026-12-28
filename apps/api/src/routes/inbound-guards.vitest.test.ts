/**
 * IB-1 — Inbound trust + guards (ISR v2).
 *
 * 🔴 WHAT THIS GUARDS.
 *   - Bin: a shipment that received units is refused (HAS_RECEIPTS) and stays live; one that received nothing is binned,
 *     its history row names the signed-in user.
 *   - Admin purge: a binned shipment that received units is kept; one that received nothing goes, with an audit row first.
 *   - Costs / lot + expiry / photos: a line of another shipment → 404, nothing written. A stale expectedVersion → 409
 *     VERSION_MOVED, nothing written. A good write moves the version on and writes one history row with the user.
 *   - Files and problems: uploadedBy / reportedBy = the signed-in user, never the body.
 *   - Close: the status history row names the signed-in user.
 *
 * Real PostgreSQL in-process (PGlite), the real routes through Fastify inject. Every id is invented.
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
const SIGNED_IN = 'user-signed-in'
const SOMEONE_ELSE = 'someone-else'
let app: FastifyInstance
const id = { warehouse: 'ig-wh', location: 'ig-loc', product: 'ig-product' }

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: id.warehouse, code: 'IG-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { id: id.location, code: 'IG-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: id.warehouse } as never })
    await db().product.create({ data: { id: id.product, sku: 'SKU-IG', name: 'Test jacket', basePrice: 20 } as never })
  })
  app = Fastify()
  app.addHook('onRequest', async (request) => {
    const user = request.headers['x-test-user']
    if (typeof user === 'string' && user) request.authUser = { id: user, roleKeys: [], permissionsVersion: 1 } as never
  })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./recycle-bin.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const send = (method: 'POST' | 'PATCH', url: string, payload: Record<string, unknown>, user: string | undefined = SIGNED_IN) =>
  app.inject({ method, url, payload, headers: user ? { 'x-test-user': user } : {} })

async function shipment(key: string, opts: { received?: number; status?: string; deletedAt?: Date } = {}) {
  return scoped(() => db().inboundShipment.create({
    data: {
      id: `ig-${key}`, type: 'SUPPLIER', status: opts.status ?? 'ARRIVED', warehouseId: id.warehouse, reference: `TEST-${key}`,
      deletedAt: opts.deletedAt ?? null,
      items: { create: [{ id: `ig-${key}-item`, productId: id.product, sku: 'SKU-IG', quantityExpected: 5, quantityReceived: opts.received ?? 0, unitCostCents: 1000 }] },
    } as never,
  }))
}
const read = (key: string) => scoped(() => db().inboundShipment.findUnique({ where: { id: `ig-${key}` }, include: { items: true } }))
const history = (key: string, action: string) => scoped(() => db().auditLog.findMany({ where: { entityType: 'InboundShipment', entityId: `ig-${key}`, action } }))

describe('IB-1a — a shipment with receipts never leaves', () => {
  it('🔴 bin refuses a shipment that received units; binns the one that received nothing, named by the session', async () => {
    await shipment('bin-recv', { received: 2 })
    await shipment('bin-none')
    const res = await send('POST', '/api/fulfillment/inbound/bulk-soft-delete', { ids: ['ig-bin-recv', 'ig-bin-none'] })
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json()
    expect(body.changed).toBe(1)
    // IB-8 adds receivedByName / receivedAt (the newest receipt) to each refused row.
    expect(body.refused).toEqual([expect.objectContaining({ id: 'ig-bin-recv', reference: 'TEST-bin-recv', code: 'HAS_RECEIPTS' })])
    expect((await read('bin-recv'))?.deletedAt).toBeNull()
    expect((await read('bin-none'))?.deletedAt).not.toBeNull()
    const rows = await history('bin-none', 'soft-delete')
    expect(rows.map((r: { userId: string | null }) => r.userId)).toEqual([SIGNED_IN])
  })

  it('🔴 admin purge keeps a binned shipment with receipts, deletes the empty one after an audit row', async () => {
    const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000)
    await shipment('purge-recv', { received: 3, deletedAt: old })
    await shipment('purge-none', { deletedAt: old })
    const plan = (await send('POST', '/api/admin/recycle-bin/purge', { entity: 'inboundShipment', olderThanDays: 30, dryRun: true })).json()
    expect(plan.goes.map((g: { id: string }) => g.id)).toEqual(['ig-purge-none'])
    expect(plan.stays).toEqual([{ id: 'ig-purge-recv', label: 'TEST-purge-recv', reason: expect.stringMatching(/received/) }])
    expect(await read('purge-none')).not.toBeNull()
    // Naming the received one anyway does not take it: each is checked again.
    const res = await send('POST', '/api/admin/recycle-bin/purge', { entity: 'inboundShipment', ids: ['ig-purge-none', 'ig-purge-recv'] })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toMatchObject({ purged: 1, stays: [{ id: 'ig-purge-recv' }] })
    expect(await read('purge-recv')).not.toBeNull()
    expect(await read('purge-none')).toBeNull()
    const rows = await history('purge-none', 'hard-delete')
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(SIGNED_IN)
  })
})

describe('IB-1b — costs, lot / expiry, photos: own lines, version, history', () => {
  it('🔴 costs on a line of another shipment → 404, nothing written', async () => {
    await shipment('cost-a')
    await shipment('cost-b')
    const before = await read('cost-a')
    const res = await send('PATCH', '/api/fulfillment/inbound/ig-cost-a/costs', { shippingCostCents: 500, items: [{ id: 'ig-cost-b-item', unitCostCents: 1 }] })
    expect(res.statusCode, res.body).toBe(404)
    const after = await read('cost-a')
    expect(after?.shippingCostCents ?? null).toBe(before?.shippingCostCents ?? null)
    expect(after?.version).toBe(before?.version)
    expect((await read('cost-b'))?.items[0].unitCostCents).toBe(1000)
  })

  it('🔴 costs with a stale version → 409 VERSION_MOVED; the right version saves, moves on, one history row', async () => {
    await shipment('cost-v')
    const v = (await read('cost-v'))!.version
    const stale = await send('PATCH', '/api/fulfillment/inbound/ig-cost-v/costs', { expectedVersion: v - 1, shippingCostCents: 700 })
    expect([stale.statusCode, stale.json().code]).toEqual([409, 'VERSION_MOVED'])
    expect((await read('cost-v'))?.shippingCostCents ?? null).toBeNull()

    const ok = await send('PATCH', '/api/fulfillment/inbound/ig-cost-v/costs', { expectedVersion: v, shippingCostCents: 700, items: [{ id: 'ig-cost-v-item', unitCostCents: 1250 }] })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(ok.json().version).toBe(v + 1)
    const saved = await read('cost-v')
    expect([saved?.shippingCostCents, saved?.items[0].unitCostCents, saved?.version]).toEqual([700, 1250, v + 1])
    const rows = await history('cost-v', 'costs')
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(SIGNED_IN)
    expect(rows[0].after).toMatchObject({ shippingCostCents: 700, lines: [{ itemId: 'ig-cost-v-item', unitCostCents: 1250 }] })
  })

  it('🔴 lot / expiry: foreign line 404, stale 409, good write saves with one history row', async () => {
    await shipment('lot-a')
    await shipment('lot-b')
    const foreign = await send('PATCH', '/api/fulfillment/inbound/ig-lot-a/compliance', { items: [{ id: 'ig-lot-b-item', lotNumber: 'L1' }] })
    expect(foreign.statusCode, foreign.body).toBe(404)
    expect((await read('lot-b'))?.items[0].lotNumber ?? null).toBeNull()

    const v = (await read('lot-a'))!.version
    const stale = await send('PATCH', '/api/fulfillment/inbound/ig-lot-a/compliance', { expectedVersion: v + 5, items: [{ id: 'ig-lot-a-item', lotNumber: 'L1' }] })
    expect([stale.statusCode, stale.json().code]).toEqual([409, 'VERSION_MOVED'])

    const ok = await send('PATCH', '/api/fulfillment/inbound/ig-lot-a/compliance', { expectedVersion: v, items: [{ id: 'ig-lot-a-item', lotNumber: ' L1 ', expiryDate: '2027-06-30' }] })
    expect(ok.statusCode, ok.body).toBe(200)
    const line = (await read('lot-a'))!.items[0]
    expect([line.lotNumber, line.expiryDate?.toISOString().slice(0, 10)]).toEqual(['L1', '2027-06-30'])
    const rows = await history('lot-a', 'compliance')
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(SIGNED_IN)
  })

  it('🔴 photo url on a line of another shipment → 404, nothing added', async () => {
    await shipment('ph-a')
    await shipment('ph-b')
    const res = await send('POST', '/api/fulfillment/inbound/ig-ph-a/items/ig-ph-b-item/photos', { url: 'https://example.test/p.jpg' })
    expect(res.statusCode, res.body).toBe(404)
    expect((await read('ph-b'))?.items[0].photoUrls ?? []).toEqual([])
  })
})

describe('IB-1c / IB-1d — who did it comes from the session', () => {
  it('🔴 file uploadedBy and problem reportedBy = the signed-in user, never the body', async () => {
    await shipment('who')
    const file = await send('POST', '/api/fulfillment/inbound/ig-who/attachments', { kind: 'INVOICE', url: 'https://example.test/i.pdf', uploadedBy: SOMEONE_ELSE })
    expect(file.statusCode, file.body).toBe(200)
    expect(file.json().uploadedBy).toBe(SIGNED_IN)
    const problem = await send('POST', '/api/fulfillment/inbound/ig-who/discrepancies', { reasonCode: 'DAMAGED', reportedBy: SOMEONE_ELSE })
    expect(problem.statusCode, problem.body).toBe(200)
    expect(problem.json().reportedBy).toBe(SIGNED_IN)
  })

  it('🔴 close: the status history row names the signed-in user', async () => {
    await shipment('close', { received: 5, status: 'RECEIVED' })
    const res = await send('POST', '/api/fulfillment/inbound/ig-close/close', {})
    expect(res.statusCode, res.body).toBe(200)
    const rows = await history('close', 'status')
    expect(rows.at(-1)?.userId).toBe(SIGNED_IN)
  })
})
