/**
 * The sum rules of the advertising pages. Made-up numbers; no database.
 */
import { describe, expect, it } from 'vitest'
import type { AdsChannelCard, AdsPlaceSplit } from '@nexus/shared/ads-places'
import { placeNumbers, summarize, type DayFact, type PlaceFacts, type PlaceRow, type ProfitFact, type ShopFact, type SummaryWindow } from './sums.js'

const card = (channel: string, hasOwnShop = true): AdsChannelCard => ({ channel, label: channel[0] + channel.slice(1).toLowerCase(), salesRule: 'amazon_7_days_after_click', ordersAre: 'orders', hasOwnShop })
const CARDS = [card('AMAZON'), card('EBAY'), card('GOOGLE', false), card('LATER')]
const place = (channel: string, market: string | null, over: Partial<PlaceRow> = {}): PlaceRow =>
  ({ id: market ? `${channel.toLowerCase()}-${market}` : channel.toLowerCase(), channel, market, currency: 'EUR', hasAds: true, ...over })
const [amazonIT, amazonDE, ebayIT, ebayES, amazonUK, google] = [place('AMAZON', 'IT'), place('AMAZON', 'DE'), place('EBAY', 'IT'), place('EBAY', 'ES', { hasAds: false }), place('AMAZON', 'UK', { currency: 'GBP' }), place('GOOGLE', null)]

/** Two days, the 3rd and 4th; the two before are the 1st and 2nd. */
const D = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04']
const WINDOW: SummaryWindow = {
  window: { from: D[2]!, to: D[3]!, days: 2 },
  comparison: { from: D[2]!, to: D[3]!, previousFrom: D[0]!, previousTo: D[1]!, days: 2, todayLeftOut: false },
}
const row = (p: PlaceRow, date: string, spend: number, sales = 0, over: Partial<DayFact> = {}): DayFact =>
  ({ place: p.id, date, currency: p.currency!, costMicros: BigInt(spend) * 10_000n, clicks: 10, views: 100, orders: 1, salesCents: sales, ...over })
const read = (...xs: Array<[PlaceRow, string[]]>) => new Map(xs.map(([p, days]) => [p.id, new Set(days)]))

function sum(places: PlaceRow[], facts: Partial<PlaceFacts>, over: { split?: AdsPlaceSplit; every?: PlaceRow[]; w?: SummaryWindow; orderByCost?: boolean } = {}) {
  return summarize({
    ...(over.w ?? WINDOW), places, every: over.every ?? places, cards: CARDS, split: over.split ?? 'none', unknown: [], noMarket: [], orderByCost: over.orderByCost,
    facts: { ads: [], readDays: new Map(), shop: [], shopKnown: new Map(), profit: [], profitChannels: new Set(), ...facts },
  })
}

