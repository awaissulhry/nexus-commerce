/**
 * The two nightly reads of money records, Amazon's and eBay's (the jobs themselves, only the channels are played). They asked for
 * "yesterday" once a night: one night without a run, or a record that a channel posts a day late, and the refunds and fees of that
 * day never came in. Now each night asks for the last three days; what is stored already is not stored again.
 *
 * Real SQL (PGlite, production schema). The nights lie around the end of a year.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inShop } from '../test-support/numbers-shop.js'

vi.setConfig({ testTimeout: 60_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
const shop = vi.hoisted(() => ({ sales: [] as any[], refunds: [] as any[], ebay: [] as any[], pages: [] as string[] }))
/** Amazon gives what it posted between the two moments; a record without its day it would give each time. */
vi.mock('./marketplaces/amazon.service.js', () => ({ AmazonService: class {
  isConfigured = async () => true
  fetchFinancialEvents = async (from: Date, to: Date) => {
    const inside = (e: { PostedDate?: string }) => !e.PostedDate || (new Date(e.PostedDate) >= from && new Date(e.PostedDate) < to)
    return { orderEvents: shop.sales.filter(inside), refundEvents: shop.refunds.filter(inside) }
  }
} }))
vi.mock('./connection-resolver.service.js', async (original) => ({ ...(await original<object>()), tryResolveConnection: async () => ({ id: 'test-connection' }) }))
/** eBay: at most 200 on a page, the next one by a NUMBER of rows to leave out; "next" is a whole address. */
vi.mock('./cx/connectors/ebay/client.js', async (original) => ({ ...(await original<object>()), ebayFetch: async (_id: string, address: string) => {
  const url = new URL(address), offset = url.searchParams.get('offset') ?? '0', limit = Number(url.searchParams.get('limit'))
  shop.pages.push(offset)
  if (!/^\d+$/.test(offset)) return new Response('{"errors":[{"message":"Invalid offset"}]}', { status: 400 })
  const [from, to] = /\[(.+)\.\.(.+)\]/.exec(url.searchParams.get('filter')!)!.slice(1).map((at) => new Date(at))
  const all = shop.ebay.filter((t) => new Date(t.transactionDate) >= from && new Date(t.transactionDate) <= to)
  if (!all.length) return new Response('', { status: 200 })
  const at = Number(offset), more = at + limit < all.length
  return Response.json({ transactions: all.slice(at, at + limit), total: all.length, ...(more ? { next: `https://ebay.example.test/transaction?limit=${limit}&offset=${at + limit}` } : {}) })
} }))
const { runFinancialSync } = await import('../jobs/amazon-financial-sync.job.js')
const { runEbayFinancialSync } = await import('../jobs/ebay-financial-sync.job.js')

const eur = (n: number) => ({ CurrencyCode: 'EUR', CurrencyAmount: n })
const sale = (PostedDate: string | undefined, principal: number, fee: number, AmazonOrderId = 'TEST-A-1') => ({ AmazonOrderId, PostedDate, ShipmentItemList: [{ ItemChargeList: [{ ChargeType: 'Principal', ChargeAmount: eur(principal) }], ItemFeeList: [{ FeeType: 'Commission', FeeAmount: eur(-fee) }] }] })
const back = (PostedDate: string | undefined, principal: number, AmazonOrderId = 'TEST-A-1') => ({ AmazonOrderId, PostedDate, ShipmentItemAdjustmentList: [{ ItemChargeAdjustmentList: [{ ChargeType: 'Principal', ChargeAmount: eur(-principal) }] }] })
/** `value` = the order before the fees; eBay's `amount` is what is left after them. */
const ebay = (transactionId: string, transactionType: 'SALE' | 'REFUND', transactionDate: string, value: string, fee = '0') => ({ transactionId, transactionType, transactionDate, transactionStatus: 'PAYOUT', orderId: 'TEST-E-1', amount: { value: (Number(value) - Number(fee)).toFixed(2), currency: 'EUR' }, totalFeeBasisAmount: { value, currency: 'EUR' }, totalFeeAmount: { value: fee, currency: 'EUR' } })

/** One night, at the hour of the two jobs. */
const night = async (day: string) => { vi.setSystemTime(new Date(`${day}T02:00:00Z`)); await inShop(runFinancialSync); vi.setSystemTime(new Date(`${day}T03:30:00Z`)); await inShop(runEbayFinancialSync) }
const stored = async (channel: 'AMAZON' | 'EBAY', transactionType: 'Order' | 'Refund') =>
  (await inShop(() => database.client.financialTransaction.findMany({ where: { transactionType, order: { channel } }, orderBy: [{ transactionDate: 'asc' }, { amount: 'desc' }] })) as any[]).map((r) => [r.transactionDate.toISOString().slice(0, 16), Number(r.amount), Number(channel === 'EBAY' ? r.ebayFee : r.amazonFee)])

beforeAll(async () => {
  database = await formulaDatabase()
  await inShop(() => database.client.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'test', externalAccountId: 'TEST-SELLER', isActive: true, isPrimary: true } as never }))
  for (const [channel, channelOrderId] of [['AMAZON', 'TEST-A-1'], ['EBAY', 'TEST-E-1']])
    await inShop(() => database.client.order.create({ data: { channel, channelOrderId, marketplace: 'IT', status: 'DELIVERED', totalPrice: '61.00', currencyCode: 'EUR', customerName: 'Test', customerEmail: 't@example.test', shippingAddress: {}, purchaseDate: new Date() } as never }))
}, 180_000)
beforeEach(async () => { vi.useFakeTimers({ toFake: ['Date'] }); Object.assign(shop, { sales: [], refunds: [], ebay: [], pages: [] }); await inShop(() => database.client.financialTransaction.deleteMany()) })
afterEach(() => { vi.useRealTimers() })
afterAll(async () => { await database?.close() }, 60_000)

