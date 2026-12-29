/** The tiles, the days, their age and the flags of the Overview. Made-up numbers. */
import { describe, expect, it } from 'vitest'
import { ADS_OVERVIEW_DAY_SORTS, type AdsOverviewFlag } from '@nexus/shared/ads-overview'
import type { AdsPlacesDay, AdsPlacesSummary } from '@nexus/shared/ads-places'
import { ageOf, DAY_ORDERS, deltaOf, enough, marksOf, partsOf, profitOf, rowsOf, shopsCounted, tilesOf } from './numbers'

const eur = (n: number) => [{ currency: 'EUR', spendCents: n }]
const RULE = { AMAZON: 'amazon_7_days_after_click', EBAY: 'ebay_30_days_after_any_click', GOOGLE: 'google_account_rules' } as const
const part = (key: string, label: string, spend: number) => ({ key, label, places: [], read: { days: 2, of: 2 }, numbers: { cost: eur(spend), clicks: 10, views: 100, orders: 1 }, compare: null })
const channel = (key: 'AMAZON' | 'EBAY' | 'GOOGLE', label: string, spend: number, salesCents: number) => ({ ...part(key, label, spend), channel: key, salesRule: RULE[key], ordersAre: 'orders', hasOwnShop: key !== 'GOOGLE', sales: [{ currency: 'EUR', salesCents, acos: salesCents ? (spend / salesCents) * 100 : null, previousSalesCents: null, salesChangePct: null }] })
const day = (date: string, spend: number | null, sales: AdsPlacesDay['sales'], parts: AdsPlacesDay['parts'] = {}): AdsPlacesDay => ({ date, read: { days: spend == null ? 0 : 1, of: 1 }, numbers: spend == null ? { cost: [], clicks: null, views: null, orders: null } : { cost: eur(spend), clicks: 40, views: 900, orders: 2 }, parts, sales, shop: null })
const profitSum = (over = {}) => ({ currency: 'EUR', profitBeforeAdsCents: 9_000, spendCents: 3_000, profitAfterAdsCents: 6_000 as number | null, costKnownPct: 100, costEstimatedPct: 0, ...over })
const summary = (over: Record<string, unknown> = {}): AdsPlacesSummary => ({
  window: { from: '2026-03-01', to: '2026-03-02', days: 2 }, comparison: { previousFrom: '2026-02-27', previousTo: '2026-02-28', days: 2 }, choice: { places: ['amazon-IT', 'ebay-IT'], split: 'none', unknown: [], noMarket: [] },
  total: { ...part('', 'All', 3_000), numbers: { cost: eur(3_000), clicks: 100, views: 10_000, orders: 4 } }, parts: [], channels: [channel('AMAZON', 'Amazon', 2_000, 10_000), channel('EBAY', 'eBay', 1_000, 20_000)],
  shop: { places: ['amazon-IT', 'ebay-IT'], leftOut: [], read: { days: 4, of: 4 }, sums: [{ currency: 'EUR', grossRevenueCents: 60_000, spendCents: 3_000, tacos: 5 }], compare: null, withoutMarket: [], profit: { places: ['amazon-IT'], leftOut: [], sums: [], notTakenOff: ['vat', 'returns'] } },
  days: [day('2026-03-01', 1_000, [{ channel: 'AMAZON', currency: 'EUR', salesCents: 4_000, acos: 25 }]), day('2026-03-02', 2_000, [{ channel: 'AMAZON', currency: 'EUR', salesCents: 0, acos: null }]), day('2026-03-03', null, [])], ...over,
}) as unknown as AdsPlacesSummary
const NONE = { gaps: null }, only = (s: ReturnType<typeof channel>, spend: number) => summary({ channels: [s], total: { ...part('', 'All', spend), numbers: { cost: eur(spend), clicks: 100, views: 10_000, orders: 4 } } })

