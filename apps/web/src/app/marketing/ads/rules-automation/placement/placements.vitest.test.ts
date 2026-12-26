/** The page Placements: what a place brings, who holds it, what goes for one campaign and for many, and what "pay less" does. */
import { describe, expect, it } from 'vitest'
import { at, bestOf, deadOf, keepBest, lowerBid, ownerOf, planned, shutForAll, shutOf, splitOf, verdictOf, stayWords, weakOf, type LessStay, type PlaceCamp, type PlaceNumbers, movedOf } from './_data/places'
import { modernQuery } from './_model/address'
import { costSay, editsOf, keyOf, manyOf, pctFault, put, requestOf } from './_model/draft'
import { lessWords } from './_parts/Send'
import { justMovedWords } from '../../_parts/money/justMoved'

const n = (pct: number, spend: number, sales: number, clicks: number, orders = sales ? 1 : 0): PlaceNumbers => ({ pct, spendCents: spend * 100, salesCents: sales * 100, clicks, orders, views: clicks * 100, read: true })
const camp = (id: string, o: Partial<PlaceCamp> = {}): PlaceCamp => ({ id, name: `Camp ${id}`, marketplace: 'IT', currency: 'EUR', portfolioId: null, status: 'ENABLED', targeting: 'MANUAL', middleBidCents: 50, limitAcosPct: 30, noWrite: null, brain: null, lock: null, plan: null, last: null, seenPct: null, places: { top: n(50, 20, 200, 40), rest: n(0, 30, 60, 60), page: n(20, 12, 0, 25) }, ...o })
const plan = (range: NonNullable<PlaceCamp['plan']>['range']): PlaceCamp['plan'] => ({ id: 'p1', name: 'Evenings', range })
const lock = { places: true, bids: false, budget: false, at: null, by: 'Kim', note: null }

describe('what a place brings', () => {
  it('fine, loses money, no sale on many clicks, too few to say', () => {
    const c = camp('a')
    expect([verdictOf(c, 'top'), verdictOf(c, 'rest'), verdictOf(c, 'page'), bestOf(c)]).toEqual(['fine', 'loses', 'noSale', 'top'])
    expect(verdictOf(camp('b', { places: { top: n(0, 1, 0, 4) } }), 'top')).toBe('few')
    expect([verdictOf(camp('b', { places: {} }), 'rest'), bestOf(camp('b', { places: {} }))]).toEqual(['none', null])
  })
  it('without a known limit nothing is called a loss', () => expect(verdictOf(camp('a', { limitAcosPct: null }), 'rest')).toBe('fine'))
  it('adds up all campaigns, names the weak place, and never adds two kinds of money', () => {
    const s = splitOf([camp('a'), camp('b')])
    expect([s.currency, s.total.spend, s.total.sales, s.weak, s.places[0]!.acos]).toEqual(['EUR', 12400, 52000, 'rest', 10])
    expect(splitOf([camp('a'), camp('b', { currency: 'GBP' })])).toMatchObject({ currency: null, weak: null })
    expect(deadOf([camp('a'), camp('b')]).map((d) => [d.c.id, d.key, d.spend])).toEqual([['a', 'page', 1200], ['b', 'page', 1200]])
  })
})

describe('a percent that is on its way', () => {
  it('is the percent of now for the page, and the old one is said beside it', () => {
    const c = camp('a', { places: { top: { ...n(50, 20, 100, 40), coming: 65 }, rest: n(10, 5, 20, 30) } })
    expect([at(c, 'top').pct, at(c, 'top').old, at(c, 'rest').old]).toEqual([65, 50, undefined])
    expect(editsOf(put({}, c, 'top', 65), new Map([['a', c]]))).toEqual([])
    expect(editsOf(put({}, c, 'top', 50), new Map([['a', c]]))).toMatchObject([{ from: 65, to: 50 }])
    expect(manyOf([c], 'up', ['top'], { top: 10, rest: 0, page: 0 })[0]!.changes).toEqual([{ place: 'top', from: 65, to: 75 }])
  })
})

