/**
 * One made-up October for the tests of the numbers (services/numbers): small enough to add up by hand. Days are Italian.
 *
 *   order  channel      day            buyer paid        VAT    without VAT, in euro
 *   A1     Amazon IT     5 Oct 10:00     122.00           22 %   100.00   alfa × 1; Amazon's record: tax 22, fee 15
 *   A2     Amazon IT    31 Oct 20:00     244.00           22 %   200.00   alfa 122 + beta 122: the last day of the month
 *   A3     Amazon DE    10 Oct           119.00           19 %   100.00   alfa × 1
 *   A4     Amazon UK    10 Oct            96.00 GBP       20 %   100.00   alfa × 1, one euro buys 0.80 pounds
 *   E1     eBay         12 Oct           122.00           22 %   100.00   alfa × 2, the line holds the price of both
 *   C1     Amazon IT    12 Oct           122.00 cancelled   -      0      never counted
 *   K1     Shopify      13 Oct           500.00 SEK         -    apart    no rate of this currency is stored
 *   P1     Amazon IT    14 Oct             0.00 no price    -    apart    Amazon holds the price back
 *   all    7 orders, 9 pieces, paid 727.00, sales 600.00
 *
 *   refunds  20 Oct: Amazon's record of A1, 100.00 without its VAT. 21 Oct: 61.00 of E1, paid = 50.00. Together 150.00.
 *            Not counted: 30.00 of A3 that failed, and a refund of the cancelled order.
 *   ads      10.00 on 12 Oct. The same euros stand again in the row per keyword and per ad.
 *   costs    alfa 40.00 a piece (A1 left with 38.00). beta: no cost known.
 */
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import type { formulaDatabase } from './formula-database.js'

/** The money of the test shop. Said here once: no market decides it. */
const EURO = 'EUR'
const POUND = 'GBP'
const KRONA = 'SEK'

export const inShop = <T>(work: () => Promise<T>): Promise<T> => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
/** A moment of October 2026 in Italy (summer time until the 25th). */
export const oct = (day: number, hour = 12) => new Date(Date.UTC(2026, 9, day, hour - (day < 25 ? 2 : 1)))

/** Where the goods of the test shop lie. */
export const SHOP_PLACE = 'test-shop-place'

