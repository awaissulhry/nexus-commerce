import { describe, expect, it } from 'vitest'
import { share, search, week, weeks, WEEKS } from './fixtures'
import { byShare, byWeek, changeWords, countsOf, crowdWords, fits, nextAbout, pct, PLANNED, points, rowsOf, SHOWS, signOf, totalsOf, weekAge, weekWords, type Row } from './rank'

const rows = (list = [search('race jacket')], x = weeks({ 'race jacket': week() }), block: string | null = null) => rowsOf(share(list), x, block)
const of = (all: Row[], id: string) => all.find((r) => r.id === id)!

describe('a week and a share in words', () => {
  it('one week is said once, with its markets', () => expect(byWeek([{ marketplace: 'IT', week: '2026-12-13' }, { marketplace: 'DE', week: '2026-12-13' }, { marketplace: 'FR', week: '2026-12-06' }, { marketplace: 'ES', week: null }])).toEqual([{ week: '2026-12-13', markets: ['IT', 'DE'] }, { week: '2026-12-06', markets: ['FR'] }]))
  it('as many searches as before is "same", never "+0%" and never "more people"', () => {
    expect([changeWords(null), changeWords(0), changeWords(-0.3), changeWords(12), changeWords(-7)]).toEqual([null, 'same', 'same', '+12%', '−7%'])
    expect([crowdWords(true, 0), crowdWords(true, 12), crowdWords(true, -7)]).toEqual(['As many people search it as before.', 'And more people search it (+12%).', 'But fewer people search it now. You hold your place in a smaller market.'])
    expect(crowdWords(true, null)).not.toMatch(/more|fewer/); expect(crowdWords(false, null)).not.toMatch(/more|fewer/i); expect(crowdWords(false, 0)).toMatch(/^As many/)
  })
  it('a week by its first day, and what comes after it', () => {
    expect([weekWords('2026-12-06'), weekWords('2026-11-29'), nextAbout('2026-12-06')]).toEqual(['6–12 Dec', '29 Nov–5 Dec', '29 Dec'])
    expect(weekAge('2026-12-06', Date.parse('2026-12-24T10:00:00Z'))).toBe(12)
  })
  it('a tiny share is never written as a zero, a real zero is one, and no number is a dash', () => {
    expect([pct(0.0004), pct(0), pct(null), pct(0.104), pct(0.00004, 2)]).toEqual(['<0.1%', '0.0%', '–', '10.4%', '<0.01%'])
    expect([points(0.72), points(-0.04), points(null)]).toEqual([0.7, 0, null])
  })
})

describe('one row from the two answers', () => {
  it('holds the numbers of the week, our bids, our best product and the list it is on', () => {
    expect(of(rows(), 'race jacket')).toMatchObject({ share: 0.04, move: 1, gapWeeks: null, searches: 1200, before: 1000, views: 20_000, products: 2, best: { name: 'JACKET-1', share: 0.03 }, bids: { campaigns: 2, bidCents: 45 }, spentCents: 700, watched: ['l1'], none: null })
  })
  it('a word of a list that the report does not hold is a row all the same; the four kinds of "no number" stay apart', () => {
    const all = rowsOf(share([search('race jacket'), search('wool socks', { state: 'not-covered', share: null, priorShare: null, deltaPt: null })]), weeks({ 'race jacket': week(), 'wool socks': week({ shares: [null, null, null, null], best: null, products: 0 }), 'rain suit': week({ shares: [0.02, null, null, null] }) }, { lists: [{ id: 'l1', name: 'Main words', isDefault: true, source: 'manual', words: ['heated vest', 'rain suit', 'old word'] }], older: { 'old word': { week: '2026-08-02', share: 0.01 } } }), null)
    expect(all.map((r) => [r.id, r.none])).toEqual([['race jacket', null], ['wool socks', 'outside'], ['heated vest', 'never'], ['rain suit', 'week'], ['old word', 'week']])
    expect([of(all, 'rain suit').seen, of(all, 'old word').seen, of(all, 'heated vest').seen]).toEqual([{ week: '2026-11-15', share: 0.02 }, { week: '2026-08-02', share: 0.01 }, null])
    expect(of(all, 'heated vest').share).toBeNull()
  })
  it('a gap in the report: the change says over how many weeks', () => {
    const r = rowsOf(share([search('race jacket')], { prior: { asOf: WEEKS[0]!, gapDays: 21 } }), weeks({ 'race jacket': week() }), null)[0]!
    expect([r.gapWeeks, r.before]).toEqual([3, 900])
  })
  it('money that this person may not see is not a zero', () => {
    const r = rows(undefined, weeks({ 'race jacket': week() }, { spent: { 'race jacket': { clicks: 3, orders: 0 } } }))[0]!
    expect(r.spentCents).toBeUndefined()
  })
})

