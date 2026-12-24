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
      to_ship: ['label', 'ship', 'size-over'], size: ['size'], hold: ['asked', 'blocked', 'held', 'parcel-held'], shipped: ['back', 'done', 'gone', 'gone-here', 'unknown-cost'],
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
  it('🔴 the count of a view is the number of its rows, under the same filters', async () => {
    for (const q of [{}, { channel: 'SHOPIFY' }, { country: 'IT' }, { search: 'glove' }, { dateFrom: '2026-12-22' }]) {
      const { views } = await list(q)
      for (const { id, count } of views) expect(await numbers({ ...q, view: id }), `${id} ${JSON.stringify(q)}`).toHaveLength(count)
    }
  }, 60_000)
})

describe('finding', () => {
  it('by number, tracking, return number and product', async () => {
    expect([await numbers({ search: 'gone-h' }), await numbers({ search: 'track-77' }), await numbers({ search: 'RMA-5' }), await numbers({ search: 'senza costo' })]).toEqual([['gone-here'], ['gone'], ['back'], ['unknown-cost']])
  })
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
