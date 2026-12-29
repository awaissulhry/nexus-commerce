/**
 * Buying — the money and stock faults of purchase orders (2026-12-24), each held by a test that was red before its repair.
 * Real SQL (PGlite with the production schema) and the real fulfilment routes. No mail leaves: the mail service is replaced.
 * Every supplier, product and number is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})
const mail = vi.hoisted(() => ({ out: [] as Array<{ to: string }> }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async (m: { to: string }) => { mail.out.push(m); return { ok: true, provider: 'mock', dryRun: true } }), defaultFrom: () => 'Test <test@example.test>' }))
vi.mock('../supply/factory-po-document.service.js', () => ({ buildFactoryPoPdf: vi.fn(async () => ({ buffer: Buffer.from('%PDF-test'), filename: 'order.pdf' })) }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
type Json = any
let app: FastifyInstance
const db = () => database.client
const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: Json }> => {
  const r = await app.inject({ method, url: `/api${url}`, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: r.statusCode, body: r.json() }
}

let n = 0
const next = () => `${++n}`.padStart(3, '0')
const order = (data: Record<string, unknown> = {}, items: Array<Record<string, unknown>> = [{ sku: 'TEST-A', quantityOrdered: 10, unitCostCents: 1000 }]) =>
  inside(() => db().purchaseOrder.create({
    data: { poNumber: `PO-TEST-${next()}`, status: 'DRAFT', totalCents: items.reduce((s, i) => s + Number(i.quantityOrdered) * Number(i.unitCostCents ?? 0), 0), currencyCode: 'EUR', ...data, items: { create: items as never } } as never,
    include: { items: true },
  }))
const supplier = (data: Record<string, unknown> = {}) => inside(() => db().supplier.create({ data: { name: `Test supplier ${next()}`, email: 'orders@supplier.test', ...data } as never }))
const product = (sku: string, data: Record<string, unknown> = {}) => inside(() => db().product.create({ data: { sku, name: `Product ${sku}`, basePrice: 50, ...data } as never }))
const fresh = (id: string) => inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { lineOrder: 'asc' } }, inboundShipments: { include: { items: true } } } }))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { code: 'TST', name: 'Test warehouse', isDefault: true } as never })
    await db().brandSettings.create({ data: { companyName: 'Test Racing', contactEmail: 'office@racing.test', poApprovalThresholdCents: 500_000 } as never })
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'USD', rate: 1.25, asOf: new Date('2026-12-01'), source: 'manual' } as never })
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-test' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); withWorkspace(BUSINESS, done) })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)
beforeEach(() => { mail.out.length = 0 })

describe('the approval limit is in euro', () => {
  const submit = async (data: Record<string, unknown>) => {
    const po = await order(data)
    await call('POST', `/fulfillment/purchase-orders/${po.id}/transition`, { transition: 'submit-for-review' })
    return (await fresh(po.id)).status
  }
  it('$6,000 is €4,800: below a limit of €5,000', async () => { expect(await submit({ totalCents: 600_000, currencyCode: 'USD' })).toBe('APPROVED') })
  it('€5,100 is above it', async () => { expect(await submit({ totalCents: 510_000 })).toBe('REVIEW') })
  it('a currency without a stored rate needs a yes, never "below the limit"', async () => { expect(await submit({ totalCents: 100, currencyCode: 'CNY' })).toBe('REVIEW') })
})

describe('an order that is gone cannot go on', () => {
  const token = (t: string, data: Record<string, unknown>) => order({ supplierAckToken: t, supplierAckExpiresAt: new Date(Date.now() + 86_400_000), ...data })
  it('an order in the bin is not sent, and its link says yes to nothing', async () => {
    const po = await token('t-bin', { status: 'APPROVED', deletedAt: new Date() })
    expect((await call('POST', `/fulfillment/purchase-orders/${po.id}/transition`, { transition: 'send' })).status).toBe(409)
    expect((await call('POST', '/po/ack/t-bin/confirm', {})).status).toBe(409)
    expect(await fresh(po.id)).toMatchObject({ status: 'APPROVED', supplierConfirmedAt: null })
  })
  it('a cancelled order is not confirmed by an old link', async () => {
    const po = await token('t-cancelled', { status: 'CANCELLED', cancelledAt: new Date() })
    expect((await call('POST', '/po/ack/t-cancelled/confirm', {})).status).toBe(409)
    expect((await fresh(po.id)).supplierConfirmedAt).toBeNull()
  })
  it('a supplier cannot decline an order when goods of it are here', async () => {
    const po = await token('t-partial', { status: 'PARTIAL' })
    expect((await call('POST', '/po/ack/t-partial/decline', { reason: 'late' })).status).toBe(409)
    expect((await fresh(po.id)).status).toBe('PARTIAL')
  })
  it('after a no the page says so, and does not say "link unavailable"', async () => {
    await token('t-no', { status: 'SUBMITTED' })
    expect((await call('POST', '/po/ack/t-no/decline', { reason: 'Material is sold out' })).status).toBe(200)
    expect(await call('GET', '/po/ack/t-no')).toMatchObject({ status: 200, body: { state: 'declined' } })
  })
  it('after the approver pressed, their page still knows the order', async () => {
    await order({ status: 'REVIEW', approverAckToken: 't-boss', approverAckExpiresAt: new Date(Date.now() + 86_400_000) })
    expect((await call('POST', '/po/approve/t-boss/approve', {})).status).toBe(200)
    expect(await call('GET', '/po/approve/t-boss')).toMatchObject({ status: 200, body: { state: 'approved' } })
    expect((await call('POST', '/po/approve/t-boss/approve', {})).status).toBe(409)
  })
})

describe('what is on the way', () => {
  it('units of a cancelled or deleted order do not count, also when their delivery was left open', async () => {
    const p = await product('TEST-WAY')
    for (const gone of [{ status: 'CANCELLED' }, { status: 'SUBMITTED', deletedAt: new Date() }]) {
      const po = await order(gone, [{ sku: 'TEST-WAY', productId: p.id, quantityOrdered: 40, unitCostCents: 100 }])
      await inside(() => db().inboundShipment.create({ data: { type: 'SUPPLIER', status: 'SUBMITTED', purchaseOrderId: po.id, items: { create: [{ sku: 'TEST-WAY', productId: p.id, quantityExpected: 40, purchaseOrderItemId: po.items[0].id }] } } as never }))
    }
    const { resolveAtp } = await import('../atp.service.js')
    const atp = (await inside(() => resolveAtp({ products: [{ id: p.id, sku: 'TEST-WAY' }] }))).get(p.id)!
    expect(atp).toMatchObject({ totalOpenInbound: 0, totalOnOrder: 0 })
  })
  it('a cancelled order takes its expected delivery with it', async () => {
    const po = await order({ status: 'APPROVED' })
    await inside(() => db().inboundShipment.create({ data: { type: 'SUPPLIER', status: 'SUBMITTED', purchaseOrderId: po.id, items: { create: [{ sku: 'TEST-A', quantityExpected: 10, purchaseOrderItemId: po.items[0].id }] } } as never }))
    await call('POST', `/fulfillment/purchase-orders/${po.id}/transition`, { transition: 'cancel', reason: 'test' })
    expect((await fresh(po.id)).inboundShipments.map((s) => s.status)).toEqual(['CANCELLED'])
  })
})

describe('the money of a supplier', () => {
  it('spend counts orders the supplier got: no draft, no cancelled and no deleted one', async () => {
    const s = await supplier()
    await order({ supplierId: s.id, status: 'RECEIVED', totalCents: 10_000 })
    for (const data of [{ status: 'CANCELLED' }, { status: 'DRAFT' }, { status: 'SUBMITTED', deletedAt: new Date() }]) await order({ supplierId: s.id, totalCents: 90_000, ...data })
    expect((await call('GET', `/fulfillment/suppliers/${s.id}/scorecard`)).body.spend).toMatchObject({ totalCents: 10_000, poCount: 1, eurCents: 10_000 })
    const all = (await call('GET', '/fulfillment/suppliers/scorecards')).body.items.find((i: Json) => i.supplierId === s.id)
    expect(all.spend).toMatchObject({ totalCents: 10_000, poCount: 1 })
  })
  it('a cost typed for a dollar supplier is in dollars', async () => {
    const s = await supplier({ defaultCurrency: 'USD' })
    const p = await product('TEST-USD')
    const made = await call('POST', `/fulfillment/suppliers/${s.id}/products`, { productId: p.id, costEur: 12.5 })
    expect(made.body.supplierProduct).toMatchObject({ costCents: 1250, currencyCode: 'USD' })
  })
  it('another supplier for a draft: their price and their currency, never the old price with a new name', async () => {
    const [p, q] = [await product('TEST-SWAP-1'), await product('TEST-SWAP-2')]
    const [from, to] = [await supplier(), await supplier({ defaultCurrency: 'USD' })]
    await inside(() => db().supplierProduct.create({ data: { supplierId: to.id, productId: p.id, costCents: 700, currencyCode: 'USD', supplierSku: 'THEIRS-1', factoryName: 'Their name' } as never }))
    const po = await order({ supplierId: from.id }, [{ sku: p.sku, productId: p.id, quantityOrdered: 10, unitCostCents: 500, supplierSku: 'OLD' }, { sku: q.sku, productId: q.id, quantityOrdered: 1, unitCostCents: 900 }])
    await call('POST', '/fulfillment/purchase-orders/bulk-reassign-supplier', { ids: [po.id], supplierId: to.id })
    const after = await fresh(po.id)
    expect(after).toMatchObject({ supplierId: to.id, currencyCode: 'USD', totalCents: 7000 })
    expect(after.items.map((i) => [i.unitCostCents, i.supplierSku, i.factoryName])).toEqual([[700, 'THEIRS-1', 'Their name'], [0, null, null]])
  })
  it('the star taken off: Replenishment orders there no more', async () => {
    const s = await supplier()
    const p = await product('TEST-STAR')
    await call('POST', `/fulfillment/suppliers/${s.id}/products`, { productId: p.id, costCents: 100, isPrimary: true })
    await call('PATCH', `/fulfillment/suppliers/${s.id}/products/${p.id}`, { isPrimary: false })
    expect((await inside(() => db().replenishmentRule.findFirst({ where: { productId: p.id } })))?.preferredSupplierId).toBeNull()
  })
  it('past prices in two currencies have no common average', async () => {
    const s = await supplier()
    await order({ supplierId: s.id, status: 'RECEIVED' }, [{ sku: 'TEST-HIST', quantityOrdered: 1, unitCostCents: 1000 }])
    await order({ supplierId: s.id, status: 'RECEIVED', currencyCode: 'USD' }, [{ sku: 'TEST-HIST', quantityOrdered: 1, unitCostCents: 3000 }])
    await order({ supplierId: s.id, status: 'CANCELLED', currencyCode: 'USD' }, [{ sku: 'TEST-HIST', quantityOrdered: 1, unitCostCents: 9000 }])
    expect((await call('GET', `/fulfillment/purchase-orders/cost-history?sku=TEST-HIST&supplierId=${s.id}`)).body).toMatchObject({ currencyCode: 'USD', avgUnitCostCents: 3000, lastUnitCostCents: 3000 })
  })
  it('the real cost of a delivery without a rate is not known, never 1:1', async () => {
    const po = await order({ status: 'RECEIVED', currencyCode: 'CNY' })
    await inside(() => db().inboundShipment.create({ data: { type: 'SUPPLIER', status: 'RECEIVED', purchaseOrderId: po.id, currencyCode: 'CNY', shippingCostCents: 5000, items: { create: [{ sku: 'TEST-A', quantityExpected: 10, quantityReceived: 10, unitCostCents: 1000, purchaseOrderItemId: po.items[0].id }] } } as never }))
    const match = (await call('GET', `/fulfillment/purchase-orders/${po.id}/match`)).body
    expect(match.lines[0].landedUnitCentsEur).toBeNull()
    expect(match.landed).toMatchObject({ totalEurCents: null, rateMissing: ['CNY'] })
  })
})

describe('a price list goes to the supplier it names', () => {
  it('the name in the row wins over the open supplier', async () => {
    const [open, named] = [await supplier(), await supplier({ name: 'Named supplier', defaultCurrency: 'USD' })]
    const p = await product('TEST-LIST')
    await call('POST', '/fulfillment/suppliers/bulk-import', { defaultSupplierId: open.id, rows: [{ sku: p.sku, costEur: '4', moq: '', supplierName: 'named SUPPLIER' }, { sku: p.sku, costEur: '9', supplierName: 'Nobody' }] })
    const rows = await inside(() => db().supplierProduct.findMany({ where: { productId: p.id } }))
    expect(rows.map((r) => [r.supplierId, r.costCents, r.currencyCode])).toEqual([[named.id, 400, 'USD']])
  })
})

describe('goods are booked once', () => {
  it('the same press twice does not book the pieces twice, with the key of the press and without it', async () => {
    const receive = async (po: { id: string; items: Array<{ id: string }> }, extra: Record<string, unknown>) =>
      call('POST', `/fulfillment/purchase-orders/${po.id}/quick-receive`, { items: [{ purchaseOrderItemId: po.items[0].id, quantityReceived: 10 }], reference: 'DDT 12', ...extra })
    for (const extra of [{ idempotencyKey: 'press-1' }, {}]) {
      const po = await order({ status: 'SUBMITTED' })
      expect((await receive(po, extra)).status).toBe(200)
      await receive(po, extra)
      const after = await fresh(po.id)
      expect(after).toMatchObject({ status: 'RECEIVED', items: [{ quantityReceived: 10 }] })
      expect(after.inboundShipments.map((s) => [s.reference, s.items[0].quantityReceived])).toEqual([['DDT 12', 10]])
    }
  })
})

describe('the tax on the order', () => {
  it.each([['IT', 'VAT', 2200], ['PT', 'REVERSE_CHARGE', 0], ['PK', 'IMPORT', 0], [null, 'VAT', 2200]])('a supplier in %s: %s', async (country, rule, ivaCents) => {
    const { taxOf } = await import('./order-place.js')
    expect(taxOf(10_000, country, 2200)).toMatchObject({ rule, ivaCents, totalGrossCents: 10_000 + ivaCents })
  })
})