describe('who holds a place', () => {
  it('only read, locked, the plan, the Brain, else who changed it last', () => {
    expect(ownerOf(camp('a', { noWrite: { kind: 'read', why: 'x' }, lock }))).toBe('Only read')
    expect(ownerOf(camp('a', { lock, plan: plan({ top: { from: 0, to: 50 } }) }))).toBe('Locked')
    expect(ownerOf(camp('a', { plan: plan({ top: { from: 0, to: 50 } }) }))).toBe('Hourly plan')
    expect(ownerOf(camp('a', { brain: 'It sets them.' }))).toBe('Brain')
    expect([ownerOf(camp('a', { noWrite: { kind: 'closed', why: 'x' }, plan: plan({ top: { from: 0, to: 50 } }) })), planned(camp('a', { noWrite: { kind: 'closed', why: 'x' }, plan: plan({ top: { from: 0, to: 50 } }) }), 'top')]).toEqual(['Closed', false])
    expect([ownerOf(camp('a')), ownerOf(camp('a', { last: { kind: 'you', id: null, name: null, at: '' } }))]).toEqual(['Nobody', 'You'])
  })
  it('a planned place is closed, the others are free; under a lock the plan waits', () => {
    const c = camp('a', { plan: plan({ top: { from: 0, to: 50 }, rest: { from: 0, to: 0 } }) })
    expect([shutOf(c, 'top'), shutOf(c, 'page')]).toEqual(['The hourly plan “Evenings” sets it', null])
    expect([planned({ ...c, lock }, 'top'), shutOf({ ...c, lock }, 'page')]).toEqual([false, 'Locked by Kim. Open the lock first'])
  })
})

describe('new percents', () => {
  const a = camp('a'), byId = new Map([['a', a]])
  it('a number typed back to the old one leaves the draft', () => {
    const d = put({}, a, 'top', 75)
    expect([d, put(d, a, 'top', 50)]).toEqual([{ 'a:top': 75 }, {}])
  })
  it('says what is wrong before it is sent, and never sends an empty box as 0', () => {
    expect([pctFault(null), pctFault(NaN), pctFault(950), pctFault(0), pctFault(900)]).toEqual(['Type a %: 0 means the bid itself', 'Type a whole number', 'Amazon takes 900% at most', null, null])
    expect(editsOf({ 'a:top': 75, 'gone:top': 5 }, byId)).toMatchObject([{ key: keyOf('a', 'top'), from: 50, to: 75, fault: null }])
  })
  it('the places of one campaign go in one line; what is not named stays as it is', () => expect(requestOf(editsOf({ 'a:top': 75, 'a:page': 0 }, byId))).toEqual([{ id: 'a', top: 75, page: 0 }]))
  it('says what a click may cost', () => expect(costSay(a, 50, 100, (c) => `€${(c / 100).toFixed(2)}`)).toBe('A click there costs up to €1.00, now €0.75'))
  it('the same change for many: who gets it, and who is left out and why', () => {
    const m = manyOf([a, camp('b', { lock }), camp('c', { plan: plan({ top: { from: 0, to: 9 } }) }), camp('d', { places: { top: n(60, 1, 1, 1) } })], 'set', ['top'], { top: 60, rest: null, page: null })
    expect(m.map((x) => [x.c.id, x.changes.map((c) => `${c.from}>${c.to}`).join(), x.out])).toEqual([['a', '50>60', null], ['b', '', 'Locked by Kim. Open the lock first'], ['c', '', 'The hourly plan “Evenings” sets it'], ['d', '', 'It has these already']])
    expect(manyOf([a], 'down', ['top', 'page'], { top: 60, rest: null, page: 5 })[0]!.changes).toEqual([{ place: 'top', from: 50, to: 0 }, { place: 'page', from: 20, to: 15 }])
  })
})

