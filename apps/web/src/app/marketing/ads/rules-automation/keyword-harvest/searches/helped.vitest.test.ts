import { describe, expect, it } from 'vitest'
import type { HarvestCandidateRow } from '../_shared/types'
import { helped, sellsLess } from './helped'

type N = { days: number; orders: number; acosPct?: number | null; salesCents?: number }
const c = (before: N | null, since: N | null) => ({ lastHarvest: { verdict: 'better', before: before && { clicks: 100, ...before } }, sinceHarvest: since && { clicks: 40, ...since } }) as unknown as HarvestCandidateRow

describe('"it helped" is only said when the numbers carry it', () => {
  it('a better ACoS and as many orders a day: it helped, green', () => {
    expect(helped(c({ days: 60, orders: 30, acosPct: 43 }, { days: 20, orders: 11, acosPct: 40 }))).toEqual({ word: 'Better', tone: 'positive', title: 'It helped: its ACoS 43% → 40%' })
  })
  it('a better ACoS but far fewer orders a day: says both, and is not green', () => {
    expect(helped(c({ days: 60, orders: 60, acosPct: 43 }, { days: 20, orders: 4, acosPct: 40 }))).toEqual({ word: 'Sells less', tone: 'warning', title: 'Its ACoS is better (43% → 40%), but it sells 80% less a day' })
  })
  it('a quarter less is not yet a lot; the days count, not the sums', () => {
    expect(sellsLess(c({ days: 60, orders: 40 }, { days: 20, orders: 10 }))).toBeNull()
    expect(sellsLess(c({ days: 60, orders: 40 }, { days: 15, orders: 7 }))).toEqual({ by: 30, of: 'orders' })
    expect(sellsLess(c({ days: 60, orders: 40 }, { days: 15, orders: 10 }))).toBeNull()
  })
  it('as many orders, but much less money: the sales say it', () => {
    expect(helped(c({ days: 10, orders: 10, salesCents: 100_00, acosPct: 30 }, { days: 10, orders: 10, salesCents: 50_00, acosPct: 20 })).title).toBe('Its ACoS is better (30% → 20%), but its sales are 50% less a day')
  })
  it('an ACoS that is higher, the same, or not to be seen is never "it helped"', () => {
    expect(helped(c({ days: 10, orders: 10, acosPct: 12 }, { days: 10, orders: 10, acosPct: 14 }))).toEqual({ word: 'Not worse', tone: 'info', title: 'It is not worse than before: its ACoS 12% → 14%' })
    expect(helped(c({ days: 10, orders: 10, acosPct: 12.4 }, { days: 10, orders: 10, acosPct: 12.1 })).word).toBe('Not worse')
    expect(helped(c({ days: 10, orders: 10 }, { days: 10, orders: 10 })).title).toBe('It is not worse than before')
    expect(helped(c(null, { days: 10, orders: 3, acosPct: 9 })).word).toBe('Not worse')
    expect(helped(c({ days: 10, orders: 10, acosPct: 12 }, { days: 10, orders: 5, acosPct: 14 })).title).toBe('It sells 50% less a day, and its ACoS is not better: 12% → 14%')
  })
  it('it stays because nobody clicked: no sale yet', () => {
    expect(helped(c({ days: 60, orders: 5, acosPct: 12 }, { days: 30, orders: 0, acosPct: null }))).toMatchObject({ word: 'No sale yet', tone: 'info' })
  })
})
