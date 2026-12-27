/**
 * Amazon's returns reports come in (24 December 2026). What was wrong, each red before the repair: the report of the
 * orders WE ship names its columns "Order ID", "Return request date", "Merchant SKU" …, and the reader knew only the
 * FBA names, so it dropped every line without a word; only one market was read; the market was stored as Amazon's long
 * id; "Reimbursed" (Amazon pays US) counted as "the buyer is refunded"; the buyer's words went into our own notes, and
 * Amazon's word for the unit was thrown away; a known line was never updated.
 *
 * Real SQL (PGlite, production schema); the report call is a mock.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, noQueue, PRODUCT, returnsShop } from '../../test-support/returns-app.js'
import { romeDayKey } from '../fulfillment/ship-by-urgency.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))
vi.mock('../connection-resolver.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), listActiveConnections: async () => [{ id: 'test-amazon-1' }, { id: 'test-amazon-2' }] }))
vi.mock('../../lib/amazon-sp-client.js', async (importOriginal) => ({ ...(await importOriginal<object>()), getAmazonRegion: async () => 'eu' }))
const amazon = vi.hoisted(() => ({ asked: [] as Array<{ reportType: string; marketplaceId: string; accountId?: string; dataStartTime: Date; dataEndTime: Date }>, report: (() => '') as (args: { reportType: string; marketplaceId: string }) => string }))
vi.mock('../sp-api-reports.service.js', () => ({ fetchSpApiReport: async (args: (typeof amazon.asked)[number]) => { amazon.asked.push(args); return { payload: amazon.report(args) } } }))
const { ingestAmazonReturnRow, parseAmazonReturnsTsv, pollAmazonReturns } = await import('./ingest.service.js')
const { centsOfText, dayOfText } = await import('./report-row.js')
const { settleAmazonRefundsFromRecords } = await import('../refunds/settle-refund.service.js')
const { readRefunds } = await import('../numbers/refunds.js')
const { readingContext } = await import('../numbers/sales.js')
const { findClaims } = await import('../returns/desk/claims.js')

let shop: Awaited<ReturnType<typeof returnsShop>>
let n = 0
/** A line of the report of orders we ship, with Amazon's documented column names. */
const ourLine = (orderNumber: string, data: Record<string, string> = {}) => ({
  'Order ID': orderNumber, 'Order date': '01-Dec-2026', 'Return request date': '10-Dec-2026', 'Return request status': 'Approved', 'Amazon RMA ID': `RMA${++n}`, 'Merchant RMA ID': '',
  'Label type': 'AmazonUnPaidLabel', 'Label cost': '4.90', 'Currency code': 'EUR', 'Return carrier': 'TEST', 'Tracking ID': 'TRACK1', 'Label to be paid by': 'Customer', ASIN: 'B0TEST', 'Merchant SKU': 'TEST-SKU',
  'Item Name': 'Test jacket', 'Return quantity': '1', 'Return reason': 'AMZ-PG-APP-TOO-SMALL', 'In policy': 'Y', Resolution: 'StandardRefund', 'Return delivery date': '', 'SafeT claim id': '', 'Refunded Amount': '', ...data,
})
const fbaLine = (orderNumber: string, data: Record<string, string> = {}) => ({
  'return-date': '2026-12-11T10:00:00+00:00', 'order-id': orderNumber, sku: 'TEST-SKU', asin: 'B0TEST', fnsku: 'X0', 'product-name': 'Test jacket', quantity: '1', 'fulfillment-center-id': 'TST1',
  'detailed-disposition': 'CUSTOMER_DAMAGED', reason: 'UNWANTED_ITEM', status: 'Reimbursed', 'license-plate-number': `LPN${++n}`, 'customer-comments': 'Did not like it', ...data,
})
const tsv = (rows: Array<Record<string, string>>) => (rows.length ? [Object.keys(rows[0]).join('\t'), ...rows.map((r) => Object.values(r).join('\t'))].join('\r\n') : '')
const ours = (row: Record<string, string>) => inside(() => ingestAmazonReturnRow(row, { isFba: false, marketplace: 'A1PA6795UKMFR9' }))
const load = (id: string) => inside(() => shop.db.return.findUniqueOrThrow({ where: { id }, include: { items: true, refunds: true } }))
const amazonOrder = () => shop.order({ channel: 'AMAZON', fulfillmentMethod: 'FBM' })

beforeAll(async () => { database = await formulaDatabase(); shop = await returnsShop(database) }, 180_000)
afterAll(async () => { await database?.close() }, 60_000)
beforeEach(() => { amazon.asked.length = 0; amazon.report = () => '' })

