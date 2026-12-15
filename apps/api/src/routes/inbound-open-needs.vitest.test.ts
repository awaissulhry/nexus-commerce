/**
 * IB-8 — the open needs of the Inbound screens, one test each.
 *
 *   1. receive-candidates finds a line by its product's EAN or UPC (exact) and says which code matched
 *   2. units per case on receive-candidates rows and on the shipment detail lines (carton mode "+1 case")
 *   3. release-hold keeps the Pass note on the RELEASE action
 *   4. a shipment refused by the bin names its newest receipt (who, when)
 *   5. GET /suppliers/scorecards?period= lists every active supplier with the one-supplier numbers
 *
 * Real PostgreSQL in-process (PGlite), the real fulfilment routes through Fastify inject. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property),
    }),
  }
})
vi.mock('../lib/queue.js', () => {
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
vi.mock('../services/inbound-events.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/inbound-events.service.js')>()),
  publishInboundEvent: vi.fn(),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const USER = 'on-user-giulia'
let app: FastifyInstance

async function call(method: 'GET' | 'POST', url: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const response = await app.inject({ method, url: `/api${url}`, payload: payload as never })
  return { status: response.statusCode, body: response.json() }
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().userProfile.create({ data: { id: USER, displayName: 'Giulia R.', email: 'giulia@test.invalid' } as never })
    const wh = await db().warehouse.create({ data: { id: 'on-wh', code: 'ON-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'ON-MAIN', name: 'Test main', warehouseId: wh.id } as never })
    await db().product.create({ data: { id: 'on-p1', sku: 'TEST-ON-HELMET', name: 'Test helmet', basePrice: 10, ean: '8001234567890', upc: '012345678905' } as never })
    await db().product.create({ data: { id: 'on-p2', sku: 'TEST-ON-GLOVE', name: 'Test glove', basePrice: 10 } as never })
    await db().productCaseSize.create({ data: { productId: 'on-p1', unitsPerCase: 6 } as never })
    await db().productCaseSize.create({ data: { productId: 'on-p1', unitsPerCase: 12, fbaTemplate: true } as never })
    await db().inboundShipment.create({
      data: {
        id: 'on-ship', type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'on-wh', reference: 'TEST-ON-1',
        items: { create: [
          { id: 'on-i1', productId: 'on-p1', sku: 'TEST-ON-HELMET', quantityExpected: 24 },
          { id: 'on-i2', productId: 'on-p2', sku: 'TEST-ON-GLOVE', quantityExpected: 10 },
        ] },
      } as never,
    })
    await db().supplier.create({ data: { id: 'on-sup-a', name: 'Test Alpha' } as never })
    await db().supplier.create({ data: { id: 'on-sup-b', name: 'Test Beta' } as never })
    await db().supplier.create({ data: { id: 'on-sup-off', name: 'Test Old', isActive: false } as never })
    await db().purchaseOrder.create({ data: { id: 'on-po-a', poNumber: 'PO-ON-A', status: 'SUBMITTED', supplierId: 'on-sup-a', warehouseId: 'on-wh', totalCents: 5000 } as never })
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: USER }; withWorkspace(business, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => { await app?.close(); await database?.close() })

describe('IB-8 open needs', () => {
  it('1. a barcode finds its line: EAN and UPC exact, the row says which code matched; the SKU still works', async () => {
    const ean = await call('GET', '/fulfillment/inbound/receive-candidates?sku=8001234567890')
    expect(ean.body.candidates.map((c: any) => [c.itemId, c.matchedBy])).toEqual([['on-i1', 'ean']])
    const upc = await call('GET', '/fulfillment/inbound/receive-candidates?sku=012345678905')
    expect(upc.body.candidates.map((c: any) => [c.itemId, c.matchedBy])).toEqual([['on-i1', 'upc']])
    const sku = await call('GET', '/fulfillment/inbound/receive-candidates?sku=TEST-ON-GLOVE')
    expect(sku.body.candidates.map((c: any) => [c.itemId, c.matchedBy])).toEqual([['on-i2', 'sku']])
    expect((await call('GET', '/fulfillment/inbound/receive-candidates?sku=800123456789')).body.count).toBe(0)
  })

  it('2. units per case (the FBA template first) on the candidates and the shipment lines; none saved → null', async () => {
    const cands = await call('GET', '/fulfillment/inbound/receive-candidates?sku=TEST-ON-HELMET')
    expect(cands.body.candidates[0].unitsPerCase).toBe(12)
    const detail = await call('GET', '/fulfillment/inbound/on-ship')
    expect(detail.body.items.map((i: any) => [i.id, i.unitsPerCase]).sort()).toEqual([['on-i1', 12], ['on-i2', null]])
  })

  it('3. release-hold keeps the Pass note on the RELEASE action', async () => {
    expect((await call('POST', '/fulfillment/inbound/on-ship/receive', { items: [{ itemId: 'on-i2', quantityReceived: 3, qcStatus: 'HOLD' }] })).status).toBe(200)
    const r = await call('POST', '/fulfillment/inbound/on-ship/items/on-i2/release-hold', { note: '  Checked by hand, seams fine  ' })
    expect(r.status).toBe(200)
    const action = await inside(() => db().inboundQcAction.findFirstOrThrow({ where: { inboundShipmentItemId: 'on-i2', action: 'RELEASE' } }))
    expect(action.reason).toBe('Checked by hand, seams fine')
  })

  it('4. the bin refuses a shipment with receipts and names its newest receipt: who and when', async () => {
    const r = await call('POST', '/fulfillment/inbound/bulk-soft-delete', { ids: ['on-ship'] })
    expect(r.status).toBe(200)
    expect(r.body.refused).toHaveLength(1)
    expect(r.body.refused[0]).toMatchObject({ id: 'on-ship', reference: 'TEST-ON-1', code: 'HAS_RECEIPTS', receivedByName: 'Giulia R.' })
    expect(Number.isNaN(Date.parse(r.body.refused[0].receivedAt))).toBe(false)
  })

  it('5. scorecards: every active supplier in one read, the same numbers as the one-supplier read; period words', async () => {
    const list = await call('GET', '/fulfillment/suppliers/scorecards?period=90d')
    expect(list.status).toBe(200)
    expect(list.body.windowDays).toBe(90)
    const names = list.body.items.map((i: any) => i.supplierName)
    expect(names).toEqual(expect.arrayContaining(['Test Alpha', 'Test Beta']))
    expect(names).not.toContain('Test Old')
    const alpha = list.body.items.find((i: any) => i.supplierId === 'on-sup-a')
    const one = await call('GET', '/fulfillment/suppliers/on-sup-a/scorecard?windowDays=90')
    expect({ ...alpha, since: undefined }).toEqual({ ...one.body, since: undefined })
    expect(alpha.openPOs).toBe(1)
    expect((await call('GET', '/fulfillment/suppliers/scorecards?period=12m')).body.windowDays).toBe(365)
    expect((await call('GET', '/fulfillment/suppliers/scorecards')).body.windowDays).toBe(365)
  })
})
