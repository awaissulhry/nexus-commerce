/**
 * Buying — what goods that came in cost: the new price of a changed order, the rate of the day, "not sure" until the rate or the
 * price comes, and the costs on top over all pieces and all deliveries. Each test is a fault that was found by hand on
 * 24 December 2026. Real SQL (PGlite), the real routes and the real receive. All names are invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { ALL_PERMISSIONS } from '@nexus/shared/permissions'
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
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async () => ({ ok: true, provider: 'resend', dryRun: false, messageId: 'm-1' })), defaultFrom: () => 'Test <test@example.test>' }))
vi.mock('../supply/factory-po-document.service.js', () => ({ buildFactoryPoPdf: vi.fn(async () => ({ buffer: Buffer.from('%PDF-test'), filename: 'order.pdf' })) }))

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
type Json = any
let app: FastifyInstance
const db = () => database.client
const ORDERS = '/api/fulfillment/purchase-orders'
const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: Json }> => {
  const r = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: r.statusCode, body: r.json() }
}
const good = async (...args: Parameters<typeof call>): Promise<Json> => { const r = await call(...args); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body }
let warehouseId = ''
let n = 0
/** A sent order of one product with its own supplier, and the delivery Inbound expects of it. */
const sent = async (currencyCode: string, unitCostCents: number, quantity: number, more: Record<string, unknown> = {}) => {
  n++
  const made = await inside(async () => {
    const product = await db().product.create({ data: { sku: `GC-${n}`, name: `Test goods ${n}`, basePrice: 100, costPrice: 5 } as never })
    const supplier = await db().supplier.create({ data: { name: `Test factory ${n}`, email: `orders${n}@factory.test`, country: 'PK', defaultCurrency: currencyCode } as never })
    const po = await db().purchaseOrder.create({ data: { poNumber: `PO-GC-${n}`, supplierId: supplier.id, status: 'DRAFT', totalCents: quantity * unitCostCents, currencyCode, warehouseId, items: { create: [{ sku: product.sku, productId: product.id, quantityOrdered: quantity, unitCostCents, ...more }] } } as never })
    return { product: product.id, sku: product.sku, order: po.id }
  })
  expect((await good('POST', `${ORDERS}/send`, { ids: [made.order] })).results[0].outcome).toBe('SENT')
  const shipment = await inside(() => db().inboundShipment.findFirstOrThrow({ where: { purchaseOrderId: made.order }, include: { items: true } }))
  return { ...made, shipment: shipment.id, item: shipment.items[0].id }
}
type Made = Awaited<ReturnType<typeof sent>>
const receive = async (made: Made, quantityReceived: number, itemId = made.item, shipmentId = made.shipment) => { const { receiveItems } = await import('../inbound.service.js'); return inside(() => receiveItems({ shipmentId, items: [{ itemId, quantityReceived }], actor: 'test' } as never)) }
const layers = (made: Made) => inside(async () => (await db().stockCostLayer.findMany({ where: { productId: made.product }, orderBy: { createdAt: 'asc' } })).map((l) => ({ cents: Math.round(Number(l.unitCost) * 100), units: l.unitsReceived, unsure: l.costUnsure })))
const delivery = (made: Made) => inside(() => db().inboundShipment.findUniqueOrThrow({ where: { id: made.shipment } }))
const wac = (made: Made) => inside(async () => (await db().product.findUniqueOrThrow({ where: { id: made.product } })).weightedAvgCostCents)
const sell = async (made: Made, units: number, ref: string) => { const { applyStockMovement } = await import('../stock-movement.service.js'); return inside(() => applyStockMovement({ productId: made.product, warehouseId, change: -units, reason: 'ORDER_PLACED', referenceType: 'Order', referenceId: ref, actor: 'test' } as never)) }
const sold = (ref: string) => inside(async () => (await db().stockMovement.findFirstOrThrow({ where: { referenceId: ref } })).cogsCents)
const costs = (made: Made) => good('GET', `${ORDERS}/${made.order}/costs`)
const TODAY = new Date(new Date().toISOString().slice(0, 10))

