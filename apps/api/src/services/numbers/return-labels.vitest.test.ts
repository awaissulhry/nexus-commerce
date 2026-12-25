/**
 * What returns cost us in labels is a part of the profit with its own name (25 December 2026): the way back that we pay, and the
 * parcel with the other size of a swap. Before, no profit knew them. And a draft parcel in the recycle bin no longer hides the
 * real price of a label. The October of test-support/numbers-shop.ts: 600.00 of sales, 18.21 of profit. Real SQL (PGlite).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inShop, numbersShop, oct } from '../../test-support/numbers-shop.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { NO_FILTER, readBook, tally, total, type NumbersFilter } from './numbers.js'
import { rangeOfDays } from './period.js'

const db = () => database.client as any
const october = (filter: NumbersFilter = NO_FILTER) => inShop(() => readBook(rangeOfDays('2026-10-01', '2026-10-31', 'Europe/Rome'), filter, { now: oct(31, 23) }))
const parcel = (id: string, orderId: string, costCents: number | null, day: number, more: Record<string, unknown> = {}) =>
  db().shipment.create({ data: { id, orderId, carrierCode: 'SENDCLOUD', status: 'DELIVERED', costCents, currencyCode: 'EUR', shippedAt: oct(day), createdAt: oct(day), ...more } })
const label = (id: string, data: Record<string, unknown>) => db().return.update({ where: { id }, data })

beforeAll(async () => {
  database = await formulaDatabase()
  await numbersShop(database)
  await inShop(async () => {
    // E1 (eBay, sent by us): its real label was 5.00. A second draft was thrown into the bin before anybody bought a label for it.
    await parcel('E1-parcel', 'E1', 500, 12)
    await parcel('E1-draft', 'E1', null, 12, { status: 'DRAFT', shippedAt: null, deletedAt: oct(12) })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('the shipping of a sale', () => {
  it('🔴 is the real label, also when a draft parcel lies in the recycle bin', async () => {
    expect(total(await october()).shipping).toEqual({ eur: 500, real: 500, estimate: 0 })
  })
})

describe('labels of returns', () => {
  it('🔴 are one part of their own, on their day; every other part stays to the cent', async () => {
    const before = total(await october())
    expect(before).toMatchObject({ profit: 1321, returnLabels: { eur: 0, real: 0, estimate: 0 } })
    await inShop(async () => {
      await label('E1-back', { labelCostCents: 600, labelPaidBy: 'US', returnLabelGeneratedAt: oct(22), returnLabelUrl: 'https://example.test/label.pdf' })
      await db().order.create({ data: { id: 'SWAP', channel: 'MANUAL', channelOrderId: 'TEST-SWAP', purchaseDate: oct(23), totalPrice: '0', currencyCode: 'EUR', status: 'SHIPPED', customerName: 'Test Buyer', customerEmail: 'e1@example.test', shippingAddress: { countryCode: 'IT' }, replacesReturnId: 'E1-back' } })
      await parcel('SWAP-parcel', 'SWAP', 700, 23)
      // Not ours, not real, not bought yet.
      await label('A3-back', { labelCostCents: 900, labelPaidBy: 'BUYER', returnLabelGeneratedAt: oct(22) })
      await label('C1-back', { labelCostCents: 900, labelPaidBy: 'US', returnLabelIsTest: true, returnLabelGeneratedAt: oct(22) })
      await db().return.create({ data: { id: 'A1-back', orderId: 'A1', channel: 'AMAZON', status: 'AUTHORIZED', returnLabelGeneratedAt: oct(22) } })
    })
    const book = await october(), after = total(book)
    expect(after.returnLabels).toEqual({ eur: 1300, real: 1300, estimate: 0 })
    expect(after.profit).toBe(1321 - 1300)
    for (const part of ['sales', 'refunds', 'fees', 'shipping', 'ads', 'goods', 'notCounted', 'orders', 'pieces'] as const) expect(after[part], part).toEqual(before[part])
    expect([...tally(book, (f) => f.day, 'days')].filter(([, t]) => t.returnLabels.eur).map(([day, t]) => [day, t.returnLabels.eur])).toEqual([['2026-10-22', 600], ['2026-10-23', 700]])
    // By the channel and the market of the first order, not of the parcel of the swap.
    expect([...tally(book, (f) => `${f.channel} ${f.market}`)].filter(([, t]) => t.returnLabels.eur).map(([key, t]) => [key, t.returnLabels.eur])).toEqual([['EBAY IT', 1300]])
    expect(total(await october({ channels: [], markets: ['DE'] })).returnLabels.eur).toBe(0)
  })
  it('🔴 of a size without a cost stand in no profit, and the parts still add up', async () => {
    const before = total(await october())
    await inShop(() => db().return.create({ data: { id: 'A2-back', orderId: 'A2', channel: 'AMAZON', status: 'AUTHORIZED', labelCostCents: 200, labelPaidBy: 'US', returnLabelGeneratedAt: oct(28), items: { create: [{ sku: 'TEST-BETA-L', productId: 'beta', quantity: 1 }] } } }))
    const t = total(await october())
    expect([t.returnLabels.eur, t.notCounted, t.profit]).toEqual([1500, before.notCounted - 200, before.profit])
    expect(t.sales - t.refunds - t.fees.eur - t.shipping.eur - t.returnLabels.eur - t.ads.eur - t.goods.eur - t.notCounted).toBe(t.profit)
  })
})

describe('a label with a price and no word about who pays', () => {
  it('🔴 counts: we bought it, and nobody took it off the refund', async () => {
    const before = total(await october()).returnLabels.eur
    await inShop(() => db().return.create({ data: { id: 'NO-PAYER', orderId: 'E1', channel: 'EBAY', status: 'AUTHORIZED', labelCostCents: 450, labelPaidBy: null, returnLabelGeneratedAt: oct(25), items: { create: [{ sku: 'TEST-ALFA-M', productId: 'alfa', quantity: 1 }] } } }))
    try { expect(total(await october()).returnLabels.eur - before).toBe(450) } finally { await inShop(() => db().return.delete({ where: { id: 'NO-PAYER' } })) }
  })
})
