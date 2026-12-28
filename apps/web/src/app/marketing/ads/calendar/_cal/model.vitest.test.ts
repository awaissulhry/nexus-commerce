import { describe, expect, it } from 'vitest'
import type { AdsCalDate } from '@nexus/shared/ads-calendar'
import { isNear, readyFor, agendaOf, checkWords, clashWords, hrefOf, inDays, monday, placeIn, saysOf, spanWords, weekName, weekOf } from './model'

const d = (id: string, from: string, to = from, o: Partial<AdsCalDate> = {}): AdsCalDate => ({ id, kind: 'plan', name: id, from, to, markets: null, products: [], n: null, up: false, off: false, soft: false, lift: null, note: null, ...o })
describe('a week', () => {
  it('two that meet stand on two lanes, one that follows takes the first again; long ones go over the edge', () => { const w = weekOf([d('a', '2026-05-04', '2026-05-06'), d('b', '2026-05-06', '2026-05-20'), d('c', '2026-05-08'), d('e', '2026-04-30', '2026-05-04')], '2026-05-04'); expect(w.lanes).toBe(2); expect(w.placed.map((p) => [p.d.id, p.from, p.to, p.lane, p.cut, p.more])).toEqual([['e', 0, 0, 0, true, false], ['a', 0, 2, 1, false, false], ['b', 2, 6, 0, false, true], ['c', 4, 4, 1, false, false]]) })
  it('a season of three months is not drawn over each day', () => expect(weekOf([d('s', '2026-03-01', '2026-05-31')], '2026-05-04').placed).toEqual([]))
  it('the change of the clock moves no day', () => { expect(monday('2026-03-29')).toBe('2026-03-23'); expect(weekOf([d('a', '2026-03-29', '2026-03-30')], '2026-03-30').placed[0]).toMatchObject({ from: 0, to: 0, cut: true }) })
})
it('the list begins today: what runs stands in this week, once', () => { const l = agendaOf([d('runs', '2026-04-01', '2026-05-20'), d('next', '2026-05-18'), d('over', '2026-05-01', '2026-05-02'), d('far', '2027-01-01')], '2026-05-13', 120); expect(l).toMatchObject([{ week: '2026-05-11', dates: [{ id: 'runs' }] }, { week: '2026-05-18', dates: [{ id: 'next' }] }]); expect([weekName('2026-05-11', '2026-05-13'), weekName('2026-05-18', '2026-05-13'), weekName('2026-06-01', '2026-05-13')]).toEqual(['This week', 'Next week', 'Week of 1 June']) })
it('what a date says, and where it leads', () => {
  expect([spanWords(d('x', '2026-05-04')), spanWords(d('x', '2026-05-04', '2026-05-06'))]).toEqual(['4 May', '4 May to 6 May']); expect(saysOf(d('goods:p:1', '2026-05-04', undefined, { kind: 'goods', n: 1200 }))).toBe('1,200 pieces land'); expect(saysOf(d('gap:p', '2026-05-04', undefined, { kind: 'trouble', note: '2026-05-20' }))).toBe('Sold out until new goods land on 20 May'); expect(saysOf(d('event:e', '2026-05-04', undefined, { kind: 'sale', markets: ['IT'], lift: 1.5 }))).toBe('Italy. Commerce orders for 1.5× the normal week'); expect(saysOf(d('budget:s', '2026-05-04', undefined, { n: 1, up: true, off: true }))).toBe('Budget plan, 1 campaign, more money. It is off')
  expect(hrefOf(d('budget:s', '2026-05-04'))).toContain('view=schedules&open=s'); expect(hrefOf(d('special:e', '2026-05-04', undefined, { note: 'g' }))).toContain('open=g&tab=special'); expect(hrefOf(d('gap:p', '2026-05-04', undefined, { kind: 'trouble', products: [{ id: 'p', name: 'Lamp' }] }))).toBe('/marketing/ads/products/p?tab=stock'); expect(hrefOf(d('event:e', '2026-05-04', undefined, { kind: 'sale' }))).toBeNull()
})
it('a clash and a check in words; not known is not ready', () => { expect(clashWords({ id: '1', date: 'budget:s', name: 'Sale week', product: { id: 'p', name: 'Lamp' }, gap: { from: '2026-05-16', to: '2026-05-21' }, free: '2026-05-22', schedule: 's' })).toBe('Lamp has nothing to sell from 16 May until new goods land on 22 May. But “Sale week” gives its ads more money on these days.'); const x = { from: '2026-06-01', to: '2026-06-03' }; expect(checkWords({ id: 'stock', ok: false, n: 3, of: 5 }, x).says).toBe('3 of 5 products have pieces on these days'); expect(checkWords({ id: 'stock', ok: false, n: null, of: null }, x).says).toBe('Not known'); expect([null, 2].map((n) => checkWords({ id: 'clash', ok: false, n, of: null }, x).says)).toEqual(['Not known', '2 clashes']); expect(checkWords({ id: 'budget', ok: false, n: 1, of: null }, x).says).toContain('no more money'); expect(checkWords({ id: 'budget', ok: false, n: 0, of: null }, x).fix!.href).toContain('from=2026-06-01&to=2026-06-03'); expect([inDays(x, '2026-05-30'), inDays(x, '2026-06-02')]).toEqual(['in 2 days', 'now']) })
it('a place in the year', () => expect([placeIn('2026-01-01', '2026-01-01', '2027-01-01'), placeIn('2026-07-02', '2026-01-01', '2027-01-01'), placeIn('2030-01-01', '2026-01-01', '2027-01-01')].map(Math.round)).toEqual([0, 50, 100]))

describe('the places of the bar "Where"', () => {
  const only = (...places: string[]) => (channel: string, market?: string | null) => (market ? places.includes(`${channel}-${market}`) : places.some((p) => p.startsWith(channel)))
  it('a plan by date is one of Amazon: with only eBay chosen it does not stand there', () => {
    const plan = { kind: 'plan' as const, markets: ['DE'] }, sale = { kind: 'sale' as const, markets: ['DE'] }
    expect([isNear(plan, only('EBAY-DE')), isNear(sale, only('EBAY-DE')), isNear(plan, only('AMAZON-DE')), isNear({ kind: 'plan', markets: null }, only('EBAY-DE')), isNear({ kind: 'goods', markets: null }, only('EBAY-DE'))]).toEqual([false, true, true, false, true])
  })
  it('is a sale day ready: only the days of these places, and on eBay no check of an Amazon plan', () => {
    const check = (id: 'stock' | 'budget' | 'hours') => ({ id, ok: false, n: null, of: null }), ready = [{ id: 'a', checks: [check('stock'), check('budget'), check('hours')] }, { id: 'b', checks: [] }]
    expect(readyFor(ready, [{ id: 'a' }], false)).toEqual([{ id: 'a', checks: [check('stock')] }]); expect(readyFor(ready, [{ id: 'a' }], true)[0]!.checks).toHaveLength(3)
  })
})