describe('the tiles', () => {
  it('several channels: one cost, the sales of each beside each other, and never one ACoS for all', () => {
    const t = tilesOf(summary(), NONE)
    expect(t.map((x) => [x.label, x.value])).toEqual([['Ads cost', '€30'], ['Sales from Amazon ads', '€100'], ['Sales from eBay ads', '€200'], ['Ads cost out of all sales', '5.0%']])
    expect(t[0]!.hint).toBe('Amazon €20 · eBay €10'); expect(t[1]!.hint).toBe('ACoS 20.0% · sold up to 7 days after a click')
  })
  it('pounds and euros stand beside each other, they are never added', () => {
    const s = summary(); s.total.numbers.cost = [{ currency: 'EUR', spendCents: 1_000 }, { currency: 'GBP', spendCents: 555 }]
    expect(tilesOf(s, NONE)[0]!.value).toBe('€10 + £6')
  })
  it('"all sales" names the shops it knows, and the one it does not', () => {
    const s = summary(); s.shop.places = ['amazon-IT']
    expect(shopsCounted(s)).toEqual(['Amazon']); const t = tilesOf(s, NONE).find((x) => x.key === 'tacos')!
    expect(t.hint).toBe('Of €600 shop sales on Amazon'); expect(t.tip).toContain('of all orders on Amazon, with and without ads'); expect(t.tip).toContain('The shop sales of eBay are not in Nexus.')
  })
  it('one channel has its own: ACoS in percent, a loss of sales is a word and no 0%', () => {
    expect(tilesOf(only(channel('AMAZON', 'Amazon', 16_000, 10_000), 16_000), NONE).map((x) => [x.key, x.value])).toEqual([['spend', '€160'], ['sales:AMAZON', '€100'], ['acos', '160.0%'], ['orders', '4'], ['views', '10,000']])
    expect(tilesOf(only(channel('AMAZON', 'Amazon', 100, 200), 100), { gaps: { gaps: [], covered: null, rates: null, campaigns: [{ channel: 'AMAZON', on: 1, paused: 3 }] } })[0]!.hint).toBe('1 campaign on, 3 paused')
    expect(tilesOf(only(channel('EBAY', 'eBay', 1_000, 0), 1_000), NONE).find((x) => x.key === 'acos')).toMatchObject({ label: 'Fees out of these sales', value: '–', hint: 'No sale from an ad' })
  })
  it('profit: what stays, a loss with its sign, and "Not known" while too few costs are known', () => {
    const s = summary(), at = () => tilesOf(s, NONE).find((x) => x.key === 'profit')
    expect(at()).toBeUndefined(); expect(profitOf(s)).toBeNull()
    s.shop.profit!.sums = [profitSum()]; expect(at()).toMatchObject({ value: '€60', hint: '10% of the shop sales, after all costs' }); expect(at()!.tip).toContain('VAT and what buyers sent back are not taken off yet.')
    s.shop.profit!.sums = [profitSum({ profitAfterAdsCents: -500 })]; expect(at()!.value).toMatch(/^[-−]€5$/)
    s.shop.profit!.sums = [profitSum({ profitAfterAdsCents: null, costKnownPct: 40 })]; expect(at()).toMatchObject({ value: 'Not known', win: 'gap-cost' }); expect(at()!.hint).toContain('Only 40%')
  })
  it('a change says which way is good; no change is neither', () => {
    expect([deltaOf(6.24, true), deltaOf(-0.4, false, ' pts'), deltaOf(-3, null), deltaOf(0.01, true), deltaOf(null, true)]).toEqual([{ value: '+6.2%', good: true }, { value: '−0.4 pts', good: true }, { value: '−3.0%', good: null }, { value: '0.0%', good: null }, null])
  })
  it('nothing read is a dash and no 0; a day that is missing is said', () => {
    const s = summary({ channels: [], days: [] }); s.total = { ...s.total, read: { days: 1, of: 2 }, numbers: { cost: [], clicks: null, views: null, orders: null } }; s.shop.sums = []
    expect(tilesOf(s, NONE).map((x) => x.value)).toEqual(['–', '–']); expect(tilesOf(s, NONE)[0]!.hint).toContain('Not all days are read yet')
  })
})

