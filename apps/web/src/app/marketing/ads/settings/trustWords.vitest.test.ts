/** Ads settings › Trust in words. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsDiffer } from '@nexus/shared/ads-settings'
import { ebayRowOf, feedWords, headWords, rowOf, valueWord } from './trustWords'

const differ = (over: Partial<AdsDiffer> = {}): AdsDiffer => ({ id: 'd', kind: 'campaign', name: 'Lamp exact', campaign: { id: 'c', name: 'Lamp exact' }, market: 'IT', field: 'state', nexus: 'enabled', shop: 'paused', currency: null, why: 'theirs', since: '2026-01-01', seenAt: '2026-01-01', needs: true, canTake: true, doneAt: null, by: null, canBack: false, ...over })
describe('a line', () => {
  it('says both values in words', () => {
    expect(rowOf(differ())).toMatchObject({ field: 'State', nexus: 'On', shop: 'Paused', seen: 'paused', canTake: true })
    expect([valueWord('existence', 'never sent'), valueWord('portfolioId', null), valueWord('name', 'blue lamp')]).toEqual(['Never arrived', 'In no portfolio', 'blue lamp'])
  })
  it('a budget is money, and a person who may not see it cannot take it', () => {
    const budget = differ({ field: 'dailyBudget', nexus: null, shop: null, currency: 'EUR', nexusCents: 1000, shopCents: 1250 })
    expect(rowOf(budget)).toMatchObject({ nexus: '€10.00', shop: '€12.50', seen: '12.5', canTake: true })
    const { nexusCents: _a, shopCents: _b, ...hidden } = budget
    expect(rowOf(hidden as AdsDiffer)).toMatchObject({ nexus: 'Hidden', shop: 'Hidden', canTake: false })
  })
  it('eBay: a rate in percent, an ad that is gone, a budget in cents', () => {
    const d = { campaignId: 'e', campaignName: 'Lamps', marketplace: 'EBAY_GB', kind: 'ad_rate' as const, listingId: '9', nexusValue: 5, ebayValue: 7.5, setAt: '2026-01-01' }
    expect([ebayRowOf(d), ebayRowOf({ ...d, kind: 'ad_removed', ebayValue: null }), ebayRowOf({ ...d, kind: 'budget', listingId: null, nexusValue: 500, ebayValue: 700 })].map((r) => [r.market, r.field, r.nexus, r.shop])).toEqual([['UK', 'Ad rate', '5.0%', '7.5%'], ['UK', 'Ad', '5.0%', 'Not there'], ['UK', 'Budget a day', '£5.00', '£7.00']])
    expect(ebayRowOf({ ...d, marketplace: 'EBAY_DE', kind: 'budget', listingId: null, nexusValue: 500, ebayValue: 700 }).nexus).toBe('€5.00'); expect([ebayRowOf({ ...d, title: 'Lamp with a warm light' }).kind, ebayRowOf(d).kind]).toEqual(['Lamp with a warm light', 'Listing 9'])
  })
  it('🔴 eBay without the right to see money: that it differs, no value, and nothing to press blind', () => {
    const d = { campaignId: 'e', campaignName: 'Lamps', marketplace: 'EBAY_IT', kind: 'budget' as const, listingId: null, setAt: '2026-01-01' }
    expect(ebayRowOf(d)).toMatchObject({ field: 'Budget a day', nexus: 'Hidden', shop: 'Hidden', canTake: false })
  })
})
describe('the line on top', () => {
  const c = { state: 'fresh' as const, running: false, at: 'x', startedAt: null, failed: null, campaigns: 40, values: 1200, bids: 3 }, when = () => 'today 08:00'
  it('an empty list is good news only after a fresh comparison', () => {
    expect([headWords(c, 0, when), headWords({ ...c, state: 'old' }, 0, when), headWords({ ...c, state: 'never', at: null }, 0, when), headWords(c, 2, when), headWords({ ...c, running: true }, 2, when)].map((h) => [h.tone, h.title])).toEqual([['success', 'Same as at the shops'], ['warning', 'Not compared since today 08:00'], ['warning', 'Not compared yet'], ['warning', '2 values are not the same'], ['neutral', 'Nexus compares now']])
  })
})
it('a report is late by its own rhythm', () => { expect([feedWords({ status: 'ok', lagDays: 1, lastDataDay: null, cadence: 'daily' }), feedWords({ status: 'late', lagDays: 4, lastDataDay: null, cadence: 'daily' }), feedWords({ status: 'never', lagDays: null, lastDataDay: null, cadence: 'daily' })].map((f) => f.words)).toEqual(['In time', '4 days old', 'Never came']) })
