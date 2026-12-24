/** The pure rules of the Ad Manager's lists: the numbers of a line, who sets a campaign, how a cost was made, stock, the days of a cap, a comparison. */
import { describe, expect, it, vi } from 'vitest'
import type { AdsManagerSetBy } from '@nexus/shared/ads-manager'

vi.mock('../../../db.js', () => ({ default: {} }))
const { ebaySetBy, ofCampaign } = await import('./setters.js')
const { madeOf, stockOf } = await import('./products.js')
const { capWindow, compareValues } = await import('./portfolios.js')
const { compared, pairedDays } = await import('./compare.js')
const { breakEvenPct } = await import('./profit.js')
const { newOf, numbersOf, ordersOf } = await import('./words.js')
const { numbersSql, WIDE } = await import('./numbers.js')
const { groupBid, keywordBid } = await import('./bid-shown.js')

const setBy = (kind: AdsManagerSetBy['kind'], id: string | null = kind, also: AdsManagerSetBy['also'] = []): AdsManagerSetBy => ({ kind, name: id, id, also })

describe('numbers', () => {
  it('a number without its base is nothing, never zero or endless', () => {
    expect(numbersOf({ spend: 500, sales: 0, orders: 0, clicks: 0, views: 0 })).toEqual({ spendCents: 500, salesCents: 0, acos: null, roas: 0, orders: 0, clicks: 0, views: 0, cpcCents: null, ctr: null, cvr: null, cpaCents: null, aovCents: null })
    expect(Object.values(numbersOf({ spend: null, sales: null, orders: null, clicks: null, views: null })).every((v) => v === null)).toBe(true)
  })
  it('rounds once, at the end', () => {
    expect(numbersOf({ spend: 333.4, sales: 1000.6, orders: 1.5, clicks: 7, views: 900 })).toMatchObject({ spendCents: 333, salesCents: 1001, acos: 33.32, orders: 1.5, cpcCents: 48, ctr: 0.78, cpaCents: 222 })
  })
  it('other products = all sales minus the same product, and unknown when the same product is', () => {
    expect(ordersOf({ spend: 1, sales: 1000, orders: 2, clicks: 1, units: 4, ss: 700 })).toMatchObject({ aspCents: 250, otherSalesCents: 300, otherSalesPct: 30 })
    expect(ordersOf({ spend: 1, sales: 1000, orders: 2, clicks: 1, units: null, ss: null })).toMatchObject({ units: null, aspCents: null, otherSalesCents: null })
    expect(newOf({ spend: 1, sales: 1000, orders: 4, clicks: 200, units: 5, no: 1, ns: 250, nu: 2 })).toEqual({ orders: 1, ordersPct: 25, per100Clicks: 0.5, salesCents: 250, salesPct: 25, units: 2, unitsPct: 40 })
  })
  it('a bid held low is shown as the normal one, with the low one beside it', () => {
    expect(keywordBid({ bidCents: 2, suppressedFromBidCents: 35, baseBidFromCents: null })).toEqual({ bidCents: 35, lowNowCents: 2 })
    expect(keywordBid({ bidCents: 35, suppressedFromBidCents: null, baseBidFromCents: null })).toEqual({ bidCents: 35 })
    expect(groupBid({ defaultBidCents: 2, suppressedFromBidCents: 60, baseBidFromCents: 40 })).toEqual({ bidCents: 40, lowNowCents: 2 })
  })
})

describe('who sets a campaign', () => {
  it('the setter of most of its ad groups; all others are named', () => {
    expect(ofCampaign([setBy('rule', 'r1'), setBy('rule', 'r1'), setBy('plan', 'p1')])).toEqual({ ...setBy('rule', 'r1'), also: [{ kind: 'plan', name: 'p1', id: 'p1' }] })
    expect(ofCampaign([setBy('plan', 'p1', [{ kind: 'rule', name: 'r1', id: 'r1' }])]).also).toEqual([{ kind: 'rule', name: 'r1', id: 'r1' }])
  })
  it('nobody only when it is nobody for every ad group', () => {
    expect(ofCampaign([setBy('nobody', null), setBy('nobody', null), setBy('brain')]).kind).toBe('brain')
    expect(ofCampaign([]).kind).toBe('nobody')
  })
  it('eBay: a rule counts only when it may really write', () => {
    const c = { id: 'c', marketplace: 'EBAY_IT', adRateStrategy: 'FIXED', status: 'RUNNING' }
    const facts = { posture: 'INHERIT', protected: false, finder: false, rules: [{ id: 'r', name: 'Rule' }], allRules: [] }
    const on = { mode: 'AUTO', halted: false }
    expect(ebaySetBy(c, facts, on)).toMatchObject({ kind: 'rule', name: 'Rule' })
    for (const [f, account] of [[facts, { mode: 'SUGGEST', halted: false }], [facts, { mode: 'AUTO', halted: true }], [{ ...facts, posture: 'OFF' }, on], [{ ...facts, posture: 'SUGGEST' }, on]] as const) expect(ebaySetBy(c, f, account).kind).toBe('nobody')
    expect(ebaySetBy(c, { ...facts, protected: true }, on).kind).toBe('person')
    expect(ebaySetBy({ ...c, adRateStrategy: 'DYNAMIC' }, facts, on)).toMatchObject({ kind: 'shop', also: [{ kind: 'rule' }] })
  })
})