describe('orders we ship', () => {
  it('🔴 a line with Amazon\'s documented column names becomes a return, with who pays the label', async () => {
    const order = await amazonOrder()
    const made = await ours(ourLine(order.number))
    expect(made.outcome).toBe('created')
    expect(await load(made.returnId!)).toMatchObject({
      orderId: order.id, marketplace: 'IT', status: 'AUTHORIZED', isFbaReturn: false, refundStatus: 'PENDING', reason: 'amz-pg-app-too-small', channelState: 'Approved', requestedAt: new Date('10-Dec-2026'), receivedAt: null,
      channelData: { labelPaidBy: 'Customer', labelCost: '4.90', labelType: 'AmazonUnPaidLabel', trackingId: 'TRACK1' }, items: [{ sku: 'TEST-SKU', productId: PRODUCT, quantity: 1, orderItemId: order.lineId }],
    })
  })

  it('🔴 read again: the arrival, the SAFE-T claim and the refunded amount are kept; the amount is the proof that the buyer was paid', async () => {
    const order = await amazonOrder()
    const line = ourLine(order.number)
    const { returnId } = await ours(line)
    expect(await ours(line)).toMatchObject({ outcome: 'duplicate', returnId })
    expect(await ours({ ...line, 'Return delivery date': '15-Dec-2026' })).toMatchObject({ outcome: 'updated' })
    expect(await load(returnId!)).toMatchObject({ status: 'RECEIVED', receivedAt: new Date('15-Dec-2026'), refundStatus: 'PENDING' })
    await ours({ ...line, 'Return delivery date': '15-Dec-2026', 'Refunded Amount': '50,00', 'SafeT claim id': 'SAFE1', 'SafeT claim state': 'Granted', 'SafeT claim reimbursement amount': '20.00' })
    expect(await load(returnId!)).toMatchObject({
      status: 'REFUNDED', refundStatus: 'REFUNDED', refundCents: 5000, channelData: { labelPaidBy: 'Customer', safeTClaimId: 'SAFE1', safeTClaimState: 'Granted', refundedCents: 5000 },
      refunds: [{ channelStatus: 'POSTED', amountCents: 5000, confirmedHow: 'AMAZON_REPORT' }],
    })
  })

  it('🔴 it closes the refund that waits to be paid in Seller Central', async () => {
    const order = await amazonOrder()
    const line = ourLine(order.number)
    const { returnId } = await ours(line)
    await inside(() => shop.db.refund.create({ data: { returnId: returnId!, amountCents: 4500, channel: 'AMAZON', channelStatus: 'MANUAL_REQUIRED' } as never }))
    await ours({ ...line, 'Refunded Amount': '45.00' })
    expect((await load(returnId!)).refunds).toMatchObject([{ channelStatus: 'POSTED', amountCents: 4500 }])
  })

  it('🔴 the day of the payment: the nearest the report knows, then the day of Amazon\'s own record; never the day we read it', async () => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000)
    const text = (days: number) => ago(days).toISOString().slice(0, 10)
    const order = await amazonOrder()
    const paidLine = { 'Return request date': text(38), 'Return delivery date': text(32), 'Refunded Amount': '50.00' }
    const first = (await ours(ourLine(order.number, paidLine))).returnId!
    const day = async (id: string) => { const r = await load(id); return [r.refunds[0].channelPostedAt!, r.refundedAt!].map((d) => d.toISOString().slice(0, 10)) }
    expect(await day(first)).toEqual([text(32), text(32)])
    const record = (days: number, amount: string) => inside(() => shop.db.financialTransaction.create({ data: { orderId: order.id, transactionType: 'Refund', transactionDate: ago(days), amount, currencyCode: 'EUR', grossRevenue: amount, netRevenue: amount, status: 'Completed' } as never }))
    // Older than the request: that money is for something else.
    await record(44, '-9.00')
    expect(await inside(() => settleAmazonRefundsFromRecords())).toMatchObject({ dated: 0 })
    await record(30, '-50.00')
    expect(await inside(() => settleAmazonRefundsFromRecords())).toMatchObject({ dated: 1, settled: 0 })
    expect(await day(first)).toEqual([text(30), text(30)])
    // A second parcel of this order, paid with the same record: the same day, and it takes no record away.
    const second = (await ours(ourLine(order.number, { ...paidLine, 'Refunded Amount': '20.00' }))).returnId!
    expect(await inside(() => settleAmazonRefundsFromRecords())).toMatchObject({ dated: 1 })
    expect(await day(second)).toEqual([text(30), text(30)])
    await record(20, '-20.00')
    expect(await inside(() => settleAmazonRefundsFromRecords())).toMatchObject({ dated: 1 })
    expect([await day(first), await day(second)]).toEqual([[text(30), text(30)], [text(20), text(20)]])
    expect(await inside(() => settleAmazonRefundsFromRecords())).toMatchObject({ dated: 0 })
    // It is no second try, and the numbers of the day and the last day of a claim stand on the true day.
    expect(await inside(() => shop.db.refundAttempt.count({ where: { refund: { returnId: first } } }))).toBe(1)
    const lines = await inside(async () => (await readRefunds({ from: ago(45), to: new Date(Date.now() + 86_400_000) }, await readingContext(), ['AMAZON'])).lines.filter((l) => l.returnId === first || l.returnId === second).map((l) => [l.day, l.paidCents]))
    expect(lines, 'the days of the shop').toEqual([[romeDayKey(ago(30)), 5000], [romeDayKey(ago(20)), 2000]])
    await inside(async () => { await shop.db.return.update({ where: { id: first }, data: { inspectedAt: ago(1) } }); await shop.db.returnItem.updateMany({ where: { returnId: first }, data: { conditionGrade: 'DAMAGED', disposition: 'QUARANTINE' } }); await findClaims() })
    const claim = await inside(() => shop.db.returnClaim.findFirstOrThrow({ where: { returnId: first } }))
    expect(claim.lastDay!.toISOString().slice(0, 10)).toBe(text(-30))
  })

  it('a person\'s own step is ahead of the report', async () => {
    const line = ourLine((await amazonOrder()).number)
    const { returnId } = await ours(line)
    await inside(() => shop.db.return.update({ where: { id: returnId! }, data: { status: 'INSPECTING', receivedAt: new Date('2026-12-14T00:00:00Z'), inspectedAt: new Date() } }))
    await ours({ ...line, 'Return delivery date': '15-Dec-2026', 'Return request status': 'Closed' })
    expect(await load(returnId!)).toMatchObject({ status: 'INSPECTING', receivedAt: new Date('2026-12-14T00:00:00Z'), channelState: 'Closed' })
  })
})

