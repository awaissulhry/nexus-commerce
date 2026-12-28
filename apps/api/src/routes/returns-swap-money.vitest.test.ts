/**
 * A swap stands, and money goes back on the ORDER while nobody says for what: a sum without a product on Shopify's page, a refund on the
 * eBay order and not on its return. Nexus does not guess: the new size waits, a person says "send it" or "stop the swap". Real SQL
 * (PGlite, production schema) and the real routes; no channel, carrier or buyer is reached.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CheckDone, ReturnsToDo, ReturnWindow, StationView, SwapQuestion } from '@nexus/shared/returns'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inside, noQueue, returnsApp, returnsShop, sizedJacket } from '../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../services/credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))

const { swapsTick } = await import('../services/returns/desk/swap.js')
const { handleRefundCreate } = await import('./shopify-webhooks.js')
const { recordChannelRefund } = await import('../services/refunds/settle-refund.service.js')

vi.setConfig({ testTimeout: 30_000 })
let http: Awaited<ReturnType<typeof returnsApp>>
let shop: Awaited<ReturnType<typeof returnsShop>>
let press = 0, refundNo = 880_000
const D = '/returns/desk'
const get = async <T>(path: string): Promise<T> => { const r = await http.get(`${D}${path}`); expect(r.status, `${path}: ${JSON.stringify(r.body).slice(0, 300)}`).toBe(200); return r.body as T }
const post = (path: string, body: unknown = {}, key: string | null = `key-${++press}`) => http.send('POST', `${D}${path}`, body, key ? { 'idempotency-key': key } : {})
const window = (id: string) => get<ReturnWindow>(`/${id}`)
const parcels = (id: string) => inside(() => shop.db.order.count({ where: { replacesReturnId: id } }))
const free = () => inside(async () => (await shop.db.stockLevel.findFirstOrThrow({ where: { productId: 'jacket-L' } })).available)
const ASKED = { reason: 'too small', status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null }

async function jacketReturn(channel: 'SHOPIFY' | 'EBAY', order: Record<string, unknown> = {}) {
  const key = ++press
  const made = await shop.order({ channel, totalPrice: '100.00', items: { create: [{ id: `jl-${key}`, sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '100.00' }] }, ...order })
  return { id: await shop.ret(made, ASKED, { sku: 'TEST-JACKET-M', productId: 'jacket-M', orderItemId: `jl-${key}`, conditionGrade: null }), order: made }
}
async function swapped(channel: 'SHOPIFY' | 'EBAY') {
  const made = await jacketReturn(channel)
  expect((await post(`/${made.id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
  return made
}
/** An hour ago: a sum counts from one day before the return was asked for, so a fixed day in here grew too old. */
const PAID_AT = new Date(Date.now() - 3_600_000)
const PAID_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', weekday: 'short', day: 'numeric', month: 'short' }).format(PAID_AT).replace(',', '')
/** Somebody types an amount on Shopify's page: the message names no product. */
const shopifySum = (order: { number: string }, amount: string, id = ++refundNo) => inside(() => handleRefundCreate({ id, order_id: order.number, created_at: PAID_AT.toISOString(), transactions: [{ kind: 'refund', status: 'success', amount, currency: 'EUR' }], refund_line_items: [] } as never))
/** The money list of eBay: a refund on the order. */
const ebayRow = (order: { id: string }, amount: string, at = new Date()) => inside(() => shop.db.financialTransaction.create({ data: { orderId: order.id, ebayTransactionId: `T-${++refundNo}`, transactionType: 'Refund', transactionDate: at, amount: `-${amount}`, currencyCode: 'EUR', grossRevenue: `-${amount}`, netRevenue: `-${amount}`, status: 'Completed' } }))

beforeAll(async () => {
  database = await formulaDatabase()
  shop = await returnsShop(database)
  await sizedJacket(database, { M: 5, L: 9 })
  http = await returnsApp({ desk: true })
}, 180_000)
afterAll(async () => { await http?.app.close(); await database?.close() }, 60_000)

