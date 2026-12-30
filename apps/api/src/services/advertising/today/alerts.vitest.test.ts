/** The alerts, the marks on them, stock and eBay: the pure parts, with made-up names and numbers. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../db.js', () => ({ default: {} }))

import type { DriftRow } from '../../marketing/ebay-ads-automation.service.js'
import type { AdsMonthRow } from '@nexus/shared/ads-month'
import { byWeight, goesOnAlerts, groupsOf, limitsList, lowerBid, monthEnds, stillPausedAlerts, tooDear, troublesOf, type CampaignDays, type Limits } from './alerts-pure.js'
import { capOf, clicksFell, driftAlerts, feesJump } from './alerts-ebay.js'
import { holding } from './marks.js'
import { sharedRead } from './shared-read.js'
import { daysLeft, troubleOf, type Family } from './stock.js'

vi.mock('@nexus/database/workspace-context', async (real) => ({ ...(await real<object>()), workspaceIdForQuery: () => 'w1' }))

const row = (p: Partial<CampaignDays>): CampaignDays => ({ id: 'c1', name: 'Lamp auto', market: 'IT', currency: 'EUR', product: { id: 'p1', name: 'Lamp' }, costCents: 0, salesCents: 0, orders: 0, clicks: 0, beforeCostCents: 0, beforeSalesCents: 0, goal: 0.3, goalFrom: 'nexus', ...p })
const none: Limits = new Map()

describe('which campaigns are in trouble', () => {
  it('money without a sale, and too expensive, are never both said about the same campaign', () => {
    const found = troublesOf([row({ costCents: 1000 }), row({ id: 'c2', costCents: 4600, salesCents: 10_000, orders: 3 }), row({ id: 'c3', costCents: 2900, salesCents: 10_000, orders: 3 })], none)
    expect(found.map((f) => [f.row.id, f.trouble, f.serious, f.moneyCents])).toEqual([['c1', 'no_sale', true, 1000], ['c2', 'too_expensive', true, 1600]])
  })
  it('over its goal but not by much is something to look at, not something serious', () => expect(troublesOf([row({ costCents: 4000, salesCents: 10_000, orders: 3 })], none)[0]).toMatchObject({ trouble: 'too_expensive', serious: false, moneyCents: 1000 }))
  it('a percent of nearly nothing says nothing', () => expect(troublesOf([row({ costCents: 400, salesCents: 500, orders: 1 }), row({ costCents: 300, beforeCostCents: 100 }), row({ beforeSalesCents: 1900 })], none)).toEqual([]))
  it('more cost and fewer sales than the days before', () => expect(troublesOf([row({ costCents: 900, beforeCostCents: 600, salesCents: 9000, orders: 1, beforeSalesCents: 20_000 }), row({ id: 'c2', costCents: 1300, salesCents: 9000, orders: 1, beforeCostCents: 600 })], none).map((f) => [f.row.id, f.trouble])).toEqual([['c1', 'sales_drop'], ['c2', 'spend_jump']]))
  it('a person\'s own limit, and one that is switched off, count', () => {
    const own: Limits = new Map([['no_sale', { on: true, n: 5000 }], ['too_expensive', { on: false, n: null }]])
    expect(troublesOf([row({ costCents: 4900 }), row({ costCents: 9000, salesCents: 10_000, orders: 2 })], own)).toEqual([])
    expect(limitsList(own).filter((l) => l.trouble === 'no_sale' || l.trouble === 'too_expensive')).toEqual([{ trouble: 'no_sale', on: true, n: 5000 }, { trouble: 'too_expensive', on: false, n: 1.5 }])
  })
})

describe('one trouble is one alert', () => {
  it('all campaigns of one product stand together, the dearest first, and their money is added', () => {
    const [g, ...rest] = groupsOf(troublesOf([row({ costCents: 1000 }), row({ id: 'c2', name: 'Lamp broad', market: 'DE', costCents: 3000 })], none))
    expect(rest).toEqual([])
    expect([g!.key, g!.market, g!.moneyCents, g!.rows.map((r) => r.id)]).toEqual(['no_sale|p1|EUR', null, 4000, ['c2', 'c1']])
  })
  it('two currencies are never added, and a campaign without a product stands alone', () => {
    expect(groupsOf(troublesOf([row({ costCents: 1000 }), row({ id: 'c2', currency: 'GBP', costCents: 1000 }), row({ id: 'c3', product: null, costCents: 1000 }), row({ id: 'c4', product: null, costCents: 1000 })], none)).map((g) => g.key)).toEqual(['no_sale|p1|EUR', 'no_sale|p1|GBP', 'no_sale|c3|EUR', 'no_sale|c4|EUR'])
  })
  it('the serious ones first, then the most money; one without money last', () => expect([{ serious: false, moneyCents: 900, id: 'a' }, { serious: true, moneyCents: null, id: 'b' }, { serious: true, moneyCents: 5, id: 'c' }].sort(byWeight).map((x) => x.id)).toEqual(['c', 'b', 'a']))
})

describe('what a repair would write', () => {
  it('a lower bid is always lower, and never under what a click can cost', () => expect([lowerBid(100), lowerBid(6), lowerBid(7), lowerBid(12, 10)]).toEqual([80, 5, 6, 10]))
  it('a keyword without enough clicks is left alone', () => {
    const k = { id: 'k', name: 'lamp', campaign: { id: 'c', name: 'C' }, bidCents: 50, costCents: 400, salesCents: 0, clicks: 10 }
    expect([tooDear(k, 0.3), tooDear({ ...k, clicks: 9 }, 0.3), tooDear({ ...k, bidCents: 5 }, 0.3), tooDear({ ...k, salesCents: 4000 }, 0.3)]).toEqual([true, false, false, false])
  })
  it('the money of a month: the day it ends, and what is missing', () => {
    expect(monthEnds({ budgetCents: 30_000, daily: Array(10).fill(2_000), daysInMonth: 30, overPct: 0 })).toEqual({ day: 15, missingCents: 30_000, perDayCents: 2000 })
    expect(monthEnds({ budgetCents: 30_000, daily: Array(10).fill(1_000), daysInMonth: 30, overPct: 0 })).toBeNull()
    expect(monthEnds({ budgetCents: 0, daily: Array(10).fill(1_000), daysInMonth: 30, overPct: 0 })).toBeNull()
  })
})

describe('what a person said about an alert', () => {
  const at = (d: string) => new Date(`2026-03-${d}T10:00:00Z`)
  it('the newest word that is not over holds; a quiet without an end holds for good', () => {
    const held = holding([{ key: 'a', until: at('09'), markedAt: at('08'), n: 1 }, { key: 'a', until: null, markedAt: at('01'), n: 2 }, { key: 'b', until: at('12'), markedAt: at('09'), n: 3 }, { key: 'b', until: null, markedAt: at('02'), n: 4 }, { key: 'c', until: at('09'), markedAt: at('08'), n: 5 }], at('10'))
    expect([...held].map(([k, r]) => [k, r.n])).toEqual([['a', 2], ['b', 3]])
  })
})

describe('stock', () => {
  const p = (x: object) => ({ units: 10, unitsPerDay: null, hasBuyBox: null, recovered: false, lowBelowDays: null, ...x }) as unknown as Family['products'][number]
  const family = (products: Array<Family['products'][number]>, low = false, oldUnits = 0) => ({ products, oldUnits, campaigns: new Map([['c', { name: 'C', market: 'IT', currency: 'EUR', low: low ? { at: new Date(), by: null } : null, families: 1, allOut: false }]]) }) as Pick<Family, 'products' | 'campaigns' | 'oldUnits'>
  it('the trouble that needs a person first is the one said', () => {
    expect(troubleOf(family([p({ units: 0 }), p({ units: 0 })], true, 9))).toBe('sold_out')
    expect(troubleOf(family([p({ recovered: true })], true))).toBe('back')
    expect(troubleOf(family([p({ unitsPerDay: 2, lowBelowDays: 14 })]))).toBe('ends_soon')
    expect(troubleOf(family([p({ hasBuyBox: false })]))).toBe('buy_box')
    expect(troubleOf(family([p({ units: 0 }), p({}), p({}), p({})]))).toBe('sizes_gone')
    expect(troubleOf(family([p({ units: 0 }), p({}), p({}), p({}), p({})]))).toBeNull()
    expect(troubleOf(family([p({})], false, 3))).toBe('old_stock')
  })
  it('days left: only at a pace somebody knows', () => expect([daysLeft([{ units: 10, unitsPerDay: 2 }, { units: 5, unitsPerDay: 1 }]), daysLeft([{ units: 10, unitsPerDay: null }])]).toEqual([5, null]))
})

describe('eBay', () => {
  it('the limit of a moving rate, when there is one', () => expect([capOf([{ adRateCapPercent: '8.0' }]), capOf([]), capOf(null), capOf([{ adRateCapPercent: 'x' }])]).toEqual([8, null, null, null]))
  it('fees that jump: against a usual day, and never against nearly nothing', () => expect([feesJump(3100, 7000, 3), feesJump(2900, 7000, 3), feesJump(500, 70, 3)]).toEqual([{ usual: 1000, times: 3.1 }, null, null]))
  it('clicks that fell: only with enough views', () => expect([clicksFell({ views: 1000, clicks: 2 }, { views: 7000, clicks: 70 }, 40), clicksFell({ views: 400, clicks: 0 }, { views: 7000, clicks: 70 }, 40)]).toEqual([{ now: 0.2, usual: 1 }, null]))

  const drift = (p: Partial<DriftRow>): DriftRow => ({ campaignId: 'e1', externalCampaignId: 'x1', campaignName: 'Lamps', marketplace: 'EBAY_IT', kind: 'budget', listingId: null, nexusValue: 900, ebayValue: 700, setAt: '2026-03-01T10:00:00Z', ...p }) as DriftRow
  const about = (id: string) => ({ channel: 'ebay' as const, market: 'IT', currency: 'EUR', product: null, campaigns: [{ id, name: `Campaign ${id}` }], since: null, chart: null })
  it('what somebody changed there: one alert for each kind, a line for each place, back or kept', () => {
    const all = driftAlerts([drift({}), drift({ campaignId: 'e2', setAt: '2026-02-01T10:00:00Z' }), drift({ kind: 'ad_rate', listingId: 'l1', nexusValue: 5, ebayValue: 7 } as never)], new Map([['l1', 'Red lamp']]), about)
    expect(all.map((a) => [a.campaigns.length, a.facts.kind, a.facts.n, a.since])).toEqual([[2, 'budget', 2, '2026-02-01T10:00:00Z'], [1, 'ad_rate', 1, '2026-03-01T10:00:00Z']])
    expect(all[0]!.choices.map((c) => [c.repair, c.lines[0]!.now, c.lines[0]!.next])).toEqual([['drift_back', { unit: 'money', v: 700 }, { unit: 'money', v: 900 }], ['drift_keep', { unit: 'money', v: 700 }, { unit: 'money', v: 700 }]])
    expect(all[1]!.choices[0]!.lines[0]!.name).toBe('Red lamp')
  })
  it('names the product of the listings that changed; several products are no product', () => {
    const of = (_id: string, item: string | null) => ({ ...about(_id), product: item === 'cap' ? { id: 'p-cap', name: 'Cap' } : { id: 'p-vest', name: 'Vest' } }), gone = (listingId: string) => drift({ kind: 'ad_removed', listingId, nexusValue: 8, ebayValue: null } as never)
    expect(driftAlerts([gone('cap')], new Map(), of)[0]!.product).toEqual({ id: 'p-cap', name: 'Cap' })
    expect(driftAlerts([gone('vest'), gone('vest-alias')], new Map(), of)[0]!.product).toEqual({ id: 'p-vest', name: 'Vest' })
    expect(driftAlerts([gone('vest'), gone('cap')], new Map(), of)[0]!.product).toBeNull()
  })
  it('one that is on quiet stays quiet only while it is the same change', () => {
    const id = (rows: DriftRow[]) => driftAlerts(rows, new Map(), about)[0]!.id
    expect(id([drift({}), drift({ campaignId: 'e2' })])).toBe(id([drift({ campaignId: 'e2' }), drift({})]))
    expect(id([drift({})])).not.toBe(id([drift({ ebayValue: 600 })]))
    expect(id([drift({})])).not.toBe(id([drift({}), drift({ campaignId: 'e2' })]))
  })
})

describe('a market at the limit of its month while Brands and Display go on', () => {
  const NOW = new Date('2026-03-26T09:00:00Z')
  const month = (x: Partial<AdsMonthRow> = {}): AdsMonthRow => ({ id: 'amazon-IT', place: 'amazon-IT', channel: 'AMAZON', market: 'IT', name: 'Italy', currency: 'EUR', tag: null, standing: false, plan: { id: 'm1', budgetCents: 100_000, pace: false, stop: true, calendar: [] }, next: null, last: {}, settingsLimitCents: null, spendCents: 101_000, dailySpendCents: [], campaigns: 9, withBudget: 9, withLimit: 0, closed: 0, noWrite: null, stopped: { since: '2026-03-25T00:00:00Z', campaigns: 6 }, goesOn: { campaigns: 3, dayCents: 420 }, ...x })
  const of = (x: Partial<AdsMonthRow>, works = true) => goesOnAlerts([month(x)], '2026-03', NOW, works)
  it('🔴 one alert, with how many go on, what they cost a day, and what that is until the month ends', () => {
    expect(of({})).toEqual([expect.objectContaining({ id: 'month_goes_on|IT|2026-03', trouble: 'month_goes_on', serious: true, market: 'IT', moneyCents: 420 * 6, facts: { spent: 101_000, budget: 100_000, perDay: 420, n: 3, month: '2026-03' }, choices: [{ repair: 'look', more: null, lines: [], held: null }] })])
    // The limit in the settings stops the market too, whatever the switch says.
    expect(of({ plan: { ...month().plan, stop: false }, settingsLimitCents: 90_000 })[0]!.facts.budget).toBe(90_000)
  })
  it('none while the budget guard is off or only watches: then all ads go on, not only these', () => expect(of({}, false)).toEqual([]))
  it('whether the switch "Pause Brands at the limit" is on stands in it: the words of the alert ask for it', () => { for (const on of [true, false]) expect(of({ brands: { on, campaigns: 0, paused: null } })[0]!.facts.pauses).toBe(on ? 1 : 0) })
  it('🔴 what Nexus paused at the limit and did not get on again within a day: one alert for the market, with those campaigns, also when nothing goes on', () => {
    const c = (id: string, x: object = {}) => ({ id, name: `Test ${id}`, since: `2026-03-2${id}T00:00:00Z`, arrived: true, coming: true, late: true, ...x }), paused = (...campaigns: ReturnType<typeof c>[]) => month({ goesOn: null, spendCents: 5, brands: { on: true, campaigns: 0, paused: { since: 'x', backOn: '2026-04-01', campaigns } } })
    expect(stillPausedAlerts([paused(c('5'), c('4'), c('3', { late: false }))])).toEqual([expect.objectContaining({ id: 'still_paused|IT', trouble: 'still_paused', serious: true, market: 'IT', moneyCents: null, since: '2026-03-24T00:00:00Z', facts: { n: 2 }, campaigns: [{ id: '5', name: 'Test 5' }, { id: '4', name: 'Test 4' }] })])
    expect(stillPausedAlerts([paused(c('3', { late: false })), month({}), { ...paused(c('5')), tag: 'gifts' }])).toEqual([])
    // One that waits for a person is told at once, and beside those that Nexus still asks for.
    expect(stillPausedAlerts([paused(c('5'), c('6', { late: false, asks: true }), c('7', { late: false, asks: true }))]).map((x) => [x.id, x.facts, x.campaigns.map((q) => q.id)])).toEqual([['still_paused|IT', { n: 1 }, ['5']], ['still_paused|IT|asks', { n: 2, asks: 1 }, ['6', '7']]])
  })
  it('none before the limit, without a stop, where Nexus only reads, and where nothing goes on or it costs nothing', () => {
    for (const x of [{ spendCents: 99_999 }, { spendCents: null }, { plan: { ...month().plan, stop: false } }, { noWrite: 'only read' }, { tag: 'gifts' }, { goesOn: null }, { goesOn: { campaigns: 2, dayCents: 0 } }, { goesOn: { campaigns: 2, dayCents: null } }] as Array<Partial<AdsMonthRow>>) expect(of(x), JSON.stringify(x)).toEqual([])
  })
})

describe('one read for two answers', () => {
  it('is shared while it is fresh, and one that failed is asked again', async () => {
    const work = vi.fn(async () => 1)
    await Promise.all([sharedRead('a', 10, work, 0), sharedRead('a', 10, work, 5000)])
    await sharedRead('a', 10, work, 10_001)
    expect(work).toHaveBeenCalledTimes(2)
    const bad = vi.fn(async () => { throw new Error('no') })
    await expect(sharedRead('b', 10, bad, 0)).rejects.toThrow('no')
    await expect(sharedRead('b', 10, bad, 1)).rejects.toThrow('no')
    expect(bad).toHaveBeenCalledTimes(2)
  })
})