describe('what adds up over channels: cost, clicks, views, orders', () => {
  const all = [row(amazonIT, D[2]!, 1000, 5000), row(amazonDE, D[3]!, 300, 900), row(ebayIT, D[2]!, 200, 4000)]
  const s = sum([amazonIT, amazonDE, ebayIT], { ads: all }, { split: 'channel' })

  it('one sum over both channels, and its parts make the whole', () => {
    expect(s.total.numbers).toEqual({ cost: [{ currency: 'EUR', spendCents: 1500 }], clicks: 30, views: 300, orders: 3 })
    expect(s.parts.map((p) => [p.key, p.numbers.cost[0]!.spendCents, p.places])).toEqual([['AMAZON', 1300, ['amazon-IT', 'amazon-DE']], ['EBAY', 200, ['ebay-IT']]])
    const byMarket = sum([amazonIT, amazonDE, ebayIT], { ads: all }, { split: 'market' })
    expect(byMarket.parts.map((p) => [p.key, p.label, p.numbers.cost[0]!.spendCents])).toEqual([['IT', 'Italy', 1200], ['DE', 'Germany', 300]])
  })

  it('sales and ACoS stand per channel only: no sum carries them', () => {
    expect(s.channels.map((c) => [c.channel, c.sales])).toEqual([
      ['AMAZON', [{ currency: 'EUR', salesCents: 5900, acos: 22.03, previousSalesCents: null, salesChangePct: null }]],
      ['EBAY', [{ currency: 'EUR', salesCents: 4000, acos: 5, previousSalesCents: null, salesChangePct: null }]],
    ])
    for (const part of [s.total, ...s.parts]) expect(JSON.stringify(part)).not.toMatch(/sales|acos/i)
    expect(s.days[0]!.sales).toEqual([{ channel: 'AMAZON', currency: 'EUR', salesCents: 5000, acos: 20 }, { channel: 'EBAY', currency: 'EUR', salesCents: 4000, acos: 5 }])
    expect(JSON.stringify(s.days[0]!.numbers)).not.toMatch(/sales|acos/i)
  })

  it('a channel nobody thought of yet needs no change here', () => {
    const later = place('LATER', 'JP', { currency: 'JPY' })
    const x = sum([amazonIT, later], { ads: [row(amazonIT, D[2]!, 100), { ...row(later, D[2]!, 0), costMicros: 750_000_000n }] }, { split: 'channel' })
    expect(x.total.numbers.cost).toEqual([{ currency: 'JPY', spendCents: 750 }, { currency: 'EUR', spendCents: 100 }])
    expect(x.parts.map((p) => p.key).sort()).toEqual(['AMAZON', 'LATER'])
  })
})

describe('mixed currency', () => {
  const s = sum([amazonIT, amazonUK], { ads: [row(amazonIT, D[2]!, 1000, 5000), row(amazonUK, D[2]!, 700, 1400), row(amazonIT, D[0]!, 500, 100), row(amazonUK, D[0]!, 1400, 100)] })
  it('one amount per currency, never one sum; the counts still add up', () => {
    expect(s.total.numbers.cost).toEqual([{ currency: 'EUR', spendCents: 1000 }, { currency: 'GBP', spendCents: 700 }])
    expect(s.total.numbers.clicks).toBe(20)
    expect(s.days[0]!.numbers.cost).toHaveLength(2)
  })
  it('sales, ACoS and the change per currency too', () => {
    expect(s.channels[0]!.sales.map((x) => [x.currency, x.salesCents, x.acos])).toEqual([['EUR', 5000, 20], ['GBP', 1400, 50]])
    expect(s.total.compare!.cost.map((c) => [c.currency, c.previousSpendCents, c.spendChangePct])).toEqual([['EUR', 500, 100], ['GBP', 1400, -50]])
  })
  it('the shop sums too: ads cost out of all sales in one currency each', () => {
    const shop: ShopFact[] = [{ channel: 'AMAZON', place: 'amazon-IT', date: D[2]!, currency: 'EUR', grossRevenueCents: 20_000 }, { channel: 'AMAZON', place: 'amazon-UK', date: D[2]!, currency: 'GBP', grossRevenueCents: 3500 }]
    const known = new Map([['AMAZON', { from: D[0]!, through: D[3]! }]])
    const x = sum([amazonIT, amazonUK], { ads: [row(amazonIT, D[2]!, 1000), row(amazonUK, D[2]!, 700)], shop, shopKnown: known })
    expect(x.shop.sums.map((v) => [v.currency, v.grossRevenueCents, v.spendCents, v.tacos])).toEqual([['EUR', 20_000, 1000, 5], ['GBP', 3500, 700, 20]])
  })
})

