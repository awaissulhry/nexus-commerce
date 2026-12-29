/**
 * Buying — what the pages read and press: the Order window, the list, one order with its costs and invoice, the suppliers.
 * And the money: a person without its right gets every answer without the amounts. Real SQL (PGlite) and the real routes;
 * no mail leaves and no file is stored. All names are invented.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { ALL_PERMISSIONS, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { romeDayKey } from '../fulfillment/ship-by-urgency.js'
import { RESTRICTED_FIELDS } from '../../lib/auth/financial-fields.js'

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
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async () => ({ ok: true, provider: 'resend', dryRun: false, messageId: 'm-1' })), defaultFrom: () => 'Test <test@example.test>' }))
vi.mock('../supply/factory-po-document.service.js', () => ({ buildFactoryPoPdf: vi.fn(async () => ({ buffer: Buffer.from('%PDF-test'), filename: 'order.pdf' })) }))
vi.mock('../amazon-real-fees.service.js', async (original) => ({ ...(await original<object>()), getRealCombinedRateByMarketplace: vi.fn(async () => ({ byMarketplace: [], blendedPct: 15, blended: 0.15, map: new Map() })) }))
const store = vi.hoisted(() => ({ files: new Map<string, Buffer>(), problem: null as string | null }))
vi.mock('../messages/file-store.js', async (original) => ({
  ...(await original<object>()), fileStoreProblem: () => store.problem, putFile: vi.fn(async (key: string, bytes: Buffer) => { store.files.set(key, bytes) }),
  getFile: vi.fn(async (key: string) => store.files.get(key) ?? null), removeFiles: vi.fn(async (keys: string[]) => { for (const k of keys) store.files.delete(k) }),
}))

vi.mock('../cloudinary.service.js', async (original) => ({ ...(await original<object>()), isCloudinaryConfigured: () => true, uploadBufferToCloudinary: vi.fn(async () => ({ url: 'https://files.example.test/paper.pdf' })) }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
type Json = any
let app: FastifyInstance
let permissions = new Set<string>(ALL_PERMISSIONS)
const NO_MONEY = new Set<string>([...ALL_PERMISSIONS].filter((p) => !p.startsWith('financials.')))
const db = () => database.client
const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json; headers: Json }> => {
  const r = await app.inject({ method, url: `/api/fulfillment${url}`, headers, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: r.statusCode, headers: r.headers, body: r.headers['content-type']?.toString().includes('json') ? r.json() : r.rawPayload }
}
const good = async (...args: Parameters<typeof call>): Promise<Json> => { const r = await call(...args); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body }

const ids: Record<string, string> = {}
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000)
beforeAll(async () => {
  vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '1'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000'); vi.stubEnv('NEXUS_PUBLIC_WEB_URL', 'https://shop.test')
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.stubEnv('NEXUS_DEFAULT_IVA_RATE_BP', '2200')
  database = await formulaDatabase()
  await inside(async () => {
    ids.main = (await db().warehouse.create({ data: { code: 'TST', name: 'Main', city: 'Testville', country: 'IT', isDefault: true } as never })).id
    await db().brandSettings.create({ data: { companyName: 'Test Racing', contactEmail: 'office@racing.test', poApprovalThresholdCents: 500_000, poApprovalApproverEmail: 'boss@racing.test' } as never })
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'USD', rate: 1.25, asOf: new Date('2026-12-20') } })
    ids.usd = (await db().supplier.create({ data: { name: 'Test factory dollar', contactName: 'Marta', email: 'orders@dollar.test', country: 'PK', defaultCurrency: 'USD', productionTimeDays: 20, shippingTimeDays: 10, minOrderCents: 100_000 } as never })).id
    ids.eur = (await db().supplier.create({ data: { name: 'Test factory euro', email: 'orders@euro.test', country: 'PT' } as never })).id
    const parent = (await db().product.create({ data: { sku: 'TJ', name: 'Test jacket', isParent: true, basePrice: 0 } as never })).id
    for (const [at, size] of ['L', 'S', 'M'].entries()) {
      ids[size] = (await db().product.create({ data: { sku: `TJ-BK-${size}`, name: `Test jacket ${size}`, parentId: parent, basePrice: 122, costPrice: 30, weightValue: 1, weightUnit: 'kg', variantAttributes: { Color: 'Black', Size: size } } as never })).id
      if (size !== 'L') await db().supplierProduct.create({ data: { supplierId: ids.usd, productId: ids[size], costCents: 4000, currencyCode: 'USD', moq: 10, isPrimary: true } as never })
      await db().dailySalesAggregate.create({ data: { sku: `TJ-BK-${size}`, day: new Date(day(-3 - at).toISOString().slice(0, 10)), channel: 'TEST', marketplace: 'IT', unitsSold: 5 + at, grossRevenue: 100 } as never })
    }
    ids.glove = (await db().product.create({ data: { sku: 'TG', name: 'Test glove', basePrice: 50, costPrice: 10 } as never })).id
    ids.rec = (await db().replenishmentRecommendation.create({ data: { productId: ids.M, sku: 'TJ-BK-M', status: 'ACTIVE', needsReorder: true, urgency: 'HIGH', reorderQuantity: 40, reorderPoint: 10, velocity: 1, velocitySource: 'TRAILING_VELOCITY', leadTimeDays: 30, leadTimeSource: 'SUPPLIER_DEFAULT', safetyDays: 7, totalAvailable: 0, inboundWithinLeadTime: 0, effectiveStock: 0, isManufactured: false } as never })).id
  })
  app = Fastify()
  await app.register(multipart)
  app.addHook('preHandler', (request, _reply, done) => {
    (request as Json).authUser = { id: 'u-test' }; (request as Json).__rbacResolved = { isOwner: false, permissions }
    withWorkspace(BUSINESS, done)
  })
  // The one filter of all answers, as index.ts adds it.
  app.addHook('preSerialization', (await import('../../lib/auth/field-filter.js')).financialFilterHook)
  await app.register((await import('../../routes/buying.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close(); vi.unstubAllEnvs() }, 60_000)
afterEach(() => { permissions = new Set(ALL_PERMISSIONS); store.problem = null })

describe('the Order window', () => {
  it('opens on the suggestion: one row with all sizes in their order, prices in the supplier\'s currency, day and place filled in', async () => {
    const plan = await good('POST', '/purchase-orders/plan', { productIds: [ids.M, ids.glove] })
    expect(plan.blocks).toHaveLength(1)
    const [block] = plan.blocks
    // The star of the supplier list counts, also when no rule was ever saved.
    expect(block).toMatchObject({ currency: 'USD', warehouseId: ids.main, date: romeDayKey(day(30)), emailTo: 'orders@dollar.test', supplier: { name: 'Test factory dollar', minOrderCents: 100_000, days: 30 }, suggestions: [ids.rec] })
    expect(block.rows).toHaveLength(1)
    expect(block.rows[0]).toMatchObject({ name: 'Test jacket', colour: 'Black', unitCostCents: 4000 })
    expect(block.rows[0].cells.map((c: Json) => [c.label, c.quantity, c.suggested, c.sold])).toEqual([['S', 0, false, 6], ['M', 40, true, 7], ['L', 0, false, 5]])
    expect(plan.withoutSupplier).toMatchObject([{ sku: 'TG' }])
    expect(plan.limit).toMatchObject({ euroCents: 500_000, askedPerson: 'boss@racing.test', mayApprove: true })
    expect(plan.rates).toEqual([{ currency: 'USD', perEuro: 1.25 }])
  })
  it('one press sends it and answers the suggestion; the same press again makes nothing', async () => {
    const input = { action: 'send', source: 'SUGGESTIONS', blocks: [{ key: 'a', supplierId: ids.usd, warehouseId: ids.main, lines: [{ productId: ids.S, quantity: 10 }, { productId: ids.M, quantity: 30 }, { productId: ids.L, quantity: 0 }] }] }
    const [first] = (await good('POST', '/purchase-orders/place', input, { 'idempotency-key': 'press-1' })).results
    expect(first).toMatchObject({ key: 'a', outcome: 'SENT', pieces: 40, totalCents: 160_000, currency: 'USD', mail: { state: 'SENT' } })
    ids.sent = first.orderId
    const [again] = (await good('POST', '/purchase-orders/place', input, { 'idempotency-key': 'press-1' })).results
    expect(again).toMatchObject({ orderId: ids.sent, outcome: 'SENT' })
    expect(await inside(() => db().purchaseOrder.count())).toBe(1)
    expect(await inside(() => db().replenishmentRecommendation.findUniqueOrThrow({ where: { id: ids.rec } }))).toMatchObject({ status: 'ACTED', resultingPoId: ids.sent })
    // Another press, the same pieces, a moment later: a question, not a second order.
    const [same] = (await good('POST', '/purchase-orders/place', input, { 'idempotency-key': 'press-2' })).results
    expect(same).toMatchObject({ outcome: 'REFUSED', code: 'SAME_ORDER' })
    expect(await inside(() => db().purchaseOrder.count())).toBe(1)
  })
  it('a draft is opened again, changed and kept: a price that was not sent is not 0', async () => {
    const [draft] = (await good('POST', '/purchase-orders/place', { action: 'draft', blocks: [{ key: 'b', supplierId: ids.usd, lines: [{ productId: ids.S, quantity: 3 }] }] }, { 'idempotency-key': 'press-3' })).results
    expect(draft).toMatchObject({ outcome: 'DRAFT', totalCents: 12_000, mail: null })
    ids.draft = draft.orderId
    const plan = await good('POST', '/purchase-orders/plan', { orderIds: [ids.draft] })
    expect(plan.blocks[0]).toMatchObject({ key: ids.draft, order: { id: ids.draft, version: draft.version } })
    const [changed] = (await good('POST', '/purchase-orders/place', { action: 'draft', blocks: [{ key: ids.draft, orderId: ids.draft, version: draft.version, supplierId: ids.usd, lines: [{ productId: ids.S, quantity: 5 }, { productId: ids.M, quantity: 5 }] }] })).results
    expect(changed).toMatchObject({ orderId: ids.draft, pieces: 10, totalCents: 40_000 })
    const [late] = (await good('POST', '/purchase-orders/place', { action: 'draft', blocks: [{ key: ids.draft, orderId: ids.draft, version: draft.version, supplierId: ids.usd, lines: [{ productId: ids.S, quantity: 9 }] }] })).results
    expect(late).toMatchObject({ outcome: 'REFUSED', code: 'VERSION' })
    // "Order again" is a new order for today, never the old one opened.
    expect((await good('POST', '/purchase-orders/plan', { orderIds: [ids.sent], again: true })).blocks[0]).toMatchObject({ key: ids.usd, order: null, date: romeDayKey(day(30)), rows: [{ cells: [{ quantity: 10 }, { quantity: 30 }, { quantity: 0 }] }] })
  })
  it('one supplier that cannot go does not stop the other', async () => {
    const { results } = await good('POST', '/purchase-orders/place', { action: 'draft', blocks: [{ key: 'x', supplierId: 'not-there', lines: [{ productId: ids.S, quantity: 1 }] }, { key: 'y', supplierId: ids.eur, lines: [{ productId: ids.glove, quantity: 7, unitCostCents: 1000 }] }] }, { 'idempotency-key': 'press-4' })
    expect(results.map((r: Json) => [r.key, r.outcome])).toEqual([['x', 'REFUSED'], ['y', 'DRAFT']])
    ids.euroDraft = results[1].orderId
  })
})

describe('the list and one order', () => {
  it('counts, finds by product, and adds up each currency apart', async () => {
    const board = await good('GET', '/purchase-orders/board')
    expect(board.total).toBe(3)
    expect(board.numbers.open).toEqual([{ currency: 'EUR', orders: 1, cents: 7000, euroCents: 7000 }, { currency: 'USD', orders: 2, cents: 200_000, euroCents: 160_000 }])
    expect((await good('GET', '/purchase-orders/board?q=glove')).rows.map((r: Json) => r.id)).toEqual([ids.euroDraft])
    expect((await good('GET', '/purchase-orders/board?sort=value')).rows.map((r: Json) => r.id)).toEqual([ids.sent, ids.draft, ids.euroDraft])
  })
  it('the window has the lines with the sizes that are not in it, the mail, and what is on the way without its own pieces', async () => {
    const w = await good('GET', `/purchase-orders/${ids.sent}/window`)
    expect(w.rows[0].cells.map((c: Json) => [c.label, c.quantity, c.way])).toEqual([['S', 10, 0], ['M', 30, 0], ['L', 0, 0]])
    expect(w.messages).toMatchObject([{ from: 'us', kind: 'ORDER', state: 'SENT', amountCents: 160_000, currency: 'USD', to: 'orders@dollar.test' }])
    expect(w.link.href).toContain('https://shop.test/po/ack/')
    expect(w.arrivals ?? w.costs.arrivals).toMatchObject([{ expected: 40, received: 0 }])
    expect(w.history.map((h: Json) => h.key)).toEqual(expect.arrayContaining(['made', 'approved', 'sent']))
    expect((await call('GET', '/purchase-orders/nothing/window')).status).toBe(404)
  })
})

describe('costs and invoice', () => {
  it('the real cost of a piece: the price in euro and its part of the costs on top, by value, pieces or weight', async () => {
    const { pieceCosts } = await import('./order-costs.js')
    const lines = [{ productId: 'a', sku: 'A', pieces: 10, unitCostCents: 3000, grams: 500 }, { productId: 'b', sku: 'B', pieces: 10, unitCostCents: 1000, grams: 1500 }]
    const extras = { shipping: 20_000, customs: 0, duties: 0, insurance: 0 }
    const totals = (split: 'value' | 'pieces' | 'weight') => pieceCosts(lines, extras, 2, split).map((l) => l.total)
    expect(totals('value')).toEqual([1500 + 1500, 500 + 500])
    expect(totals('pieces')).toEqual([1500 + 1000, 500 + 1000])
    expect(totals('weight')).toEqual([1500 + 500, 500 + 1500])
  })
  it('typed in euro, kept on the delivery in its own currency, and shown before anything uses it', async () => {
    const { costs } = await good('PUT', `/purchase-orders/${ids.sent}/costs`, { shipping: 40_000, customs: 8000, perEuro: 1.6, split: 'pieces' })
    // 40.00 $ ÷ 1.60 = 25.00 €; 400.00 € ÷ 40 = 10.00 €; 80.00 € ÷ 40 = 2.00 €.
    expect(costs).toMatchObject({ split: 'pieces', counted: 'ordered', rate: { perEuro: 1.6, source: 'delivery' }, piece: { goods: 2500, shipping: 1000, customs: 200, total: 3700 }, usedAt: null })
    // One sale: 122.00 € without VAT is 100.00 €, minus 15 % fees of the price (18.30 €).
    expect(costs.changes).toMatchObject([{ name: 'Test jacket', nowCents: 3000, newCents: 3700, differenceCents: 700, profitNowCents: 8170 - 3000, profitNewCents: 8170 - 3700 }])
    expect(await inside(() => db().inboundShipment.findFirstOrThrow({ where: { purchaseOrderId: ids.sent } }))).toMatchObject({ shippingCostCents: 64_000, customsCostCents: 12_800 })
    expect(Number((await inside(() => db().product.findUniqueOrThrow({ where: { id: ids.M } }))).costPrice)).toBe(30)
  })
  it('"Use the new cost" gives it to Profit, Pricing and Replenishment, with what it was before', async () => {
    const shipment = await inside(() => db().inboundShipment.findFirstOrThrow({ where: { purchaseOrderId: ids.sent } }))
    // Booked at the product's old cost, 30.00 €: there was no rate at the door.
    await inside(() => db().stockCostLayer.create({ data: { productId: ids.M, unitCost: 30, unitsReceived: 30, unitsRemaining: 30, receivedAt: new Date(), inboundShipmentId: shipment.id } as never }))
    await inside(() => db().replenishmentRecommendation.create({ data: { productId: ids.S, sku: 'TJ-BK-S', status: 'ACTIVE', needsReorder: false, urgency: 'LOW', reorderQuantity: 0, reorderPoint: 1, velocity: 1, velocitySource: 'TRAILING_VELOCITY', leadTimeDays: 30, leadTimeSource: 'SUPPLIER_DEFAULT', safetyDays: 7, totalAvailable: 9, inboundWithinLeadTime: 0, effectiveStock: 9, preferredSupplierId: ids.usd } as never }))
    const { used } = await good('PUT', `/purchase-orders/${ids.sent}/costs`, { use: true })
    expect(used).toMatchObject({ products: 2, changed: 2 })
    await inside(async () => {
      expect(Number((await db().product.findUniqueOrThrow({ where: { id: ids.M } })).costPrice)).toBe(37)
      // Their price stays theirs: the next order must not pay the transport twice.
      expect(await db().supplierProduct.findFirstOrThrow({ where: { productId: ids.M } })).toMatchObject({ costCents: 4000, currencyCode: 'USD', lastLandedCostCents: 3700 })
      expect((await db().replenishmentRecommendation.findFirstOrThrow({ where: { productId: ids.S, status: 'ACTIVE' } })).landedCostPerUnitCents).toBe(3700)
      const layer = await db().stockCostLayer.findFirstOrThrow({ where: { productId: ids.M } })
      expect(layer).toMatchObject({ freightCents: 1000, brokerCents: 200 }); expect(Number(layer.unitCost)).toBe(25)
      expect(await db().auditLog.findFirstOrThrow({ where: { entityType: 'Product', entityId: ids.M, action: 'cost' } })).toMatchObject({ userId: 'u-test', before: { costCents: 3000 }, after: { costCents: 3700 } })
    })
    // Pressed again: nothing changes any more.
    expect((await good('PUT', `/purchase-orders/${ids.sent}/costs`, { use: true })).used).toMatchObject({ changed: 0 })
  })
  it('without a weight, a delivery or a sensible number it says so and writes nothing', async () => {
    expect((await call('PUT', `/purchase-orders/${ids.draft}/costs`, { shipping: 100 })).body).toMatchObject({ code: 'NO_DELIVERY' })
    expect((await call('PUT', `/purchase-orders/${ids.sent}/costs`, { shipping: 1.5 })).status).toBe(400)
    await inside(() => db().product.update({ where: { id: ids.S }, data: { weightValue: null } }))
    expect((await good('PUT', `/purchase-orders/${ids.sent}/costs`, { split: 'weight' })).costs).toMatchObject({ piece: null, noWeight: ['TJ-BK-S'] })
    expect((await call('PUT', `/purchase-orders/${ids.sent}/costs`, { use: true })).body).toMatchObject({ code: 'NO_WEIGHT' })
    await good('PUT', `/purchase-orders/${ids.sent}/costs`, { split: 'value' })
  })
  it('the invoice: saved, right, and another amount needs another look', async () => {
    const form = async () => (await good('GET', `/purchase-orders/${ids.sent}/window`)).invoiceForm
    await good('PUT', `/purchase-orders/${ids.sent}/invoice`, { number: 'INV-1', cents: 170_000, date: '2026-12-20', dueAt: '2027-01-20' })
    expect(await form()).toMatchObject({ number: 'INV-1', cents: 170_000, state: 'differs', differenceCents: 10_000, date: '2026-12-20', dueAt: '2027-01-20' })
    await good('PUT', `/purchase-orders/${ids.sent}/invoice`, { right: true })
    expect((await form()).state).toBe('checked')
    await good('PUT', `/purchase-orders/${ids.sent}/invoice`, { cents: 160_000 })
    expect(await form()).toMatchObject({ state: 'matches', checkedAt: null })
  })
  it('the file of the invoice: a new one takes the place of the old one; a program is refused; no store, a clear reason', async () => {
    const upload = (name: string, bytes: Buffer) => {
      const body = Buffer.concat([Buffer.from(`--x\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/pdf\r\n\r\n`), bytes, Buffer.from('\r\n--x--\r\n')])
      return call('POST', `/purchase-orders/${ids.sent}/invoice/file`, body, { 'content-type': 'multipart/form-data; boundary=x' })
    }
    const first = await upload('one.pdf', Buffer.from('%PDF-1.4 one'))
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    const second = await upload('two.pdf', Buffer.from('%PDF-1.4 two'))
    expect(store.files.size).toBe(1)
    expect((await good('GET', `/purchase-orders/${ids.sent}/window`)).invoiceForm.file).toMatchObject({ name: 'two.pdf', href: `/api/fulfillment/purchase-orders/files/${second.body.id}` })
    const open = await call('GET', `/purchase-orders/files/${second.body.id}`)
    expect(open.headers['content-type']).toBe('application/pdf'); expect(open.body.toString()).toBe('%PDF-1.4 two')
    expect((await upload('bad.pdf', Buffer.from('MZ program'))).status).toBe(415)
    store.problem = 'File storage is not set up on this server.'
    expect((await upload('three.pdf', Buffer.from('%PDF-1.4'))).body).toMatchObject({ code: 'STORAGE_OFF', error: 'File storage is not set up on this server.' })
    store.problem = null
    await good('DELETE', `/purchase-orders/${ids.sent}/invoice/file`)
    expect(store.files.size).toBe(0)
  })
  it('🔴 the invoice says what we pay: without that right it does not open, and no answer gives its address; the other files of the order do', async () => {
    const file = (kind: string, more: object = {}) => inside(() => db().purchaseOrderAttachment.create({ data: { purchaseOrderId: ids.sent, kind, url: `https://files.example.test/${kind}.pdf`, filename: `${kind}.pdf`, ...more } as never }))
    store.files.set('test/invoice.pdf', Buffer.from('%PDF-1.4 mine')); store.files.set('test/drawing.pdf', Buffer.from('%PDF-1.4 drawing'))
    // The invoice of the order; one from before with an address of its own; and a drawing.
    const [mine, old, drawing] = [await file('OTHER', { url: 'store:test/invoice.pdf', filename: 'mine.pdf' }), await file('INVOICE'), await file('ART', { url: 'store:test/drawing.pdf' })]
    await inside(() => db().purchaseOrder.update({ where: { id: ids.sent }, data: { invoiceFileId: mine.id } }))
    const look = async () => {
      const [w, detail] = [await good('GET', `/purchase-orders/${ids.sent}/window`), await good('GET', `/purchase-orders/${ids.sent}`)]
      return { mine: w.invoiceForm.file, files: Object.fromEntries(w.files.map((f: Json) => [f.name, f.href])), urls: Object.fromEntries(detail.attachments.map((a: Json) => [a.filename, a.url])) }
    }
    try {
      const at = (id: string) => `/api/fulfillment/purchase-orders/files/${id}`
      expect(await look()).toMatchObject({ mine: { name: 'mine.pdf', href: at(mine.id) }, files: { 'INVOICE.pdf': old.url, 'ART.pdf': at(drawing.id) }, urls: { 'mine.pdf': 'store:test/invoice.pdf', 'INVOICE.pdf': old.url } })
      permissions = NO_MONEY
      const refused = await call('GET', `/purchase-orders/files/${mine.id}`)
      expect(refused).toMatchObject({ status: 403, body: { code: 'NO_RIGHT', error: 'This is the invoice of the supplier. You may not see what we pay.' } })
      expect((await call('GET', `/purchase-orders/files/${drawing.id}`)).body.toString()).toBe('%PDF-1.4 drawing')
      const without = await look()
      expect(without).toMatchObject({ mine: { name: 'mine.pdf', href: null }, files: { 'INVOICE.pdf': null, 'ART.pdf': at(drawing.id) }, urls: { 'mine.pdf': null, 'INVOICE.pdf': null, 'ART.pdf': 'store:test/drawing.pdf' } })
    } finally {
      permissions = new Set<string>(ALL_PERMISSIONS)
      await inside(async () => { await db().purchaseOrder.update({ where: { id: ids.sent }, data: { invoiceFileId: null } }); await db().purchaseOrderAttachment.deleteMany({ where: { id: { in: [mine.id, old.id, drawing.id] } } }) })
      store.files.clear()
    }
  })
  it('🔴 a proforma, a quote, a contract and a mail say what we pay too, and nobody opens a file by calling it something else', async () => {
    const file = (kind: string, name = kind) => inside(() => db().purchaseOrderAttachment.create({ data: { purchaseOrderId: ids.sent, kind, url: `store:test/${name}.pdf`, filename: `${name}.pdf` } as never }))
    const kinds = ['INVOICE', 'PROFORMA', 'QUOTE', 'CONTRACT', 'EMAIL', 'OTHER', 'ART']
    const files: Record<string, { id: string }> = {}
    for (const kind of kinds) { files[kind] = await file(kind); store.files.set(`test/${kind}.pdf`, Buffer.from(`%PDF-1.4 ${kind}`)) }
    // The invoice of the order under another kind, as the old page could leave it.
    files.MINE = await file('OTHER', 'MINE'); store.files.set('test/MINE.pdf', Buffer.from('%PDF-1.4 MINE'))
    await inside(() => db().purchaseOrder.update({ where: { id: ids.sent }, data: { invoiceFileId: files.MINE.id } }))
    const open = async (kind: string) => (await call('GET', `/purchase-orders/files/${files[kind].id}`)).status
    const change = (kind: string, body: object) => call('PATCH', `/purchase-orders/${ids.sent}/attachments/${files[kind].id}`, body)
    const kindNow = async (kind: string) => (await inside(() => db().purchaseOrderAttachment.findUniqueOrThrow({ where: { id: files[kind].id } }))).kind
    try {
      permissions = NO_MONEY
      expect(await Promise.all(['INVOICE', 'PROFORMA', 'QUOTE', 'CONTRACT', 'EMAIL', 'MINE'].map(open))).toEqual([403, 403, 403, 403, 403, 403])
      expect(await Promise.all(['OTHER', 'ART'].map(open))).toEqual([200, 200])
      expect((await call('GET', `/purchase-orders/files/${files.QUOTE.id}`)).body).toEqual({ code: 'NO_RIGHT', error: 'This file can show what we pay. You may not see that.' })
      const [w, detail] = [await good('GET', `/purchase-orders/${ids.sent}/window`), await good('GET', `/purchase-orders/${ids.sent}`)]
      const held = (list: Json[], address: string) => list.filter((f) => f[address] === null).map((f) => f.kind).sort()
      expect(held(w.files, 'href')).toEqual(['CONTRACT', 'EMAIL', 'INVOICE', 'PROFORMA', 'QUOTE'])
      expect(held(detail.attachments, 'url')).toEqual(['CONTRACT', 'EMAIL', 'INVOICE', 'OTHER', 'PROFORMA', 'QUOTE'])

      for (const kind of ['INVOICE', 'PROFORMA', 'QUOTE', 'CONTRACT', 'EMAIL', 'MINE']) {
        const before = await kindNow(kind)
        expect(await change(kind, { kind: 'ART' })).toMatchObject({ status: 403, body: { code: 'NO_RIGHT', error: 'This file can show what we pay. You may not see that, so you cannot change its kind.' } })
        expect([kind, await kindNow(kind), await open(kind)]).toEqual([kind, before, 403])
      }
      // Its name says no price, and the kind of any other file stays free; also to a kind that holds prices.
      expect(await change('QUOTE', { filename: 'quote 2.pdf' })).toMatchObject({ status: 200, body: { ok: true } })
      expect([(await change('ART', { kind: 'LABEL' })).status, (await change('OTHER', { kind: 'QUOTE' })).status, await open('OTHER')]).toEqual([200, 200, 403])
      // The own fresh file, also a quote, can be taken away.
      expect((await call('DELETE', `/purchase-orders/${ids.sent}/attachments/${files.OTHER.id}`)).status).toBe(200)

      permissions = new Set<string>(ALL_PERMISSIONS)
      expect(await Promise.all(['INVOICE', 'PROFORMA', 'QUOTE', 'CONTRACT', 'EMAIL', 'MINE'].map(open))).toEqual([200, 200, 200, 200, 200, 200])
      expect([(await change('QUOTE', { kind: 'ART' })).status, await kindNow('QUOTE')]).toEqual([200, 'ART'])
      expect(await call('PATCH', `/purchase-orders/${ids.sent}/attachments/none`, { kind: 'ART' })).toMatchObject({ status: 404 })
    } finally {
      permissions = new Set<string>(ALL_PERMISSIONS)
      await inside(async () => { await db().purchaseOrder.update({ where: { id: ids.sent }, data: { invoiceFileId: null } }); await db().purchaseOrderAttachment.deleteMany({ where: { id: { in: Object.values(files).map((f) => f.id) } } }) })
      store.files.clear()
    }
  })
  it('a PDF or a text without a kind: a quote, a mail from who may see what we pay, and an open paper from who may not (they have read it already)', async () => {
    const add = async (query = '', name = 'packing list.pdf', mime = 'application/pdf') => {
      const body = Buffer.from(`--x\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n%PDF-1.4\r\n--x--\r\n`)
      const { status, body: row } = await call('POST', `/purchase-orders/${ids.sent}/attachments${query}`, body, { 'content-type': 'multipart/form-data; boundary=x' })
      expect(status).toBe(200)
      return row as { id: string; kind: string }
    }
    const added: string[] = []
    try {
      const text = ['', 'list.txt', 'text/plain'] as const
      const mine = await add(), mail = await add(...text); added.push(mine.id, mail.id)
      expect([mine.kind, mail.kind]).toEqual(['QUOTE', 'EMAIL'])
      permissions = NO_MONEY
      const theirs = await add(), note = await add(...text), said = await add('?kind=QUOTE'); added.push(theirs.id, note.id, said.id)
      expect([theirs.kind, note.kind, said.kind]).toEqual(['OTHER', 'OTHER', 'QUOTE'])
      const files = (await good('GET', `/purchase-orders/${ids.sent}/window`)).files as Json[]
      expect([mine, mail, theirs, note, said].map(({ id }) => files.find((f) => f.id === id).href !== null)).toEqual([false, false, true, true, false])
    } finally {
      permissions = new Set<string>(ALL_PERMISSIONS)
      await inside(() => db().purchaseOrderAttachment.deleteMany({ where: { id: { in: added } } }))
    }
  })
})

describe('suppliers', () => {
  it('the list: spend without drafts, open orders, and "not known" while too few orders came', async () => {
    const board = await good('GET', '/suppliers/board')
    expect(board.rows.map((r: Json) => r.name)).toEqual(['Test factory dollar', 'Test factory euro'])
    expect(board.rows[0]).toMatchObject({ currency: 'USD', days: 30, onTimePercent: null, lateByDays: null, spend: { euroCents: 128_000, byCurrency: [{ currency: 'USD', cents: 160_000 }] }, openOrders: { count: 1 }, state: 'new', productCount: 1, products: [{ name: 'Test jacket' }] })
    expect(board.rows[1].spend).toMatchObject({ byCurrency: [], euroCents: 0 })
    expect(board.total).toBe(2)
  })
  it('on time and late by, from three orders', async () => {
    const { punctual } = await import('./supplier-board.js')
    const came = (late: number) => ({ due: new Date('2026-06-10'), came: new Date(Date.UTC(2026, 5, 10 + late)) })
    expect(punctual([came(0), came(9)])).toEqual({ finished: 2, onTimePercent: null, lateByDays: null })
    expect(punctual([came(-3), came(0), came(9)])).toEqual({ finished: 3, onTimePercent: 67, lateByDays: 3 })
  })
  it('a new price in one step, in their currency, and Undo puts the old ones back', async () => {
    const [row] = (await good('GET', `/suppliers/${ids.usd}/products-and-costs`)).rows
    expect(row).toMatchObject({ name: 'Test jacket', costCents: 4000, costIn: 'USD', realCostCents: 3700, onTopCents: 500, main: true, minimum: 10, lastOrders: [{ costCents: 4000 }], sale: { priceCents: 12_200, profitCents: 8170 - 3700 } })
    const saved = await good('PUT', `/suppliers/${ids.usd}/products-and-costs`, { rows: [{ productIds: row.productIds, costCents: 4500, moq: 20 }] })
    expect(saved).toMatchObject({ ok: true, saved: 2 })
    const costs = () => inside(async () => (await db().supplierProduct.findMany({ where: { supplierId: ids.usd } })).map((o) => [o.costCents, o.moq]))
    expect(await costs()).toEqual([[4500, 20], [4500, 20]])
    await good('PUT', `/suppliers/${ids.usd}/products-and-costs`, { rows: saved.undo })
    expect(await costs()).toEqual([[4000, 10], [4000, 10]])
    expect((await call('PUT', `/suppliers/${ids.usd}/products-and-costs`, { rows: [{ productIds: row.productIds, costCents: -1 }, ] })).status).toBe(400)
  })
  describe('🔴 Undo gives back what stood there, not a part of it', () => {
    /** A product of its own: nothing of it is left for the other tests. */
    const alone = async (sku: string, work: (product: string) => Promise<void>) => {
      const { id } = await inside(() => db().product.create({ data: { sku, name: sku, basePrice: 122 } as never }))
      try { await work(id) } finally { await inside(async () => { await db().supplierProduct.deleteMany({ where: { productId: id } }); await db().replenishmentRule.deleteMany({ where: { productId: id } }); await db().product.delete({ where: { id } }) }) }
    }
    const save = (supplier: string, rows: unknown) => good('PUT', `/suppliers/${supplier}/products-and-costs`, { rows })
    const main = (productId: string) => inside(async () => [(await db().supplierProduct.findMany({ where: { productId, isPrimary: true } })).map((o) => o.supplierId), (await db().replenishmentRule.findFirst({ where: { productId } }))?.preferredSupplierId ?? null])
    const offers = (productId: string, star: string | null) => inside(async () => {
      for (const supplierId of [ids.eur, ids.usd]) await db().supplierProduct.create({ data: { supplierId, productId, costCents: 1000, isPrimary: supplierId === star } as never })
      if (star) await db().replenishmentRule.create({ data: { productId, preferredSupplierId: star } as never })
    })
    it('"is bought here from now on": the factory of before has the star and gets the orders again; the Undo of the Undo too', () => alone('TJ-STAR', async (product) => {
      await offers(product, ids.eur)
      const pressed = await save(ids.usd, [{ productIds: [product], isPrimary: true }])
      expect(await main(product)).toEqual([[ids.usd], ids.usd])
      const undone = await save(ids.usd, pressed.undo)
      expect(await main(product)).toEqual([[ids.eur], ids.eur])
      await save(ids.usd, undone.undo)
      expect(await main(product)).toEqual([[ids.usd], ids.usd])
    }))
    it('nobody had the star before: nobody has it after; a factory that somebody chose meanwhile stays', () => alone('TJ-NOBODY', async (product) => {
      await offers(product, null)
      const first = await save(ids.usd, [{ productIds: [product], isPrimary: true }])
      await save(ids.usd, first.undo)
      expect(await main(product)).toEqual([[], null])
      const second = await save(ids.usd, [{ productIds: [product], isPrimary: true }])
      await save(ids.eur, [{ productIds: [product], isPrimary: true }])
      await save(ids.usd, second.undo)
      expect(await main(product)).toEqual([[ids.eur], ids.eur])
    }))
    it('an old cost in euro at a factory that sells in dollars comes back in euro', () => alone('TJ-MONEY', async (product) => {
      await inside(() => db().supplierProduct.create({ data: { supplierId: ids.usd, productId: product, costCents: 2000, currencyCode: 'EUR' } }))
      const cost = () => inside(async () => { const o = await db().supplierProduct.findFirstOrThrow({ where: { productId: product } }); return [o.costCents, o.currencyCode] })
      const saved = await save(ids.usd, [{ productIds: [product], costCents: 2500 }])
      expect(await cost()).toEqual([2500, 'USD'])
      await save(ids.usd, saved.undo)
      expect(await cost()).toEqual([2000, 'EUR'])
    }))
  })
})

