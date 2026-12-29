/**
 * Amazon's money records of an order (24 December 2026). An order that leaves in two parcels has two sales records, and an
 * order that is refunded in two parts has two refund records. Only the first one was kept: the second was "there already",
 * because a record was known by its order alone. So fees and refunds of these orders were too low, for good.
 *
 * Real SQL (PGlite, production schema); Amazon itself is a mock.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inShop } from '../test-support/numbers-shop.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
const amazon = vi.hoisted(() => ({ events: { orderEvents: [] as unknown[], refundEvents: [] as unknown[] } }))
vi.mock('./marketplaces/amazon.service.js', () => ({ AmazonService: class { isConfigured = async () => true; fetchFinancialEvents = async () => amazon.events } }))
const { recordsToAdd, syncFinancialEvents } = await import('./amazon-financial-events.service.js')
const { getRealAmazonFeeRates } = await import('./amazon-real-fees.service.js')

const eur = (n: number) => ({ CurrencyCode: 'EUR', CurrencyAmount: n })
const sale = (PostedDate: string, principal: number, tax: number, fee: number, AmazonOrderId = 'TEST-900') => ({ AmazonOrderId, PostedDate, ShipmentItemList: [{ ItemChargeList: [{ ChargeType: 'Principal', ChargeAmount: eur(principal) }, { ChargeType: 'Tax', ChargeAmount: eur(tax) }], ItemFeeList: [{ FeeType: 'Commission', FeeAmount: eur(-fee) }] }] })
const back = (PostedDate: string, principal: number, tax: number, AmazonOrderId = 'TEST-900') => ({ AmazonOrderId, PostedDate, ShipmentItemAdjustmentList: [{ ItemChargeAdjustmentList: [{ ChargeType: 'Principal', ChargeAmount: eur(-principal) }, { ChargeType: 'Tax', ChargeAmount: eur(-tax) }], ItemFeeAdjustmentList: [{ FeeType: 'Commission', FeeAmount: eur(1.5) }, { FeeType: 'RefundCommission', FeeAmount: eur(-0.3) }] }] })
const sync = () => inShop(() => syncFinancialEvents(new Date('2026-10-01'), new Date('2026-10-31')))
const rows = (transactionType: string) => inShop(() => database.client.financialTransaction.findMany({ where: { transactionType }, orderBy: { transactionDate: 'asc' } }))

beforeAll(async () => {
  database = await formulaDatabase()
  for (const channelOrderId of ['TEST-900', 'TEST-901'])
    await inShop(() => database.client.order.create({ data: { channel: 'AMAZON', channelOrderId, marketplace: 'IT', status: 'DELIVERED', totalPrice: '61.00', currencyCode: 'EUR', customerName: 'Test', customerEmail: 't@example.test', shippingAddress: {}, purchaseDate: new Date() } as never }))
}, 180_000)
afterAll(async () => { await database?.close() }, 60_000)

it('🔴 keeps every record of an order, and none twice', async () => {
  amazon.events = { orderEvents: [sale('2026-10-05T08:00:00Z', 30, 6.6, 4.5), sale('2026-10-06T09:00:00Z', 20, 4.4, 3)], refundEvents: [back('2026-10-20T10:00:00Z', 10, 2.2), back('2026-10-22T11:00:00Z', 5, 1.1)] }
  await sync()
  await sync()
  expect((await rows('Order')).map((r) => [Number(r.amount), Number(r.amazonFee)])).toEqual([[36.6, 4.5], [24.4, 3]])
  expect((await rows('Refund')).map((r) => Number(r.amount))).toEqual([-10, -5])
})

it('🔴 a refund record says its VAT, and which fee came back and which was taken', async () => {
  expect((await rows('Refund'))[0].amazonMetadata).toMatchObject({ isRefund: true, tax: 2.2, feeBack: 1.5, feeTaken: 0.3 })
})

it('🔴 keeps two records of the same second and the same amount, and a new read adds nothing', async () => {
  const at = '2026-10-25T10:00:00Z'
  amazon.events = { orderEvents: [sale(at, 30, 6.6, 4.5, 'TEST-901'), sale(at, 30, 6.6, 4.5, 'TEST-901')], refundEvents: [back(at, 10, 2.2, 'TEST-901'), back(at, 10, 2.2, 'TEST-901'), back(at, 7, 1.54, 'TEST-901')] }
  const own = async (type: string) => (await inShop(() => database.client.financialTransaction.findMany({ where: { transactionType: type, amazonTransactionId: 'TEST-901' }, orderBy: { amount: 'asc' } }))).map((r) => Number(r.amount))
  expect(await sync()).toMatchObject({ txCreated: 5, txSkipped: 0 })
  expect(await sync()).toMatchObject({ txCreated: 0, txSkipped: 5 })
  expect([await own('Order'), await own('Refund')]).toEqual([[36.6, 36.6], [-10, -10, -7]])
})

it('counts record by record against the stored rows', () => {
  const [a, b] = ['2026-10-25T10:00:00Z', '2026-10-25T10:00:01Z'].map((at) => new Date(at))
  const r = (transactionDate: Date, amount: number) => ({ transactionDate, amount })
  expect(recordsToAdd([r(a, 5), r(a, 5), r(b, 5)], [r(a, 5)])).toEqual([r(a, 5), r(b, 5)])
  // Older code left the discount in: the same record has another amount today. It is not a new one.
  expect(recordsToAdd([r(a, 5), r(a, 9)], [r(a, 9), r(a, 6)])).toEqual([])
  // A row of 0.00 that an old fault left behind does not hide the real record.
  expect(recordsToAdd([r(a, 5)], [r(a, 0)])).toEqual([r(a, 5)])
  expect(recordsToAdd([r(a, 0)], [r(a, 0)])).toEqual([])
})

it('an order with two sales records is one order in the fee rates', async () => {
  const rates = await inShop(() => getRealAmazonFeeRates(90))
  expect(rates.blended).toMatchObject({ orders: 2 })
  expect(rates.blended.totalFees).toBe(16.5)
})
