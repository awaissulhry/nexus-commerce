/**
 * The rest of a refund (25 December 2026): the shop paid a part, and pays the rest later on Shopify. The money comes back here on its
 * own day, with its own credit note, for the right piece; and nobody counts a second return.
 * One order with two pieces and two VAT rates: with one piece the fault does not show (it was found by the checker of the numbers).
 * Real SQL (PGlite, production schema and policies); Shopify's messages are made up here, nothing leaves.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, noQueue, returnsShop } from '../../test-support/returns-app.js'
import { LEGACY_WORKSPACE_ID } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => noQueue(() => vi.fn()))
vi.setConfig({ testTimeout: 60_000 })

const { handleRefundCreate } = await import('../../routes/shopify-webhooks.js')
const { recordChannelRefund } = await import('../refunds/settle-refund.service.js')
const { NO_FILTER, readBook, total } = await import('../numbers/numbers.js')
const { rangeOfDays } = await import('../numbers/period.js')
const { assignCreditNoteNumber } = await import('../credit-note.service.js')
const { orderHistory } = await import('../orders/order-history.js')
const { orderWindow } = await import('../orders/order-window.js')
const { listReturns } = await import('./return-read.service.js')
const { REAL_RETURN, realReturnSql, restOf } = await import('./rest-of-refund.js')

let shop: Awaited<ReturnType<typeof returnsShop>>
const db = () => database.client as any
const owner = { can: () => true, seesMoney: true, userId: null }
const PAID_FIRST = new Date('2026-03-15T10:00:00Z')
const LATER = '2026-03-20T10:00:00Z'
let n = 8000
/** Shopify's message: a payment for these lines, or only an amount. */
const message = (order: number, amount: string, lines: Array<[sku: string, quantity: number]> = [], id = ++n) => ({
  id, order_id: order, created_at: LATER, transactions: [{ kind: 'refund', status: 'success', amount, currency: 'EUR' }],
  refund_line_items: lines.map(([sku, quantity]) => ({ quantity, restock_type: 'no_restock', subtotal_set: { shop_money: { amount, currency_code: 'EUR' } }, line_item: { sku } })),
})
const send = (body: unknown) => inside(() => handleRefundCreate(body as never))
const rowsOf = (orderId: string) => inside(() => db().return.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' }, include: { items: true, refunds: true } })) as Promise<any[]>
const refundsOn = async (day: string) => total(await inside(() => readBook(rangeOfDays(day, day, 'Europe/Rome'), NO_FILTER, { now: new Date('2026-04-01T10:00:00Z') }))).refunds

/** An order of a jacket (122.00, VAT 22 %) and a book (104.00, VAT 4 %); the jacket came back and 61.00 of it was paid. */
async function halfPaid(number: number, pieces = 1) {
  const key = `half-${number}`
  const order = await shop.order({
    channel: 'SHOPIFY', channelOrderId: String(number), totalPrice: String(122 * pieces + 104), purchaseDate: new Date('2026-03-01T10:00:00Z'), shippingAddress: { countryCode: 'IT', city: 'Testville' },
    items: { create: [{ id: `${key}-a`, sku: 'TEST-SKU', productId: 'test-product', quantity: pieces, price: '122.00', itVatRatePct: '22' }, { id: `${key}-b`, sku: 'TEST-BOOK', productId: 'test-book', quantity: 1, price: '104.00', itVatRatePct: '4' }] },
  })
  const first = await shop.ret(order, { rmaNumber: `RMA-${number}`, createdAt: PAID_FIRST, requestedAt: PAID_FIRST }, { orderItemId: `${key}-a` })
  await inside(() => recordChannelRefund(first, { how: 'SHOPIFY', at: PAID_FIRST, amountCents: 6100, currencyCode: 'EUR', channelRefundId: `gid://shopify/Refund/first-${number}` }))
  return { order, first }
}

beforeAll(async () => {
  database = await formulaDatabase()
  shop = await returnsShop(database)
  await inside(async () => {
    await db().product.create({ data: { id: 'test-book', sku: 'TEST-BOOK', name: 'Test book', basePrice: 104 } })
    await db().accountSettings.create({ data: { businessName: 'Test shop', country: 'IT', timezone: 'Europe/Rome', currency: 'EUR' } })
    await db().workspace.update({ where: { id: LEGACY_WORKSPACE_ID }, data: { takingsRuleFrom: new Date('2026-01-01T00:00:00Z') } })
  })
}, 240_000)
afterAll(async () => { await database?.close() }, 60_000)

describe('the rest of the money, paid later on Shopify', () => {
  it('🔴 is money of the return that is there: one row of its own without pieces, once, on its own day, for the right piece', async () => {
    const { order, first } = await halfPaid(7101)
    expect(await refundsOn('2026-03-15')).toBe(5000)
    const paid = message(7101, '61.00', [['TEST-SKU', 1]])
    const answer = await send(paid)
    expect(answer).toMatchObject({ kind: 'rest' })
    expect(await send(paid)).toEqual({ kind: 'duplicate', returnId: answer.returnId })
    const rows = await rowsOf(order.id)
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.id === first)).toMatchObject({ status: 'REFUNDED', refunds: [{ amountCents: 6100 }], items: [{ quantity: 1 }] })
    expect(rows.find((r) => r.id === answer.returnId)).toMatchObject({ status: 'REJECTED', closedWhy: 'The rest of the money for RMA-7101.', channelData: { restOf: first }, items: [], refunds: [{ amountCents: 6100, channelStatus: 'POSTED', channelPostedAt: new Date(LATER) }] })
    // 61.00 with 22 % VAT is 50.00. Spread over the book too, it would be more.
    expect([await refundsOn('2026-03-15'), await refundsOn('2026-03-20')]).toEqual([5000, 5000])
  })

  it('🔴 its credit note says the piece of that return and its VAT, not the whole order', async () => {
    const { order } = await halfPaid(7102)
    const { returnId } = await send(message(7102, '61.00', [['TEST-SKU', 1]]))
    const rest = (await rowsOf(order.id)).find((r) => r.id === returnId)
    const note = await inside(() => assignCreditNoteNumber(rest.refunds[0].id, { at: new Date(LATER) }))
    expect(note).toMatchObject({ newlyAssigned: true, amountCents: 6100 })
    expect(note.sums!.lines.map((l) => [l.name, l.pieces, l.vatPercent, l.paidCents])).toEqual([['TEST-SKU', 1, 22, 6100]])
  })

  it('🔴 only an amount, without a line, is the rest too; it was lost before', async () => {
    const { order, first } = await halfPaid(7103)
    expect(await send(message(7103, '20.50'))).toMatchObject({ kind: 'rest' })
    expect(await send(message(7103, '40.50'))).toMatchObject({ kind: 'rest' })
    expect((await inside(() => restOf([first]))).get(first)!.map((r) => r.amountCents).sort()).toEqual([2050, 4050])
    expect(await rowsOf(order.id)).toHaveLength(3)
  })

  it('🔴 nobody counts a second return: the numbers, the list, the order window and its history', async () => {
    const { order, first } = await halfPaid(7104)
    await send(message(7104, '61.00', [['TEST-SKU', 1]]))
    expect(await inside(() => db().return.count({ where: { orderId: order.id, ...REAL_RETURN } }))).toBe(1)
    const [{ n: bySql }] = await inside(() => db().$queryRaw`SELECT count(*)::int AS n FROM "Return" r WHERE r."orderId" = ${order.id} AND ${realReturnSql('r')}`) as Array<{ n: number }>
    expect(bySql).toBe(1)
    expect(((await inside(() => listReturns({ q: '7104' } as never))) as { items: Array<{ id: string }> }).items.map((r) => r.id)).toEqual([first])
    const window = await inside(() => orderWindow(order.id, owner))
    expect(window!.returns).toMatchObject([{ id: first, paidBackCents: 12200 }])
    const said = (await inside(() => orderHistory(order.id, { chats: false })))!
    expect(said.filter((e) => e.words === 'Return asked')).toHaveLength(1)
    expect(said.filter((e) => e.detail === 'The rest of the money for RMA-7104.')).toHaveLength(1)
  })

  it('another piece of the same order that comes back is a return of its own, as before', async () => {
    const { order } = await halfPaid(7105, 2)
    expect(await send(message(7105, '122.00', [['TEST-SKU', 1]]))).toMatchObject({ kind: 'created' })
    expect(await inside(() => db().return.count({ where: { orderId: order.id, ...REAL_RETURN } }))).toBe(2)
  })

  it('an order without a paid return: an amount alone still makes no return', async () => {
    const order = await shop.order({ channel: 'SHOPIFY', channelOrderId: '7106' })
    expect(await send(message(7106, '5.00'))).toEqual({ kind: 'no_lines' })
    expect(await rowsOf(order.id)).toHaveLength(0)
  })
})