beforeAll(async () => {
  vi.stubEnv('NEXUS_ENABLE_SUPPLIER_ORDER_MAIL', '1'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000'); vi.stubEnv('NEXUS_PUBLIC_WEB_URL', 'https://shop.test')
  database = await formulaDatabase()
  await inside(async () => {
    warehouseId = (await db().warehouse.create({ data: { code: 'TST', name: 'Main', city: 'Testville', country: 'IT', isDefault: true } as never })).id
    await db().stockLocation.create({ data: { code: 'TST', name: 'Main', type: 'WAREHOUSE', warehouseId } as never }).catch(() => undefined)
    await db().brandSettings.create({ data: { companyName: 'Test Racing', contactEmail: 'office@racing.test' } as never })
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'USD', rate: 1.25, asOf: new Date(TODAY.getTime() - 3 * 86_400_000) } })
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as Json).authUser = { id: 'u-test' }; (request as Json).__rbacResolved = { isOwner: false, permissions: new Set(ALL_PERMISSIONS) }; withWorkspace(BUSINESS, done) })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/buying.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close(); vi.unstubAllEnvs() }, 60_000)

describe('🔴 the price of goods that come in', () => {
  it('a price that was changed on the sent order is the price of its open delivery; one typed in Inbound stays', async () => {
    const made = await sent('EUR', 1000, 10)
    await receive(made, 4)
    const { version } = await inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id: made.order } }))
    await good('POST', `${ORDERS}/${made.order}/change`, { version, items: [{ sku: made.sku, productId: made.product, quantityOrdered: 10, unitCostCents: 1300 }] })
    await receive(made, 10)
    expect(await layers(made)).toEqual([{ cents: 1000, units: 4, unsure: null }, { cents: 1300, units: 6, unsure: null }])
    // The pieces that were here before the change wait for "Use the new cost".
    expect(await costs(made)).toMatchObject({ piece: { goods: 1300 }, piecesAtOldCost: 4 })

    const typed = await sent('EUR', 1000, 10)
    await inside(() => db().inboundShipmentItem.update({ where: { id: typed.item }, data: { unitCostCents: 1100 } }))
    const v = (await inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id: typed.order } }))).version
    await good('POST', `${ORDERS}/${typed.order}/change`, { version: v, items: [{ sku: typed.sku, productId: typed.product, quantityOrdered: 10, unitCostCents: 1300 }] })
    await receive(typed, 10)
    expect(await layers(typed)).toMatchObject([{ cents: 1100, units: 10 }])
  })
  it('dollars: the stored rate of the day, written on the delivery with its day; the next pieces take the same', async () => {
    const made = await sent('USD', 2000, 10)
    expect(await receive(made, 4)).toBeTruthy()
    expect(await layers(made)).toEqual([{ cents: 1600, units: 4, unsure: null }])
    const s = await delivery(made)
    expect(Number(s.exchangeRate)).toBe(0.8)
    expect(s.exchangeRateOf?.toISOString()).toBe(new Date(TODAY.getTime() - 3 * 86_400_000).toISOString())
    expect((await costs(made)).rate).toMatchObject({ perEuro: 1.25, source: 'delivery', at: s.exchangeRateOf!.toISOString() })
    // Tomorrow's rate is another one: one delivery has one rate.
    await inside(() => db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'USD', rate: 2, asOf: TODAY } }))
    await receive(made, 10)
    expect((await layers(made)).map((l) => l.cents)).toEqual([1600, 1600])
    await inside(() => db().fxRate.deleteMany({ where: { asOf: TODAY } }))
  })
  it('no rate at all: the goods come in, "not sure" stands on them, and the typed rate sets them right; what was sold keeps its cost', async () => {
    const made = await sent('JPY', 100_000, 10)
    await receive(made, 6)
    expect(await layers(made)).toEqual([{ cents: 500, units: 6, unsure: 'NO_RATE' }])
    expect(await costs(made)).toMatchObject({ piece: null, piecesNotSure: 6, notSure: ['NO_RATE'], rate: { missing: ['JPY'] } })
    expect((await good('GET', `${ORDERS}/board?q=PO-GC-${n}`)).rows[0]).toMatchObject({ costNotSure: 6 })
    await sell(made, 2, `sold-jpy-${n}`)
    await good('PUT', `${ORDERS}/${made.order}/costs`, { perEuro: 160 })
    expect(await layers(made)).toEqual([{ cents: 625, units: 6, unsure: null }])
    expect(await wac(made)).toBe(625)
    expect(await sold(`sold-jpy-${n}`)).toBe(1000)
    // Never silently: the delivery's history says from what to what.
    const [row] = await inside(() => db().auditLog.findMany({ where: { entityType: 'InboundShipment', entityId: made.shipment, action: 'cost-set' } }))
    expect(row).toMatchObject({ before: { sku: made.sku, unitCostCents: 500 }, after: { unitCostCents: 625, units: 6, unitsLeft: 4 } })
    expect((await good('GET', `${ORDERS}/board?q=PO-GC-${n}`)).rows[0]).toMatchObject({ costNotSure: 0 })
  })
  it('a rate that is stored later sets them right too', async () => {
    const made = await sent('CHF', 1000, 5)
    await receive(made, 5)
    expect(await layers(made)).toMatchObject([{ unsure: 'NO_RATE' }])
    await inside(() => db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'CHF', rate: 0.8, asOf: TODAY } }))
    const { settleLayerCosts } = await import('../supply/goods-cost.js')
    expect(await inside(() => settleLayerCosts())).toMatchObject({ layers: 1, pieces: 5 })
    expect(await layers(made)).toEqual([{ cents: 1250, units: 5, unsure: null }])
    expect(await inside(() => settleLayerCosts())).toMatchObject({ layers: 0 })
  })
  it('a price of 0 on an order from before the rule: not sure, never 0.00; "Free of charge" is 0.00 on purpose', async () => {
    const before = async () => {
      const old = await sent('EUR', 1000, 5)
      await inside(async () => { await db().purchaseOrderItem.updateMany({ where: { purchaseOrderId: old.order }, data: { unitCostCents: 0 } }); await db().inboundShipmentItem.update({ where: { id: old.item }, data: { unitCostCents: 0 } }) })
      return old
    }
    // A part is here, then the order gets its price.
    const part = await before()
    await receive(part, 3)
    expect(await layers(part)).toEqual([{ cents: 500, units: 3, unsure: 'NO_PRICE' }])
    expect(await costs(part)).toMatchObject({ piece: null, noPrice: [part.sku], piecesNotSure: 3, notSure: ['NO_PRICE'] })
    const { version } = await inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id: part.order } }))
    await good('POST', `${ORDERS}/${part.order}/change`, { version, items: [{ sku: part.sku, productId: part.product, quantityOrdered: 5, unitCostCents: 900 }] })
    expect(await layers(part)).toEqual([{ cents: 900, units: 3, unsure: null }])
    // All is here: the cost is typed on the line in Inbound.
    const all = await before()
    await receive(all, 5)
    const { setInboundCosts } = await import('../supply/inbound-shipment.service.js')
    await inside(() => setInboundCosts(all.shipment, { items: [{ id: all.item, unitCostCents: 800 }] }))
    expect(await layers(all)).toEqual([{ cents: 800, units: 5, unsure: null }])

    const gift = await sent('EUR', 0, 5, { freeOfCharge: true })
    await receive(gift, 5)
    expect(await layers(gift)).toEqual([{ cents: 0, units: 5, unsure: null }])
    // Its transport is a real cost; the product keeps what it costs: the next ones are paid.
    await good('PUT', `${ORDERS}/${gift.order}/costs`, { shipping: 1000, use: true })
    expect(Number((await inside(() => db().product.findUniqueOrThrow({ where: { id: gift.product } }))).costPrice)).toBe(5)
    expect(await wac(gift)).toBe(200)
  })
})