describe('repeat orders', () => {
  it('🔴 every month on the 31st: the last day of a shorter month, then the 31st again; a clock that was off makes one order', async () => {
    const { runRepeatClock, nextTurn } = await import('./repeat-orders.js')
    const day = (d: Date) => d.toISOString().slice(0, 10)
    const first = new Date('2027-01-31T08:00:00Z')
    const turns = (cadence: string, n: number) => { const seen: string[] = []; let at = first; for (let i = 0; i < n; i++) { at = nextTurn(at, cadence, 1, 31); seen.push(day(at)) } return seen }
    expect(turns('MONTHLY', 4)).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31'])
    expect(turns('QUARTERLY', 2)).toEqual(['2027-04-30', '2027-07-31'])
    const { list, turn } = await inside(async () => {
      const list = await db().poTemplate.create({ data: { name: 'Month end', supplierId: ids.eur, items: { create: [{ productId: ids.glove, sku: 'TG', quantityOrdered: 3, unitCostCents: 100 }] } } as never })
      return { list, turn: await db().poSchedule.create({ data: { templateId: list.id, cadence: 'MONTHLY', startsAt: first, nextRunAt: first } }) }
    })
    const next = () => inside(async () => day((await db().poSchedule.findUniqueOrThrow({ where: { id: turn.id } })).nextRunAt))
    await inside(() => runRepeatClock(new Date('2027-02-02T08:00:00Z')))
    expect(await next()).toBe('2027-02-28')
    await inside(() => runRepeatClock(new Date('2027-06-10T08:00:00Z')))
    expect(await next()).toBe('2027-06-30')
    // A day that a person picked since counts as it is.
    await inside(() => db().poSchedule.update({ where: { id: turn.id }, data: { nextRunAt: new Date('2027-07-20T08:00:00Z') } }))
    await inside(() => runRepeatClock(new Date('2027-07-20T09:00:00Z')))
    expect(await next()).toBe('2027-08-20')
    const made = await inside(() => db().purchaseOrder.findMany({ where: { source: 'SCHEDULE' }, select: { id: true } }))
    expect(made).toHaveLength(3)
    await inside(async () => { await db().poSchedule.delete({ where: { id: turn.id } }); await db().purchaseOrder.deleteMany({ where: { id: { in: made.map((m) => m.id) } } }); await db().poTemplate.delete({ where: { id: list.id } }) })
  })
})

