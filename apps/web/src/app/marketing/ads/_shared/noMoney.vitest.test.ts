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
