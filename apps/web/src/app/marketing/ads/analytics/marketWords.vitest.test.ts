/** Analytics, the market: the words, the views, the sums over markets and the old links. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsMarketOf, AdsMarketWeek, AdsSearchRow } from '@nexus/shared/ads-insight'
import { ANY, chosen, fromOld, inView, losesMost, partWords, together, weekLines, whyWords } from './marketWords'

const step = (ours: number | null, all: number) => ({ ours, all })
const row = (more: Partial<AdsSearchRow> = {}): AdsSearchRow => ({
  id: 'IT|red lamp', market: 'IT', word: 'red lamp', volume: 500, steps: [step(50, 1000), step(5, 100), step(1, 20), step(1, 10)], parts: [0.05, 0.05, 0.05, 0.1], keywords: 1, campaigns: 1, off: 0, bidCents: 40, blocked: 0, products: 1, best: 'B0LAMP', top: null, topMix: null, byPlace: null, noPlace: 'no_views',
  ads: { clicks: 0, orders: 0, spendCents: 0, salesCents: 0, acosPct: null }, goalPct: 30, state: 'low', act: 'raise', followed: false, away: null, ...more,
})
const week = (w: string, state: AdsMarketWeek['state'], ours: number | null = 10, all = 100): AdsMarketWeek => ({ week: w, state, searches: state === 'none' ? 0 : 40, steps: state === 'none' ? [] : [step(ours, all), step(ours, all), step(ours, all), step(ours, all)] })
const market = (m: string, weeks: AdsMarketWeek[]): AdsMarketOf => ({ market: m, currency: 'EUR', weeks, counted: 3, advertised: 9, byPlace: null, lowPlaceCounts: null })

describe('the words of a search', () => {
  it('say what is true for this one', () => {
    expect(whyWords(row())).toBe('You sell here, but few buyers see you')
    expect(whyWords(row({ steps: [step(50, 1000), step(5, 100), step(0, 20), step(0, 10)] }))).toBe('You bid here, but few buyers see you')
    expect(whyWords(row({ state: 'unseen', keywords: 0 }))).toBe('You do not bid on this search')
    expect(whyWords(row({ state: 'unseen', keywords: 0, off: 1 }))).toBe('You have it as a keyword, but it is off')
    expect(whyWords(row({ state: 'dear', ads: { clicks: 30, orders: 1, spendCents: 900, salesCents: 1000, acosPct: 90 } }))).toContain('ACoS 90%, goal 30%')
    expect(whyWords(row({ state: 'win', parts: [0.1, 0.1, 0.1, 0.08] }))).toBe('You hold a good part, and nothing is wrong')
  })
  it('without the right to see money the sentence names none', () => {
    expect(whyWords(row({ state: 'dear', ads: { clicks: 30, orders: 1 } }))).not.toMatch(/ACoS|\d/)
  })
  it('a tiny part is not a zero, and no number is not a zero either', () => {
    expect([partWords(0.0002), partWords(0), partWords(null), partWords(0.0932)]).toEqual(['<0.1%', '0.0%', '–', '9.3%'])
  })
})
describe('the views', () => {
  it('what a person put away stands only in its own view', () => {
    const away = row({ away: { at: '2026-12-01T00:00:00Z', by: null, until: null } })
    expect([inView(away, 'all'), inView(away, 'do'), inView(away, 'away'), inView(row(), 'away')]).toEqual([false, false, true, false])
    expect([inView(row(), 'room'), inView(row({ state: 'win', act: 'follow' }), 'do'), inView(row({ state: 'unknown', act: 'follow' }), 'win')]).toEqual([true, false, false])
  })
  it('the filters: a search without a number is in no range', () => {
    const of = (r: AdsSearchRow) => r.best ?? ''
    expect([chosen(row(), { ...ANY, min: '4', max: '6' }, of), chosen(row(), { ...ANY, min: '5,5' }, of), chosen(row({ parts: [null, null, null, null] }), { ...ANY, max: '50' }, of), chosen(row(), { ...ANY, nokw: true }, of), chosen(row(), { ...ANY, products: ['B0LAMP'] }, of)]).toEqual([true, false, false, false, true])
  })
})
describe('the sums', () => {
  it('two markets: ours and all are added, never the percents', () => {
    expect(together([[step(10, 100), step(1, 10), step(1, 10), step(1, 10)], [step(0, 900), step(1, 10), step(1, 10), step(1, 10)]])![0]).toEqual({ ours: 10, all: 1000 })
    expect(together([[step(null, 100), step(null, 1), step(null, 1), step(null, 1)], [step(5, 10), step(1, 1), step(1, 1), step(1, 1)]])![0]!.ours).toBeNull()
    expect(together([[]])).toBeNull()
  })
  it('a week that is not whole in one market is left out and says why; the week shown keeps its number', () => {
    const it_ = market('IT', [week('a', 'full'), week('b', 'thin'), week('c', 'full')]), de = market('DE', [week('a', 'none'), week('b', 'full'), week('c', 'thin')])
    expect(weekLines([it_]).map((w) => [w.out, w.parts[0]])).toEqual([[null, 0.1], ['too little', null], [null, 0.1]])
    expect(weekLines([it_, de]).map((w) => [w.out, w.parts[0]])).toEqual([['no report', null], ['too little', null], ['too little', 0.1]])
  })
  it('a market that never had a whole week does not take the line of the others away', () => {
    const it_ = market('IT', [week('a', 'full'), week('b', 'full')]), fr = market('FR', [week('a', 'none'), week('b', 'none')])
    expect(weekLines([it_, fr]).map((w) => w.out)).toEqual([null, null])
    expect(weekLines([])).toEqual([])
  })
  it('where we lose most', () => {
    expect([losesMost([0.09, 0.06, 0.05, 0.046]), losesMost([0.05, 0.05, 0.06, 0.07]), losesMost([0.1, 0.04, 0.035, 0.03])]).toEqual(['At the click', null, 'At the click'])
  })
})
it('old links open the same thing', () => {
  const now = (s: string) => fromOld(new URLSearchParams(s)).toString()
  expect([now('tab=conflicts'), now('tab=market-share&marketplace=DE'), now('tab=ours&open=x'), now('week=2026-12-06')]).toEqual(['tab=ours', 'mks=DE', 'tab=ours&open=x', 'week=2026-12-06'])
})
