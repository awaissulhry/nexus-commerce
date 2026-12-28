/**
 * The nightly read of eBay's money list, on real SQL (PGlite) against a made-up eBay that answers as eBay's contract says: without the
 * market in the header it takes EBAY_US, and there is nothing. No network; every name and number is made up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
interface Tx { transactionId: string; transactionType: string; transactionStatus: string; transactionDate: string; orderId?: string; amount: object; totalFeeAmount?: object; totalFeeBasisAmount?: object; bookingEntry?: string; feeType?: string }
const ebay = vi.hoisted(() => ({ asked: [] as Array<{ account: string; market: string; filter: string }>, lists: new Map<string, unknown[]>(), broken: new Set<string>() }))
vi.mock('./cx/connectors/ebay/client.js', async (original) => ({
  ...(await original<object>()),
  ebayFetch: async (account: string, address: string, options: { marketplaceId?: string } = {}) => {
    const url = new URL(address), market = options.marketplaceId ?? 'EBAY_US', key = `${account}/${market}`
    ebay.asked.push({ account, market, filter: url.searchParams.get('filter') ?? '' })
    if (ebay.broken.has(key)) return new Response('{"errors":[{"errorId":1}]}', { status: 403 })
    const rows = ebay.lists.get(key) ?? [], from = Number(url.searchParams.get('offset') ?? 0), page = rows.slice(from, from + Number(url.searchParams.get('limit')))
    return page.length ? Response.json({ transactions: page, total: rows.length, ...(from + page.length < rows.length ? { next: 'https://example.test/next' } : {}) }) : new Response('', { status: 200 })
  },
}))
import { FIRST_READ_DAYS, sumsOf, syncEbayFinancialEvents, syncLastDaysEbayFinancials } from './ebay-financial-events.service.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const eur = (value: string) => ({ value, currency: 'EUR' })
const sale = (id: string, orderId: string, more: Partial<Tx> = {}): Tx => ({ transactionId: id, transactionType: 'SALE', transactionStatus: 'PAYOUT', transactionDate: new Date(Date.now() - 86_400_000).toISOString(), orderId, amount: eur('88.00'), totalFeeAmount: eur('12.00'), totalFeeBasisAmount: eur('100.00'), bookingEntry: 'CREDIT', ...more })
const account = (id: string, isPrimary = false) => db().channelConnection.create({ data: { id, channelType: 'EBAY', managedBy: 'oauth', isActive: true, isPrimary, authStatus: 'connected', displayName: id, externalAccountId: `user-${id}` } as never })
const order = (channelOrderId: string) => db().order.create({ data: { channel: 'EBAY', marketplace: 'IT', channelOrderId, status: 'SHIPPED', currencyCode: 'EUR', totalPrice: '100.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {} } as never })
const rows = async () => (await inside(() => db().financialTransaction.findMany({ orderBy: { ebayTransactionId: 'asc' } }))).map((r) => [r.ebayTransactionId, r.transactionType, Number(r.grossRevenue), Number(r.ebayFee), Number(r.netRevenue)])
const now = new Date(), dayAgo = new Date(now.getTime() - 86_400_000)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await account('main', true); await account('second')
    await db().marketplace.deleteMany({ where: { channel: 'EBAY' } })
    for (const code of ['IT', 'DE', 'UK']) await db().marketplace.create({ data: { channel: 'EBAY', code, name: `eBay ${code}`, marketplaceId: code === 'UK' ? null : `EBAY_${code}`, region: 'EU', currency: 'EUR', language: 'it', isActive: true } as never })
    await order('11-1'); await order('11-2'); await order('11-3')
  })
}, 180_000)
beforeEach(async () => { ebay.asked.length = 0; ebay.lists.clear(); ebay.broken.clear(); await inside(() => db().financialTransaction.deleteMany()) })
afterAll(async () => { await database?.close() }, 30_000)

describe('the money list of eBay', () => {
  it('🔴 names the market, for every own account: without it eBay looks in the United States and finds nothing', async () => {
    ebay.lists.set('main/EBAY_IT', [sale('T-1', '11-1')])
    ebay.lists.set('second/EBAY_DE', [sale('T-2', '11-2')])
    expect(await inside(() => syncEbayFinancialEvents(dayAgo, now))).toMatchObject({ txFetched: 2, txCreated: 2, accounts: 2, failedLists: 0 })
    expect(ebay.asked.map((a) => `${a.account}/${a.market}`).sort()).toEqual(['main/EBAY_DE', 'main/EBAY_GB', 'main/EBAY_IT', 'second/EBAY_DE', 'second/EBAY_GB', 'second/EBAY_IT'])
  })
  it('the same transaction from two markets, and the same read again: one row', async () => {
    for (const market of ['EBAY_IT', 'EBAY_DE', 'EBAY_GB']) ebay.lists.set(`main/${market}`, [sale('T-1', '11-1')])
    expect(await inside(() => syncEbayFinancialEvents(dayAgo, now))).toMatchObject({ txFetched: 1, txCreated: 1 })
    expect(await inside(() => syncEbayFinancialEvents(dayAgo, now))).toMatchObject({ txFetched: 1, txCreated: 0 })
    expect(await rows()).toHaveLength(1)
  })
  it('🔴 eBay’s amount is after the fee: the fee is not taken off twice', async () => {
    ebay.lists.set('main/EBAY_IT', [
      sale('A-sale', '11-1'),
      sale('B-refund', '11-1', { transactionType: 'REFUND', bookingEntry: 'DEBIT', amount: eur('44.00'), totalFeeAmount: eur('6.00'), totalFeeBasisAmount: eur('50.00') }),
      sale('C-fee', '11-2', { transactionType: 'NON_SALE_CHARGE', bookingEntry: 'DEBIT', feeType: 'FINAL_VALUE_FEE', amount: eur('11.50'), totalFeeAmount: undefined, totalFeeBasisAmount: undefined }),
      sale('D-ad', '11-2', { transactionType: 'NON_SALE_CHARGE', bookingEntry: 'DEBIT', feeType: 'AD_FEE', amount: eur('3.00') }),
      sale('E-unknown-order', '99-9'),
    ])
    expect(await inside(() => syncEbayFinancialEvents(dayAgo, now))).toMatchObject({ txFetched: 5, txCreated: 3, txSkipped: 2 })
    expect(await rows()).toEqual([['A-sale', 'Order', 100, 12, 88], ['B-refund', 'Refund', -50, -6, -44], ['C-fee', 'Order', 0, 11.5, -11.5]])
  })
  it('an answer without the sum before the fees: it is worked out', () => {
    expect(sumsOf({ transactionType: 'SALE', amount: eur('88.10'), totalFeeAmount: eur('11.90') })).toEqual({ gross: 100, fee: 11.9, net: 88.1 })
    expect(sumsOf({ transactionType: 'SALE', amount: eur('20.00') })).toEqual({ gross: 20, fee: 0, net: 20 })
  })
  it('one list that does not come stops no other one; when none comes the run is a failure', async () => {
    ebay.broken.add('second/EBAY_IT').add('second/EBAY_DE').add('second/EBAY_GB')
    ebay.lists.set('main/EBAY_IT', [sale('T-1', '11-1')])
    expect(await inside(() => syncEbayFinancialEvents(dayAgo, now))).toMatchObject({ txCreated: 1, failedLists: 3 })
    for (const market of ['EBAY_IT', 'EBAY_DE', 'EBAY_GB']) ebay.broken.add(`main/${market}`)
    await expect(inside(() => syncEbayFinancialEvents(dayAgo, now))).rejects.toThrow('403')
  })
  it('the first night looks 90 days back, the next ones three', async () => {
    ebay.lists.set('main/EBAY_IT', [sale('T-1', '11-3')])
    const daysBack = () => { const [, from, to] = /\[(.+?)\.\.(.+?)\]/.exec(ebay.asked[0].filter)!; return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) }
    await inside(() => syncLastDaysEbayFinancials())
    expect(daysBack()).toBe(FIRST_READ_DAYS)
    ebay.asked.length = 0
    await inside(() => syncLastDaysEbayFinancials())
    expect(daysBack()).toBe(3)
  })
})