describe('the days of the chart', () => {
  const rows = rowsOf(summary(), 'EUR', { places: [], knownPct: 100, days: [{ date: '2026-03-01', sums: [{ currency: 'EUR', profitCents: -700, spendCents: 1_000 }] }] } as never)
  it('a day without a sale has no ACoS: a gap, not the best value', () => { expect(rows[1]).toMatchObject({ day: '2 Mar', spend: 20, sales_AMAZON: 0 }); expect(rows[1]).not.toHaveProperty('acos_AMAZON'); expect(rows[0]).toMatchObject({ acos_AMAZON: 25, profit: -7 }) })
  it('a day nobody read has no number at all', () => expect(rows[2]).toEqual({ day: '3 Mar', date: '2026-03-03' }))
  it('one day is no line', () => { expect(enough(rows, ['spend'])).toBe(true); expect(enough(rows, ['profit'])).toBe(false) })
  it('more than six parts are the five largest and the rest, with its sum', () => {
    const parts = 'ABCDEFG'.split('').map((k) => part(k, `Market ${k}`, 100)), s = summary({ parts, days: [day('2026-03-01', 700, [], Object.fromEntries(parts.map((p) => [p.key, p.numbers])))] })
    expect(partsOf(s).map((p) => p.label)).toEqual(['Market A', 'Market B', 'Market C', 'Market D', 'Market E', '2 more']); expect(rowsOf(s, 'EUR', null)[0]).toMatchObject({ part_A: 1, part_rest: 2 })
  })
})

describe('how old the numbers are', () => {
  it('each channel by its own reading, and what still moves', () => {
    const at = (id: string, lastReadAt: string | null) => ({ id, channel: id.split('-')[0]!.toUpperCase(), hasAds: true, lastReadAt })
    const now = new Date('2026-03-03T15:00:00'), text = ageOf(summary(), [at('amazon-IT', new Date('2026-03-03T06:05:00').toISOString()), at('ebay-IT', null)], now)
    expect(text).toBe('Changes are against the 2 days before, 27 February to 28 February. Amazon was read today at 06:05, eBay was not read yet. Sales of Amazon ads still come in for some days. eBay fees can move for 72 hours.')
  })
})

describe('the flags', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ date: `2026-03-${String(i + 1).padStart(2, '0')}`, day: `${i + 1} Mar` })), flag = (i: number, byPerson: number, n = 1): AdsOverviewFlag => ({ date: rows[i]!.date, n, byPerson, first: [{ channel: 'AMAZON', field: 'dailyBudget', before: '10', after: '12.5', name: 'Lamps', currency: 'GBP' }] })
  it('says when, how many, by whom, and the amount in its own money', () => expect(marksOf([flag(2, 1, 3)], rows)).toEqual([{ i: 2, tone: 'you', says: '3 Mar, 3 changes, 1 by a person: Budget £10 → £13, Lamps; and more' }]))
  it('when nearly every day has one, only those of a person stay', () => { expect(marksOf(rows.map((_, i) => flag(i, i === 4 ? 1 : 0)), rows).map((m) => m.i)).toEqual([4]); expect(marksOf(rows.map((_, i) => flag(i, 0)), rows)).toHaveLength(12) })
  it('a day that is not in the chart has none', () => expect(marksOf([{ ...flag(0, 1), date: '2026-04-01' }], rows)).toEqual([]))
})

it('the list of products and days can stand in the order of every number it shows', () => {
  expect([...new Set(DAY_ORDERS.map((o) => o.value.split('.')[0]))].sort()).toEqual([...ADS_OVERVIEW_DAY_SORTS].sort())
  expect(new Set(DAY_ORDERS.map((o) => o.label)).size).toBe(DAY_ORDERS.length)
  expect(DAY_ORDERS[0]!.value).toBe('date.desc')
})
