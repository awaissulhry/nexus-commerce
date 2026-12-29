/**
 * Returns, the goods (24 December 2026). What was wrong, each red before the repair:
 *
 *   1. Restock looked at the grade only: a Good item meant for Quarantine, 2nd quality, Refurbish or Scrap went on sale
 *      again, and an item nobody graded counted as Good.
 *   2. "Save inspection" wrote every field: a grade without a note erased the saved note.
 *   3. A return made by hand had no product: its units never came back, and the return still said RESTOCKED.
 *   4. After a refund the goods were lost: received, graded and restocked wrote over REFUNDED, or were not possible.
 *   5. Scrapping a restocked return that was refunded in between took nothing out of stock again.
 *   6. No step had a name: the person came from a header no page sends.
 *
 * Real SQL (PGlite, production schema) and the real routes. No channel is called.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inside, noQueue, PERSON, PRODUCT, returnsApp, returnsShop } from '../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
vi.mock('../services/credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))

let app: FastifyInstance
let http: Awaited<ReturnType<typeof returnsApp>>
let shop: Awaited<ReturnType<typeof returnsShop>>
const post = (id: string, step: string, payload: unknown = {}) => http.send('POST', `/fulfillment/returns/${id}/${step}`, payload)
const create = (payload: unknown, headers?: Record<string, string>) => http.send('POST', '/fulfillment/returns', payload, headers)
const itemOf = async (id: string) => (await shop.row(id)).items[0]

beforeAll(async () => {
  database = await formulaDatabase()
  shop = await returnsShop(database)
  http = await returnsApp()
  app = http.app
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

describe('what goes back into stock', () => {
  it.each(['SECOND_QUALITY', 'REFURBISH', 'QUARANTINE', 'SCRAP'])('🔴 Good, but its place is %s: never normal stock, and never called RESTOCKED', async (disposition) => {
    const id = await shop.ret(await shop.order(), { status: 'INSPECTING' }, { disposition })
    const before = await shop.stock()
    expect(await post(id, 'restock')).toMatchObject({ status: 409, body: { code: 'NOTHING_TO_RESTOCK', skipped: [{ sku: 'TEST-SKU', qty: 1, reason: expect.stringMatching(/^place /) }] } })
    expect(await shop.stock()).toBe(before)
    expect(await shop.row(id)).toMatchObject({ status: 'INSPECTING', restockedAt: null })
  })

  it('🔴 an item nobody graded is not "Good": restock names it and books nothing', async () => {
    const id = await shop.ret(await shop.order(), { status: 'INSPECTING' }, { conditionGrade: null })
    const before = await shop.stock()
    expect(await post(id, 'restock')).toMatchObject({ status: 409, body: { code: 'NOT_GRADED', ungraded: ['TEST-SKU'], error: 'Grade TEST-SKU first. Nothing was booked.' } })
    expect(await shop.stock()).toBe(before)
  })

  it('the answer says what was booked and what was left out', async () => {
    const id = await shop.ret(await shop.order(), { status: 'INSPECTING', items: { create: [
      { sku: 'TEST-SKU', productId: PRODUCT, quantity: 1, conditionGrade: 'LIKE_NEW', disposition: 'SELLABLE' },
      { sku: 'TEST-SKU', productId: PRODUCT, quantity: 2, conditionGrade: 'DAMAGED', disposition: 'SELLABLE' },
      { sku: 'NOBODY-KNOWS', quantity: 1, conditionGrade: 'NEW' },
    ] } })
    const before = await shop.stock()
    const done = await post(id, 'restock')
    expect(done).toMatchObject({ status: 200, body: { status: 'RESTOCKED', restocked: [{ sku: 'TEST-SKU', qty: 1 }], skipped: [{ qty: 2, reason: 'grade Damaged' }, { sku: 'NOBODY-KNOWS', reason: 'no product in Nexus has this SKU' }] } })
    expect(await shop.stock()).toBe(before + 1)
  })

  it('🔴 an item without a product gets it when it goes into stock (returns made before the repair)', async () => {
    const id = await shop.ret(await shop.order(), { status: 'INSPECTING' }, { productId: null })
    const before = await shop.stock()
    expect((await post(id, 'restock')).body).toMatchObject({ status: 'RESTOCKED', skipped: [] })
    expect(await shop.stock()).toBe(before + 1)
    expect((await itemOf(id)).productId).toBe(PRODUCT)
  })

  it('🔴 scrap after a restock takes out what the restock booked, also when it was refunded in between', async () => {
    const id = await shop.ret(await shop.order(), { status: 'INSPECTING' })
    const before = await shop.stock()
    await post(id, 'restock')
    expect((await post(id, 'refund', { refundCents: 1000, skipChannelPush: true })).body).toMatchObject({ status: 'REFUNDED', goods: 'in_stock', money: 'paid' })
    expect(await shop.stock()).toBe(before + 1)
    expect((await post(id, 'scrap')).status).toBe(200)
    expect((await post(id, 'scrap')).status).toBe(200)
    expect(await shop.stock()).toBe(before)
    expect((await http.get(`/fulfillment/returns/${id}`)).body).toMatchObject({ status: 'REFUNDED', goods: 'written_off', money: 'paid' })
  })
})

describe('saving an inspection changes only what it is given', () => {
  it('🔴 a grade without a note keeps the note; null clears it', async () => {
    const id = await shop.ret(await shop.order(), {}, { notes: 'Zip is stiff', conditionGrade: null })
    const itemId = (await itemOf(id)).id
    await post(id, 'inspect', { items: [{ itemId, conditionGrade: 'LIKE_NEW' }] })
    expect(await itemOf(id)).toMatchObject({ conditionGrade: 'LIKE_NEW', disposition: 'SELLABLE', notes: 'Zip is stiff' })
    await post(id, 'inspect', { items: [{ itemId, notes: null }] })
    expect(await itemOf(id)).toMatchObject({ conditionGrade: 'LIKE_NEW', disposition: 'SELLABLE', notes: null })
  })

  it('🔴 the place a person chose stays when only the grade changes; the automatic one follows the grade', async () => {
    const chosen = await shop.ret(await shop.order(), {}, { conditionGrade: 'GOOD', disposition: 'QUARANTINE' })
    await post(chosen, 'inspect', { items: [{ itemId: (await itemOf(chosen)).id, conditionGrade: 'LIKE_NEW' }] })
    expect(await itemOf(chosen)).toMatchObject({ conditionGrade: 'LIKE_NEW', disposition: 'QUARANTINE' })
    const automatic = await shop.ret(await shop.order(), {}, { conditionGrade: 'GOOD', disposition: 'SELLABLE' })
    await post(automatic, 'inspect', { items: [{ itemId: (await itemOf(automatic)).id, conditionGrade: 'DAMAGED', scrapReason: 'Torn' }] })
    expect(await itemOf(automatic)).toMatchObject({ conditionGrade: 'DAMAGED', disposition: 'SCRAP', scrapReason: 'Torn' })
    await post(automatic, 'inspect', { items: [{ itemId: (await itemOf(automatic)).id, notes: 'Left sleeve' }] })
    expect(await itemOf(automatic)).toMatchObject({ conditionGrade: 'DAMAGED', disposition: 'SCRAP', scrapReason: 'Torn', notes: 'Left sleeve' })
  })

  it('refuses another return\'s item, an unknown grade, and a grade once the goods are in stock — nothing is saved', async () => {
    const [a, b] = [await shop.ret(await shop.order()), await shop.ret(await shop.order())]
    const other = (await itemOf(b)).id
    expect(await post(a, 'inspect', { items: [{ itemId: (await itemOf(a)).id, conditionGrade: 'DAMAGED' }, { itemId: other, conditionGrade: 'DAMAGED' }] })).toMatchObject({ status: 400, body: { code: 'ITEM_NOT_FOUND' } })
    expect((await itemOf(a)).conditionGrade).toBe('GOOD')
    expect(await post(a, 'inspect', { items: [{ itemId: other, conditionGrade: 'PERFECT' }] })).toMatchObject({ status: 400, body: { code: 'BAD_GRADE' } })
    await post(a, 'restock')
    expect(await post(a, 'inspect', { items: [{ itemId: (await itemOf(a)).id, conditionGrade: 'DAMAGED' }] })).toMatchObject({ status: 409, body: { code: 'ALREADY_RESTOCKED' } })
    expect(await http.send('PATCH', `/fulfillment/returns/${a}/items/${(await itemOf(a)).id}`, { conditionGrade: 'DAMAGED' })).toMatchObject({ status: 409 })
    expect(await http.send('PATCH', `/fulfillment/returns/${a}/items/${(await itemOf(a)).id}`, { notes: 'Sold again' })).toMatchObject({ status: 200 })
  })
})

describe('goods and money are two stories', () => {
  it('🔴 a refunded return is received, graded and restocked, and stays REFUNDED', async () => {
    const id = await shop.ret(await shop.order(), { status: 'REFUNDED', refundStatus: 'REFUNDED', refundedAt: new Date(), receivedAt: null }, { conditionGrade: null })
    const facts = async () => (({ status, goods, money }) => [status, goods, money])((await http.get(`/fulfillment/returns/${id}`)).body)
    expect(await facts()).toEqual(['REFUNDED', 'none', 'paid'])
    await post(id, 'receive')
    expect(await facts()).toEqual(['REFUNDED', 'arrived', 'paid'])
    await post(id, 'inspect', { items: [{ itemId: (await itemOf(id)).id, conditionGrade: 'NEW' }] })
    expect(await facts()).toEqual(['REFUNDED', 'graded', 'paid'])
    const before = await shop.stock()
    expect((await post(id, 'restock')).status).toBe(200)
    expect(await facts()).toEqual(['REFUNDED', 'in_stock', 'paid'])
    expect(await shop.stock()).toBe(before + 1)
  })

  it('"Mark received" pressed again keeps the first day and does not undo the grading', async () => {
    const id = await shop.ret(await shop.order(), { status: 'INSPECTING', receivedAt: new Date('2026-12-01T10:00:00Z'), inspectedAt: new Date('2026-12-02T10:00:00Z') })
    expect((await post(id, 'receive')).status).toBe(200)
    expect(await shop.row(id)).toMatchObject({ status: 'INSPECTING', receivedAt: new Date('2026-12-01T10:00:00Z') })
  })

  it('ticked rows: a refunded return whose goods come now is received too', async () => {
    const id = await shop.ret(await shop.order(), { status: 'REFUNDED', refundStatus: 'REFUNDED', receivedAt: null })
    expect((await http.send('POST', '/fulfillment/returns/bulk/receive', { ids: [id] })).body).toMatchObject({ ok: 1 })
    expect(await shop.row(id)).toMatchObject({ status: 'REFUNDED', receivedAt: expect.any(Date) })
  })
})

describe('a new return', () => {
  it('🔴 finds the order by the marketplace\'s number, its line and its product; the form\'s channel does not win', async () => {
    const order = await shop.order({ currencyCode: 'GBP', marketplace: 'UK' })
    const made = await create({ orderId: order.number, channel: 'AMAZON', reason: 'Too small', items: [{ sku: 'test-sku', quantity: 1 }] })
    expect(made).toMatchObject({ status: 200, body: { orderId: order.id, channel: 'EBAY', marketplace: 'UK', currencyCode: 'GBP', items: [{ sku: 'TEST-SKU', productId: PRODUCT, orderItemId: order.lineId, quantity: 1 }] } })
  })

  it('🔴 finds the product by its barcode, with an order and without one', async () => {
    const order = await shop.order()
    expect((await create({ orderId: order.id, channel: 'EBAY', items: [{ sku: '0000000000017', quantity: 1 }] })).body).toMatchObject({ items: [{ sku: 'TEST-SKU', orderItemId: order.lineId, productId: PRODUCT }] })
    expect((await create({ channel: 'SHOPIFY', items: [{ sku: '0000000000017', quantity: 1 }] })).body).toMatchObject({ orderId: null, items: [{ sku: 'TEST-SKU', productId: PRODUCT }] })
  })

  it.each([
    ['an order number nobody has', { orderId: '99-99999-99999', channel: 'EBAY', items: [{ sku: 'TEST-SKU', quantity: 1 }] }, 'ORDER_NOT_FOUND', /^Nexus has no order with the number 99-99999-99999\./],
    ['a SKU nobody knows', { channel: 'EBAY', items: [{ sku: 'NOPE', quantity: 1 }] }, 'PRODUCT_NOT_FOUND', /^Nexus knows no product with the SKU or barcode NOPE\./],
    ['Amazon without its order number', { channel: 'AMAZON', items: [{ sku: 'TEST-SKU', quantity: 1 }] }, 'ORDER_REQUIRED', /^Give the Amazon order number\./],
    ['no pieces', { channel: 'EBAY', items: [{ sku: 'TEST-SKU', quantity: 0 }] }, 'BAD_QUANTITY', /1 or more/],
  ])('🔴 refuses %s with one clear sentence, and makes nothing', async (_what, body, code, words) => {
    const before = await inside(() => shop.db.return.count())
    expect(await create(body)).toMatchObject({ status: 400, body: { code, error: expect.stringMatching(words) } })
    expect(await inside(() => shop.db.return.count())).toBe(before)
  })

  it('refuses an item the order does not have, and more pieces than are left', async () => {
    const order = await shop.order()
    expect((await create({ orderId: order.id, channel: 'EBAY', items: [{ sku: 'OTHER', quantity: 1 }] })).body).toMatchObject({ code: 'ITEM_NOT_IN_ORDER', error: `OTHER is not in order ${order.number}. Its items: TEST-SKU. No return was made.` })
    expect((await create({ orderId: order.id, channel: 'EBAY', items: [{ sku: 'TEST-SKU', quantity: 2 }] })).status).toBe(200)
    expect((await create({ orderId: order.id, channel: 'EBAY', items: [{ sku: 'TEST-SKU', quantity: 1 }] })).body).toMatchObject({ code: 'TOO_MANY', error: 'TEST-SKU: the order has 2, and 2 are in a return already. None is left. No return was made.' })
  })

  it('the same press sent twice makes one return', async () => {
    const order = await shop.order()
    const body = { orderId: order.id, channel: 'EBAY', items: [{ sku: 'TEST-SKU', quantity: 2 }] }
    const [a, b] = await Promise.all([create(body, { 'idempotency-key': 'test-press' }), create(body, { 'idempotency-key': 'test-press' })])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(a.body.id).toBe(b.body.id)
  })
})

it('🔴 every step names the signed-in person; a header names nobody', async () => {
  const id = await shop.ret(await shop.order(), { status: 'AUTHORIZED', receivedAt: null })
  await http.send('POST', `/fulfillment/returns/${id}/receive`, {}, { 'x-user-id': 'somebody-else' })
  await vi.waitFor(async () => expect((await http.get(`/fulfillment/returns/${id}/audit-log`)).body.items[0]).toMatchObject({ action: 'receive', userId: PERSON.id, userName: PERSON.name }))
})
