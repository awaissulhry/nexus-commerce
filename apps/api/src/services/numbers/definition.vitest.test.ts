/** The rules of sales, VAT, refunds and costs, without a database: one rule in each test. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
const { lineValues, marketOf, saleLines, share } = await import('./definition.js')
const { areaOf, vatPercentOn } = await import('./vat.js')
const { matchRecords, refundLines } = await import('./refunds.js')
const { capped, fillAmazonDays } = await import('./ads.js')
const { sharedSku } = await import('./products.js')
const { ossDueDay } = await import('./tax.js')

const rates = { set: [{ country: 'DE', area: '', ratePercent: 7, fromDay: '2026-07-01' }, { country: 'ES', area: 'CANARY', ratePercent: 0, fromDay: '2026-01-01' }], markets: new Map([['IT', 22], ['DE', 19], ['ES', 21], ['UK', 20]]) }
const ctx = { rates, home: 'IT', perEuro: (c: string) => (c === 'EUR' ? 1 : c === 'GBP' ? 0.8 : null), channelSplitsVat: false, place: { timeZone: 'Europe/Rome', country: 'IT' } }
const order = (more: Record<string, unknown> = {}) => ({
  orderId: 'o', orderNo: 'TEST-1', channel: 'AMAZON', marketplace: 'IT', status: 'DELIVERED', currency: 'EUR', day: '2026-06-10', hour: 9, totalCents: 12200, sentByAmazon: false, company: false, vatId: null,
  country: 'IT', postalCode: '36100', city: 'Testville', channelVat: null, lines: [{ lineId: 'l1', sku: 'A', productId: 'a', pieces: 1, priceCents: 12200, typedVatPercent: null }], ...more,
}) as Parameters<typeof saleLines>[0]
const line = (more: Record<string, unknown> = {}) => saleLines(order(more), ctx)[0]

describe('sharing an amount', () => {
  it('the parts always add up, to the cent', () => {
    expect(share(10000, [1, 1, 1])).toEqual([3334, 3333, 3333])
    expect(share(100, [0, 0])).toEqual([50, 50])
    expect(share(0, [5, 5])).toEqual([0, 0])
    expect(share(9999, [12200, 100, 7]).reduce((a, b) => a + b, 0)).toBe(9999)
  })
  it('🔴 rounds the VAT once for the order, not once for each line', () => {
    // 339.80 at 19 % is 285.55 without VAT; two lines of 169.90 are 142.77 each, 285.54 together.
    const two = saleLines(order({ country: 'DE', totalCents: 33980, lines: [1, 2].map((n) => ({ lineId: `l${n}`, sku: 'A', productId: 'a', pieces: 1, priceCents: 16990, typedVatPercent: null })) }), ctx)
    expect(two.map((l) => l.netEur)).toEqual([14278, 14277])
  })
  it("🔴 reads eBay's line price as the price of the whole line", () => {
    expect(lineValues('EBAY', 12200, [{ pieces: 2, priceCents: 12200 }])).toEqual([12200])
    expect(lineValues('AMAZON', 24400, [{ pieces: 2, priceCents: 12200 }])).toEqual([24400])
    expect(lineValues('EBAY', 0, [{ pieces: 3, priceCents: 900 }])).toEqual([900])
  })
})

describe('the VAT of a sale', () => {
  it('🔴 takes the rate of the country the parcel goes to', () => {
    expect(line()).toMatchObject({ netEur: 10000, vatPercent: 22, vatPlace: 'HOME', vatFrom: 'MARKET' })
    expect(line({ country: 'DE', totalCents: 11900 })).toMatchObject({ netEur: 10000, vatPercent: 19, vatPlace: 'EU', market: 'IT' })
  })
  it('🔴 a missing rate is "not known", never 22 %: the usual rate stands in and is marked', () => {
    expect(line({ country: 'LU', totalCents: 11700 })).toMatchObject({ netEur: 10000, vatPercent: null, vatFrom: 'ESTIMATE' })
    expect(vatPercentOn(rates, 'LU', null, '2026-06-10')).toEqual({ percent: null, from: null, usualPercent: 17, otherPercent: null })
  })
  it('🔴 no country and no stored rate at all is an estimate with the usual rate at home, never 0 %', () => {
    const bare = { ...ctx, rates: { set: [], markets: new Map() } }
    expect(saleLines(order({ country: null, marketplace: null, channel: 'SHOPIFY' }), bare)[0]).toMatchObject({ netEur: 10000, vatPercent: null, vatPlace: 'NO_COUNTRY', vatFrom: 'ESTIMATE', market: 'OTHER' })
  })
  it('a rate a person set counts from its day on, and shows the other one', () => {
    expect(vatPercentOn(rates, 'DE', null, '2026-06-30')).toMatchObject({ percent: 19, from: 'MARKET', otherPercent: null })
    expect(vatPercentOn(rates, 'DE', null, '2026-07-01')).toMatchObject({ percent: 7, from: 'SET', otherPercent: 19 })
  })
  it('a special area has only its own rate', () => {
    expect(line({ country: 'ES', postalCode: '35 001' })).toMatchObject({ area: 'CANARY', vatPercent: 0, netEur: 12200, vatPlace: 'OUTSIDE' })
    expect(line({ postalCode: '23041' })).toMatchObject({ area: 'LIVIGNO', vatPercent: null, vatFrom: 'ESTIMATE', netEur: 12200 })
    expect([areaOf('IT', '23030', 'Livigno'), areaOf('IT', '23030', 'Valdisotto'), areaOf('ES', '28001'), areaOf('DE', '35001')]).toEqual(['LIVIGNO', null, null, null])
  })
  it('outside the EU there is no VAT of ours; an EU company with a VAT number pays it itself', () => {
    expect(line({ country: 'CH' })).toMatchObject({ vatPercent: 0, netEur: 12200, vatFrom: 'OUTSIDE' })
    expect(line({ country: 'DE', company: true, vatId: 'DE1' })).toMatchObject({ vatPercent: 0, vatPlace: 'COMPANY' })
    expect(line({ country: 'DE', company: true })).toMatchObject({ vatPercent: 19, vatPlace: 'EU' })
  })
  it("the channel's own record wins; its 0 counts only when the channel keeps VAT apart", () => {
    expect(line({ channelVat: { vatCents: 2200, netCents: 10000 } })).toMatchObject({ vatFrom: 'CHANNEL', vatPercent: 22, netEur: 10000 })
    expect(line({ channelVat: { vatCents: 0, netCents: 12200 } })).toMatchObject({ vatFrom: 'MARKET', netEur: 10000 })
    expect(saleLines(order({ channelVat: { vatCents: 0, netCents: 12200 } }), { ...ctx, channelSplitsVat: true })[0]).toMatchObject({ vatFrom: 'CHANNEL', netEur: 12200 })
  })
})

describe('what stands apart', () => {
  it('🔴 no price and no exchange rate are never added, and never 0', () => {
    expect(line({ totalCents: 0, lines: [{ lineId: 'l', sku: 'A', productId: 'a', pieces: 1, priceCents: 0, typedVatPercent: null }] })).toMatchObject({ apart: 'NO_PRICE', paidEur: null, netEur: null })
    // One price is there and the other is not: still waiting, for no channel said that anything was free.
    expect(saleLines(order({ totalCents: 0, lines: [{ lineId: 'l', sku: 'A', productId: 'a', pieces: 1, priceCents: 3000, typedVatPercent: null }, { lineId: 'm', sku: 'B', productId: 'b', pieces: 1, priceCents: 0, typedVatPercent: null }] }), ctx).map((l) => l.apart)).toEqual(['NO_PRICE', 'NO_PRICE'])
    expect(line({ currency: 'SEK' })).toMatchObject({ apart: 'NO_RATE', netEur: null, paidCents: 12200 })
    expect(line({ currency: 'GBP', country: 'UK', marketplace: 'UK', totalCents: 9600 })).toMatchObject({ apart: null, paidEur: 12000, netEur: 10000, netCents: 8000 })
  })
  it('the market is the marketplace, else the country of the buyer', () => {
    expect([marketOf('IT', 'DE'), marketOf('EBAY-GLOBAL', 'DE'), marketOf(null, 'UK'), marketOf('GB', null), marketOf(null, null)]).toEqual(['IT', 'DE', 'UK', 'UK', 'OTHER'])
  })
})

describe('refunds', () => {
  const at = new Date('2026-06-20T10:00:00Z')
  const paid = (more: Record<string, unknown> = {}) => ({ id: 'r', orderId: 'o', returnId: 'x', at, cents: 6100, withoutVat: false, shippingCents: 0, feeBackCents: null, currency: 'EUR', channel: 'EBAY', reason: null, items: [], ...more }) as Parameters<typeof refundLines>[0]
  it("🔴 one record of the channel and one paid refund of an order are the same money", () => {
    const [one, two] = [{ orderId: 'o' }, { orderId: 'o' }]
    const { free, matched } = matchRecords([{ id: 'm1', orderId: 'o' }, { id: 'm2', orderId: 'p' }], [one, two])
    expect([free.map((r) => r.id), matched.get(one)?.id, matched.get(two)]).toEqual([['m2'], 'm1', undefined])
  })
  it('takes the VAT out with the rate of its order, and not twice', () => {
    const lines = saleLines(order(), ctx)
    expect(refundLines(paid(), lines, ctx)[0]).toMatchObject({ paidEur: 6100, netEur: 5000, day: '2026-06-20' })
    expect(refundLines(paid({ cents: 5000, withoutVat: true }), lines, ctx)[0]).toMatchObject({ paidEur: 6100, netEur: 5000 })
  })
  it("counts the shipping and the fee of Amazon's record", () => {
    // 50.00 without VAT, 6.10 shipping with it (5.00 without), 1.50 fee back less 0.30 taken.
    expect(refundLines(paid({ cents: 5000, withoutVat: true, shippingCents: 610, feeBackCents: 120 }), saleLines(order(), ctx), ctx)[0]).toMatchObject({ paidEur: 6710, netEur: 5500, feeBackEur: 120 })
  })
  it('goes to the lines that came back, by the amounts a person gave', () => {
    const lines = saleLines(order({ totalCents: 24400, lines: [{ lineId: 'l1', sku: 'A', productId: 'a', pieces: 1, priceCents: 12200, typedVatPercent: null }, { lineId: 'l2', sku: 'B', productId: 'b', pieces: 1, priceCents: 12200, typedVatPercent: null }] }), ctx)
    const items = (cents: number | null) => [{ sku: 'B', productId: 'b', orderItemId: 'l2', pieces: 1, cents }]
    expect(refundLines(paid({ items: items(null) }), lines, ctx).map((l) => [l.sku, l.paidEur])).toEqual([['B', 6100]])
    expect(refundLines(paid(), lines, ctx).map((l) => [l.sku, l.paidEur])).toEqual([['A', 3050], ['B', 3050]])
  })
})

describe("ads", () => {
  const days = Array.from({ length: 10 }, (_, i) => ({ market: 'IT', day: `2026-06-${String(i + 1).padStart(2, '0')}`, eur: 700 }))
  const span = { firstDay: '2026-06-08', lastDay: '2026-06-12', lastDayShare: 0.5 }
  it('🔴 a day Amazon has not sent yet is an estimate, not 0', () => {
    const { lines, missing } = fillAmazonDays(days, new Map([['IT', '2026-06-10']]), span, '2026-06-12')
    expect(lines.map((l) => [l.day.slice(8), l.eur, l.how])).toEqual([['08', 700, 'REAL'], ['09', 700, 'REAL'], ['10', 700, 'REAL'], ['11', 700, 'ESTIMATE'], ['12', 350, 'ESTIMATE']])
    expect(missing).toEqual([])
  })
  it('a report that is late for days is named, not guessed', () => {
    const { lines, missing } = fillAmazonDays(days, new Map([['IT', '2026-06-10']]), { ...span, lastDay: '2026-06-20' }, '2026-06-20')
    expect([lines.length, missing[0], missing.length]).toEqual([3, '2026-06-11', 10])
  })
  it('products never cost more than their campaigns', () => {
    expect(capped([{ productId: 'a', market: 'IT', eur: 900 }, { productId: 'b', market: 'IT', eur: 300 }], [{ source: 'AMAZON', market: 'IT', day: 'x', eur: 600, how: 'REAL' }]).map((p) => p.eur)).toEqual([450, 150])
  })
})

it('the SKU of a colour is what its sizes share', () => {
  expect([sharedSku(['TEST-A-BK-M', 'TEST-A-BK-L']), sharedSku(['ONE']), sharedSku(['X1', 'Y2'])]).toEqual(['TEST-A-BK', 'ONE', 'X1'])
})
it('the OSS return is due one month after a whole quarter', () => {
  expect([ossDueDay({ firstDay: '2026-10-01', lastDay: '2026-12-31' }), ossDueDay({ firstDay: '2026-10-01', lastDay: '2026-12-24' })]).toEqual(['2027-01-31', null])
})