describe('products and portfolios', () => {
  it('says how a cost was made', () => {
    expect([madeOf(100, 0, 0), madeOf(100, 60, 0), madeOf(100, 0, 100), madeOf(100, 0, 40), madeOf(100, 30, 30), madeOf(0, 0, 0)]).toEqual(['read', 'by_report', 'equal_parts', 'mixed', 'mixed', null])
  })
  it('stock of all sizes together; the days are unknown without a pace, and zero without a piece', () => {
    const stock = new Map([['a', { units: 10, unitsPerDay: 1 }], ['b', { units: 5, unitsPerDay: null }], ['c', { units: 0, unitsPerDay: 2 }]])
    expect(stockOf(['a', 'b'], stock)).toEqual({ units: 15, days: 15 })
    expect(stockOf(['b'], stock)).toEqual({ units: 5, days: null })
    expect(stockOf(['c'], stock)).toEqual({ units: 0, days: 0 })
    expect(stockOf(['nobody knows'], stock)).toBeNull()
  })
  it('what an ad may cost is said only when most sales have a known cost', () => {
    expect([breakEvenPct(90, 27, 100), breakEvenPct(50, 27, 100), breakEvenPct(0, 0, 0), breakEvenPct(100, -5, 100)]).toEqual([30, null, null, 0])
  })
  it('the days of a cap: this month, or its own dates', () => {
    const cap = (budgetPolicy: string | null, startDate: string | null = null, endDate: string | null = null) => capWindow({ budgetPolicy, startDate: startDate ? new Date(startDate) : null, endDate: endDate ? new Date(endDate) : null }, '2026-03-20')
    expect(cap('MONTHLY_RECURRING')).toEqual({ from: '2026-03-01', to: '2026-03-20' })
    expect(cap('monthlyRecurring')).toEqual({ from: '2026-03-01', to: '2026-03-20' })
    expect(cap('DATE_RANGE', '2026-02-10', '2026-02-20')).toEqual({ from: '2026-02-10', to: '2026-02-20' })
    expect(cap('DATE_RANGE', '2026-04-01')).toBeNull()
    expect(cap(null)).toBeNull()
  })
  it('nothing stands last in both directions', () => {
    const order = (dir: 'asc' | 'desc') => [3, null, 1, 2].sort((a, b) => compareValues(a, b, dir))
    expect([order('asc'), order('desc')]).toEqual([[1, 2, 3, null], [3, 2, 1, null]])
  })
})

describe('comparison', () => {
  it('a day counts only when the day before it was read too', () => {
    const places = [{ id: 'a', readDays: new Set(['2026-03-03', '2026-03-04', '2026-03-01']) }, { id: 'b', readDays: new Set(['2026-03-03']) }]
    const d = pairedDays({ places, comparison: { from: '2026-03-03', to: '2026-03-04', previousFrom: '2026-03-01', previousTo: '2026-03-02', days: 2, todayLeftOut: false } } as never)
    expect([d.now.get('a'), d.before.get('a'), d.now.get('b')]).toEqual([['2026-03-03'], ['2026-03-01'], []])
  })
  it('from nothing there is no percent', () => {
    const now = { spend: 100, sales: 400, orders: 1, clicks: 10, views: 100 }
    expect(compared(now, undefined, { days: 1, of: 1 })).toMatchObject({ spendCents: { now: 100, before: 0, pct: null }, acos: { now: 25, before: null } })
    expect(compared(now, { ...now, spend: 80 }, { days: 1, of: 1 }).spendCents.pct).toBe(25)
  })
})

describe('the numbers of a window', () => {
  it('goes by a list of days, so that the index leads to them, and never counts the stream\'s copy', () => {
    const { text, values } = numbersSql('amazon_campaign', { from: '2026-03-01', to: '2026-03-10' }, WIDE)
    expect(text).toContain('p.date = ANY(ARRAY(')
    expect(text).toContain(`IS DISTINCT FROM 'ams-stream'`)
    expect(values).toEqual(['2026-03-01', '2026-03-10'])
  })
})