it('🔴 a refund of 31 December that a channel posts a day late is read, once', async () => {
  await night('2027-01-01')
  shop.refunds = [back('2026-12-31T20:00:00Z', 10)]
  shop.ebay = [ebay('TEST-T-1', 'REFUND', '2026-12-31T20:00:00Z', '10.00')]
  for (const day of ['2027-01-02', '2027-01-03', '2027-01-04']) await night(day)
  expect(await stored('AMAZON', 'Refund')).toEqual([['2026-12-31T20:00', -10, 0]])
  expect(await stored('EBAY', 'Refund')).toEqual([['2026-12-31T20:00', -10, 0]])
})

it('🔴 a night without a run loses nothing', async () => {
  shop.sales = [sale('2026-12-31T09:00:00Z', 30, 4.5)]
  shop.ebay = [ebay('TEST-T-2', 'SALE', '2026-12-31T09:00:00Z', '30.00', '3.90')]
  await night('2027-01-02') // nobody ran on 1 January
  expect([await stored('AMAZON', 'Order'), await stored('EBAY', 'Order')]).toEqual([[['2026-12-31T09:00', 30, 4.5]], [['2026-12-31T09:00', 30, 3.9]]])
})

it('two records of one order with the same sum are two, also in the same second, and three nights keep them two', async () => {
  const [at, later] = ['2026-12-30T10:00:00Z', '2026-12-30T18:00:00Z']
  shop.sales = [sale(at, 30, 4.5), sale(at, 30, 4.5), sale(later, 30, 4.5)]
  shop.refunds = [back(at, 10), back(at, 10), back(later, 10)]
  shop.ebay = [ebay('TEST-T-3', 'REFUND', at, '10.00'), ebay('TEST-T-4', 'REFUND', at, '10.00'), ebay('TEST-T-5', 'SALE', at, '30.00', '3.90'), ebay('TEST-T-6', 'SALE', at, '30.00', '3.90')]
  for (const day of ['2026-12-31', '2027-01-01', '2027-01-02']) await night(day)
  const [early, late] = ['2026-12-30T10:00', '2026-12-30T18:00']
  expect(await stored('AMAZON', 'Order')).toEqual([[early, 30, 4.5], [early, 30, 4.5], [late, 30, 4.5]])
  expect(await stored('AMAZON', 'Refund')).toEqual([[early, -10, 0], [early, -10, 0], [late, -10, 0]])
  expect(await stored('EBAY', 'Refund')).toEqual([[early, -10, 0], [early, -10, 0]])
  expect(await stored('EBAY', 'Order')).toEqual([[early, 30, 3.9], [early, 30, 3.9]])
})

it('a second refund of the same sum that comes a night later is not taken for the first one', async () => {
  shop.refunds = [back('2026-12-30T10:00:00Z', 10)]
  shop.ebay = [ebay('TEST-T-7', 'REFUND', '2026-12-30T10:00:00Z', '10.00')]
  await night('2026-12-31')
  shop.refunds.push(back('2026-12-31T10:00:00Z', 10))
  shop.ebay.push(ebay('TEST-T-8', 'REFUND', '2026-12-31T10:00:00Z', '10.00'))
  await night('2027-01-01')
  for (const channel of ['AMAZON', 'EBAY'] as const) expect(await stored(channel, 'Refund')).toEqual([['2026-12-30T10:00', -10, 0], ['2026-12-31T10:00', -10, 0]])
})

it('🔴 an Amazon record without its day is stored once, not once a night; two of the same sum are two', async () => {
  shop.refunds = [back(undefined, 10)]
  for (const day of ['2027-01-01', '2027-01-02']) await night(day)
  expect((await stored('AMAZON', 'Refund')).map((r) => r[1])).toEqual([-10])
  shop.refunds = [back(undefined, 10), back(undefined, 10), back(undefined, 7)]
  for (const day of ['2027-01-03', '2027-01-04']) await night(day)
  expect((await stored('AMAZON', 'Refund')).map((r) => r[1]).sort()).toEqual([-10, -10, -7])
})

it('🔴 three busy days on eBay stand on more than one page: all of them are read', async () => {
  shop.ebay = Array.from({ length: 230 }, (_, i) => ebay(`TEST-P-${i}`, 'REFUND', new Date(Date.UTC(2026, 11, 30, 0, i)).toISOString(), '1.00'))
  await night('2027-01-01')
  expect([(await stored('EBAY', 'Refund')).length, shop.pages]).toEqual([230, ['0', '200']])
})

it('🔴 two reads of eBay at the same moment store a record once', async () => {
  shop.ebay = [ebay('TEST-T-9', 'REFUND', '2026-12-31T10:00:00Z', '10.00')]
  vi.setSystemTime(new Date('2027-01-01T03:30:00Z'))
  await Promise.all([inShop(runEbayFinancialSync), inShop(runEbayFinancialSync)])
  expect(await stored('EBAY', 'Refund')).toHaveLength(1)
})