describe('Shopify: a sum without a product', () => {
  it('🔴 the new size waits with a question; "send it" is one press, and the parcel is made then', async () => {
    const before = await free()
    const { id, order } = await swapped('SHOPIFY')
    await shopifySum(order, '20.00', 881_000)
    // The same message a second time is the same money.
    await shopifySum(order, '20.00', 881_000)
    expect((await post(`/${id}/posted`, {}, null)).status).toBe(200)
    expect(await parcels(id)).toBe(0)
    expect(await inside(() => swapsTick())).toMatchObject({ sent: 0, stopped: 0 })
    const asked = await window(id)
    expect(asked.row).toMatchObject({ step: 'look', verb: { id: 'swap_asks', label: 'Send L?' }, money: { code: 'swap_asks', words: 'Does L still go out?', sub: '€20.00 went back on this order' } })
    expect(asked.next).toMatchObject({ title: `The buyer got €20.00 back on this order on ${PAID_DAY}`, words: expect.stringContaining('Does size L still go out?') })
    expect(asked.swap).toMatchObject({ state: 'KEPT', asks: { cents: 2000 }, canStop: null })
    // It is in To do, and its number is the number of the tab.
    const todo = await get<ReturnsToDo>('/to-do?step=look')
    expect(todo.rows.map((r) => r.id)).toContain(id)
    expect(todo.tabs.todo).toBe(todo.count)
    // An old window cannot say yes to a sum that it did not show.
    expect(await post(`/${id}/swap/go-on`, { cents: 1500 }, null)).toMatchObject({ status: 409, body: { code: 'CHANGED' } })
    expect(await parcels(id)).toBe(0)
    expect(await post(`/${id}/swap/go-on`, { cents: 2000 }, null)).toMatchObject({ status: 200, body: { words: 'Size L is in Outbound now.' } })
    expect(await parcels(id)).toBe(1)
    expect((await window(id)).row).toMatchObject({ step: 'way', money: { words: 'Swapped' } })
    expect(await post(`/${id}/swap/go-on`, { cents: 2000 }, null)).toMatchObject({ status: 409 })
    expect([await parcels(id), await free()]).toEqual([1, before - 1])
    const { events } = await get<{ events: Array<{ words: string }> }>(`/${id}/history`)
    expect(events.map((e) => e.words)).toEqual(expect.arrayContaining(['€20.00 went back on this order, on the page of Shopify', 'A person said: size L still goes out']))
  })

  it('🔴 "stop the swap": L can be sold again, and what went back is not paid a second time', async () => {
    const before = await free()
    const { id, order } = await swapped('SHOPIFY')
    await shopifySum(order, '20.00')
    expect((await post(`/${id}/posted`, {}, null)).status).toBe(200)
    expect((await post(`/${id}/swap/stop`, {}, null)).status).toBe(200)
    expect([await parcels(id), await free()]).toEqual([0, before])
    const { row, money, swap } = await window(id)
    expect(swap).toBeNull()
    expect(row).toMatchObject({ step: 'way', money: { words: 'Not paid back' }, toPay: { cents: 8000 } })
    expect(money.lines).toEqual(expect.arrayContaining([{ words: 'Went back already, says Shopify', amount: '−€20.00' }, { words: 'Paid back on this order', amount: '€20.00' }]))
  })

  it('🔴 the sum came before the swap: the question of the swap says it, and L does not leave at once', async () => {
    const { id, order } = await jacketReturn('SHOPIFY')
    await shopifySum(order, '100.00')
    const ask = await get<SwapQuestion>(`/${id}/swap?toProductId=jacket-L&leaves=NOW`)
    expect(ask.happens.map((h) => h.words)).toContain('€100.00 went back on this order already')
    expect(await post(`/${id}/swap`, { toProductId: 'jacket-L', leaves: 'NOW' })).toMatchObject({ status: 200, body: { order: null, words: expect.stringContaining('€100.00 went back on this order') } })
    expect(await parcels(id)).toBe(0)
    expect((await window(id)).row).toMatchObject({ step: 'look', verb: { id: 'swap_asks' } })
    expect((await post(`/${id}/swap/stop`, {}, null)).status).toBe(200)
  })

  it('🔴 checked at the table while it waits: the page and the answer say why L stays, and it stays in To do', async () => {
    const { id, order } = await swapped('SHOPIFY')
    await shopifySum(order, '5.90')
    expect((await post(`/${id}/here`, {}, null)).status).toBe(200)
    expect((await get<StationView>(`/${id}/station`)).pay).toMatchObject({ mode: 'SWAP', words: 'Size L waits: €5.90 went back on this order. Say in the return if it still goes out.' })
    const itemId = (await shop.row(id)).items[0].id
    const { done, row } = (await post(`/${id}/check`, { pieces: [{ itemId, grade: 'NEW' }] })).body as CheckDone
    expect(done.find((d) => d.part === 'swap')).toMatchObject({ ok: false, words: expect.stringContaining('€5.90 went back on this order') })
    expect(row).toMatchObject({ step: 'look', verb: { id: 'swap_asks' } })
    expect((await get<ReturnsToDo>('/to-do')).rows.map((r) => r.id)).toContain(id)
    expect((await post(`/${id}/swap/go-on`, { cents: 590 }, null)).status).toBe(200)
    expect(await parcels(id)).toBe(1)
  })
})

