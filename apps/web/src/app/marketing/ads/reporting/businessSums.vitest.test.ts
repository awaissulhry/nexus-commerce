/** Reporting › Business: changes, what is left, the markets and the kinds of ads. Every number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import type { AdsPlace, AdsPlacesDay, AdsPlacesSummary, AdsProfitSum } from '@nexus/shared/ads-places'
import { changesOf, daysOfGraph, kindRows, lineOf, linesOf, marketRows, notCompared, stepsLeft } from './businessSums'

const num = (spendCents: number, orders = 1) => ({ cost: [{ currency: 'EUR', spendCents }], clicks: 10, views: 100, orders })
const day = (date: string, spend: number, sales: number, shop: number): AdsPlacesDay => ({ date, read: { days: 1, of: 1 }, numbers: num(spend), parts: {}, sales: [{ channel: 'AMAZON', currency: 'EUR', salesCents: sales, acos: null }], shop: [{ currency: 'EUR', grossRevenueCents: shop }] })
const channel = (key: string, spend: number, sales: number) => ({ key, label: key === 'EBAY' ? 'eBay' : 'Amazon', channel: key, places: [], read: { days: 30, of: 30 }, numbers: num(spend), compare: null, hasOwnShop: true, salesRule: 'amazon_7_days_after_click', ordersAre: 'orders', sales: [{ currency: 'EUR', salesCents: sales, acos: (spend / sales) * 100, previousSalesCents: null, salesChangePct: 10 }] })
const summary = (over: { channels?: unknown[]; shopRead?: number; read?: number; shop?: number; spend?: number } = {}): AdsPlacesSummary => ({
  window: { from: '2026-12-01', to: '2026-12-30', days: 30 }, choice: { places: ['amazon-IT', 'amazon-DE'], split: 'none', unknown: [], noMarket: [] },
  total: { key: '', label: '', places: [], read: { days: over.read ?? 30, of: 30 }, numbers: num(over.spend ?? 300), compare: { cost: [{ currency: 'EUR', spendCents: 1, previousSpendCents: 1, spendChangePct: 6 }] } }, parts: [], channels: over.channels ?? [channel('AMAZON', 300, 1000)], days: [day('2026-12-01', 100, 400, 1000), day('2026-12-02', 100, 900, 800)],
  shop: { places: ['amazon-IT', 'amazon-DE'], leftOut: [], read: { days: over.shopRead ?? 30, of: 30 }, sums: [{ currency: 'EUR', grossRevenueCents: over.shop ?? 5000, spendCents: 300, tacos: 6 }], byPlace: [{ place: 'amazon-IT', currency: 'EUR', grossRevenueCents: 4000, spendCents: 200, tacos: 5 }, { place: 'amazon-DE', currency: 'EUR', grossRevenueCents: 1000, spendCents: 100, tacos: 10 }], compare: { read: { days: 1, of: 1 }, sums: [{ currency: 'EUR', grossRevenueCents: 1, previousGrossRevenueCents: 1, revenueChangePct: 11, tacos: 6, previousTacos: 7 }] }, withoutMarket: [], profit: { places: [], leftOut: [], sums: [], notTakenOff: ['vat'] } },
}) as unknown as AdsPlacesSummary

describe('the changes', () => {
  it('against the days before the server says it, day by day', () => { expect(changesOf(summary(), null, 'before', 'EUR')).toEqual({ shop: { by: 11, unit: '%' }, sales: { by: 10, unit: '%' }, spend: { by: 6, unit: '%' }, tacos: { by: -1, unit: 'pts' }, profit: null }) })
  it('last year only when both years know the same number of days: half a year would look like a fall', () => {
    expect(changesOf(summary(), summary({ shop: 4000, spend: 200 }), 'year', 'EUR')).toMatchObject({ shop: { by: 25 }, spend: { by: 50 } })
    const half = summary({ shopRead: 12, read: 12 })
    expect([changesOf(summary(), half, 'year', 'EUR').shop, notCompared(half, summary(), 'year'), notCompared(summary(), summary(), 'year')]).toEqual([null, 'Nexus knows only a part of these days last year, so some changes are not said.', null])
  })
})
describe('day by day', () => {
  it('one channel: the bar is what its ads claim, and the rest; more than the shop sold leaves no rest', () => {
    const s = summary(), lines = linesOf(s), g = daysOfGraph(s, lineOf(lines, null, ['shop']), lineOf(lines, 'tacos', []))
    expect([g.parts.map((p) => p.key), g.rows.map((r) => [r.ads, r.free])]).toEqual([['ads', 'free'], [[4, 6], [9, 0]]])
    expect(lines.map((l) => l.key)).toEqual(['shop', 'sales:AMAZON', 'spend', 'tacos', 'part', 'acos:AMAZON', 'orders', 'clicks'])
  })
  it('two channels: no part of the ads, and nothing is taken from the shop sales', () => {
    const s = summary({ channels: [channel('AMAZON', 200, 500), channel('EBAY', 100, 400)] }), lines = linesOf(s)
    expect([lines.some((l) => l.key === 'part'), daysOfGraph(s, lines[0]!, lines[2]!).parts]).toEqual([false, []])
  })
})
describe('what is left', () => {
  const p: AdsProfitSum = { currency: 'EUR', shopSalesCents: 10_000, knownSalesCents: 9000, profitBeforeAdsCents: 3000, spendCents: 1000, profitAfterAdsCents: 2000, costKnownPct: 90, costEstimatedPct: 0 }
  it('the steps end at the profit, and sales without a cost have their own step', () => {
    const steps = stepsLeft(p, 'EUR')!, before = steps.slice(0, -1).reduce((n, x) => n + x.amount, 0)
    expect([steps.map((x) => x.id), before, steps.at(-1)!.amount]).toEqual([['sales', 'lost', 'cost', 'ads', 'profit'], 2000, 2000])
  })
  it('too little is known: no profit is drawn', () => { expect([stepsLeft({ ...p, profitAfterAdsCents: null }, 'EUR'), stepsLeft(undefined, 'EUR')]).toEqual([null, null]) })
})
describe('the tables', () => {
  const place = (id: string, spend: number, sales: number): AdsPlace => ({ id, channel: 'AMAZON', market: id.slice(-2), name: `Amazon ${id.slice(-2)}`, currency: 'EUR', hasAds: true, numbers: num(spend, 2), sales: [{ currency: 'EUR', salesCents: sales, acos: 20 }] }) as unknown as AdsPlace
  it('each market with its shop sales, and one sum for the channel', () => {
    expect(marketRows([place('amazon-DE', 100, 300), place('amazon-IT', 200, 700)], summary()).map((r) => [r.name, r.spend, r.shop, r.tacos, r.total])).toEqual([['IT', 200, 4000, 5, false], ['DE', 100, 1000, 10, false], ['All Amazon', 300, 5000, 6, true]])
  })
  it('kinds of ads: a kind that cost nothing is not there, a kind that stands still says so', () => {
    const c = (kind: string, status: string, spendCents: number, currency = 'EUR') => ({ kind, status, channel: 'AMAZON', currency, numbers: { spendCents, salesCents: 10 } }) as unknown as AdsManagerCampaignLine
    expect(kindRows([c('sp_manual', 'on', 50), c('sp_auto', 'paused', 20), c('sb', 'paused', 90), c('sd', 'on', 0), c('sp_manual', 'on', 999, 'GBP')], 'EUR', () => 'Amazon').map((k) => [k.label, k.spend, k.sub])).toEqual([['Brand ads', 90, 'Amazon · 1 campaign, none runs'], ['Product ads', 70, 'Amazon · 2 of 3 run']])
  })
})