describe('pay less in the weak places', () => {
  it('bids that a limit holds, in one sentence, with what the good place may cost more', () => {
    const none = { bids: 0, atCents: null }, say = (s: Partial<LessStay>) => stayWords({ low: none, high: none, moreCents: 0, ...s }, 'EUR')
    expect([say({ low: { bids: 1, atCents: 10 }, moreCents: 2 }), say({ low: { bids: 3, atCents: null }, high: { bids: 1, atCents: 70 }, moreCents: 1 }), say({ high: { bids: 2, atCents: 70 } })]).toEqual([
      '1 bid stays at €0.10 (your lowest). In the good place it may cost up to €0.02 more.', '3 bids stay at your lowest bids, 1 bid goes down to €0.70 (your highest). In the good place they may cost up to €0.01 more.', '2 bids go down to €0.70 (your highest).'])
  })
  it('every bid down, the best place up by as much: a click there costs the same', () => {
    for (const [now, less] of [[0, 20], [50, 10], [100, 30]] as const) { const next = keepBest(now, less)!; expect(Math.abs(100 * (1 + now / 100) - 100 * (1 - less / 100) * (1 + next / 100))).toBeLessThan(0.6) }
    expect([keepBest(850, 30), lowerBid(50, 20), lowerBid(2, 30)]).toEqual([null, 40, 2])
  })
  it('only campaigns that sell well at one place and lose at another, the biggest loss first; never one that a plan, a lock or the Brain holds', () => {
    const big = camp('big', { places: { top: n(0, 20, 200, 40), rest: n(0, 300, 10, 90) } })
    expect(weakOf([camp('a'), big, camp('l', { lock }), camp('p', { plan: plan({ top: { from: 0, to: 1 } }) }), camp('b', { brain: 'x' })]).map((w) => [w.c.id, w.best])).toEqual([['big', 'top'], ['a', 'top']])
    expect(shutForAll(camp('x', { middleBidCents: null }))).toBe('It has no keyword with a bid')
  })
})
it('an address of the page before opens the same thing', () => expect([modernQuery('view=rules'), modernQuery('market=IT&campaign=c1&preset=last7'), modernQuery('lane=product&flag=inverted&sort=spend'), modernQuery('row=c1&market=all')]).toEqual([null, 'mks=IT&f.campaign=c1&days=7', 'f.bad=page', 'row=c1']))

it('says in plain words why a bid of "Pay less" was refused, and keeps what went', () => {
  expect(lessWords('1 of 6 bids were refused (This goes past your bid or budget limit: bid 9¢ is below the 10¢ floor (Campaign.minBidCents on c1). It is your own limit, so you can send it anyway.), so the % of the best place stays as it was. 5 bids are lower now: the change log takes them back.', 'EUR'))
    .toBe('1 of 6 bids was refused: €0.09 is under your lowest bid, €0.10. So the % of the best place stays as it was. 5 bids are lower now: the change log takes them back.')
  expect(lessWords('1 of 3 bids would be refused (bid 8¢ is below the 10¢ floor (Campaign.minBidCents on c1)), so nothing of this campaign was changed.', 'EUR')).toBe('1 of 3 bids would be refused: €0.08 is under your lowest bid, €0.10. So nothing of this campaign was changed.')
  expect(lessWords('Somebody is just changing the bids or the places of this campaign. Nothing was changed. Look again in a minute.', 'EUR')).toMatch(/^Somebody is just changing/)
})

it('a change of another place than the best one says which place it was', () => {
  const m = { at: new Date().toISOString(), way: 'up' as const, kind: 'you' as const, name: 'Kim', fromPct: 0, toPct: 25 }, c = camp('a', { places: { top: n(0, 20, 200, 40), rest: { ...n(25, 300, 10, 90), moved: m } } } as never)
  expect(movedOf(c, 'top')).toMatchObject({ place: 'Rest of search' }); expect(movedOf(c, 'rest')).toEqual(m)
  expect(justMovedWords(movedOf(c, 'top')!, 'EUR')).toBe('Rest of search was raised today by Kim, +0% → +25%: the numbers do not show it yet')
})