describe('the station says it before the goods are booked', () => {
  const says = async (id: string) => (await get<StationView>(`/${id}/station`)).swap
  it('🔴 a swap stands: which size the buyer waits for, and that no money goes back; the goods are booked as before', async () => {
    const { id } = await swapped('SHOPIFY')
    expect(await says(id)).toEqual({ title: 'This buyer waits for size L', words: 'This is a swap: one L is kept and leaves after the check. No money goes back.' })
    expect((await post(`/${id}/here`, {}, null)).status).toBe(200)
    const itemId = (await shop.row(id)).items[0].id
    expect((await post(`/${id}/check`, { pieces: [{ itemId, grade: 'NEW' }] })).status).toBe(200)
    expect(await parcels(id)).toBe(1)
    expect(await says(id)).toEqual({ title: 'This buyer waits for size L', words: 'This is a swap: the new size is in Outbound. No money goes back.' })
  })
  it('money went back on the order: the size waits for a word, and the station says that instead', async () => {
    const { id, order } = await swapped('SHOPIFY')
    await shopifySum(order, '7.10')
    expect((await post(`/${id}/here`, {}, null)).status).toBe(200)
    expect(await says(id)).toEqual({ title: 'This buyer waits for size L', words: 'Size L waits: €7.10 went back on this order. Say in the return if it still goes out.' })
  })
  it('a stopped swap and a plain return say nothing', async () => {
    const { id } = await swapped('SHOPIFY')
    expect((await post(`/${id}/swap/stop`, {}, null)).status).toBe(200)
    expect(await says(id)).toBeNull()
    expect(await says((await jacketReturn('EBAY')).id)).toBeNull()
  })
  it('the buyer asked for a size and nobody made the swap: said while the money is open, not after', async () => {
    const { swapSays } = await import('../services/returns/desk/check.js')
    const facts = (over: object) => ({ facts: { swap: null, wants: 'L', money: 'open', ...over } }) as never
    expect(swapSays(facts({}))).toEqual({ title: 'This buyer wants size L', words: 'No swap is made yet. Look at the return before money goes back.' })
    expect(swapSays(facts({ money: 'paid' }))).toBeNull()
    expect(swapSays(facts({ swap: { state: 'SENT', toSize: 'L', fromSize: 'M', leaves: 'NOW', gone: true } }))).toMatchObject({ title: 'Size L is sent to this buyer already' })
  })
})

describe('eBay: a refund on the order, not on the return', () => {
  it('🔴 the money list of eBay asks; the yes counts for this sum only, and the rule of the swap stays', async () => {
    const { id, order } = await swapped('EBAY')
    await ebayRow(order, '20.00')
    expect((await window(id)).row).toMatchObject({ step: 'look', money: { code: 'swap_asks' } })
    // M is not posted yet: the yes is noted, and L leaves when M is posted, as the swap says.
    expect(await post(`/${id}/swap/go-on`, { cents: 2000 }, null)).toMatchObject({ status: 200, body: { words: 'The swap goes on. L leaves when M is posted.' } })
    expect(await parcels(id)).toBe(0)
    expect((await window(id)).row).toMatchObject({ step: 'way', money: { code: 'swap_kept' } })
    // More money: asked again, with all of it.
    await ebayRow(order, '80.00')
    expect((await post(`/${id}/posted`, {}, null)).status).toBe(200)
    expect(await parcels(id)).toBe(0)
    expect((await window(id)).swap).toMatchObject({ asks: { cents: 10000 } })
    expect((await post(`/${id}/swap/go-on`, { cents: 10000 }, null)).status).toBe(200)
    expect(await parcels(id)).toBe(1)
  })

  it('🔴 eBay\'s return says it later: that money is of this return, so the swap is stopped without a question', async () => {
    const { id, order } = await swapped('EBAY')
    await ebayRow(order, '100.00')
    expect((await post(`/${id}/posted`, {}, null)).status).toBe(200)
    expect(await inside(() => swapsTick())).toMatchObject({ sent: 0, stopped: 0 })
    await inside(() => recordChannelRefund(id, { how: 'EBAY_RETURN', at: new Date(), amountCents: 10_000, currencyCode: 'EUR' }))
    expect(await inside(() => swapsTick())).toMatchObject({ sent: 0, stopped: 1 })
    expect(await parcels(id)).toBe(0)
    expect((await window(id)).row.money).toMatchObject({ words: 'Paid back' })
  })

  it('money that Nexus knows of another return of the order asks nothing; nor does a refund from long before the buyer asked', async () => {
    const key = ++press
    const { id, order } = await jacketReturn('EBAY', { totalPrice: '200.00', items: { create: [{ id: `two-${key}`, sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '100.00' }, { id: `other-${key}`, sku: 'TEST-SKU', productId: 'test-product', quantity: 1, price: '100.00' }] } })
    const other = await shop.ret(order, { status: 'AUTHORIZED', authorizedAt: new Date(), receivedAt: null }, { orderItemId: `other-${key}` })
    await ebayRow(order, '7.00', new Date(Date.now() - 12 * 86_400_000))
    expect((await post(`/${id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
    await inside(() => recordChannelRefund(other, { how: 'EBAY_RETURN', at: new Date(), amountCents: 10_000, currencyCode: 'EUR' }))
    await ebayRow(order, '100.00')
    expect((await window(id)).row).toMatchObject({ step: 'way', money: { code: 'swap_kept' } })
    expect((await post(`/${id}/posted`, {}, null)).status).toBe(200)
    expect(await parcels(id)).toBe(1)
  })
})