describe('the chips and the sign', () => {
  const all = rowsOf(share([
    search('race jacket', { deltaPt: -0.5, signals: ['cannibalized'] }), search('leather suit', { unbid: true, ad: null }), search('pay more', { signals: ['outbid', 'cannibalized'] }), search('not clicked', { signals: ['weak-relevance'] }), search('strong', { share: 0.15 }), search('small', { lowConfidence: true }), search('plain'),
  ]), weeks({}, { other: ['plain'], lists: [], waiting: [{ id: 'k1', term: 'strong', askCents: 50, bids: 2, campaigns: 2, at: '2026-12-20T09:00:00Z', ageDays: 9 }] }), null)
  it('counts each kind, and nothing for the two that Nexus has no rule for', () => {
    expect(countsOf(all)).toEqual({ all: 7, losing: 1, nobid: 1, low: 0, outbid: 1, noclick: 1, notbought: 0, two: 2, wrong: 1, waits: 1, has: 7, none: 0 })
    expect(Object.keys(PLANNED)).toEqual(['low', 'notbought'])
    expect(SHOWS.filter((s) => s in PLANNED).some((s) => all.some((r) => fits(r, s)))).toBe(false)
  })
  it('says one thing about a row, the weightiest', () => {
    expect(Object.fromEntries(all.map((r) => [r.id, signOf(r)?.word ?? null]))).toEqual({ 'race jacket': 'We bid twice', 'leather suit': 'No bid yet', 'pay more': 'Others pay more', 'not clicked': 'Not clicked', strong: 'Waits for you', small: 'Small numbers', plain: 'Other product seen' })
    expect(signOf(rows([search('race jacket', { share: 0.15 })])[0]!)?.word).toBe('You win')
    expect(signOf(rows()[0]!)).toBeNull()
  })
  it('a bid that exists is never "No bid yet", also when no ad showed', () => {
    expect(fits(rows([search('race jacket', { unbid: true })])[0]!, 'nobid')).toBe(false)
  })
})

describe('sorted by share', () => {
  const all = [search('a', { share: 0.02 }), search('b', { share: 0.09 }), search('c', { share: 0.5, lowConfidence: true }), search('d', { share: null, state: 'no-row-this-period' })]
  const data = rowsOf(share(all), weeks({}, { lists: [] }), null).map((r) => ({ data: { r } })), by = byShare((r) => r.share, (r) => !!r.r?.lowConfidence)
  // The grid turns the answer round when it sorts down.
  const order = (down: boolean) => [...data].sort((a, b) => (down ? -1 : 1) * by(null, null, a, b, down)).map((x) => x.data.r.id)
  it('no number stands at the end both ways, and small numbers before it', () => {
    expect(order(true)).toEqual(['b', 'a', 'c', 'd'])
    expect(order(false)).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('the tiles', () => {
  it('our share over all views; the change only over searches with a number in both weeks; a week without a report has none', () => {
    const all = rowsOf(share([search('race jacket'), search('new one', { share: 0.5, marketImpressions: 1000, marketVolume: 100, priorShare: null, deltaPt: null })]), weeks({ 'race jacket': week(), 'new one': week({ searches: [null, null, null, 100], views: [null, null, null, 1000], shares: [null, null, null, 0.5] }) }, { lists: [] }), null)
    const t = totalsOf(all, weeks({}).weeks, '2026-11-29')
    expect(t.share).toBeCloseTo((800 + 500) / 21_000, 5)
    expect([t.move, t.middle, t.views, t.searches]).toEqual([1, 0.04, 21_000, 1300])
    expect(t.searchesMove).toBeCloseTo(20, 5)
    expect(t.shareTrend.map((v) => (v === null ? null : Math.round(v * 1000) / 1000))).toEqual([0.02, null, 0.03, 0.062])
    expect(t.searchTrend).toEqual([900, null, 1000, 1300])
  })
  it('no search at all is no number, never a zero', () => { expect(totalsOf([], weeks({}).weeks, null)).toMatchObject({ searches: null, share: null }) })
  it('nothing to compare is no change', () => { expect(totalsOf(rows(), weeks({}).weeks, null)).toMatchObject({ move: null, searchesMove: null }) })
})