describe('not read is not zero', () => {
  it('nobody read the place: no numbers at all, and it says how much was read', () => {
    const s = sum([ebayIT], {})
    expect(s.total.numbers).toEqual({ cost: [], clicks: null, views: null, orders: null })
    expect(s.total.read).toEqual({ days: 0, of: 2 })
    expect(s.days.map((d) => [d.date, d.read, d.numbers.clicks])).toEqual([[D[2], { days: 0, of: 1 }, null], [D[3], { days: 0, of: 1 }, null]])
    expect(s.channels[0]!.sales).toEqual([])
  })

  it('a read day without a row is a real zero, in the currency of the place', () => {
    const s = sum([ebayIT], { readDays: read([ebayIT, [D[2]!]]) })
    expect(s.total.numbers).toEqual({ cost: [{ currency: 'EUR', spendCents: 0 }], clicks: 0, views: 0, orders: 0 })
    expect(s.total.read).toEqual({ days: 1, of: 2 })
    expect(s.days.map((d) => d.numbers.clicks)).toEqual([0, null])
    expect(s.channels[0]!.sales).toEqual([{ currency: 'EUR', salesCents: 0, acos: null, previousSalesCents: null, salesChangePct: null }])
  })

  it('one place read and one not: the sum is of the read one and says it is not all', () => {
    const s = sum([amazonIT, ebayIT], { ads: [row(amazonIT, D[2]!, 1000)] })
    expect(s.days[0]).toMatchObject({ read: { days: 1, of: 2 }, numbers: { clicks: 10 } })
    expect(s.total.read).toEqual({ days: 1, of: 4 })
  })

  it('every day of the window stands there, also the ones without a row', () => {
    const w: SummaryWindow = { window: { from: '2026-02-27', to: '2026-03-02', days: 4 }, comparison: null }
    const s = sum([amazonIT], { ads: [row(amazonIT, '2026-02-28', 100)] }, { w })
    expect(s.days.map((d) => d.date)).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02'])
    expect(s.total.compare).toBeNull()
  })
})

describe('a channel without ads in a market', () => {
  it('costs nothing, really: zero and not "not read"', () => {
    const s = sum([ebayES], {})
    expect(s.total.numbers).toEqual({ cost: [{ currency: 'EUR', spendCents: 0 }], clicks: 0, views: 0, orders: 0 })
    expect(s.total.read).toEqual({ days: 2, of: 2 })
  })
  it('its shop sales still count in "ads cost out of all sales"', () => {
    const s = sum([ebayIT, ebayES], {
      ads: [row(ebayIT, D[2]!, 500), row(ebayIT, D[3]!, 500)],
      shop: [{ channel: 'EBAY', place: 'ebay-IT', date: D[2]!, currency: 'EUR', grossRevenueCents: 15_000 }, { channel: 'EBAY', place: 'ebay-ES', date: D[2]!, currency: 'EUR', grossRevenueCents: 5000 }],
      shopKnown: new Map([['EBAY', { from: D[0]!, through: D[3]! }]]),
    })
    expect(s.shop.sums).toEqual([expect.objectContaining({ grossRevenueCents: 20_000, spendCents: 1000, tacos: 5 })])
  })
})

describe('the change against the days before', () => {
  it('compares the same number of days right before', () => {
    const s = sum([amazonIT], { ads: [row(amazonIT, D[0]!, 400, 1000), row(amazonIT, D[1]!, 400, 1000), row(amazonIT, D[2]!, 500, 1500), row(amazonIT, D[3]!, 500, 1500)] })
    expect(s.total.compare).toEqual({
      read: { days: 2, of: 2 }, leftOut: [],
      cost: [{ currency: 'EUR', spendCents: 1000, previousSpendCents: 800, spendChangePct: 25 }],
      clicks: { now: 20, before: 20, pct: 0 }, views: { now: 200, before: 200, pct: 0 }, orders: { now: 2, before: 2, pct: 0 },
    })
    expect(s.channels[0]!.sales[0]).toMatchObject({ salesCents: 3000, previousSalesCents: 2000, salesChangePct: 50 })
  })

  it('a market that was not read before does not look like growth', () => {
    const s = sum([amazonIT, ebayIT], { ads: [row(amazonIT, D[0]!, 1000), row(amazonIT, D[1]!, 1000), row(amazonIT, D[2]!, 1000), row(amazonIT, D[3]!, 1000), row(ebayIT, D[2]!, 700), row(ebayIT, D[3]!, 700)] })
    expect(s.total.numbers.cost).toEqual([{ currency: 'EUR', spendCents: 3400 }])
    expect(s.total.compare).toMatchObject({ read: { days: 2, of: 4 }, leftOut: ['ebay-IT'], cost: [{ spendCents: 2000, previousSpendCents: 2000, spendChangePct: 0 }] })
  })

  it('only days read on both sides are compared', () => {
    // The 2nd was not read, so the 4th has nothing to stand against.
    const s = sum([amazonIT], { ads: [row(amazonIT, D[0]!, 400), row(amazonIT, D[2]!, 500), row(amazonIT, D[3]!, 9000)] })
    expect(s.total.compare).toMatchObject({ read: { days: 1, of: 2 }, cost: [{ spendCents: 500, previousSpendCents: 400, spendChangePct: 25 }] })
  })

  it('nothing before: no percent; nothing to compare: no numbers', () => {
    const zero = sum([amazonIT], { ads: [row(amazonIT, D[2]!, 500)], readDays: read([amazonIT, D]) })
    expect(zero.total.compare!.cost).toEqual([{ currency: 'EUR', spendCents: 500, previousSpendCents: 0, spendChangePct: null }])
    const none = sum([amazonIT], { ads: [row(amazonIT, D[2]!, 500)] })
    expect(none.total.compare).toEqual({ read: { days: 0, of: 2 }, leftOut: ['amazon-IT'], cost: [], clicks: null, views: null, orders: null })
  })
})