describe('🔴 goods that came in without a rate or a price before a layer could say so', () => {
  /** As the old receive left them: no mark on the layer; `silent`: not even the note on the stock movement. */
  const early = async (currency: string, pieces: number, came?: string, silent = false) => {
    const made = await sent(currency, 100_000, pieces)
    await receive(made, pieces)
    await inside(async () => {
      expect(await db().stockCostLayer.updateMany({ where: { productId: made.product, costUnsure: 'NO_RATE' }, data: { costUnsure: null, ...(came ? { receivedAt: new Date(came) } : {}) } })).toMatchObject({ count: 1 })
      if (silent) await db().stockMovement.updateMany({ where: { productId: made.product }, data: { notes: null } })
    })
    return made
  }
  const nightJob = async () => { const { settleLayerCosts } = await import('../supply/goods-cost.js'); return inside(() => settleLayerCosts()) }
  const inList = async (made: Made) => (await good('GET', `${ORDERS}/board?view=all&cost=not_sure`)).rows.find((r: Json) => r.id === made.order)?.costNotSure ?? 0

  it('they stand in the list, and neither the night nor a rate typed for something else changes them; the press does, with a line in the history', async () => {
    const made = await early('KRW', 6)
    expect(await inList(made)).toBe(6)
    expect(await costs(made)).toMatchObject({ piecesNotSure: 0, earlier: [{ why: 'NO_RATE', pieces: 6, left: 6, nowCents: 500, newCents: null }] })
    // In the trash it counts nowhere: "Show 1 order" led to an empty list.
    const numbers = async () => (await good('GET', `${ORDERS}/board?view=all`)).numbers.costNotSure
    const { orders, pieces } = await numbers()
    await inside(() => db().purchaseOrder.update({ where: { id: made.order }, data: { deletedAt: new Date() } }))
    expect(await numbers()).toMatchObject({ orders: orders - 1, pieces: pieces - 6 })
    await inside(() => db().purchaseOrder.update({ where: { id: made.order }, data: { deletedAt: null } }))
    const refused = await call('PUT', `${ORDERS}/${made.order}/costs`, { earlier: 'NO_RATE' })
    expect([refused.status, refused.body.code]).toEqual([409, 'NO_RATE'])
    // The rate comes, by hand in Inbound: until 25 December nothing corrected the goods that were here already.
    const { setInboundCosts } = await import('../supply/inbound-shipment.service.js')
    await inside(() => setInboundCosts(made.shipment, { exchangeRate: 0.00625 }))
    await nightJob()
    expect(await layers(made)).toEqual([{ cents: 500, units: 6, unsure: null }])
    expect(await inList(made)).toBe(6)
    expect((await costs(made)).earlier).toMatchObject([{ nowCents: 500, newCents: 625 }])
    await sell(made, 2, 'sold-krw')
    expect((await good('PUT', `${ORDERS}/${made.order}/costs`, { earlier: 'NO_RATE' })).costs.earlier).toEqual([])
    expect(await layers(made)).toEqual([{ cents: 625, units: 6, unsure: null }])
    expect([await wac(made), await sold('sold-krw'), await inList(made)]).toEqual([625, 1000, 0])
    const [row] = await inside(() => db().auditLog.findMany({ where: { entityType: 'InboundShipment', entityId: made.shipment, action: 'cost-set' } }))
    expect(row).toMatchObject({ userId: 'u-test', before: { unitCostCents: 500 }, after: { unitCostCents: 625, units: 6, unitsLeft: 4 }, metadata: { source: 'earlier-goods', why: 'EARLIER_NO_RATE' } })
  })
  it('without any note too: no rate to this day, or the first rate was written after they came. They take the rate of the day they came', async () => {
    const made = await early('SEK', 4, '2026-06-10T10:00:00Z', true)
    expect(await inList(made)).toBe(4)
    await inside(() => db().fxRate.createMany({ data: [{ fromCurrency: 'EUR', toCurrency: 'SEK', rate: 100, asOf: new Date('2026-06-09') }, { fromCurrency: 'EUR', toCurrency: 'SEK', rate: 200, asOf: TODAY }] }))
    expect((await costs(made)).earlier).toMatchObject([{ newCents: 1000 }])
    await good('PUT', `${ORDERS}/${made.order}/costs`, { earlier: 'NO_RATE' })
    expect(await layers(made)).toMatchObject([{ cents: 1000 }])
    expect((await delivery(made)).exchangeRateOf?.toISOString().slice(0, 10)).toBe('2026-06-09')

    const later = await early('NOK', 3, undefined, true)
    const { setInboundCosts } = await import('../supply/inbound-shipment.service.js')
    await inside(() => setInboundCosts(later.shipment, { exchangeRate: 0.008 }))
    expect((await costs(later)).earlier).toMatchObject([{ nowCents: 500, newCents: 800 }])
  })
  it('"Use the new cost" takes them out of the list too; a right cost never stands in it', async () => {
    const made = await early('DKK', 5)
    await good('PUT', `${ORDERS}/${made.order}/costs`, { perEuro: 100, use: true })
    expect(await layers(made)).toMatchObject([{ cents: 1000 }])
    expect(await inList(made)).toBe(0)
    const dollars = await sent('USD', 2000, 2)
    await receive(dollars, 2)
    const gift = await sent('PLN', 0, 2, { freeOfCharge: true })
    await receive(gift, 2)
    expect([await inList(dollars), await inList(gift), (await costs(dollars)).earlier, (await costs(gift)).earlier]).toEqual([0, 0, [], []])
  })
  it('a price of 0 that nobody marked "Free of charge": in the same list as "no price"; a person types the price, or says that they were free', async () => {
    /** The old receive booked them at 0.00. */
    const unpriced = async (pieces: number) => {
      const made = await sent('EUR', 1000, pieces)
      await receive(made, pieces)
      await inside(async () => {
        await db().purchaseOrderItem.updateMany({ where: { purchaseOrderId: made.order }, data: { unitCostCents: 0 } })
        await db().inboundShipmentItem.update({ where: { id: made.item }, data: { unitCostCents: 0 } })
        await db().stockCostLayer.updateMany({ where: { productId: made.product }, data: { unitCost: 0 } })
      })
      return made
    }
    const made = await unpriced(5)
    expect(await inList(made)).toBe(5)
    expect((await costs(made)).earlier).toMatchObject([{ why: 'NO_PRICE', skus: [made.sku], pieces: 5, nowCents: 0, newCents: null }])
    const refused = await call('PUT', `${ORDERS}/${made.order}/costs`, { earlier: 'NO_PRICE' })
    expect([refused.status, refused.body.code]).toEqual([409, 'NO_PRICE'])
    const { setInboundCosts } = await import('../supply/inbound-shipment.service.js')
    await inside(() => setInboundCosts(made.shipment, { items: [{ id: made.item, unitCostCents: 900 }] }))
    await nightJob()
    expect(await layers(made)).toEqual([{ cents: 0, units: 5, unsure: null }])
    expect((await costs(made)).earlier).toMatchObject([{ why: 'NO_PRICE', nowCents: 0, newCents: 900 }])
    expect((await good('PUT', `${ORDERS}/${made.order}/costs`, { earlier: 'NO_PRICE' })).costs.earlier).toEqual([])
    expect([await layers(made), await wac(made), await inList(made)]).toEqual([[{ cents: 900, units: 5, unsure: null }], 900, 0])

    const gift = await unpriced(3)
    expect((await good('PUT', `${ORDERS}/${gift.order}/costs`, { earlier: 'FREE' })).costs).toMatchObject({ earlier: [], noPrice: [] })
    expect(await layers(gift)).toEqual([{ cents: 0, units: 3, unsure: null }])
    expect(await inList(gift)).toBe(0)
    expect((await call('PUT', `${ORDERS}/${gift.order}/costs`, { earlier: 'YES' })).status).toBe(400)
  })
  it('sold out, and newer goods came since: nothing reads that cost any more, so nobody is asked', async () => {
    const made = await early('CZK', 2)
    await sell(made, 2, 'sold-czk')
    // The newest layer of a product still holds its price floor.
    expect(await inList(made)).toBe(2)
    const { applyStockMovement } = await import('../stock-movement.service.js')
    await inside(() => applyStockMovement({ productId: made.product, warehouseId, change: 1, reason: 'INBOUND_RECEIVED', actor: 'test' } as never))
    expect(await inList(made)).toBe(0)
  })
})

