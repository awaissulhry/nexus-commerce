/**
 * What a person without the right to see money reads where the server took a value out of a change: that something changed, or that
 * they need the permission. Never "0", "NaN", "undefined" or an arrow between two dashes. One test for each place that shows a change.
 */
import { describe, expect, it } from 'vitest'
import type { AdsOneChange } from '@nexus/shared/ads-one'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import { annotationLabel } from '../campaigns/ChangeAnnotations'
import { tilesOf } from '../campaigns/_manager/overview'
import { moveOf, valueWords, whyWords } from '../campaigns/_manager/why'
import { fromTo } from '../campaigns/_one/history'
import { moneyChanges, moveSaid, type ChangeRow } from '../_parts/money/changes'
import { historyLines, pastWords, type FeedRow } from '../rules-automation/bid/bids/historyModel'
import { fmtChangeMove } from './changeValue'
import type { AdsManagerCampaignLine, AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import { outWhy, planOf } from '../campaigns/_manager/changes'
import { bidPlan, runPlan } from '../campaigns/_manager/small'
import { lastDayPlan, rateWayPlan } from '../campaigns/_one/plans'
import { ruleAsk } from '../campaigns/_one/waiting'
import { shutForAll, type PlaceCamp } from '../rules-automation/placement/_data/places'
import type { Suggestion } from '../suggestions/_shared/types'
import { NEEDS_MONEY, askHidden } from './whole'

const BAD = /NaN|undefined|null|€0|\b0%|[–—] → [–—]|→\s*$/
/** A change of the feed as the server gives it to this person. */
const hidden = (field: string) => ({ id: 'h:1', at: '2026-03-19T10:00:00Z', source: 'operator', actor: 'user:u', origin: { kind: 'manual', id: null, name: 'You' }, entity: { type: 'CAMPAIGN', id: 'c1', name: 'Lamp' }, campaign: { id: 'c1', name: 'Lamp' }, field, oldValue: null, newValue: null, reason: null, delivery: { state: 'APPLIED', attempts: 1, lastError: null }, undoable: false, undoActionLogId: null })

describe('a change without its values', () => {
  it('the note on the graph names what changed and where', () => {
    expect(annotationLabel(hidden('dailyBudget'))).toBe('Daily budget · Lamp'); expect(annotationLabel({ ...hidden('dailyBudget'), oldValue: '10', newValue: '12' })).toBe('Daily budget 10 → 12 · Lamp')
  })
  it('the window of a keyword in the Ad Manager', () => {
    const show = (v: string | null) => (v == null ? '–' : valueWords(v))
    expect([moveOf(null, null, show), moveOf(undefined, undefined, show), moveOf(null, 'PAUSED', show), moveOf('ENABLED', 'PAUSED', show)]).toEqual(['Changed', 'Changed', '– → Paused', 'On → Paused']); expect(whyWords(null, { currency: 'EUR' }) || '–').toBe('–')
  })
  it('the window of a keyword in Bids: the changes are counted, and not called "no change"', () => {
    const rows = [hidden('bid'), hidden('bid')] as unknown as FeedRow[]
    expect(historyLines(rows).lines).toEqual([]); expect(pastWords(rows, 0)).toBe('2 changes in 30 days. You need the permission to see money to read them.')
    expect([pastWords([], 0), pastWords([{ field: 'bid', oldValue: '30', newValue: '40' }], 1)]).toEqual(['No change in 30 days.', '1 change in 30 days'])
  })
  it('an hourly plan: what it did, and what waits for Amazon', () => {
    expect([fmtChangeMove(null, null, 'bid'), fmtChangeMove(null, null, 'bid', 'GBP', 'Bid changes'), fmtChangeMove(undefined, undefined, 'dailyBudget')]).toEqual(['changed', 'Bid changes', 'changed'])
    expect([fmtChangeMove('35', '2', 'bid'), fmtChangeMove(null, '35', 'bid')]).toEqual(['€0.35 → €0.02', '— → €0.35'])
  })
  it('the history of a campaign, an ad group and a portfolio', () => expect(fromTo({ what: 'budget', unit: 'money', before: null, after: null, currency: 'EUR' } as AdsOneChange)).toBe('–'))
  it('who moved the money: a budget and a place', () => {
    const said = (r: object) => moveSaid(moneyChanges([r as ChangeRow], () => 'EUR')[0]!)
    expect([said(hidden('dailyBudget')), said({ ...hidden('dailyBudget'), oldValue: '10', newValue: '12' })]).toEqual(['Changed', '€10 → €12']); expect(said(hidden('PLACEMENT_TOP'))).toBe('Changed')
  })
  it('no place writes a zero, a hole or an arrow to nothing', () => {
    for (const text of [annotationLabel(hidden('bid')), fmtChangeMove(null, null, 'bid'), pastWords([hidden('bid')], 0), moveOf(null, null, String)]) expect(text).not.toMatch(BAD)
  })
})

describe('ads cost out of all sales, without the right to see the sales', () => {
  it('is a dash, and says which permission is missing', () => {
    const part = (label: string) => ({ key: label, label, places: [], read: { days: 1, of: 1 }, numbers: { cost: [{ currency: 'EUR', spendCents: 1000 }], clicks: 10, views: 100, orders: 1 }, compare: null }), shop = (label: string) => ({ ...part(label), channel: label.toUpperCase(), salesRule: 'amazon_7_days_after_click', ordersAre: 'orders', hasOwnShop: true, sales: [] })
    const s = { window: { from: '2026-03-01', to: '2026-03-02', days: 2 }, comparison: null, choice: { places: [], split: 'none', unknown: [], noMarket: [] }, total: part('All'), parts: [], channels: [shop('Amazon'), shop('eBay')], shop: { places: ['amazon-IT'], leftOut: [], read: { days: 1, of: 1 }, sums: [{ currency: 'EUR', spendCents: 1000 }], compare: null, withoutMarket: [], profit: { places: [], leftOut: [], sums: [], notTakenOff: [] } }, days: [] } as unknown as AdsPlacesSummary
    expect(tilesOf(s).find((t) => t.key === 'tacos')).toMatchObject({ value: '–', change: null, hint: 'You need the permission to see the sales of the shop' })
  })
})

describe('a number that this person does not see is not changed by them', () => {
  const access = { mayWrite: 'yes', why: null }, numbers = { clicks: 10, orders: 0, views: 100, ctr: 10, cvr: 0 }
  /** As the server sends it without the right: the keys are not there. */
  const line = (kind = 'sp_manual', settings: object = {}) => ({ level: 'campaigns', key: 'c', id: 'c', name: 'Lamps', channel: kind.startsWith('ebay') ? 'EBAY' : 'AMAZON', market: 'IT', currency: 'EUR', status: 'on', kind, access, setBy: null, low: null, portfolio: null, products: { count: 1, first: [] }, numbers, notRead: null, settings: { rateBy: kind === 'ebay_general' ? 'fixed' : null, places: { top: 0, rest: 0, page: 0 }, biddingType: 'down_only', bidGoal: null, bidsByItself: null, starts: null, ends: null, products: 1, ...settings } }) as unknown as AdsManagerCampaignLine
  const seen = { budgetCents: 1000, ratePct: null, targetAcosPct: null, minBidCents: null, maxBidCents: null, minBudgetCents: null, maxBudgetCents: null }
  it('budget, target and limits: nothing goes, above all not the limits, which an empty field would take away', () => {
    const asked = { budget: { mode: 'incPct' as const, value: 20 }, acos: null, bids: { min: null, max: null }, limits: { min: null, max: 5 } }
    for (const k of ['budget', 'acos', 'bids', 'limits'] as const) { expect(planOf(line(), k, asked)).toEqual({ state: 'out', now: '–', why: NEEDS_MONEY }); expect(outWhy(line('sp_manual', seen), k)).toBeNull() }
    expect(planOf(line('sp_manual', seen), 'budget', asked).state).toBe('change')
  })
  it('what holds no money goes on: off, a last day, the places', () => { expect([planOf(line(), 'onoff', { onoff: 'pause' }).state, lastDayPlan(line(), '2026-12-31').state, planOf(line(), 'places', { places: { top: 20 } }).state]).toEqual(['change', 'change', 'change']) })
  it('the rate of an eBay campaign', () => expect(rateWayPlan(line('ebay_general'), { by: 'fixed', pct: 2 }, { by: 'shop', cap: 12 }, null)).toMatchObject({ state: 'out', why: NEEDS_MONEY }))
  it('a bid: not by hand, but the keyword can be paused', () => {
    const word = { ...line(), level: 'keywords', name: 'lamp', bid: {}, campaign: { id: 'c', name: 'Lamps' }, group: { id: 'g', name: 'g' }, campaignStatus: 'on', keptOff: null, match: 'exact' } as unknown as AdsManagerKeywordLine
    expect(bidPlan(word, 45)).toEqual({ state: 'out', now: '–', why: NEEDS_MONEY }); expect(runPlan(word, 'pause').state).toBe('change'); expect(bidPlan({ ...word, bid: { bidCents: 30 } }, 45).state).toBe('change')
  })
  it('a question of a rule: a yes to a number nobody sees is no yes', () => {
    const ask = (over: object) => ({ id: 's', family: 'bids', entityType: 'AD_TARGET', entityId: 't', entityName: 'lamp', current: { bidCents: 30 }, suggested: { bidCents: 24 }, proposedAction: { type: 'bid_apply', metrics: { clicks: 60, orders: 0, spendCents: 900 } }, metrics: null, ...over }) as unknown as Suggestion
    const mine = ruleAsk(ask({}), 'EUR'); expect([mine.now, mine.next, mine.held]).toEqual(['€0.30', '€0.24', undefined]); expect(ruleAsk(ask({ current: {}, suggested: {}, proposedAction: { type: 'bid_apply', metrics: { clicks: 60, orders: 2 } } }), 'EUR')).toMatchObject({ now: '–', next: '–', held: NEEDS_MONEY, why: '60 clicks' })
    expect(ruleAsk(ask({ family: 'budget', current: { dailyBudgetEur: null }, suggested: { budgetEur: null }, proposedAction: { type: 'budget_apply', metrics: { clicks: 60, orders: 0 } } }), 'EUR').held).toBe(NEEDS_MONEY)
    expect([askHidden({ current: { bidCents: null } }, true), askHidden({ metrics: { acos: null } }), askHidden({ metrics: {} })]).toEqual([false, false, true])
  })
  it('bids and places together', () => { const c = { noWrite: null, lock: null, plan: null, brain: false, places: {} } as unknown as PlaceCamp; expect([shutForAll(c), shutForAll({ ...c, middleBidCents: null }), shutForAll({ ...c, middleBidCents: 40 })]).toEqual([NEEDS_MONEY, 'It has no keyword with a bid', null]) })
})
