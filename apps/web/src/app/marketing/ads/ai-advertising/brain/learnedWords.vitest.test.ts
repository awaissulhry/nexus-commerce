/** What the Brain learned, in words. Every number is made up. */
import { describe, expect, it } from 'vitest'
import { learnedOf, type HoursView, type LateView } from './learnedWords'

const day = (over: Record<number, number>, letter = 'H') => ({ day: 'Mon', learned: Array.from({ length: 24 }, (_, h) => over[h] ?? 1), confidence: letter.repeat(24) })
const hours = (week: ReturnType<typeof day>[], over: Partial<NonNullable<HoursView['products']>[number]> = {}, mode = 'on'): HoursView => ({ mode, products: [{ learnedAt: 'x', evidence: { productOrders: 214 }, week, topOfSearch: null, ...over }] })
const week = (over: Record<number, number>, letter?: string) => Array.from({ length: 7 }, () => day(over, letter))

describe('hours', () => {
  it('the best and the weakest hour, only when the Brain is sure enough', () => {
    expect(learnedOf(hours(week({ 20: 1.4, 4: 0.5 })), null).map((l) => [l.learned, l.from, l.sure])).toEqual([['A click brings most around 20:00', '214 orders of this product', 'Very'], ['A click brings least around 04:00', '214 orders of this product', 'Very']])
    expect(learnedOf(hours(week({ 20: 1.4, 4: 0.5 }, 'L')), null)).toEqual([])
  })
  it('a week without a difference is nothing learned', () => { expect(learnedOf(hours(week({})), null)).toEqual([]) })
  it('while the server only lets it watch, it says so', () => { expect(learnedOf(hours(week({ 20: 1.4 }), {}, 'shadow'), null)[0]!.does).toBe('Only writes it down today') })
})
describe('places and late sales', () => {
  it('top of search, when it is clearly different', () => {
    const top = (ratio: number) => learnedOf(hours([], { week: undefined, topOfSearch: { ratio, lo: ratio * 0.9, hi: ratio * 1.1, ownOrders: 40, capPct: 60 } }), null)
    expect([top(1.5)[0], top(1.02)]).toEqual([expect.objectContaining({ learned: 'On top of search people buy 50% more often', does: 'Never pays more than 60% on top' }), []])
  })
  it('the orders that come in later; an old curve says nothing', () => {
    const curve = (stale = false) => ({ usable: true, stale, sharesPct: { orders: [62, 80, 96, 100] }, basis: { vintageDays: 30 } }), late = (stale?: boolean): LateView => ({ nowcast: 'shadow', markets: [{ curve: curve(stale), products: [] }] })
    expect([learnedOf(null, late())[0]!.learned, learnedOf(null, late(true))]).toEqual(['The morning after a day, 62% of its orders are known. After 2 days nearly all', []])
  })
})