describe('🔴 the costs on top', () => {
  it('are divided by all pieces of the order, also while a part is still on its way', async () => {
    const made = await sent('EUR', 1000, 40)
    await receive(made, 10)
    const { costs: seen } = await good('PUT', `${ORDERS}/${made.order}/costs`, { shipping: 20_000, use: true })
    expect(seen).toMatchObject({ counted: 'ordered', pieces: 40, piecesHere: 10, piece: { goods: 1000, shipping: 500, total: 1500 } })
    expect(Number((await inside(() => db().product.findUniqueOrThrow({ where: { id: made.product } }))).costPrice)).toBe(15)
    expect(await wac(made)).toBe(1500)
    // The rest comes: its pieces wait for "Use the new cost" as the first ones did.
    await receive(made, 40)
    expect(await costs(made)).toMatchObject({ counted: 'received', piece: { total: 1500 }, piecesAtOldCost: 30 })
  })
  it('the typed sum is the sum of all deliveries: what another one carries does not count twice', async () => {
    const made = await sent('EUR', 1000, 40)
    await inside(async () => {
      await db().inboundShipment.update({ where: { id: made.shipment }, data: { shippingCostCents: 10_000, status: 'IN_TRANSIT' } })
      await db().inboundShipment.create({ data: { type: 'SUPPLIER', status: 'IN_TRANSIT', warehouseId, reference: `second-${n}`, currencyCode: 'EUR', purchaseOrderId: made.order, createdAt: new Date(Date.now() + 1000) } as never })
    })
    const { costs: seen } = await good('PUT', `${ORDERS}/${made.order}/costs`, { shipping: 16_000 })
    expect(seen.extrasEuroCents.shipping).toBe(16_000)
    expect((await inside(() => db().inboundShipment.findMany({ where: { purchaseOrderId: made.order }, orderBy: { createdAt: 'asc' } }))).map((s) => s.shippingCostCents)).toEqual([10_000, 6000])
    const low = await call('PUT', `${ORDERS}/${made.order}/costs`, { shipping: 9000 })
    expect(low).toMatchObject({ status: 409, body: { code: 'OTHER_DELIVERIES', cost: 'shipping' } })
  })
})