describe('orders Amazon ships', () => {
  it('🔴 "Reimbursed" is not "the buyer is refunded"; the buyer\'s words and Amazon\'s word for the unit stay apart from our notes', async () => {
    const made = await inside(() => ingestAmazonReturnRow(fbaLine('TEST-FBA-1'), { isFba: true, marketplace: 'A1PA6795UKMFR9' }))
    expect(await load(made.returnId!)).toMatchObject({ isFbaReturn: true, marketplace: 'DE', status: 'RECEIVED', refundStatus: 'PENDING', refundedAt: null, notes: null, buyerComment: 'Did not like it', channelDisposition: 'CUSTOMER_DAMAGED', channelState: 'Reimbursed', refunds: [] })
  })
})

describe('the read', () => {
  it('🔴 every market of every active account; a lost line is counted with its reason', async () => {
    await inside(() => shop.db.marketplace.createMany({ data: [
      { channel: 'AMAZON', code: 'IT', name: 'IT', marketplaceId: 'APJ6JRA9NG5V4', region: 'EU', currency: 'EUR', language: 'it', isParticipating: true },
      { channel: 'AMAZON', code: 'DE', name: 'DE', marketplaceId: 'A1PA6795UKMFR9', region: 'EU', currency: 'EUR', language: 'de', isParticipating: true },
      { channel: 'AMAZON', code: 'FR', name: 'FR', marketplaceId: 'A13V1IB3VIYZZH', region: 'EU', currency: 'EUR', language: 'fr', isParticipating: false },
      { channel: 'AMAZON', code: 'US', name: 'US', marketplaceId: 'ATVPDKIKX0DER', region: 'NA', currency: 'USD', language: 'en', isParticipating: true },
    ] as never }))
    const order = await amazonOrder()
    amazon.report = (args) => (args.reportType.includes('FBA') ? '' : args.marketplaceId === 'A1PA6795UKMFR9' ? tsv([ourLine(order.number), ourLine(order.number, { 'Merchant SKU': '' }), ourLine('', {}), ourLine(order.number, { 'Merchant SKU': '' })]) : '')
    const result = await inside(() => pollAmazonReturns({ fba: false }))
    expect(amazon.asked.map((a) => [a.accountId, a.marketplaceId])).toEqual([['test-amazon-1', 'A1PA6795UKMFR9'], ['test-amazon-1', 'APJ6JRA9NG5V4'], ['test-amazon-2', 'A1PA6795UKMFR9'], ['test-amazon-2', 'APJ6JRA9NG5V4']])
    // By the day of the request: the last weeks each time, or a later arrival or refund would never be seen.
    expect(Math.round((amazon.asked[0].dataEndTime.getTime() - amazon.asked[0].dataStartTime.getTime()) / 86_400_000)).toBe(45)
    expect(result).toMatchObject({ fbmCreated: 1 + 1, fbmNoLines: 6, fbmDropped: { 'no SKU': 4, 'no order number': 2 }, markets: ['DE', 'IT', 'DE', 'IT'] })
  })

  it('one market that fails does not stop the others', async () => {
    amazon.report = (args) => { if (args.marketplaceId === 'A1PA6795UKMFR9') throw new Error('report failed'); return '' }
    expect(await inside(() => pollAmazonReturns())).toMatchObject({ fbmFailed: 2, fbaFailed: 2, markets: ['DE', 'IT', 'DE', 'IT'] })
  })

  it('amounts and days as the markets write them; an empty report has no lines', () => {
    expect(['12.50', '12,50', '1.234,50', '1,234.50', '€ 5', ''].map(centsOfText)).toEqual([1250, 1250, 123450, 123450, 500, null])
    expect(dayOfText('20/12/2026')?.toISOString()).toBe('2026-12-20T00:00:00.000Z')
    expect(dayOfText('nonsense')).toBeNull()
    expect(parseAmazonReturnsTsv('Order ID\tMerchant SKU')).toEqual([])
  })
})