describe('ads cost out of all sales, and profit', () => {
  const shop: ShopFact[] = [
    { channel: 'AMAZON', place: 'amazon-IT', date: D[2]!, currency: 'EUR', grossRevenueCents: 10_000 },
    { channel: 'EBAY', place: 'ebay-IT', date: D[2]!, currency: 'EUR', grossRevenueCents: 4000 },
    { channel: 'EBAY', place: null, date: D[2]!, currency: 'EUR', grossRevenueCents: 1000 },
  ]
  const shopKnown = new Map([['AMAZON', { from: D[0]!, through: D[3]! }], ['EBAY', { from: D[0]!, through: D[3]! }]])
  const ads = [row(amazonIT, D[2]!, 1000), row(ebayIT, D[2]!, 200), row(google, D[2]!, 5000)]
  const profit: ProfitFact[] = [{ place: 'amazon-IT', date: D[2]!, profitBeforeAdsCents: 3000, knownSalesCents: 9000, estimatedSalesCents: 1000 }]
  const facts = { ads, shop, shopKnown, profit, profitChannels: new Set(['AMAZON']) }

  it('only the places with a shop of their own; the cost of the others is left out and named', () => {
    const s = sum([amazonIT, ebayIT, google], facts)
    expect(s.total.numbers.cost).toEqual([{ currency: 'EUR', spendCents: 6200 }])
    expect(s.shop.places).toEqual(['amazon-IT', 'ebay-IT'])
    expect(s.shop.leftOut).toEqual([{ place: 'google', why: 'no_own_shop' }])
    // 1200 out of 15,000: all of eBay is chosen, so its sales without a market count.
    expect(s.shop.sums).toEqual([{ currency: 'EUR', grossRevenueCents: 15_000, spendCents: 1200, tacos: 8 }])
    expect(s.shop.withoutMarket).toEqual([{ channel: 'EBAY', currency: 'EUR', grossRevenueCents: 1000, counted: true }])
    expect(s.days[0]!.shop).toEqual([{ currency: 'EUR', grossRevenueCents: 15_000 }])
  })

  it('the shop against the days before: only days known on both sides', () => {
    const at = (date: string, cents: number) => ({ channel: 'AMAZON', place: 'amazon-IT', date, currency: 'EUR', grossRevenueCents: cents })
    const all = { ads: D.map((d) => row(amazonIT, d, 1000)), shop: [at(D[0]!, 5000), at(D[1]!, 5000), at(D[2]!, 10_000), at(D[3]!, 10_000)] }
    expect(sum([amazonIT], { ...all, shopKnown }).shop.compare).toEqual({
      read: { days: 2, of: 2 }, sums: [{ currency: 'EUR', grossRevenueCents: 20_000, previousGrossRevenueCents: 10_000, revenueChangePct: 100, tacos: 10, previousTacos: 20 }],
    })
    // Nexus knows the sales from the 2nd on: the 3rd stands against nothing, the 4th against the 2nd.
    expect(sum([amazonIT], { ...all, shopKnown: new Map([['AMAZON', { from: D[1]!, through: D[3]! }]]) }).shop.compare).toEqual({
      read: { days: 1, of: 2 }, sums: [{ currency: 'EUR', grossRevenueCents: 10_000, previousGrossRevenueCents: 5000, revenueChangePct: 100, tacos: 10, previousTacos: 20 }],
    })
    expect(sum([amazonIT], { ...all, shopKnown: new Map([['AMAZON', { from: D[2]!, through: D[3]! }]]) }).shop.compare).toEqual({ read: { days: 0, of: 2 }, sums: [] })
  })

  it('sales without a market are not given to one: only a part of eBay chosen, they stay out and are said', () => {
    const s = sum([ebayIT], facts, { every: [amazonIT, ebayIT, ebayES] })
    expect(s.shop.sums[0]).toMatchObject({ grossRevenueCents: 4000, tacos: 5 })
    expect(s.shop.withoutMarket).toEqual([{ channel: 'EBAY', currency: 'EUR', grossRevenueCents: 1000, counted: false }])
  })

  it('a day whose sales are not known takes its ads cost out too', () => {
    const s = sum([amazonIT], { ...facts, ads: [row(amazonIT, D[2]!, 1000), row(amazonIT, D[3]!, 700)], shopKnown: new Map([['AMAZON', { from: D[0]!, through: D[2]! }]]) })
    expect(s.shop.sums[0]).toMatchObject({ grossRevenueCents: 10_000, spendCents: 1000, tacos: 10 })
    expect(s.shop.read).toEqual({ days: 1, of: 2 })
    expect(s.days.map((d) => d.shop)).toEqual([[{ currency: 'EUR', grossRevenueCents: 10_000 }], null])
  })

  it('no shop sales in Nexus: not known, never 0', () => {
    const s = sum([amazonIT], { ...facts, shop: [], shopKnown: new Map() })
    expect(s.shop).toMatchObject({ places: [], leftOut: [{ place: 'amazon-IT', why: 'no_sales_read' }], sums: [] })
  })

  it('sales are known and the ads were not read: no share, and it says which of the two is missing', () => {
    expect(sum([amazonIT], { ...facts, ads: [] }).shop).toMatchObject({ leftOut: [{ place: 'amazon-IT', why: 'ads_not_read' }], sums: [], read: { days: 0, of: 2 } })
  })

  it('ads paid in another currency than the shop sells in: no share is made', () => {
    const s = sum([amazonIT], { ...facts, ads: [row(amazonIT, D[2]!, 1000, 0, { currency: 'USD' })] })
    expect(s.shop.leftOut).toEqual([{ place: 'amazon-IT', why: 'other_currency' }])
  })

  it('profit after ads: the whole ads cost of the place, and the share of sales with a known cost', () => {
    const s = sum([amazonIT, ebayIT, google], facts)
    expect(s.shop.profit).toEqual({
      places: ['amazon-IT'], leftOut: [{ place: 'google', why: 'no_own_shop' }, { place: 'ebay-IT', why: 'fees_not_known' }],
      sums: [{ currency: 'EUR', shopSalesCents: 10_000, knownSalesCents: 9000, profitBeforeAdsCents: 3000, spendCents: 1000, profitAfterAdsCents: 2000, leavesPct: 33.3, costKnownPct: 90, costEstimatedPct: 10 }],
      notTakenOff: ['vat', 'returns'],
    })
  })

  it('what a sale leaves for ads: both numbers, the one in force by the switch and by what is proven there', () => {
    // 90.00 of known sales with 9.00 of tax inside leave 30.00: 33.3% with the tax, 21 of 81 without it.
    const of = (o: Partial<ProfitFact>) => { const { leavesPct, leavesTax } = sum([amazonIT], { ...facts, profit: [{ ...profit[0]!, taxCents: 900, ...o }] }).shop.profit.sums[0]!; return { leavesPct, leavesTax } }, both = { withTax: 33.3, withoutTax: 25.9 }
    expect(of({})).toEqual({ leavesPct: 33.3, leavesTax: { ...both, held: 'off' } }); expect(of({ limitOut: true, counts: 'without_tax' })).toEqual({ leavesPct: 25.9, leavesTax: { ...both, held: null } })
    expect(of({ limitOut: true, counts: null })).toEqual({ leavesPct: 33.3, leavesTax: { ...both, held: 'not_proven' } }); expect(of({ limitOut: true, taxCents: null })).toEqual({ leavesPct: 33.3, leavesTax: undefined }); expect(of({ knownSalesCents: 7900 })).toEqual({ leavesPct: null, leavesTax: undefined })
  })
  it('🔴 one of two markets without a tax rate: the tax goes off the other one, so the profit is what its days add up to', () => {
    const day = (p: PlaceRow, taxCents: number | null) => ({ ...profit[0]!, place: p.id, taxCents, taxOut: true }), shop = [amazonIT, amazonDE].map((p) => ({ channel: 'AMAZON', place: p.id, date: D[2]!, currency: 'EUR', grossRevenueCents: 10_000 }))
    const of = (it: number | null, de: number | null) => { const s = sum([amazonIT, amazonDE], { ...facts, ads: [row(amazonIT, D[2]!, 1000), row(amazonDE, D[2]!, 1000)], shop, profit: [day(amazonIT, it), day(amazonDE, de)] }).shop.profit; return [s.sums[0]!.profitBeforeAdsCents, s.sums[0]!.profitAfterAdsTax, s.notTakenOff] }
    expect(of(900, 700)).toEqual([4_400, { withTax: 4_000, withoutTax: 2_400, held: null }, ['returns']]); expect(of(900, null)).toEqual([5_100, undefined, ['vat', 'returns']]); expect(of(null, null)).toEqual([6_000, undefined, ['vat', 'returns']])
  })
  it('🔴 what a sale leaves for ads: both numbers, each place by its own tax; one place without a tax on record, and only the number with the tax is there', () => {
    const of = (places: PlaceRow[], rows: Array<Partial<ProfitFact>>) => { const { leavesPct, leavesTax } = sum(places, { ...facts, profit: rows.map((o) => ({ ...profit[0]!, ...o })) }).shop.profit!.sums[0]!; return { leavesPct, leavesTax } }
    // 90.00 of known sales with 9.00 of tax inside leave 30.00: 33.3% with the tax, 21 of 81 without it.
    expect(of([amazonIT], [{ taxCents: 900 }])).toEqual({ leavesPct: 33.3, leavesTax: { withTax: 33.3, withoutTax: 25.9, held: 'off' } }); expect(of([amazonIT], [{ taxCents: null }])).toEqual({ leavesPct: 33.3, leavesTax: undefined }); expect(of([amazonIT], [{ taxCents: 0 }]).leavesTax).toEqual({ withTax: 33.3, withoutTax: 33.3, held: 'off' })
    expect(of([amazonIT], [{ taxCents: 900, knownSalesCents: 7900 }])).toEqual({ leavesPct: null, leavesTax: undefined })
  })

  it('🔴 a market that loses money counts as a loss: all are added up first, then counted once', () => {
    const at = (de: number, it: number) => {
      const rows = (p: PlaceRow, costs: number, tax: number) => ({ place: p.id, date: D[2]!, profitBeforeAdsCents: 100_000 - costs * 100, knownSalesCents: 100_000, estimatedSalesCents: 0, taxCents: 100_000 - 100_000 / (1 + tax) })
      const p = sum([amazonIT, amazonDE], { ...facts, ads: [row(amazonIT, D[2]!, 1000), row(amazonDE, D[2]!, 1000)], shop: [amazonIT, amazonDE].map((p) => ({ channel: 'AMAZON', place: p.id, date: D[2]!, currency: 'EUR', grossRevenueCents: 100_000 })), profit: [rows(amazonDE, de, 0.19), rows(amazonIT, it, 0.22)] }).shop.profit!.sums[0]!
      return [p.leavesTax?.withTax, p.leavesTax?.withoutTax, (p.losing ?? []).map((l) => [l.id, l.soldCents, l.costsCents, l.taxCents])]
    }
    // The number with the tax is the one the engines take today: there the loss counts as 0, so 40% and 0% are 20%.
    expect(at(600, 1200)).toEqual([20, 0, [['amazon-IT', 100_000, 120_000, 18_033]]]); expect(at(500, 1600)).toEqual([25, 0, [['amazon-IT', 100_000, 160_000, 18_033]]])
    // It loses only without the tax: 819.67 of sales, 950.00 of costs.
    expect(at(500, 950)).toEqual([27.5, 12.7, [['amazon-IT', 100_000, 95_000, 18_033]]]); expect(at(500, 500)).toEqual([50, 39.8, []])
  })

  it('too few sales with a known cost: no profit after ads', () => {
    const s = sum([amazonIT], { ...facts, profit: [{ ...profit[0]!, knownSalesCents: 7900 }] })
    expect(s.shop.profit.sums[0]).toMatchObject({ costKnownPct: 79, profitAfterAdsCents: null, profitBeforeAdsCents: 3000 })
    const none = sum([amazonIT], { ...facts, profit: [] })
    expect(none.shop.profit).toMatchObject({ places: [], leftOut: [{ place: 'amazon-IT', why: 'cost_not_known' }], sums: [] })
  })

  it('the same for each place alone', () => {
    expect(sum([amazonIT, google], facts).shop.byPlace).toEqual([{ place: 'amazon-IT', currency: 'EUR', grossRevenueCents: 10_000, spendCents: 1000, tacos: 10 }])
  })
})