describe('🔴 what is missing of an order', () => {
  it('is counted line by line: too many of one size do not fill the gap of another, and what was closed short is not missing', async () => {
    const id = await inside(async () => {
      const items = [{ sku: 'GC-M', quantityOrdered: 10, quantityReceived: 20 }, { sku: 'GC-L', quantityOrdered: 10, quantityReceived: 0 }, { sku: 'GC-XL', quantityOrdered: 5, quantityReceived: 2, quantityCancelled: 3 }].map((i) => ({ ...i, unitCostCents: 100 }))
      const po = await db().purchaseOrder.create({ data: { poNumber: 'PO-GC-SHORT', status: 'PARTIAL', totalCents: 2500, currencyCode: 'EUR', warehouseId, items: { create: items } } as never, include: { items: true } }) as Json
      await db().inboundShipment.create({ data: { type: 'SUPPLIER', status: 'RECEIVED', purchaseOrderId: po.id, warehouseId, items: { create: po.items.map((i: Json) => ({ sku: i.sku, purchaseOrderItemId: i.id, quantityExpected: i.quantityOrdered, quantityReceived: i.quantityReceived, unitCostCents: 100 })) } } as never })
      return po.id as string
    })
    expect((await good('GET', `${ORDERS}/${id}/match`)).totals).toMatchObject({ orderedQty: 25, receivedQty: 22, shortfallUnits: 10, withinTolerance: false })
  })
})

