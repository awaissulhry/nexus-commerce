/**
 * "Can we ship to this buyer?" does something: a blocked buyer's parcels stand still, the open ones and every new one, and
 * go again when the buyer is safe. And the tax data a person types reaches the order that waits for its invoice.
 * Real SQL (PGlite, production schema and policies). Invented people and numbers only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { waitOf } from '../fulfillment/order-wait.js'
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
const stands = async (id: string) => waitOf(await read(id))?.reason ?? null
const buyerOf = async (id: string) => (await read(id)).customerId!
const decide = (id: string, state: string | null) => inside(() => setManualReviewState(id, state, 'user-1'))

beforeAll(async () => { database = await formulaDatabase() }, 180_000)
afterAll(async () => { await database?.close() })

describe('a blocked buyer', () => {
  it('🔴 "Blocked" stops the open parcels and every new one; "Safe" lets them go; another buyer is not touched', async () => {
    const [open, left, other] = [await order('a@example.test'), await order('a@example.test', { status: 'SHIPPED' }), await order('b@example.test')]
    const buyer = await buyerOf(open)
    expect(await stands(open)).toBeNull()
    await decide(buyer, 'REJECTED')
    expect([await stands(open), await stands(left), await stands(other)]).toEqual(['You blocked this buyer. Ship or cancel by hand', null, null])
    const next = await order('A@example.test')
    expect(await stands(next)).toMatch(/You blocked this buyer/)
    await decide(buyer, 'APPROVED')
    expect([await stands(open), await stands(next), await stands(await order('a@example.test'))]).toEqual([null, null, null])
  })
  it('a parcel a person released stays free when the channel sends the order again', async () => {
    await decide(await buyerOf(await order('c@example.test')), 'REJECTED')
    const id = await order('c@example.test')
    const { releaseOrders } = await import('../fulfillment/ship-queue-actions.service.js')
    await inside(() => releaseOrders({ orderIds: [id] }, 'user-1'))
    await inside(() => linkAndRefreshCustomerForOrder(id))
    expect(await stands(id)).toBeNull()
  })
  it('"Safe" ends only what the block stopped: a wait for the size stays', async () => {
    const id = await order('d@example.test')
    await inside(() => db().order.update({ where: { id }, data: { shipSnoozeKind: 'SIZE_CHECK', shipSnoozedUntil: new Date(Date.now() + 10 * HOUR), shipSnoozeRunId: 'run-9' } }))
    await decide(await buyerOf(id), 'APPROVED')
    expect(await stands(id)).toMatch(/size/)
  })
  it('a buyer joined into another one is stopped with them', async () => {
    const [one, two] = [await order('e1@example.test'), await order('e2@example.test')]
    const [root, joined] = [await buyerOf(one), await buyerOf(two)]
    await inside(() => db().customer.update({ where: { id: joined }, data: { joinedIntoId: root } }))
    await decide(joined, 'REJECTED')
    expect([await stands(one), await stands(two), await stands(await order('e2@example.test'))].every((words) => /You blocked/.test(words ?? ''))).toBe(true)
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
