/** Reporting: old links, the days, the weeks and the sums. Every number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsPlacesDay, AdsPlacesSummary } from '@nexus/shared/ads-places'
import { businessOf, changePct, daysOf, daysWords, fromOld, lengthOf, movedOn, tabOf, weeksOf, yearBefore } from './address'

const q = (s: string) => new URLSearchParams(s), NOW = new Date(2026, 11, 25, 10)
describe('the address', () => {
  it('old names of the parts open the same part; Market share is in Analytics now', () => {
    expect([tabOf('hourly'), tabOf('library'), tabOf('brand'), tabOf(null), tabOf('xyz')]).toEqual(['hours', 'reports', 'brand', 'business', 'business'])
    expect([fromOld(q('tab=hourly&market=DE')).toString(), fromOld(q('tab=business')).toString(), fromOld(q('tab=brand&market=all')).toString()]).toEqual(['tab=hours&mks=DE', '', 'tab=brand'])
    expect([movedOn({ tab: 'market-share', market: 'IT' }), movedOn({ tab: 'brand' }), movedOn({})]).toEqual(['/marketing/ads/analytics?tab=market', null, null])
  })
  it('without days it is the last 30 finished ones, and a saved view goes on with the days', () => {
    expect(daysOf(q(''), NOW)).toEqual({ from: '2026-11-25', to: '2026-12-24' })
    expect(daysOf(q('from=2026-12-10&to=2026-12-01'), NOW)).toEqual({ from: '2026-11-25', to: '2026-12-24' })
    expect([daysWords({ from: '2026-11-25', to: '2026-12-24' }, NOW), daysWords({ from: '2026-12-01', to: '2026-12-24' }, NOW)]).toEqual([{ from: null, to: null }, { from: '2026-12-01', to: '2026-12-24' }])
    expect(lengthOf({ from: '2026-11-25', to: '2026-12-24' })).toBe(30)
  })
  it('last year means the same weekdays', () => {
    const was = yearBefore({ from: '2026-11-25', to: '2026-12-24' })
    expect([was, new Date(`${was.from}T00:00:00Z`).getUTCDay()]).toEqual([{ from: '2025-11-26', to: '2025-12-25' }, new Date('2026-11-25T00:00:00Z').getUTCDay()])
  })
})
const day = (date: string, spend: number, sales: number, shop: number | null, more: Partial<AdsPlacesDay> = {}): AdsPlacesDay => ({ date, read: { days: 1, of: 1 }, numbers: { cost: [{ currency: 'EUR', spendCents: spend }], clicks: 1, views: 1, orders: 1 }, parts: {}, sales: [{ channel: 'AMAZON', currency: 'EUR', salesCents: sales, acos: null }], shop: shop === null ? null : [{ currency: 'EUR', grossRevenueCents: shop }], ...more })
describe('the weeks', () => {
  it('from Monday to Sunday; one with a day missing or not read is not whole, and shop sales nobody knows are no zero', () => {
    const list = [day('2026-12-13', 10, 100, 500), ...['14', '15', '16', '17', '18', '19', '20'].map((d) => day(`2026-12-${d}`, 10, 100, 500)), day('2026-12-21', 10, 100, null, { read: { days: 0, of: 1 } })]
    expect(weeksOf(list, 'EUR').map((w) => [w.monday, w.whole, w.spend, w.sales, w.shop])).toEqual([['2026-12-07', false, 10, 100, 500], ['2026-12-14', true, 70, 700, 3500], ['2026-12-21', false, 0, null, null]])
  })
  it('money of another currency is not in it', () => {
    expect(weeksOf([day('2026-12-14', 10, 100, 500, { numbers: { cost: [{ currency: 'EUR', spendCents: 10 }, { currency: 'GBP', spendCents: 99 }], clicks: 1, views: 1, orders: 1 } })], 'EUR')[0]!.spend).toBe(10)
  })
})
describe('the business', () => {
  const summary = (channels: number): AdsPlacesSummary => ({ total: { numbers: { cost: [{ currency: 'EUR', spendCents: 300 }, { currency: 'GBP', spendCents: 50 }] } }, channels: [{ channel: 'AMAZON', label: 'Amazon', numbers: { cost: [{ currency: 'EUR', spendCents: 200 }] }, sales: [{ currency: 'EUR', salesCents: 1000, acos: 20 }] }, { channel: 'EBAY', label: 'eBay', numbers: { cost: [{ currency: 'EUR', spendCents: 100 }] }, sales: [{ currency: 'EUR', salesCents: 900, acos: 11 }] }].slice(0, channels), shop: { sums: [{ currency: 'EUR', grossRevenueCents: 5000, spendCents: 300, tacos: 6 }], profit: { sums: [{ currency: 'EUR', profitBeforeAdsCents: 1500, spendCents: 300, profitAfterAdsCents: 1200, costKnownPct: 95, costEstimatedPct: 0 }] } } }) as unknown as AdsPlacesSummary
  it('sales of two channels are never one number, and another currency stands apart', () => {
    expect(businessOf(summary(2))).toMatchObject({ sales: null, spend: 300, others: ['GBP'], shop: 5000, tacos: 6, profit: 1200 })
    expect(businessOf(summary(1)).sales).toBe(1000)
  })
  it('a change from nothing is no percent', () => { expect([changePct(5, 0), changePct(12, 10), changePct(null, 3)]).toEqual([null, 20, null]) })
})
