/**
 * IB-6 — the read gaps the ISR v2 Inbound screens found (every field and filter is additive; old fields stay).
 *
 * 🔴 WHAT THIS GUARDS.
 *   - Problems list: `status` with several codes in one read, `shipmentId`, `reportedFrom/To`, `closedFrom/To` (a bad one
 *     is a 400); rows carry the shipment's `exchangeRate` and `reportedByName`.
 *   - qc-queue: `heldSince`, `unitCostCents`, `lotNumber` / `binCode` (the newest waiting receipt), and the shipment's
 *     currency, rate, warehouse code and PO.
 *   - qc-decided: `supplierId`; rows carry `warehouse` and the Quality `problem` a scrap filed (null for a pass).
 *   - Shipment detail: each line's `poLine` (ordered quantity + PO unit price; null off a PO); names for receipts,
 *     attachments and problems when the stored value is a user id, else null (never invented).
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
const at = (iso: string) => new Date(iso)

beforeAll(async () => {
  database = await formulaDatabase()
  await db().userProfile.create({ data: { id: 'rg-user-luca', displayName: 'Luca B.', email: 'luca@test.invalid' } as never })
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'rg-wh', code: 'RG-MAIN', name: 'Test main', isDefault: true } as never })
    await db().supplier.create({ data: { id: 'rg-sup1', name: 'Test Supplier One' } as never })
    await db().supplier.create({ data: { id: 'rg-sup2', name: 'Test Supplier Two' } as never })
    await db().purchaseOrder.create({
      data: {
        id: 'rg-po1', poNumber: 'PO-RG-0001', status: 'PARTIAL', supplierId: 'rg-sup1', warehouseId: 'rg-wh',
        items: { create: [{ id: 'rg-pol1', sku: 'RG-JKT-L', quantityOrdered: 12, unitCostCents: 4250 }] },
      } as never,
    })
    await db().purchaseOrder.create({ data: { id: 'rg-po2', poNumber: 'PO-RG-0002', status: 'PARTIAL', supplierId: 'rg-sup2', warehouseId: 'rg-wh' } as never })
    await db().inboundShipment.create({
      data: {
        id: 'rg-s1', type: 'SUPPLIER', status: 'RECEIVING', warehouseId: 'rg-wh', purchaseOrderId: 'rg-po1', reference: 'DDT-RG-1',
        currencyCode: 'USD', exchangeRate: '0.921',
        items: { create: [
          { id: 'rg-l1', sku: 'RG-JKT-L', purchaseOrderItemId: 'rg-pol1', quantityExpected: 12, quantityReceived: 10, quantityPassed: 7, quantityHeld: 2, quantityFailed: 1, qcStatus: 'HOLD', unitCostCents: 4250 },
          { id: 'rg-l2', sku: 'RG-GLV-M', quantityExpected: 4, quantityReceived: 0 },
        ] },
      } as never,
    })
    await db().inboundShipment.create({
      data: {
        id: 'rg-s2', type: 'SUPPLIER', status: 'RECEIVING', warehouseId: 'rg-wh', purchaseOrderId: 'rg-po2', reference: 'DDT-RG-2',
        items: { create: [{ id: 'rg-l3', sku: 'RG-HLM-58', quantityExpected: 2, quantityReceived: 2, quantityScrapped: 1, quantityPassed: 1 }] },
      } as never,
    })
    const receipt = (id: string, data: Record<string, unknown>) => db().inboundReceipt.create({ data: { id, inboundShipmentItemId: 'rg-l1', ...data } as never })
    await receipt('rg-r1', { quantity: 7, qcStatus: 'PASS', receivedAt: at('2026-12-09T10:02:00Z'), receivedBy: 'rg-user-luca', lotNumber: 'L-OLD', binCode: 'A-01' })
    await receipt('rg-r2', { quantity: 2, qcStatus: 'HOLD', receivedAt: at('2026-12-09T10:03:00Z'), receivedBy: 'rg-user-luca', lotNumber: 'L26-1107', binCode: 'A-02-3' })
    await receipt('rg-r3', { quantity: 1, qcStatus: 'FAIL', receivedAt: at('2026-12-10T08:00:00Z'), receivedBy: 'old label', lotNumber: 'L26-1108', binCode: 'A-02-4' })
    await db().inboundShipmentAttachment.create({ data: { id: 'rg-f1', inboundShipmentId: 'rg-s1', kind: 'INVOICE', url: 'https://files.test/a.pdf', uploadedBy: 'rg-user-luca' } as never })
    await db().inboundShipmentAttachment.create({ data: { id: 'rg-f2', inboundShipmentId: 'rg-s1', kind: 'OTHER', url: 'https://files.test/b.pdf', uploadedBy: 'nobody-known' } as never })
    const problem = (id: string, data: Record<string, unknown>) => db().inboundDiscrepancy.create({ data: { id, reasonCode: 'SHORT_SHIP', ...data } as never })
    await problem('rg-p1', { inboundShipmentId: 'rg-s1', status: 'REPORTED', reportedAt: at('2026-12-01T09:00:00Z'), reportedBy: 'rg-user-luca' })
    await problem('rg-p2', { inboundShipmentId: 'rg-s1', inboundShipmentItemId: 'rg-l1', status: 'ACKNOWLEDGED', reportedAt: at('2026-12-05T09:00:00Z'), reportedBy: 'system' })
    await problem('rg-p3', { inboundShipmentId: 'rg-s2', status: 'RESOLVED', reportedAt: at('2026-11-20T09:00:00Z'), resolvedAt: at('2026-12-03T12:00:00Z') })
    // A scrap and the Quality problem it filed in the same transaction; a pass with none.
    await db().inboundQcAction.create({ data: { id: 'rg-a1', inboundShipmentItemId: 'rg-l3', action: 'SCRAP', fromBucket: 'FAILED', quantity: 1, reason: 'Visor scratch', createdAt: at('2026-12-12T10:00:00Z') } as never })
    await problem('rg-p4', { inboundShipmentId: 'rg-s2', inboundShipmentItemId: 'rg-l3', reasonCode: 'QUALITY_ISSUE', quantityImpact: 1, status: 'REPORTED', reportedAt: at('2026-12-12T10:00:00.200Z') })
    await db().inboundQcAction.create({ data: { id: 'rg-a2', inboundShipmentItemId: 'rg-l3', action: 'RELEASE', fromBucket: 'HELD', quantity: 1, createdAt: at('2026-12-12T09:00:00Z') } as never })
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const get = async (url: string, status = 200) => {
  const res = await app.inject({ method: 'GET', url })
  expect(res.statusCode, res.body).toBe(status)
  return res.json()
}
const ids = (body: { items: Array<{ id: string }> }) => body.items.map((i) => i.id).sort()
const LIST = '/api/fulfillment/inbound/discrepancies'

describe('IB-6 — Problems list', () => {
  it('🔴 status takes several codes in one read (New + Acknowledged); the tab counts keep the other filters', async () => {
    const both = await get(`${LIST}?status=REPORTED,ACKNOWLEDGED`)
    expect(ids(both)).toEqual(['rg-p1', 'rg-p2', 'rg-p4'])
    expect(both.tabCounts).toMatchObject({ open: 2, ack: 1, closed: 1, all: 4 })
    expect(ids(await get(`${LIST}?status=resolved`))).toEqual(['rg-p3'])
    await get(`${LIST}?status=REPORTED,NOPE`, 400)
  })

  it('filters by shipment', async () => {
    expect(ids(await get(`${LIST}?tab=all&shipmentId=rg-s2`))).toEqual(['rg-p3', 'rg-p4'])
  })

  it('filters by reported and closed dates (a plain day counts whole); a bad date is a 400', async () => {
    expect(ids(await get(`${LIST}?tab=all&reportedFrom=2026-12-01&reportedTo=2026-12-05`))).toEqual(['rg-p1', 'rg-p2'])
    expect(ids(await get(`${LIST}?tab=all&reportedFrom=2026-12-02`))).toEqual(['rg-p2', 'rg-p4'])
    expect(ids(await get(`${LIST}?tab=all&closedFrom=2026-12-03&closedTo=2026-12-03`))).toEqual(['rg-p3'])
    expect(ids(await get(`${LIST}?tab=all&closedTo=2026-12-02`))).toEqual([])
    await get(`${LIST}?reportedFrom=yesterday`, 400)
  })

  it('🔴 a row carries its shipment currency and rate, and the reporter name (null when not a user)', async () => {
    const items = (await get(`${LIST}?tab=all`)).items as Array<Record<string, any>>
    const p1 = items.find((i) => i.id === 'rg-p1')!
    expect(p1.shipment).toMatchObject({ currencyCode: 'USD', exchangeRate: '0.921' })
    expect(p1.reportedByName).toBe('Luca B.')
    expect(items.find((i) => i.id === 'rg-p2')!.reportedByName).toBeNull()
    expect(items.find((i) => i.id === 'rg-p3')!.shipment.exchangeRate).toBeNull()
  })
})

describe('IB-6 — qc-queue', () => {
  it('🔴 rows carry held since, unit cost, lot and bin, and the shipment currency, rate, warehouse and PO', async () => {
    const row = (await get('/api/fulfillment/inbound/qc-queue')).items.find((i: { itemId: string }) => i.itemId === 'rg-l1')
    expect(row).toMatchObject({
      heldSince: '2026-12-09T10:03:00.000Z', unitCostCents: 4250, lotNumber: 'L26-1108', binCode: 'A-02-4',
      quantityHeld: 2, quantityFailed: 1, photoUrls: [],
      shipment: { id: 'rg-s1', currencyCode: 'USD', exchangeRate: '0.921', warehouseCode: 'RG-MAIN', purchaseOrder: { id: 'rg-po1', poNumber: 'PO-RG-0001' }, supplier: { id: 'rg-sup1' } },
    })
  })
})

describe('IB-6 — qc-decided', () => {
  it('🔴 filters by supplier; rows carry the warehouse and the problem a scrap filed', async () => {
    const body = await get('/api/fulfillment/inbound/qc-decided?days=all&supplierId=rg-sup2')
    expect(ids(body)).toEqual(['rg-a1', 'rg-a2'])
    const [a1, a2] = body.items
    expect(a1).toMatchObject({ id: 'rg-a1', warehouse: { id: 'rg-wh', code: 'RG-MAIN' }, problem: { id: 'rg-p4', status: 'REPORTED' } })
    expect(a2).toMatchObject({ id: 'rg-a2', problem: null })
    expect((await get('/api/fulfillment/inbound/qc-decided?days=all&supplierId=rg-sup1')).items).toEqual([])
  })
})

describe('IB-6 — shipment detail', () => {
  it('🔴 a line on a PO carries the ordered quantity and PO unit price; one off a PO has none', async () => {
    const s = await get('/api/fulfillment/inbound/rg-s1')
    const l1 = s.items.find((i: { id: string }) => i.id === 'rg-l1')
    expect(l1.poLine).toEqual({ id: 'rg-pol1', quantityOrdered: 12, unitCostCents: 4250 })
    expect(s.items.find((i: { id: string }) => i.id === 'rg-l2').poLine).toBeNull()
    expect(l1.purchaseOrderItemId).toBe('rg-pol1')
  })

  it('🔴 names for receipts, files and problems when the stored value is a user id; else null', async () => {
    const s = await get('/api/fulfillment/inbound/rg-s1')
    const receipts = s.items.find((i: { id: string }) => i.id === 'rg-l1').receipts as Array<Record<string, unknown>>
    expect(receipts.find((r) => r.id === 'rg-r2')).toMatchObject({ receivedBy: 'rg-user-luca', receivedByName: 'Luca B.' })
    expect(receipts.find((r) => r.id === 'rg-r3')).toMatchObject({ receivedBy: 'old label', receivedByName: null })
    const files = s.attachments as Array<Record<string, unknown>>
    expect(files.find((f) => f.id === 'rg-f1')).toMatchObject({ uploadedByName: 'Luca B.' })
    expect(files.find((f) => f.id === 'rg-f2')).toMatchObject({ uploadedBy: 'nobody-known', uploadedByName: null })
    expect(s.discrepancies.find((d: { id: string }) => d.id === 'rg-p1')).toMatchObject({ reportedByName: 'Luca B.' })
    expect(s.items.find((i: { id: string }) => i.id === 'rg-l1').discrepancies[0]).toMatchObject({ id: 'rg-p2', reportedByName: null })
  })
})