describe('🔴 dollars or euro: nothing is guessed', () => {
  const dollarSupplier = async (prices: number[]) => inside(async () => {
    n++
    const supplier = await db().supplier.create({ data: { name: `Test dollar factory ${n}`, defaultCurrency: 'USD', country: 'PK' } as never })
    const products: string[] = []
    for (const [i, costCents] of prices.entries()) {
      const p = await db().product.create({ data: { sku: `OP-${n}-${i}`, name: `Test old ${n}`, basePrice: 100, costPrice: 5 } as never })
      await db().supplierProduct.create({ data: { supplierId: supplier.id, productId: p.id, costCents, currencyCode: 'EUR', isPrimary: true } as never })
      products.push(p.id)
    }
    return { supplier: supplier.id, products }
  })
  const stored = (supplier: string) => inside(async () => (await db().supplierProduct.findMany({ where: { supplierId: supplier }, orderBy: { costCents: 'asc' } })).map((o) => [o.costCents, o.currencyCode]))
  const url = (id: string) => `/api/fulfillment/suppliers/${id}/old-prices`

  it('old euro prices of a dollar supplier are shown with both answers; one press sets all, Undo gives them back', async () => {
    const { supplier, products } = await dollarSupplier([4000, 5000])
    const seen = await good('GET', url(supplier))
    expect(seen).toMatchObject({ currency: 'USD', count: 2, rate: { perEuro: 1.25 }, rows: [{ costCents: 4000, theirsCents: 4000, euroCents: 5000 }, { theirsCents: 5000, euroCents: 6250 }] })
    // No order takes one by itself: the price is not known, and the page says why.
    const [block] = (await good('POST', `${ORDERS}/plan`, { forSupplier: { supplierId: supplier, productIds: products } })).blocks
    expect(block).toMatchObject({ currency: 'USD', oldPrices: 2 })
    expect(block.rows.flatMap((r: Json) => r.cells).map((c: Json) => c.unitCostCents)).toEqual([null, null])

    expect((await call('POST', url(supplier), { is: 'theirs', count: 3 })).body.code).toBe('CHANGED')
    const said = await good('POST', url(supplier), { is: 'theirs', count: 2 })
    expect(await stored(supplier)).toEqual([[4000, 'USD'], [5000, 'USD']])
    expect((await good('GET', url(supplier))).count).toBe(0)
    await good('PUT', `/api/fulfillment/suppliers/${supplier}/products-and-costs`, { rows: said.undo })
    expect(await stored(supplier)).toEqual([[4000, 'EUR'], [5000, 'EUR']])
    // Really euro: turned with the rate, and the answer names its day.
    expect(await good('POST', url(supplier), { is: 'euro', count: 2 })).toMatchObject({ saved: 2, currency: 'USD', rate: { perEuro: 1.25 } })
    expect(await stored(supplier)).toEqual([[5000, 'USD'], [6250, 'USD']])
  })
  it('a new price from a list or another door stands in the supplier\'s money, also on a row that said euro; an empty cell is not euro', async () => {
    const { supplier, products } = await dollarSupplier([4000, 5000])
    const sku = async (id: string) => (await inside(() => db().product.findUniqueOrThrow({ where: { id } }))).sku
    await good('POST', '/api/fulfillment/suppliers/bulk-import', { defaultSupplierId: supplier, rows: [{ sku: await sku(products[0]), costCents: '4100', currencyCode: '' }] })
    await good('PATCH', `/api/fulfillment/suppliers/${supplier}/products/${products[1]}`, { costCents: 5100 })
    expect(await stored(supplier)).toEqual([[4100, 'USD'], [5100, 'USD']])
  })
  it('a launched idea: the quote in euro stands in the supplier\'s money, with its currency', async () => {
    const { supplier } = await dollarSupplier([])
    const project = await inside(() => db().developmentProject.create({ data: { code: `DEV-${n}`, name: 'Test idea', candidates: { create: [{ supplierId: supplier, quotedCostCents: 4000, isSelected: true }] } } as never }))
    await good('POST', `/api/fulfillment/development/projects/${project.id}/launch`, { basePrice: 99 })
    expect(await stored(supplier)).toEqual([[5000, 'USD']])
  })
  it('a sample typed at 0 is free of charge on purpose; half a piece is refused', async () => {
    const { supplier } = await dollarSupplier([])
    const project = await inside(() => db().developmentProject.create({ data: { code: `DEV-S-${n}`, name: 'Test idea', candidates: { create: [{ supplierId: supplier, isSelected: true }] } } as never }))
    const made = await good('POST', `/api/fulfillment/development/projects/${project.id}/sample-po`, { unitCostEur: 0 })
    expect(made.needsPrice).toBe(false)
    expect(await inside(() => db().purchaseOrderItem.findFirstOrThrow({ where: { purchaseOrderId: made.id } }))).toMatchObject({ unitCostCents: 0, freeOfCharge: true })
    expect((await call('POST', `/api/fulfillment/development/projects/${project.id}/sample-po`, { quantity: 1.5 })).status).toBe(400)
  })
})

