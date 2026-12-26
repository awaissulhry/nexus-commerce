/** The tiles, the days and the money table. Made-up numbers. */
import { describe, expect, it } from 'vitest'
import type { AdsPlace, AdsPlacesDay, AdsPlacesSummary } from '@nexus/shared/ads-places'
import { ageWords, graphRows, metricsFromOld, metricsOf, moneyOnAxis, moneyTable, splitDays, tilesOf } from './overview'

const eur = (n: number) => [{ currency: 'EUR', spendCents: n }]
const place = (id: string, spend: number, sales: number, over: Partial<AdsPlace> = {}): AdsPlace => {
  const [channel, market] = id.split('-')
  return { id, channel: channel!.toUpperCase(), market: market ?? null, name: id, currency: 'EUR', access: 'write', whyReadOnly: null, hasAds: true, lastReadAt: null, readThrough: null, read: { days: 2, of: 2 }, numbers: { cost: eur(spend), clicks: spend / 50, views: spend, orders: 2 }, sales: [{ currency: 'EUR', salesCents: sales, acos: sales ? (spend / sales) * 100 : null }], ...over }
}
const day = (date: string, spend: number, clicks: number, orders: number, sales: number, shop: number | null): AdsPlacesDay => ({ date, read: { days: 1, of: 1 }, numbers: { cost: eur(spend), clicks, views: clicks * 100, orders }, parts: { AMAZON: { cost: eur(spend), clicks, views: 0, orders } }, sales: [{ channel: 'AMAZON', currency: 'EUR', salesCents: sales, acos: sales ? (spend / sales) * 100 : null }], shop: shop == null ? null : [{ currency: 'EUR', grossRevenueCents: shop }] })
const card = { salesRule: 'amazon_7_days_after_click', ordersAre: 'orders', hasOwnShop: true } as const
const part = (key: string, label: string, spend: number) => ({ key, label, places: [], read: { days: 2, of: 2 }, numbers: { cost: eur(spend), clicks: 10, views: 100, orders: 1 }, compare: null })
const channel = (key: string, label: string, spend: number, salesCents: number) => ({ ...part(key, label, spend), ...card, channel: key, sales: [{ currency: 'EUR', salesCents, acos: (spend / salesCents) * 100, previousSalesCents: null, salesChangePct: 5 }] })
const summary = (over: Partial<AdsPlacesSummary> = {}): AdsPlacesSummary => ({
  window: { from: '2026-03-01', to: '2026-03-02', days: 2 }, comparison: null, choice: { places: [], split: 'none', unknown: [], noMarket: [] },
  total: { ...part('', 'All', 3000), numbers: { cost: eur(3000), clicks: 100, views: 10_000, orders: 4 } }, parts: [], channels: [channel('AMAZON', 'Amazon', 2000, 10_000), channel('EBAY', 'eBay', 1000, 20_000)],
  shop: { places: ['amazon-IT'], leftOut: [], read: { days: 2, of: 2 }, sums: [{ currency: 'EUR', grossRevenueCents: 60_000, spendCents: 3000, tacos: 5 }], byPlace: [], compare: null, withoutMarket: [], profit: { places: [], leftOut: [], sums: [], notTakenOff: ['vat'] } },
  days: [day('2026-03-01', 1000, 40, 1, 4000, 20_000), day('2026-03-02', 2000, 60, 3, 6000, null)], ...over,
})

