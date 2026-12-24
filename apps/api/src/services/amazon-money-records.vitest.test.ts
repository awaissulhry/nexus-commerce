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
const { syncFinancialEvents } = await import('./amazon-financial-events.service.js')

const eur = (n: number) => ({ CurrencyCode: 'EUR', CurrencyAmount: n })
const sale = (PostedDate: string, principal: number, tax: number, fee: number) => ({ AmazonOrderId: 'TEST-900', PostedDate, ShipmentItemList: [{ ItemChargeList: [{ ChargeType: 'Principal', ChargeAmount: eur(principal) }, { ChargeType: 'Tax', ChargeAmount: eur(tax) }], ItemFeeList: [{ FeeType: 'Commission', FeeAmount: eur(-fee) }] }] })
const back = (PostedDate: string, principal: number, tax: number) => ({ AmazonOrderId: 'TEST-900', PostedDate, ShipmentItemAdjustmentList: [{ ItemChargeAdjustmentList: [{ ChargeType: 'Principal', ChargeAmount: eur(-principal) }, { ChargeType: 'Tax', ChargeAmount: eur(-tax) }], ItemFeeAdjustmentList: [{ FeeType: 'Commission', FeeAmount: eur(1.5) }, { FeeType: 'RefundCommission', FeeAmount: eur(-0.3) }] }] })
const sync = () => inShop(() => syncFinancialEvents(new Date('2026-10-01'), new Date('2026-10-31')))
const rows = (transactionType: string) => inShop(() => database.client.financialTransaction.findMany({ where: { transactionType }, orderBy: { transactionDate: 'asc' } }))

beforeAll(async () => {
  database = await formulaDatabase()
  await inShop(() => database.client.order.create({ data: { channel: 'AMAZON', channelOrderId: 'TEST-900', marketplace: 'IT', status: 'DELIVERED', totalPrice: '61.00', currencyCode: 'EUR', customerName: 'Test', customerEmail: 't@example.test', shippingAddress: {} } as never }))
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
