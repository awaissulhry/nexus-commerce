import { describe, expect, it } from 'vitest'
import type { AdsManagerProductLine } from '@nexus/shared/ads-manager'
import type { AdsProductFacts } from '@nexus/shared/ads-products'
import { leavesWords, limitsOf, secondWords } from '../../_shared/leaves'
import { costTyped, inTile, mainOf, namesOf, rowsOf, sizesShown, stageOf, stepWords, sumBy, type ProductRow } from './model'

const line = (o: Partial<AdsManagerProductLine> = {}) => ({ id: 'p', name: 'Lamp', campaigns: { AMAZON: 2 }, cost: [{ currency: 'EUR', spendCents: 100 }], profit: [], ...o }) as AdsManagerProductLine
const facts = (o: object = {}) => ({ id: 'p', stages: [], piece: { ofNetPct: 42, ofPricePct: 34, todayPct: 52, inForce: 'today' }, steps: [], colours: [], stock: { units: 10, days: 9 }, servedPct: 80, ...o }) as unknown as AdsProductFacts
const row = (f: object = {}, l: Partial<AdsManagerProductLine> = {}): ProductRow => ({ id: 'p', line: line(l), facts: facts(f) }), at = (market: string, stage: string | null, targetAcosPct: number | null = null) => ({ market, stage, targetAcosPct })
describe('the stage', () => {
  it('one stage, with what the ads may take of what it earns', () => expect(stageOf(row({ stages: [at('IT', 'GROW', 25), at('DE', 'GROW', 25)] }))).toEqual({ stage: 'GROW', words: 'Grow', more: 'Ads: 25% of 52%' }))
  it('markets that differ are said, and one that has none is not hidden', () => { expect(stageOf(row({ stages: [at('IT', 'GROW'), at('DE', 'LAUNCH')] }))).toEqual({ stage: null, words: '2 stages', more: 'IT Grow, DE Launch' }); expect(stageOf(row({ stages: [at('IT', 'GROW'), at('DE', null)] })).more).toBe('Only in IT') })
  it('none, with and without ads', () => { expect(stageOf(row()).words).toBe('No stage yet'); expect(stageOf(row({}, { campaigns: {} }))).toMatchObject({ words: 'No ads yet', more: 'Sells alone' }) })
})
it('what a sale leaves for ads: the number in force first, the other one beside it, both with their name', () => {
  const p = { todayPct: 52.3, ofNetPct: 41.8, ofPricePct: 34.3 }; expect(leavesWords(limitsOf(p)!)).toBe('A sale leaves 52% for ads. Without the tax: 42%.'); expect(leavesWords(limitsOf(p, 'EBAY')!)).toBe('A sale leaves 52% for ads. Without the tax: 34%.'); expect(leavesWords(limitsOf(p, 'AMAZON', 'without_tax')!)).toBe('A sale leaves 42% for ads, without the tax. With the tax: 52%.'); expect(secondWords(limitsOf(p)!)).toBe('without the tax 42%')
  expect(limitsOf(p, 'AMAZON', 'without_tax')!.safe).toBe(41.8); expect(leavesWords(limitsOf({ ...p, ofNetPct: null })!)).toBe('A sale leaves 52% for ads. The tax in the price is not taken off: Nexus does not know it.'); expect(limitsOf({ ...p, ofNetPct: null })!.safe).toBeNull(); expect(limitsOf({ todayPct: 40, ofNetPct: 40, ofPricePct: 40 })).toMatchObject({ second: null, firstIs: 'without_tax', safe: 40 }); expect(limitsOf({ todayPct: null, ofNetPct: null, ofPricePct: null })).toBeNull()
})
describe('the next step', () => {
  it('says what, why and where', () => { expect(stepWords({ kind: 'ends_soon', n: 9, what: null }, 'p')).toEqual({ title: 'Stock for 9 days', why: 'No delivery is planned', button: 'Look', href: '/marketing/ads/products/p?tab=stock' }); expect(stepWords({ kind: 'cost', n: 1, what: null }, 'p')).toMatchObject({ title: '1 cost is missing', cost: true }); expect(stepWords({ kind: 'sizes', n: 25, what: 'Red' }, 'p').why).toBe('Red: 25 of 100 buyers find theirs'); expect(stepWords({ kind: 'sold_out', n: 1, what: '2026-05-20' }, 'p').why).toBe('1 campaign. New pieces on 20 May') })
  it('the tiles count the same steps', () => { expect(inTile(row({ steps: [{ kind: 'sold_out', n: 1, what: null }] }), 'soon')).toBe(true); expect(inTile(row(), 'soon')).toBe(false); expect(inTile(row({}, { campaigns: {} }), 'noads')).toBe(true); expect(namesOf([row(), row(), row()])).toBe('Lamp, Lamp and 1 more') })
})
describe('the sizes of a row', () => {
  const colours = [{ name: 'Black', sizes: [{ name: 'M', units: 0, sharePct: 30 }, { name: 'L', units: 50, sharePct: 40 }, { name: 'XL', units: 3, sharePct: 5 }] }, { name: 'Red', sizes: [{ name: 'M', units: 0, sharePct: 20 }] }]
  it('the colour that needs a look stands there, else the one that sells most', () => { expect(sizesShown(facts({ colours }))).toMatchObject({ words: '80 of 100 buyers', bad: false, sizes: [{ name: 'M', state: 'gone' }, { name: 'L', state: 'ok' }, { name: 'XL', state: 'low' }] }); expect(sizesShown(facts({ colours, steps: [{ kind: 'sizes', n: 0, what: 'Red' }] }))).toMatchObject({ words: 'Red: 0 of 100 buyers', bad: true, sizes: [{ name: 'M' }] }) })
  it('nothing sold, nothing left, nothing read', () => { expect(sizesShown(facts({ colours, servedPct: null }))!.words).toBe('2 colours'); expect(sizesShown(facts({ colours, stock: { units: 0, days: 0 } }))!.words).toBe('All sizes sold out'); expect(sizesShown(facts({ colours, stock: null }))).toBeNull(); expect(sizesShown(facts())).toBeNull() })
})
it('two currencies are two sums; nothing read is no 0', () => { const cost = (l: AdsManagerProductLine) => l.cost, take = (x: { currency: string; spendCents?: number }) => ({ currency: x.currency, cents: x.spendCents }); expect(sumBy([row(), row({}, { cost: [{ currency: 'GBP', spendCents: 50 }] })], cost, take)).toEqual([{ currency: 'EUR', cents: 100 }, { currency: 'GBP', cents: 50 }]); expect(sumBy([row({}, { cost: [] })], cost, take)).toBeNull(); expect(sumBy([row({}, { cost: undefined })], cost, take)).toBeNull(); expect(mainOf([{ currency: 'GBP' }, { currency: 'EUR' }], [{ currency: 'EUR', spendCents: 1 }])!.currency).toBe('EUR') })
it('a cost a person types', () => expect(['12,50', '€ 9', '', '0', 'x', '1.234,5'].map(costTyped)).toEqual([1250, 900, null, NaN, NaN, NaN]))
it('a product without facts keeps its line', () => expect(rowsOf([line()], null)).toEqual([{ id: 'p', line: line(), facts: null }]))