describe('the tiles', () => {
  it('several channels: one cost, sales beside each other, never one ACoS for all', () => {
    const t = tilesOf(summary())
    expect(t.map((x) => x.label)).toEqual(['Spend', 'Sales on Amazon', 'Sales on eBay', 'Ads cost of all sales', 'Orders'])
    expect(t[0]).toMatchObject({ value: '€30', hint: 'Amazon €20 · eBay €10' })
    expect(t[1]!.hint).toBe('ACoS 20%, 7 days after a click')
  })
  it('profit takes the last place only when it is known, and says what is missing in it', () => {
    const s = summary()
    s.shop.profit!.sums = [{ currency: 'EUR', shopSalesCents: 20_000, knownSalesCents: 20_000, profitBeforeAdsCents: 9000, spendCents: 3000, profitAfterAdsCents: 6000, costKnownPct: 100, costEstimatedPct: 0 }]
    expect(tilesOf(s).at(-1)).toMatchObject({ label: 'Profit after ads', value: '€60', graph: false, hint: 'After product cost and fees, not VAT' })
    s.shop.profit!.sums[0]!.profitAfterAdsCents = null
    expect(tilesOf(s).at(-1)!.label).toBe('Orders')
  })
  it('one channel has its own five', () => {
    const t = tilesOf(summary({ channels: [channel('AMAZON', 'Amazon', 3000, 10_000)] }))
    expect(t.map((x) => [x.label, x.value])).toEqual([['Spend', '€30'], ['Sales from ads', '€100'], ['ACoS', '30%'], ['Orders', '4'], ['Price of a click', '€0.30']])
  })
  it('nothing read is a dash and not 0', () => {
    const s = summary({ channels: [], days: [] })
    s.total = { ...s.total, numbers: { cost: [], clicks: null, views: null, orders: null } }; s.shop.sums = []
    expect(tilesOf(s).map((x) => x.value)).toEqual(['–', '–'])
  })
  it('two currencies stand beside each other', () => {
    const s = summary(); s.total.numbers.cost = [{ currency: 'EUR', spendCents: 3000 }, { currency: 'GBP', spendCents: 900 }]
    expect(tilesOf(s)[0]!.value).toBe('€30 + £9')
  })
})

describe('the days', () => {
  const s = summary({ channels: [channel('AMAZON', 'Amazon', 3000, 10_000)] }), m = metricsOf(s), of = (k: string) => m.find((x) => x.key === k)!
  it('a share of the window is made from its sums, not from the middle of its days', () => {
    expect(of('cpc').of(s.days)).toBe(30)
    expect(of('acos:AMAZON').of(s.days)).toBe(30)
  })
  it('a day whose shop sales nobody knows takes its cost out of the share', () => expect(of('tacos').of(s.days)).toBe(5))
  it('the middle of 7 days', () => {
    const rows = graphRows(s.days, m, true)
    expect([rows[1]!.spend, rows[1]!['acos:AMAZON']]).toEqual([1500, 30])
    expect(graphRows(s.days, m, false)[1]!.tacos).toBeNull()
  })
  it('takes over what the old graph plotted', () => expect(metricsFromOld(['sales', 'tacos', 'nonsense'])).toEqual(['sales:AMAZON', 'tacos']))
})