export async function numbersShop(database: Awaited<ReturnType<typeof formulaDatabase>>) {
  const db = database.client as any
  await inShop(async () => {
    await db.accountSettings.create({ data: { businessName: 'Test shop', country: 'IT', timezone: 'Europe/Rome', currency: EURO } })
    for (const [channel, code, currency, vatRate] of [['AMAZON', 'IT', EURO, 22], ['AMAZON', 'DE', EURO, 19], ['AMAZON', 'UK', POUND, 20], ['EBAY', 'IT', EURO, 22], ['SHOPIFY', 'GLOBAL', EURO, null]] as const)
      await db.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency, language: 'en', vatRate } })
    await db.fxRate.create({ data: { fromCurrency: EURO, toCurrency: POUND, rate: '0.80', asOf: new Date('2026-09-01T00:00:00Z'), source: 'manual' } })
    await db.product.create({ data: { id: 'alfa', sku: 'TEST-ALFA-M', name: 'Alfa jacket', basePrice: '122.00', costPrice: '40.00', brand: 'Alfa', productType: 'JACKET', categoryAttributes: { variations: { Size: 'M' } } } })
    await db.product.create({ data: { id: 'beta', sku: 'TEST-BETA-L', name: 'Beta gloves', basePrice: '122.00', brand: 'Beta', productType: 'GLOVES', categoryAttributes: { variations: { Size: 'L' } } } })

    const order = (id: string, channel: string, marketplace: string | null, at: Date, total: string, currencyCode: string, country: string, items: Array<[string, number, string]>, more: Record<string, unknown> = {}) =>
      db.order.create({
        data: {
          id, channel, channelOrderId: `TEST-${id}`, marketplace, purchaseDate: at, totalPrice: total, currencyCode, status: 'DELIVERED', customerName: 'Test Buyer', customerEmail: `${id.toLowerCase()}@example.test`,
          shippingAddress: { countryCode: country, city: 'Testville', postalCode: '10000' }, fulfillmentMethod: channel === 'AMAZON' ? 'FBA' : 'MFN',
          items: { create: items.map(([productId, quantity, price], i) => ({ id: `${id}-${i + 1}`, productId, sku: productId === 'alfa' ? 'TEST-ALFA-M' : 'TEST-BETA-L', quantity, price })) }, ...more,
        },
      })
    await order('A1', 'AMAZON', 'IT', oct(5, 10), '122.00', EURO, 'IT', [['alfa', 1, '122.00']])
    await order('A2', 'AMAZON', 'IT', oct(31, 20), '244.00', EURO, 'IT', [['alfa', 1, '122.00'], ['beta', 1, '122.00']])
    await order('A3', 'AMAZON', 'DE', oct(10), '119.00', EURO, 'DE', [['alfa', 1, '119.00']])
    await order('A4', 'AMAZON', 'UK', oct(10), '96.00', POUND, 'GB', [['alfa', 1, '96.00']])
    await order('E1', 'EBAY', 'EBAY-GLOBAL', oct(12), '122.00', EURO, 'IT', [['alfa', 2, '122.00']])
    await order('C1', 'AMAZON', 'IT', oct(12), '122.00', EURO, 'IT', [['alfa', 1, '122.00']], { status: 'CANCELLED' })
    await order('K1', 'SHOPIFY', null, oct(13), '500.00', KRONA, 'SE', [['alfa', 1, '500.00']])
    await order('P1', 'AMAZON', 'IT', oct(14), '0.00', EURO, 'IT', [['alfa', 1, '0.00']], { status: 'PENDING' })

    const money = (id: string, orderId: string, transactionType: string, at: Date, amount: string, more: Record<string, unknown>) =>
      db.financialTransaction.create({ data: { id, orderId, transactionType, transactionDate: at, amount, grossRevenue: amount, netRevenue: amount, currencyCode: EURO, status: 'Completed', ...more } })
    await money('A1-sale', 'A1', 'Order', oct(6), '122.00', { grossRevenue: '100.00', amazonFee: '15.00', amazonMetadata: { principal: 100, tax: 22, shippingCharge: 0 } })
    await money('A1-back', 'A1', 'Refund', oct(20), '-100.00', { amazonMetadata: { isRefund: true } })
    // Live refuses a step of the stock without a place (StockMovement_locationId_required).
    await db.stockLocation.create({ data: { id: SHOP_PLACE, code: 'TEST-SHOP', name: 'Test shop', type: 'WAREHOUSE' } })
    await db.stockMovement.create({ data: { productId: 'alfa', locationId: SHOP_PLACE, change: -1, balanceAfter: 9, reason: 'ORDER_PLACED', referenceType: 'Order', referenceId: 'A1', orderId: 'A1', cogsCents: 3800, createdAt: oct(5, 11) } })

    const back = (id: string, orderId: string, channel: string, channelStatus: string, amountCents: number, at: Date) =>
      db.return.create({
        data: {
          id, orderId, channel, status: 'REQUESTED', refundStatus: channelStatus === 'POSTED' ? 'REFUNDED' : 'CHANNEL_FAILED', refundCents: amountCents, createdAt: at, updatedAt: at, reason: 'size too small',
          items: { create: [{ sku: 'TEST-ALFA-M', productId: 'alfa', orderItemId: `${orderId}-1`, quantity: 1 }] },
          refunds: { create: [{ amountCents, channel, channelStatus, channelPostedAt: channelStatus === 'POSTED' ? at : null, createdAt: at }] },
        },
      })
    await back('E1-back', 'E1', 'EBAY', 'POSTED', 6100, oct(21))
    await back('A3-back', 'A3', 'AMAZON', 'FAILED', 3000, oct(21))
    await back('C1-back', 'C1', 'AMAZON', 'POSTED', 12200, oct(21))

    for (const [entityType, entityId] of [['CAMPAIGN', 'c1'], ['KEYWORD', 'k1'], ['PRODUCT_AD', 'ad1']])
      await db.amazonAdsDailyPerformance.create({ data: { profileId: 'test', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: new Date('2026-10-12T00:00:00Z'), entityType, entityId, localEntityId: null, costMicros: 10_000_000n, currencyCode: EURO, reportedAt: oct(14) } })
    await db.amazonAdsDailyPerformance.create({ data: { profileId: 'test', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: new Date('2026-12-01T00:00:00Z'), entityType: 'CAMPAIGN', entityId: 'c1', costMicros: 0n, currencyCode: EURO, reportedAt: oct(14) } })
  })
  return db
}