describe('one place in the list of places', () => {
  const facts = (over: Partial<PlaceFacts>): PlaceFacts => ({ ads: [], readDays: new Map(), shop: [], shopKnown: new Map(), profit: [], profitChannels: new Set(), ...over })
  const days = [D[2]!, D[3]!]
  it('says the sales of its own ads and what they cost out of them', () => {
    const x = placeNumbers(amazonIT, facts({ ads: [row(amazonIT, D[2]!, 1000, 4000), row(amazonIT, D[3]!, 500, 1000), row(amazonDE, D[3]!, 900, 9000)] }), days)
    expect(x.sales).toEqual([{ currency: 'EUR', salesCents: 5000, acos: 30 }])
  })
  it('read and nothing sold: 0 and no ACoS; not read: no sales at all', () => {
    expect(placeNumbers(amazonIT, facts({ ads: [row(amazonIT, D[2]!, 1000)] }), days).sales).toEqual([{ currency: 'EUR', salesCents: 0, acos: null }])
    expect(placeNumbers(amazonIT, facts({}), days).sales).toEqual([])
  })
})

describe('order', () => {
  it('the largest cost first; by name for a person who may not see the cost', () => {
    const ads = [row(amazonIT, D[2]!, 100), row(ebayIT, D[2]!, 900)]
    expect(sum([amazonIT, ebayIT], { ads }, { split: 'channel' }).parts.map((p) => p.key)).toEqual(['EBAY', 'AMAZON'])
    expect(sum([amazonIT, ebayIT], { ads }, { split: 'channel', orderByCost: false }).parts.map((p) => p.key)).toEqual(['AMAZON', 'EBAY'])
  })
  it('a place without a market is a part of its own', () => {
    expect(sum([amazonIT, google], { ads: [row(amazonIT, D[2]!, 5), row(google, D[2]!, 9)] }, { split: 'market' }).parts.map((p) => [p.key, p.label])).toEqual([['none', 'No market'], ['IT', 'Italy']])
  })
})