describe('where the money goes', () => {
  const places = [place('amazon-IT', 6000, 20_000), place('amazon-DE', 2000, 0), place('ebay-IT', 1000, 9000), place('google', 500, 0), place('ebay-ES', 0, 0, { hasAds: false })]
  const all = new Set(places.map((p) => p.id))
  it('markets under each other, channels beside each other, a channel without a market last', () => {
    const t = moneyTable(places, all, 'spend', 6)
    expect(t.channels).toEqual(['AMAZON', 'EBAY', 'GOOGLE'])
    expect(t.rows.map((r) => [r.market, ...r.cells.map((c) => c?.words ?? null), r.total])).toEqual([['IT', '€60', '€10', null, '€70'], ['DE', '€20', null, null, '€20'], ['', null, null, '€5', '€5']])
    expect(t.rows[0]!.cells[0]).toMatchObject({ under: '63% of it', weight: 1, on: true })
  })
  it('what is not chosen stands there, off, and is not in the sum', () => {
    const t = moneyTable(places, new Set(['amazon-IT']), 'spend', 6)
    expect(t.rows[0]!.cells[1]).toMatchObject({ on: false, under: 'off' })
    expect([t.chosen.total, ...t.chosen.byChannel.map((c) => c.words)]).toEqual(['€60', '€60', '–', '–'])
  })
  it('sales and ACoS have no sum over channels', () => {
    for (const m of ['sales', 'acos'] as const) { const t = moneyTable(places, all, m, 6); expect([t.chosen.total, t.rows[0]!.total]).toEqual(['–', '–']) }
    expect(moneyTable(places, all, 'acos', 6).chosen.byChannel[0]!.words).toBe('40%')
  })
  it('a place nobody read says so', () => expect(moneyTable([place('amazon-IT', 0, 0, { numbers: { cost: [], clicks: null, views: null, orders: null }, sales: [] })], all, 'spend', 6).rows[0]!.cells[0]!.words).toBe('Not read'))
  it('many markets: the largest first, the rest behind a button', () => {
    const many = Array.from({ length: 9 }, (_, i) => place(`amazon-${String.fromCharCode(65 + i)}X`, 100 * (i + 1), 0))
    const t = moneyTable(many, new Set(), 'spend', 6)
    expect([t.rows[0]!.market, t.rows.length, t.hidden]).toEqual(['IX', 6, 3])
  })
  it('the bars: the five largest parts and the rest as one', () => {
    const s = summary({ parts: Array.from({ length: 8 }, (_, i) => part(`P${i}`, `P${i}`, 100)) })
    s.days = [{ ...s.days[0]!, parts: Object.fromEntries(s.parts.map((p) => [p.key, p.numbers])) }]
    const d = splitDays(s)
    expect(d.parts.map((p) => p.label)).toEqual(['P0', 'P1', 'P2', 'P3', 'P4', '3 more'])
    expect(d.rows[0]).toMatchObject({ spend_P0: 1, spend_rest: 3 })
  })
  it('very much money is drawn in thousands, so the axis has room for its numbers', () => {
    expect(moneyOnAxis([{ day: '1 Dec', spend: 99_999, orders: 7 }])).toEqual({ per: 1, rows: [{ day: '1 Dec', spend: 99_999, orders: 7 }] })
    expect(moneyOnAxis([{ day: '1 Dec', spend: 1_400_000, spend_rest: 400_000, orders: 7 }, { day: '2 Dec' }])).toEqual({ per: 1000, rows: [{ day: '1 Dec', spend: 1400, spend_rest: 400, orders: 7 }, { day: '2 Dec' }] })
  })
  it('a day nobody read has no bar and no 0', () => {
    const s = summary(), first = s.days[0]!
    s.days = [first, { ...first, date: '2026-12-24', numbers: { cost: [], clicks: null, views: null, orders: null }, parts: {} }]
    expect(splitDays(s).rows[1]).toEqual({ day: expect.any(String) })
    expect(tilesOf(s).find((t) => t.key === 'spend')!.values).toHaveLength(1)
  })
})

describe('how old the numbers are', () => {
  const place = (name: string, readThrough: string | null, lastReadAt: string | null, hasAds = true) => ({ name, readThrough, lastReadAt, hasAds }), now = new Date(2026, 11, 24, 12)
  const at = new Date(2026, 11, 24, 7, 41).toISOString()
  it('one day for every place: one sentence', () => { expect(ageWords([place('Amazon Italy', '2026-12-23', at), place('eBay Italy', '2026-12-23', at)], now)).toBe('The numbers run through 23 Dec. Last read today 07:41.') })
  it('a late market is named, and does not hide behind the newest one', () => {
    expect(ageWords([place('Amazon Italy', '2026-12-23', at), place('Amazon Germany', '2026-12-20', at), place('Amazon Spain', null, null)], now)).toBe('The numbers run through 23 Dec; Amazon Germany only through 20 Dec; not read yet: Amazon Spain. Last read today 07:41.')
  })
  it('nothing read is said, never shown as a time; a place without ads does not count', () => {
    expect(ageWords([place('Amazon Italy', null, null)], now)).toBe('No numbers came in yet.')
    expect(ageWords([place('eBay France', null, null, false)], now)).toBe('')
  })
})