describe('🔴 a file with orders', () => {
  const preview = async (csv: string) => (await good('POST', `${ORDERS}/import-preview`, { csv })).groups as Json[]
  it('whole pieces, one kind of day, the supplier\'s own currency, and never euro by itself', async () => {
    const supplier = await inside(() => db().supplier.create({ data: { name: 'Test import factory', defaultCurrency: 'USD', country: 'PK' } as never }))
    // Two months from today: a day that is over is no wish, and is left out.
    const wish = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10)
    const [a, b, c] = await preview(['groupKey,supplierName,sku,quantityOrdered,unitCostCents,expectedDeliveryDate', `1,Test import factory,F-1,"12,5",100,${wish}`, `1,Test import factory,F-2,1.200,100,${wish}`, `1,Test import factory,F-3,30,100,${wish}`, '2,Test import factory,F-4,5,0,03/04/2027', '3,,F-5,5,700,2027-02-31'].join('\n'))
    expect(a).toMatchObject({ supplierId: supplier.id, currencyCode: 'USD', expectedDeliveryDate: wish })
    expect(a.lines.map((l: Json) => [l.sku, !!l.error])).toEqual([['F-1', true], ['F-2', true], ['F-3', false]])
    expect(b).toMatchObject({ currencyCode: 'USD', expectedDeliveryDate: null, groupErrors: [expect.stringContaining('03/04/2027')] })
    expect(c).toMatchObject({ currencyCode: null, expectedDeliveryDate: null, blocked: expect.stringContaining('currency') })
    const made = await good('POST', `${ORDERS}/import`, { csv: ['groupKey,supplierName,sku,quantityOrdered,unitCostCents', '1,Test import factory,F-3,30,100', '3,,F-5,5,700'].join('\n') })
    expect(made.created).toHaveLength(1)
    expect(made.failed).toMatchObject([{ groupKey: '3', error: expect.stringContaining('currency') }])
    expect(await inside(() => db().purchaseOrder.findUniqueOrThrow({ where: { id: made.created[0].id } }))).toMatchObject({ currencyCode: 'USD', totalCents: 3000 })
  })
})
