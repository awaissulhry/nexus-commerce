import { describe, expect, it } from 'vitest'
import type { BidRuleRow } from '../../bid/rules/bidRulesModel'
import { makerOf } from '../../_rules/page'
import { needsPlaces, rankPageOf } from './rankPage'
import type { RulesNumbers } from '../rankTypes'

const rule = (id: string, sentence: string, o: object = {}) => ({ id, sentence, changed7d: { bids: 0 }, last7d: { written: 0 }, ...o }) as unknown as BidRuleRow
const numbers = { effects: { r1: { from: 0.0362, to: 0.0441, searches: 21, week: '2026-12-13' }, r2: { from: 0.04, to: 0.04, searches: 1, week: '2026-12-13' } }, bids30: 3 } as unknown as RulesNumbers

describe('the rules of Rank & share', () => {
  it('a rule about our share opens its maker, one about searches the other', () => {
    const page = rankPageOf(null)
    expect(makerOf(page, rule('r1', 'If our share of views < 5 % → bid +15 %'))).toBe('sov')
    expect(makerOf(page, rule('r2', 'If searches a week ≥ 10,000 → bid +10 %'))).toBe('keyword-tracker')
  })
  it('did it help: our share before and now, in percent; the same is neither good nor bad', () => {
    const page = rankPageOf(numbers)
    expect(page.helped(rule('r1', ''))).toEqual({ from: 3.6, to: 4.4, by: 0.8, good: true, unit: '%' })
    expect(page.helped(rule('r2', ''))).toMatchObject({ by: 0, good: null })
    expect(page.helped(rule('r3', ''))).toBeNull()
    expect(page.helpedWhy(rule('r3', '', { changed7d: { bids: 2 } }))).toBe('It needs a full week of Amazon after the change')
  })
  it('a rule about the place in the normal results needs a file', () => {
    expect([needsPlaces(rule('a', 'If place in the normal results > 10 → bid +12 %')), needsPlaces(rule('b', 'If our share of views < 5 % → bid +15 %'))]).toEqual([true, false])
  })
})
