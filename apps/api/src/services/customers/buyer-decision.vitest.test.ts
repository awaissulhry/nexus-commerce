/**
 * "Can we ship to this buyer?" does something: a PERSON blocks the buyer, and no new label is printed for their open and new
 * orders until a person says "Ship anyway" or "Safe". A printed label goes. No score and no rule ever blocks. And the tax data a person types reaches the order that waits for its invoice.
 * Real SQL (PGlite, production schema and policies). Invented people and numbers only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { doesNotWaitWhere, hiddenWhere, notHiddenWhere, standsStill, waitRefusal, waitsWhere } from '../fulfillment/order-wait.js'
import { createAndShipOrder, shipShipments } from '../fulfillment/ship-shipment.service.js'
import { releaseOrders, snoozeOrders } from '../fulfillment/ship-queue-actions.service.js'
import { linkAndRefreshCustomerForOrder } from '../customer-cache.service.js'
import { applyOrderRiskScore } from '../order-risk.service.js'
import { setManualReviewState } from './customer-update.service.js'
import { saveTaxData, taxMissing } from './tax-data.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const HOUR = 3_600_000
let n = 0
const order = (email: string, over: Record<string, unknown> = {}) => inside(async () => {
  const { id } = await db().order.create({ data: { channel: 'SHOPIFY', channelOrderId: `T-${++n}`, marketplace: 'IT', status: 'PROCESSING', totalPrice: '25', currencyCode: 'EUR', customerName: 'Prova Persona', customerEmail: email, shippingAddress: { country_code: 'IT' }, purchaseDate: new Date(), shipByDate: new Date(Date.now() + 30 * HOUR), ...over } as never })
  await linkAndRefreshCustomerForOrder(id)
  return id
})
const read = (id: string) => inside(() => db().order.findUniqueOrThrow({ where: { id } }))
const stands = async (id: string) => standsStill(await read(id))?.reason ?? null
const buyerOf = async (id: string) => (await read(id)).customerId!
const decide = (id: string, state: string | null) => inside(() => setManualReviewState(id, state, 'user-1'))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().userProfile.create({ data: { id: 'user-1', displayName: 'Prova Titolare', email: 'titolare@example.test' } as never })
    await db().warehouse.create({ data: { id: 'wh-1', code: 'IT-PROVA', name: 'Magazzino di prova', isDefault: true } as never })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

const parcel = (orderId: string, over: Record<string, unknown> = {}) => inside(() => db().shipment.create({ data: { orderId, warehouseId: 'wh-1', carrierCode: 'MANUAL', status: 'READY_TO_PICK', ...over } as never })).then((s) => s.id)
const release = (id: string, body: Record<string, unknown> = {}) => inside(() => releaseOrders({ orderIds: [id], ...body }, 'user-1'))
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date())
const WORDS = `This buyer is blocked by Prova Titolare, on ${DAY}`

describe('a blocked buyer', () => {
  it('🔴 "Blocked" stops the open orders and every new one, and says who and when; "Safe" lets them go; another buyer is not touched', async () => {
    const [open, left, other] = [await order('a@example.test'), await order('a@example.test', { status: 'SHIPPED' }), await order('b@example.test')]
    const buyer = await buyerOf(open)
    expect(await stands(open)).toBeNull()
    await decide(buyer, 'REJECTED')
    expect([await stands(open), await stands(left), await stands(other)]).toEqual([WORDS, null, null])
    const next = await order('A@example.test')
    expect(await stands(next)).toBe(WORDS)
    await decide(buyer, 'APPROVED')
    expect([await stands(open), await stands(next), await stands(await order('a@example.test'))]).toEqual([null, null, null])
  })
  it('🔴 the doors refuse a new parcel with the words and the way out; it does not end by itself near ship-by, and an order without a ship-by time is stopped too', async () => {
    const id = await order('door@example.test', { shipByDate: new Date(Date.now() + HOUR) })
    const none = await order('door@example.test', { shipByDate: null })
    await decide(await buyerOf(id), 'REJECTED')
    expect([await stands(id), await stands(none)]).toEqual([WORDS, WORDS])
    expect(waitRefusal(await read(id))).toEqual({ status: 409, body: { error: `${WORDS}. Cancel the order, or press “Ship anyway” in the order.`, code: 'BUYER_BLOCKED', until: null, reason: WORDS } })
    const made = await inside(() => createAndShipOrder(id, 'orders-bulk'))
    expect(made).toMatchObject({ outcome: 'refused', refusal: { code: 'BUYER_BLOCKED' } })
    expect(await inside(() => db().shipment.count({ where: { orderId: id } }))).toBe(0)
  })
  it('🔴 only NEW labels: a parcel with its label is shipped as always; the one beside it without a label is not', async () => {
    const [printed, both] = [await order('p@example.test'), await order('p@example.test')]
    const one = await parcel(printed, { status: 'LABEL_PRINTED', labelUrl: 'https://example.test/1.pdf', labelPrintedAt: new Date() })
    const ready = await parcel(both, { status: 'LABEL_PRINTED', labelUrl: 'https://example.test/2.pdf' })
    const bare = await parcel(both, { splitFromShipmentId: ready })
    await decide(await buyerOf(printed), 'REJECTED')
    expect(await stands(printed)).toBeNull()
    expect((await inside(() => shipShipments([one], 'orders-bulk'))).shipped).toHaveLength(1)
    expect(await stands(both)).toBe(WORDS)
    const answer = await inside(() => shipShipments([ready, bare], 'orders-bulk'))
    expect(answer.shipped).toHaveLength(1)
    expect(answer.refused).toMatchObject([{ error: `${WORDS}. Cancel the order, or press “Ship anyway” in the order.` }])
  })
  it('🔴 a plain "Release" of many orders never ships to a blocked buyer; "Ship anyway" does, once, also when the channel sends the order again', async () => {
    await decide(await buyerOf(await order('c@example.test')), 'REJECTED')
    const id = await order('c@example.test')
    expect(await release(id)).toMatchObject({ body: { released: 0, skipped: [{ orderId: id, reason: 'BLOCKED', detail: expect.stringContaining(WORDS) }] } })
    expect(await stands(id)).toBe(WORDS)
    expect(await release(id, { shipAnyway: true })).toMatchObject({ body: { released: 1, skipped: [] } })
    await inside(() => linkAndRefreshCustomerForOrder(id))
    expect(await stands(id)).toBeNull()
    expect(await stands(await order('c@example.test')), 'the next order waits again').toBe(WORDS)
    expect((await inside(() => db().auditLog.findMany({ where: { entityId: id, action: { startsWith: 'order.block' } }, orderBy: { createdAt: 'asc' }, select: { action: true, userId: true } })))).toEqual([{ action: 'order.block', userId: 'system:buyer-blocked' }, { action: 'order.block.end', userId: 'user-1' }])
  })
  it('hiding it from the queue does not cover the block', async () => {
    const id = await order('hide@example.test')
    await decide(await buyerOf(id), 'REJECTED')
    expect(await inside(() => snoozeOrders({ orderIds: [id], until: new Date(Date.now() + 5 * HOUR).toISOString() }, 'user-1'))).toMatchObject({ body: { snoozed: 0, skipped: [{ reason: 'BLOCKED' }] } })
    expect(await stands(id)).toBe(WORDS)
  })
  it('the lists: a blocked order is out of the Ship queue; the four questions agree with the one function', async () => {
    const [id, free] = [await order('list@example.test'), await order('listfree@example.test')]
    await decide(await buyerOf(id), 'REJECTED')
    const now = new Date()
    const found = (where: object) => inside(() => db().order.findMany({ where: { AND: [{ id: { in: [id, free] } }, where] }, select: { id: true } })).then((rows) => rows.map((r) => r.id))
    expect([await found(hiddenWhere(now)), await found(notHiddenWhere(now)), await found(waitsWhere(now)), await found(doesNotWaitWhere(now))]).toEqual([[id], [free], [id], [free]])
  })
  it('"Safe" gives a waiting parcel its wait back: the question about the size still stands', async () => {
    const id = await order('d@example.test')
    const until = new Date(Date.now() + 10 * HOUR)
    await inside(() => db().order.update({ where: { id }, data: { shipSnoozeKind: 'SIZE_CHECK', shipSnoozedUntil: until, shipSnoozeRunId: 'run-9', shipSnoozedBy: 'system:automation' } }))
    await decide(await buyerOf(id), 'REJECTED')
    expect(await stands(id)).toBe(WORDS)
    await decide(await buyerOf(id), 'APPROVED')
    expect(await read(id)).toMatchObject({ shipSnoozeKind: 'SIZE_CHECK', shipSnoozedUntil: until, shipSnoozeRunId: 'run-9', shipSnoozedBy: 'system:automation' })
  })
  it('a buyer joined into another one is decided together with them', async () => {
    const [one, two] = [await order('e1@example.test'), await order('e2@example.test')]
    const [root, joined] = [await buyerOf(one), await buyerOf(two)]
    await inside(() => db().customer.update({ where: { id: joined }, data: { joinedIntoId: root } }))
    await decide(joined, 'REJECTED')
    expect([await stands(one), await stands(two), await stands(await order('e2@example.test'))]).toEqual([WORDS, WORDS, WORDS])
  })
  it('🔴 a score never blocks: the riskiest order only asks for a look, and its parcel may go', async () => {
    const id = await order('risk@example.test', { totalPrice: '9000', shippingAddress: { country_code: 'BR' } })
    await inside(() => db().order.update({ where: { id }, data: { customerName: 'x' } }))
    await inside(() => applyOrderRiskScore(id))
    const buyer = await inside(async () => db().customer.findUniqueOrThrow({ where: { id: (await db().order.findUniqueOrThrow({ where: { id } })).customerId! } }))
    expect(['PENDING', null]).toContain(buyer.manualReviewState)
    expect(await stands(id)).toBeNull()
  })
  it('🔴 an old mark "Rejected" without a person and a day behind it stops nothing: no open order, no new one', async () => {
    const first = await order('old-mark@example.test')
    await inside(() => db().customer.updateMany({ where: { email: 'old-mark@example.test' }, data: { manualReviewState: 'REJECTED' } }))
    const next = await order('old-mark@example.test')
    expect([await stands(first), await stands(next), waitRefusal(await read(next))]).toEqual([null, null, null])
    // Nobody signed in stands behind this one either.
    const buyer = await buyerOf(next)
    await inside(() => setManualReviewState(buyer, 'REJECTED', null))
    expect(await stands(next)).toBeNull()
  })
  it('🔴 "Block this buyer" turns the old mark into a real block; "Take the mark away" leaves nothing behind', async () => {
    const id = await order('old-mark2@example.test')
    await inside(() => db().customer.updateMany({ where: { email: 'old-mark2@example.test' }, data: { manualReviewState: 'REJECTED' } }))
    await decide(await buyerOf(id), 'REJECTED')
    expect(await stands(id)).toBe(WORDS)
    await decide(await buyerOf(id), null)
    expect([await stands(id), (await inside(() => db().customer.findFirstOrThrow({ where: { email: 'old-mark2@example.test' } }))).manualReviewState]).toEqual([null, null])
  })
})

describe('the risk of an order', () => {
  const score = (id: string) => inside(async () => { await applyOrderRiskScore(id); return db().orderRiskScore.findUniqueOrThrow({ where: { orderId: id } }) })
  it('🔴 5,000 crowns are not 5,000 euro', async () => {
    await inside(() => db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'SEK', rate: '11.5', asOf: new Date(Date.now() - 24 * HOUR) } as never }))
    expect((await score(await order('sek@example.test', { totalPrice: '5000', currencyCode: 'SEK' }))).reasons).toEqual([])
    expect((await score(await order('eur@example.test', { totalPrice: '5000' }))).reasons).toEqual(['First order €5000.00 from new customer'])
  })
  it('🔴 an import of a year of old orders is not "many orders in one day"', async () => {
    const ids: string[] = []
    for (let month = 1; month <= 4; month++) ids.push(await order('old@example.test', { purchaseDate: new Date(Date.now() - month * 30 * 24 * HOUR), status: 'DELIVERED' }))
    expect((await score(ids[0])).reasons).toEqual([])
    const today = [await order('fast@example.test'), await order('fast@example.test'), await order('fast@example.test')]
    expect((await score(today[2])).reasons).toEqual(['3 orders in 24 hours'])
  })
})

describe('tax data', () => {
  const save = (id: string, body: Record<string, unknown>) => inside(() => saveTaxData(id, body, 'user-1'))
  it('🔴 reaches the order that waits for its invoice; an order with an invoice, and a cancelled one, keep what they have', async () => {
    const [waits, done, off] = [await order('co@example.test', { fiscalKind: 'B2B' }), await order('co@example.test', { status: 'DELIVERED' }), await order('co@example.test', { status: 'CANCELLED' })]
    await inside(() => db().fiscalInvoice.create({ data: { orderId: done, issuer: 'TEST', fiscalYear: 2026, sequenceNumber: 1, invoiceNumber: '00001/2026', issuedAt: new Date() } as never }))
    expect(await save(await buyerOf(waits), { partitaIva: 'IT 00743110157', codiceDestinatario: 'abc1234', fiscalKind: 'B2B' })).toMatchObject({ status: 200, body: { partitaIva: '00743110157', codiceDestinatario: 'ABC1234', orders: 1 } })
    expect((await read(waits)).partitaIva).toBe('00743110157')
    expect([(await read(done)).partitaIva, (await read(off)).partitaIva]).toEqual([null, null])
  })
  it('🔴 an old order never becomes a company order by itself; only the one the page names', async () => {
    const [left, named, open] = [await order('old-co@example.test', { status: 'DELIVERED' }), await order('old-co@example.test', { status: 'DELIVERED' }), await order('old-co@example.test')]
    const id = await buyerOf(open), tax = { partitaIva: '00743110157', codiceDestinatario: 'ABC1234', fiscalKind: 'B2B' }
    expect(await inside(() => saveTaxData(id, tax, 'user-1', { orderId: named }))).toMatchObject({ body: { orders: 2 } })
    expect([(await read(left)).partitaIva, (await read(named)).partitaIva, (await read(open)).partitaIva]).toEqual([null, '00743110157', '00743110157'])
  })
  it('says what is wrong in the field, and stores nothing then', async () => {
    const id = await buyerOf(await order('bad@example.test'))
    expect(await save(id, { partitaIva: '00743110158' })).toMatchObject({ status: 400, body: { field: 'partitaIva' } })
    expect(await save(id, { codiceDestinatario: 'ABC' })).toMatchObject({ status: 400, body: { field: 'codiceDestinatario' } })
    expect(await save(id, { pecEmail: 'nothing' })).toMatchObject({ status: 400, body: { field: 'pecEmail' } })
    expect((await inside(() => db().customer.findUniqueOrThrow({ where: { id } }))).partitaIva).toBeNull()
  })
  it('what a company still needs: the VAT number, and one of SDI code or PEC; a person needs nothing', () => {
    expect([taxMissing({}, true), taxMissing({ partitaIva: '1' }, true), taxMissing({ partitaIva: '1', pecEmail: 'a@b.it' }, true), taxMissing({}, false)]).toEqual([['partitaIva', 'invoiceAddress'], ['invoiceAddress'], [], []])
  })
})