describe('money', () => {
  it('every answer without the money right: no amount in a field or in a sentence, and the rest unchanged', async () => {
    const { BUYING_MONEY } = await import('./buying-money.js')
    const hidden = (key: string) => key in BUYING_MONEY || key in RESTRICTED_FIELDS
    // What a buyer pays is on every page; the rate of a currency tells no price.
    const OPEN = new Set(['priceCents'])
    const problems: string[] = []
    const reads: Array<[string, () => ReturnType<typeof call>]> = [
      ['board', () => call('GET', '/purchase-orders/board?sort=new')], ['window', () => call('GET', `/purchase-orders/${ids.sent}/window`)], ['draft window', () => call('GET', `/purchase-orders/${ids.draft}/window`)],
      ['costs', () => call('GET', `/purchase-orders/${ids.sent}/costs`)], ['price check', () => call('GET', '/purchase-orders/price-check')], ['plan', () => call('POST', '/purchase-orders/plan', { orderIds: [ids.sent, ids.draft] })],
      ['suppliers', () => call('GET', '/suppliers/board?sort=name')], ['products', () => call('GET', `/suppliers/${ids.usd}/products-and-costs`)],
      ['send, refused', () => call('POST', '/purchase-orders/send', { ids: ['not-there'] })],
      ['send again', () => call('POST', `/purchase-orders/${ids.sent}/send-again`, {})],
      ['waits for a yes', async () => {
        const po = await inside(() => db().purchaseOrder.create({ data: { poNumber: `PO-BIG-${permissions.size}`, supplierId: ids.eur, status: 'DRAFT', totalCents: 987_654, currencyCode: 'EUR', warehouseId: ids.main, items: { create: [{ sku: 'TG', productId: ids.glove, quantityOrdered: 6, unitCostCents: 164_609 }] } } as never }))
        const answer = await call('POST', '/purchase-orders/send', { ids: [po.id] })
        await inside(() => db().purchaseOrder.delete({ where: { id: po.id } }))
        return answer
      }],
    ]
    // The amounts of ALL answers: a mail names a total that stands as a number only in another answer.
    const amounts = new Set<number>()
    const texts: Array<[string, string]> = []
    for (const [name, read] of reads) {
      permissions = new Set(ALL_PERMISSIONS); const full = (await read()).body
      permissions = NO_MONEY; const partial = (await read()).body
      const walk = (value: unknown, visit: (key: string, v: unknown) => void) => { if (Array.isArray(value)) value.forEach((v) => walk(v, visit)); else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { visit(k, v); walk(v, visit) } }
      walk(full, (key, v) => {
        if (/cents$/i.test(key) && !OPEN.has(key) && !hidden(key)) problems.push(`${name}: ${key} is an amount and is not on the list`)
        if (hidden(key)) for (const n of [v].flat()) { if (typeof n === 'number' && Math.abs(n) >= 1000) amounts.add(Math.abs(n)); else walk(n, (_k, x) => { if (typeof x === 'number' && x >= 1000 && Number.isInteger(x)) amounts.add(x) }) }
      })
      walk(partial, (key) => { if (hidden(key)) problems.push(`${name}: ${key} was given`) })
      texts.push([name, JSON.stringify(partial)])
      const stripped = JSON.parse(JSON.stringify(full, (key, value) => (key && hidden(key) ? undefined : value)))
      const same = (value: Json): Json => JSON.parse(JSON.stringify(value, (key, v) => (['readAt', 'at', 'id', 'orderId', 'number', 'version', 'title', 'messageId', 'link', 'until'].includes(key) ? undefined : v)))
      if (!['window', 'draft window'].includes(name)) expect(same(partial), name).toEqual(same(stripped))
    }
    // What a buyer pays may stand there, and it is no amount of ours.
    amounts.delete(12_200)
    expect(amounts.size).toBeGreaterThan(10)
    for (const n of amounts) for (const w of [String(n), (n / 100).toFixed(2), (n / 100).toLocaleString('en', { minimumFractionDigits: 2 }), (n / 100).toLocaleString('de', { minimumFractionDigits: 2 })]) {
      // Standing alone: an id may hold the same digits.
      const alone = new RegExp(`(?<![\\w.,-])${w.replace(/[.]/g, '\\.')}(?![\\w-])`)
      for (const [name, text] of texts) if (alone.test(text)) problems.push(`${name}: the amount ${w} stands in the answer`)
    }
    expect([...new Set(problems)]).toEqual([])
  })
  it('the order of the rows and a filter tell nothing either, and lines sent back without a price keep theirs', async () => {
    permissions = NO_MONEY
    expect((await good('GET', '/purchase-orders/board?minCents=100000')).total).toBe(3)
    const byValue = (await good('GET', '/purchase-orders/board?sort=value')).rows.map((r: Json) => r.id)
    expect(byValue).toEqual((await good('GET', '/purchase-orders/board')).rows.map((r: Json) => r.id))
    const w = await good('GET', `/purchase-orders/${ids.sent}/window`)
    const items = w.rows[0].cells.filter((c: Json) => c.quantity).map((c: Json) => ({ sku: c.sku, productId: c.productId, quantityOrdered: c.quantity + 1 }))
    await good('POST', `/purchase-orders/${ids.sent}/change`, { version: w.version, items, reason: 'One more of each' })
    const po = await inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id: ids.sent }, include: { items: true } }))
    expect(po.totalCents).toBe(42 * 4000)
    expect(po.items.map((i) => i.unitCostCents)).toEqual([4000, 4000])
    permissions = new Set([...NO_MONEY, FIELDS.financialsSuppliersView])
    const some = await good('GET', `/purchase-orders/${ids.sent}/window`)
    expect(some.totalCents).toBe(168_000); expect(some.costs).not.toHaveProperty('piece')
    expect(some.changes[0]).toMatchObject({ fromCents: 160_000, toCents: 168_000, reason: 'One more of each', lines: [{ sku: 'TJ-BK-S', piecesFrom: 10, piecesTo: 11 }, { sku: 'TJ-BK-M', piecesFrom: 30, piecesTo: 31 }] })
  })
})

