/**
 * Orders › All orders: every view holds the orders its word says, the counts and the file are the same question as the list,
 * and the money of an order is the money of Insights. Real SQL (PGlite, production schema and policies). Invented orders only.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { ORDER_COLUMNS, ORDER_VIEWS, type AllOrdersView, type OrderView } from '@nexus/shared/orders'
import { readBook, NO_FILTER, total } from '../numbers/numbers.js'
import { rangeOfDays } from '../numbers/period.js'
import { allOrders, exportAllOrders, orderChoices } from './all-orders.js'
import { ordersMoney } from './order-money.js'
import { orderDetail } from './order-read.service.js'
import { orderWindow } from './order-window.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const HOUR = 3_600_000
const NOW = new Date('2026-12-24T09:00:00.000Z')
const at = (h: number) => new Date(NOW.getTime() + h * HOUR)
const owner = { can: () => true, seesMoney: true, userId: 'user-1' }
const helper = { can: (right: string) => right !== 'financials.view', seesMoney: false, userId: 'user-2' }
const list = (q: Record<string, unknown> = {}, viewer = owner as typeof helper): Promise<AllOrdersView> => inside(() => allOrders(viewer, q, NOW))
const numbers = async (q: Record<string, unknown>) => (await list({ pageSize: 200, ...q })).rows.map((r) => r.number)

let n = 0
async function order(number: string, over: Record<string, unknown> = {}) {
  await db().order.create({
    data: {
      id: number, channel: 'SHOPIFY', channelOrderId: number, marketplace: 'IT', status: 'PROCESSING', totalPrice: '122', currencyCode: 'EUR', customerName: 'Marco Prova', customerEmail: `${number}@example.test`, purchaseDate: at(-100 + n++), shipByDate: at(50),
      shippingAddress: { address1: 'Via Prova 1', city: 'Torino', country_code: 'IT' }, items: { create: [{ sku: 'glove', productId: 'glove', quantity: 1, price: '122' }] }, ...over,
    },
  })
}
const parcel = (orderId: string, over: Record<string, unknown> = {}) => db().shipment.create({ data: { orderId, warehouseId: 'wh', carrierCode: 'MANUAL', status: 'SHIPPED', ...over } })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'wh', code: 'IT-PROVA', name: 'Magazzino', isDefault: true } })
    await db().stockLocation.create({ data: { id: 'here', code: 'HERE', name: 'here', type: 'WAREHOUSE', isActive: true } })
    await db().product.create({ data: { id: 'glove', sku: 'glove', name: 'Guanto Prova', basePrice: '1', costPrice: '40' } })
    await db().product.create({ data: { id: 'nocost', sku: 'nocost', name: 'Senza Costo', basePrice: '1' } })
    await db().stockLevel.create({ data: { productId: 'glove', locationId: 'here', quantity: 90, available: 90 } })
    await order('ship')
    await order('label'); await parcel('label', { status: 'LABEL_PRINTED', labelUrl: 'https://example.test/1.pdf' })
    await order('size', { shipSnoozeKind: 'SIZE_CHECK', shipSnoozedUntil: at(20) })
    await order('size-over', { shipSnoozeKind: 'SIZE_CHECK', shipSnoozedUntil: at(20), shipByDate: at(1) })
    await order('held', { shipSnoozeKind: 'HOLD', shipSnoozeReason: 'x', shipSnoozedUntil: at(20) })
    await order('blocked', { shipSnoozeKind: 'BLOCKED', shipSnoozeReason: 'This buyer is blocked by X, on 1 Dec 2026' })
    await order('asked', { cancelOpen: 'ASKED' })
    await order('parcel-held'); await parcel('parcel-held', { status: 'ON_HOLD', heldReason: 'zip' })
    await order('fba', { channel: 'AMAZON', fulfillmentMethod: 'FBA' })
    await order('gone', { status: 'SHIPPED', shippedAt: at(-40) }); await parcel('gone', { trackingNumber: 'TRACK-77', trackingUrl: 'https://example.test/t', costCents: 600, currencyCode: 'EUR' })
    await order('gone-here', { status: 'PROCESSING' }); await parcel('gone-here')
    await order('done', { status: 'DELIVERED', channel: 'EBAY', shippingAddress: { countryCode: 'DE' }, totalPrice: '50' })
    await order('back', { status: 'DELIVERED', totalPrice: '61', items: { create: [{ id: 'back-line', sku: 'glove', productId: 'glove', quantity: 1, price: '61' }] } })
    await db().return.create({ data: { id: 'r-back', orderId: 'back', channel: 'SHOPIFY', status: 'REFUNDED', rmaNumber: 'RMA-5', refundStatus: 'REFUNDED', items: { create: [{ sku: 'glove', productId: 'glove', orderItemId: 'back-line', quantity: 1 }] } } })
    await db().refund.create({ data: { returnId: 'r-back', amountCents: 6100, currencyCode: 'EUR', channelStatus: 'POSTED', channelPostedAt: at(-5), channel: 'SHOPIFY' } })
    await order('off', { status: 'CANCELLED', shippingAddress: { country_code: 'GB' } })
    await order('unknown-cost', { status: 'DELIVERED', items: { create: [{ sku: 'nocost', productId: 'nocost', quantity: 1, price: '122' }] } })
    await order('bin', { deletedAt: NOW })
    const tag = await db().tag.create({ data: { name: 'gift' } })
    await db().orderTag.create({ data: { orderId: 'done', tagId: tag.id } })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('the views', () => {
  it('🔴 each holds the orders its word says; everything but the bin stands in All', async () => {
    const view = async (id: OrderView) => (await numbers({ view: id })).sort()
    expect(Object.fromEntries(await Promise.all(ORDER_VIEWS.map(async (id) => [id, await view(id)] as const)))).toEqual({
      all: ['asked', 'back', 'blocked', 'done', 'fba', 'gone', 'gone-here', 'held', 'label', 'off', 'parcel-held', 'ship', 'size', 'size-over', 'unknown-cost'],
      to_ship: ['label', 'ship', 'size-over'], not_paid: [], size: ['size'], hold: ['asked', 'blocked', 'held', 'parcel-held'], shipped: ['back', 'done', 'gone', 'gone-here', 'unknown-cost'],
      returned: ['back'], no_invoice: ['back', 'done', 'fba', 'gone', 'gone-here', 'label', 'parcel-held', 'ship', 'size', 'size-over', 'held', 'blocked', 'asked', 'unknown-cost'].sort(), cancelled: ['off'], trash: ['bin'],
    })
  })
  it('🔴 the word in the State column is the view it stands in', async () => {
    const states = async (view: OrderView) => new Set((await list({ view })).rows.map((r) => r.state))
    expect([...(await states('to_ship'))].sort()).toEqual(['LABEL_READY', 'TO_SHIP'])
    expect([...(await states('size'))]).toEqual(['WAITS_SIZE'])
    expect([...(await states('hold'))].sort()).toEqual(['CANCEL_ASKED', 'ON_HOLD'])
    expect([...(await states('shipped'))].sort()).toEqual(['DELIVERED', 'SHIPPED'])
  })
  it('🔴 eBay says "finished" when the parcel left: that is Shipped, until a day, a scan or a person says delivered', async () => {
    await inside(async () => {
      await order('ebay-left', { channel: 'EBAY', status: 'DELIVERED', shippedAt: at(-10) })
      await order('ebay-day', { channel: 'EBAY', status: 'DELIVERED', shippedAt: at(-10), deliveredAt: at(-2) })
      await order('ebay-scan', { channel: 'EBAY', status: 'DELIVERED', shippedAt: at(-10) }); await parcel('ebay-scan', { status: 'DELIVERED' })
    })
    try {
      const states = Object.fromEntries((await list({ view: 'shipped', pageSize: 200 })).rows.map((r) => [r.number, r.state]))
      expect(states).toMatchObject({ 'ebay-left': 'SHIPPED', 'ebay-day': 'DELIVERED', 'ebay-scan': 'DELIVERED' })
      expect((await inside(() => orderWindow('ebay-left', owner)))!.steps.map((s) => [s.id, s.state])).toEqual([['placed', 'done'], ['shipped', 'done'], ['delivered', 'current']])
    } finally { await inside(() => db().order.deleteMany({ where: { id: { in: ['ebay-left', 'ebay-day', 'ebay-scan'] } } })) }
  }, 60_000)
  it('🔴 a parcel with a carrier we pay ourselves: the row knows what its window says next, "Enter tracking" and not "Print label"', async () => {
    await inside(async () => {
      await order('by-hand'); await parcel('by-hand', { status: 'PACKED' })
      await order('by-hand-typed'); await parcel('by-hand-typed', { status: 'PACKED', trackingNumber: 'T-1' })
      await order('by-label'); await parcel('by-label', { status: 'PACKED', carrierCode: 'SENDCLOUD' })
    })
    try {
      const rows = Object.fromEntries((await list({ view: 'to_ship', pageSize: 200 })).rows.map((r) => [r.number, r]))
      expect(['ship', 'by-hand', 'by-hand-typed', 'by-label'].map((id) => [id, rows[id].state, rows[id].byHand ?? null])).toEqual([['ship', 'TO_SHIP', null], ['by-hand', 'TO_SHIP', 'TRACKING'], ['by-hand-typed', 'TO_SHIP', 'SHIP'], ['by-label', 'TO_SHIP', null]])
      expect(rows.gone?.byHand).toBeUndefined()
    } finally { await inside(async () => { const orderId = { in: ['by-hand', 'by-hand-typed', 'by-label'] }; await db().shipment.deleteMany({ where: { orderId } }); await db().order.deleteMany({ where: { id: orderId } }) }) }
  }, 60_000)
  it('🔴 the count of a view is the number of its rows, under the same filters', async () => {
    for (const q of [{}, { channel: 'SHOPIFY' }, { country: 'IT' }, { search: 'glove' }, { dateFrom: '2026-12-22' }]) {
      const { views } = await list(q)
      for (const { id, count } of views) expect(await numbers({ ...q, view: id }), `${id} ${JSON.stringify(q)}`).toHaveLength(count)
    }
  }, 60_000)
})

describe('the amount of a line', () => {
  it('🔴 is the whole line once: eBay already gives the price of all its pieces, the others the price of one', async () => {
    const line = (quantity: number, price: string) => ({ sku: 'glove', productId: 'glove', quantity, price })
    await inside(async () => {
      await order('ebay-two', { channel: 'EBAY', totalPrice: '252', items: { create: [line(2, '244')] } })
      await order('ebay-many', { channel: 'EBAY', totalPrice: '120', items: { create: [line(2, '30'), line(2, '30'), line(2, '30'), line(2, '30')] } })
      await order('shop-two', { totalPrice: '244', items: { create: [line(2, '122')] } })
    })
    try {
      const amounts = Object.fromEntries((await list({ pageSize: 200 })).rows.map((r) => [r.number, r.lines.map((l) => l.amount)]))
      // A row shows three lines of the four; what they are worth is read from all four.
      expect(amounts).toMatchObject({ 'ebay-two': [244], 'shop-two': [244], ship: [122], 'ebay-many': [30, 30, 30] })
      expect((await inside(() => orderWindow('ebay-two', owner)))!.lines.map((l) => l.amount)).toEqual([244])
    } finally { await inside(() => db().order.deleteMany({ where: { id: { in: ['ebay-two', 'ebay-many', 'shop-two'] } } })) }
  }, 60_000)
})

describe('the name of a line', () => {
  it('🔴 is the name of the family on every page of the window, with colour and size; the size itself keeps an old one', async () => {
    await inside(async () => {
      await db().product.create({ data: { id: 'fam', sku: 'fam', name: 'New name', basePrice: '1', isParent: true } })
      await db().product.create({ data: { id: 'fam-m', sku: 'fam-m', name: 'Old name', basePrice: '1', parentId: 'fam', variantAttributes: { Size: 'M' } } })
      await order('named', { items: { create: [{ sku: 'fam-m', productId: 'fam-m', quantity: 1, price: '122' }] } })
    })
    try {
      expect((await inside(() => orderDetail('named')))!.items[0].product).toMatchObject({ sku: 'fam-m', name: 'New name · M' })
      expect((await inside(() => orderDetail('named')))!.items[0].product).not.toHaveProperty('parent')
      expect((await inside(() => orderWindow('named', owner)))!.lines[0]).toMatchObject({ name: 'New name', size: 'M' })
    } finally { await inside(async () => { await db().order.deleteMany({ where: { id: 'named' } }); await db().product.deleteMany({ where: { id: { in: ['fam', 'fam-m'] } } }) }) }
  }, 60_000)
})

describe('finding', () => {
  it('by number, tracking, return number and product', async () => {
    expect([await numbers({ search: 'gone-h' }), await numbers({ search: 'track-77' }), await numbers({ search: 'RMA-5' }), await numbers({ search: 'senza costo' })]).toEqual([['gone-here'], ['gone'], ['back'], ['unknown-cost']])
  })
  it('🔴 by the name on the parcel (eBay gives a nickname as the buyer), also the one a person corrected, and by the size that was ordered', async () => {
    await inside(async () => {
      await order('nick', { channel: 'EBAY', customerName: 'nick_77', shippingAddress: { fullName: 'Elio Parcello', countryCode: 'IT' }, items: { create: [{ sku: 'glove', orderedSku: 'glove-small', productId: 'glove', quantity: 1, price: '122' }] } })
      await order('typed', { customerName: 'x', shippingAddressOverride: { name: 'Etta Corretta', line1: 'Via 2', city: 'Torino', countryCode: 'IT' } })
    })
    try {
      expect([await numbers({ search: 'elio parc' }), await numbers({ search: 'corretta' }), await numbers({ search: 'GLOVE-small' }), await numbers({ search: 'Via Prova' })]).toEqual([['nick'], ['typed'], ['nick'], []])
    } finally { await inside(() => db().order.deleteMany({ where: { id: { in: ['nick', 'typed'] } } })) }
  }, 60_000)
  it('by country in any spelling, who ships, tag and total', async () => {
    const tag = (await inside(orderChoices)).tags[0]
    expect([await numbers({ country: 'DE' }), await numbers({ country: 'UK' }), await numbers({ ships: 'AMAZON' }), await numbers({ tags: tag.id }), await numbers({ totalFrom: '55', totalTo: '70' })]).toEqual([['done'], ['off'], ['fba'], ['done'], ['back']])
  })
  it('sorts, and no order stands on two pages', async () => {
    expect((await numbers({ sort: 'total_low' })).slice(0, 2)).toEqual(['done', 'back'])
    expect((await numbers({ sort: 'ship_by' }))[0]).toBe('size-over')
    const pages = await Promise.all([1, 2, 3, 4, 5].map((page) => numbers({ sort: 'buyer', page, pageSize: 4 })))
    expect(new Set(pages.flat()).size).toBe(15)
  })
  it('the filters offer what is there', async () => {
    const choices = await inside(orderChoices)
    expect(choices.channels.map((c) => c.id).sort()).toEqual(['AMAZON', 'EBAY', 'SHOPIFY'])
    expect(choices.countries.map((c) => [c.id, c.count])).toEqual(expect.arrayContaining([['DE', 1], ['UK', 1]]))
    expect(choices.tags).toMatchObject([{ label: 'gift', count: 1 }])
  })
})

describe('the row', () => {
  it('shows the parcel, its page on the channel, and why it stands still', async () => {
    const rows = (await list({ pageSize: 200 })).rows
    const row = (number: string) => rows.find((r) => r.number === number)!
    expect(row('gone')).toMatchObject({ tracking: { number: 'TRACK-77', url: 'https://example.test/t' }, warehouse: 'IT-PROVA', link: { words: 'Open in Shopify' }, need: null })
    expect(row('blocked')).toMatchObject({ stateWords: 'On hold', need: { kind: 'BLOCKED_BUYER' } })
  })
})

describe('money', () => {
  it('🔴 comes only when it is asked for, and never to a person without the right', async () => {
    expect((await list()).rows[0]).not.toHaveProperty('money')
    expect((await list({ money: '1' }, helper)).rows.every((r) => !('money' in r))).toBe(true)
    expect((await list({ money: '1' })).rows.find((r) => r.number === 'gone')!.money).toMatchObject({ paid: 12200, vat: 2200, sales: 10000, goods: 4000, shipping: 600, shippingSure: true, feesSure: false })
  })
  it('🔴 one order adds up, and all orders together are what Insights says for the same days', async () => {
    const ids = (await numbers({ view: 'shipped' })).filter((id) => id !== 'unknown-cost')
    const money = await inside(() => ordersMoney(ids, NOW))
    for (const m of money.values()) expect(m.sales - m.refunds - m.fees - m.shipping! - m.goods!, 'the lines add up').toBe(m.profit)
    const everything = await numbers({})
    const all = await inside(() => ordersMoney(everything, NOW))
    const book = total(await inside(() => readBook(rangeOfDays('2026-12-01', '2026-12-24', 'Europe/Rome'), NO_FILTER, { now: NOW })))
    const sum = (key: 'paid' | 'vat' | 'sales' | 'refunds' | 'fees') => [...all.values()].reduce((s, m) => s + m[key], 0)
    expect({ paid: sum('paid'), vat: sum('vat'), sales: sum('sales'), refunds: sum('refunds') }).toEqual({ paid: book.paid, vat: book.vat, sales: book.sales, refunds: book.refunds })
  })
  it('🔴 a piece without a cost: the profit is not known, and the reason names it; a refund takes its money out', async () => {
    const money = await inside(() => ordersMoney(['unknown-cost', 'back', 'off'], NOW))
    expect(money.get('unknown-cost')).toMatchObject({ goods: null, profit: null, margin: null, why: ['Nobody wrote the cost of nocost'] })
    expect(money.get('back')).toMatchObject({ paid: 6100, paidBack: 6100, sales: 5000, refunds: 5000 })
    expect(money.has('off'), 'a cancelled order brought nothing').toBe(false)
  })
})

describe('the file', () => {
  const file = (q: Record<string, unknown> = {}, viewer = owner as typeof helper) => inside(() => exportAllOrders(viewer, q, NOW))
  const lines = (body: string) => body.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  it('🔴 holds the rows of the screen, all pages, in their order, with the columns of the screen', async () => {
    for (const q of [{}, { view: 'shipped', sort: 'total_low' }, { country: 'IT', search: 'glove' }]) expect(lines((await file({ ...q, columns: 'number' })).body).slice(1)).toEqual(await numbers(q))
    expect(lines((await file({ columns: 'number,total,state', view: 'cancelled' })).body)).toEqual(['Order,Total,Currency,State', 'off,122.00,EUR,Cancelled'])
    expect(lines((await file({ columns: 'number', ids: 'done,off' })).body).slice(1).sort()).toEqual(['done', 'off'])
    expect(lines((await file({ columns: 'buyer,email,city', ids: 'ship' })).body)[1], 'the whole name in the file').toBe('Marco Prova,ship@example.test,Torino')
  })
  it('🔴 has where it goes, how to reach the buyer and its days; without the right to export buyers these three stand empty and say why', async () => {
    const asked = { columns: 'number,market,email,city,postcode,country,paidAt,shippedAt,deliveredAt,cancelledAt,prime', ids: 'f-all' }
    await inside(() => order('f-all', { channel: 'AMAZON', marketplace: 'IT', totalPrice: '0', isPrime: true, status: 'DELIVERED', customerEmail: 'f@example.test', customerName: '=HYPERLINK("x")', shippingAddress: { name: '=HYPERLINK("x")', city: 'Torino', postalCode: '10100', countryCode: 'IT' }, paidAt: new Date('2026-12-01T09:00:00Z'), shippedAt: new Date('2026-12-02T09:00:00Z'), deliveredAt: new Date('2026-12-03T09:00:00Z'), items: { create: [1, 2, 3, 4, 5].map((n) => ({ sku: `piece-${n}`, quantity: 1, price: '1' })) } }))
    try {
      expect(lines((await file(asked)).body)).toEqual(['Order,Market,E-mail,City,Postcode,Country,Paid,Shipped,Delivered,Cancelled,Prime', 'f-all,IT,f@example.test,Torino,10100,IT,2026-12-01 10:00,2026-12-02 10:00,2026-12-03 10:00,,yes'])
      const noPeople = { can: (right: string) => right !== 'customers.export', seesMoney: true, userId: 'user-3' }
      const why = 'left out: it needs the right to export buyers'
      expect(lines((await file(asked, noPeople)).body)).toEqual([`Order,Market,E-mail (${why}),City (${why}),Postcode (${why}),Country,Paid,Shipped,Delivered,Cancelled,Prime`, 'f-all,IT,,,,IT,2026-12-01 10:00,2026-12-02 10:00,2026-12-03 10:00,,yes'])
      const [, row] = lines((await file({ columns: 'items,buyer,total', ids: 'f-all' })).body)
      expect(row, 'every piece, a name that is no formula, and no price that Amazon did not give yet').toBe(`1 × piece-1 (piece-1); 1 × piece-2 (piece-2); 1 × piece-3 (piece-3); 1 × piece-4 (piece-4); 1 × piece-5 (piece-5),"'=HYPERLINK(""x"")",,EUR`)
    } finally { await inside(() => db().order.deleteMany({ where: { id: 'f-all' } })) }
  })
  it('🔴 no money column for a person who may not see it, also when they ask for it', async () => {
    expect(lines((await file({ columns: 'number,profit,vat' }, helper)).body)[0]).toBe('Order')
    expect(lines((await file({}, helper)).body)[0]).not.toMatch(/Profit|VAT|Fees/)
    expect(lines((await file()).body)[0].split(',')).toHaveLength(ORDER_COLUMNS.length + 1)
  })
})

it('the routes answer', async () => {
  const { default: routes } = await import('../../routes/orders-desk.routes.js')
  const app: FastifyInstance = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => withWorkspace(business, done))
  await app.register(routes, { prefix: '/api' })
  expect((await app.inject('/api/orders/all?view=trash')).json().rows.map((r: { number: string }) => r.number)).toEqual(['bin'])
  expect((await app.inject('/api/orders/all/choices')).statusCode).toBe(200)
  const csv = await app.inject('/api/orders/all/export.csv?columns=number&view=trash')
  expect([csv.headers['content-type'], csv.headers['x-orders-rows'], csv.body.replace(/^\uFEFF/, '').trim()]).toEqual(['text/csv; charset=utf-8', '1', 'Order\r\nbin'.replace('\r\n', csv.body.includes('\r\n') ? '\r\n' : '\n')])
  await app.close()
})