describe('the pieces that came', () => {
  it('🔴 cost the real cost from then on: what a sale takes out, the average and the value of the stock', async () => {
    const [order] = (await good('POST', '/purchase-orders/place', { action: 'send', blocks: [{ key: 'g', supplierId: ids.eur, lines: [{ productId: ids.glove, quantity: 10, unitCostCents: 1000 }] }] }, { 'idempotency-key': 'press-goods' })).results
    expect(order.outcome).toBe('SENT')
    const { receiveItems } = await import('../inbound.service.js')
    const { applyStockMovement } = await import('../stock-movement.service.js')
    const { computeYearEndValuation } = await import('../year-end-snapshot.service.js')
    const glove = () => inside(() => db().product.findUniqueOrThrow({ where: { id: ids.glove } }))
    const sell = (orderId: string) => inside(() => applyStockMovement({ productId: ids.glove, warehouseId: ids.main, change: -2, reason: 'ORDER_PLACED', referenceType: 'Order', referenceId: orderId, actor: 'test' } as never))
    const sold = (orderId: string) => inside(async () => (await db().stockMovement.findFirstOrThrow({ where: { referenceId: orderId } })).cogsCents)
    await inside(async () => {
      await db().stockLocation.upsert({ where: { workspace_code: { workspaceId: LEGACY_WORKSPACE_ID, code: 'TST' } } as never, create: { code: 'TST', name: 'Main', type: 'WAREHOUSE', warehouseId: ids.main } as never, update: {} }).catch(() => undefined)
      const shipment = await db().inboundShipment.findFirstOrThrow({ where: { purchaseOrderId: order.orderId }, include: { items: true } })
      await receiveItems({ shipmentId: shipment.id, items: [{ itemId: shipment.items[0].id, quantityReceived: 10 }], actor: 'test' } as never)
    })
    await sell('sold-before')
    expect(await sold('sold-before')).toBe(2000)
    const { costs } = await good('PUT', `/purchase-orders/${order.orderId}/costs`, { shipping: 5000 })
    expect(costs).toMatchObject({ counted: 'received', piece: { goods: 1000, shipping: 500, total: 1500 }, piecesAtOldCost: 8 })
    expect((await good('PUT', `/purchase-orders/${order.orderId}/costs`, { use: true })).costs.piecesAtOldCost).toBe(0)
    expect(await glove()).toMatchObject({ weightedAvgCostCents: 1500 })
    await sell('sold-after')
    // What was sold before keeps its cost: an old month never moves.
    expect([await sold('sold-before'), await sold('sold-after')]).toEqual([2000, 3000])
    // The year-end counts the price; transport and customs stand apart until the accountant says whether they belong inside.
    expect(await inside(() => computeYearEndValuation({ year: 2026, asOf: new Date() }))).toMatchObject({ total: { valueEurCents: 6 * 1000 + 30 * 2500 }, onTopEurCents: 6 * 500 + 30 * 1200 })
  })
})
