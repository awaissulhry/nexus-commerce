import { adsPiece, pieceLimit } from '@nexus/shared/ads-left'
import { describe, expect, it } from 'vitest'
import { knownFrom, type MarketTaxRow } from '../../../test-support/known-tax.js'
import { taxView } from '../../ads-core/market-tax.js'
import { bySize, colourGone, coloursOf, daysOf, howOf, oneStage, servedOf, stepsOf, taxOf, type Child, type StepFacts } from './pure.js'

const c = (size: string | null, colour: string | null, units: number, sold: number, o: Partial<Child> = {}): Child => ({ id: `${size}${colour}`, size, colour, units, sold, perDay: 1, costKnown: true, ...o })
const kids = [c('L', 'Black', 5, 40), c('M', 'Black', 0, 30), c('XXL', 'Black', 2, 10), c('M', 'Red', 0, 15), c('L', 'Red', 1, 5)]
describe('sizes', () => {
  it('stand in the order of a shop', () => expect(['48', 'XL', '2XL', 'S', '46', 'Kids', 'XXXL', 'M'].sort(bySize)).toEqual(['S', 'M', 'XL', '2XL', 'XXXL', '46', '48', 'Kids']))
  it('of 100 buyers so many find theirs; without a sale nobody knows', () => { expect(servedOf(kids)).toBe(55); expect(servedOf([c('M', 'Black', 3, 0)])).toBeNull() })
  it('each colour with its sizes, the one that sells most first; one size twice is one size', () => {
    const x = coloursOf([...kids, c('2XL', 'Black', 4, 0)]); expect(x.map((y) => [y.name, y.sizes.map((s) => [s.name, s.units, s.sharePct])])).toEqual([['Black', [['M', 0, 30], ['L', 5, 40], ['XXL', 6, 10]]], ['Red', [['M', 0, 15], ['L', 1, 5]]]]); expect(coloursOf([c(null, null, 3, 3)])).toEqual([])
  })
  it('a colour whose main sizes are gone, only when people want it', () => { expect(colourGone(kids)).toEqual({ name: 'Red', served: 25 }); expect(colourGone([c('M', 'Black', 9, 95), c('M', 'Pink', 0, 5)])).toBeNull() })
  it('days of stock: 0 when it is gone, not known without a pace', () => { expect(daysOf([{ units: 10, perDay: 2 }])).toBe(5); expect(daysOf([{ units: 0, perDay: 2 }])).toBe(0); expect(daysOf([{ units: 10, perDay: null }])).toBeNull() })
})
describe('the next step', () => {
  const f = (o: Partial<StepFacts> = {}): StepFacts => ({ children: [c('M', 'Black', 9, 9)], units: 200, days: 60, next: null, campaigns: 3, old: null, ready: null, ...o }), kinds = (o: Partial<StepFacts>) => stepsOf(f(o), '2026-05-13').map((s) => s.kind)
  it('nothing, when all is fine', () => expect(kinds({})).toEqual([]))
  it('sold out while its ads run comes first, a missing cost next', () => expect(stepsOf(f({ units: 0, days: 0, next: { day: '2026-05-20', units: 50 }, children: [c('M', 'Black', 0, 9, { costKnown: false })] }), '2026-05-13')).toEqual([{ kind: 'sold_out', n: 3, what: '2026-05-20' }, { kind: 'cost', n: 1, what: null }]))
  it('it ends soon, but not when the delivery comes before', () => { expect(kinds({ days: 9 })).toEqual(['ends_soon']); expect(kinds({ days: 9, next: { day: '2026-05-20', units: 50 } })).toEqual([]); expect(kinds({ days: 9, next: { day: '2026-05-30', units: 50 } })).toEqual(['ends_soon']) })
  it('a stage that is ready, old stock, no ads', () => { expect(kinds({ ready: 'GROW', old: 40 })).toEqual(['stage', 'old_stock']); expect(kinds({ campaigns: 0 })).toEqual(['no_ads']); expect(kinds({ campaigns: 0, units: 0, days: 0 })).toEqual([]) })
  it('stock nobody read says nothing about it', () => expect(kinds({ units: null, days: null, campaigns: 0 })).toEqual([]))
})
it('one stage only when all markets have it', () => { expect(oneStage([{ market: 'IT', stage: 'GROW', targetAcosPct: null }, { market: 'DE', stage: 'GROW', targetAcosPct: 20 }])).toBe('GROW'); expect(oneStage([{ market: 'IT', stage: 'GROW', targetAcosPct: null }, { market: 'DE', stage: null, targetAcosPct: null }])).toBeNull(); expect(oneStage([])).toBeNull() })
describe('the tax in the price of a market', () => {
  const at = (o?: Omit<MarketTaxRow, 'channel' | 'code'>) => { const tax = taxView('AMAZON', false, knownFrom(o ? [{ channel: 'AMAZON', code: 'IT', ...o }] : [])), p = adsPiece({ priceCents: 12200, ...taxOf(tax.rate('IT')), costCents: 4000, feeCents: 1220, shippingCents: 600, returnsCents: null }), l = pieceLimit(p, howOf(tax, 'IT')); return [l.todayPct, l.withoutTaxPct, p.missing.includes('tax')] }
  it('is taken out when it is known', () => expect(at({ vatRate: '22.00', taxInclusive: true, region: 'EU' })).toEqual([52.3, 41.8, false]))
  it('a rate that stands there is inside the price in Europe, whatever the other column says', () => expect(at({ vatRate: '22.00', taxInclusive: false, region: 'EU' })).toEqual([52.3, 41.8, false]))
  it('is not known when nobody filled in the market: "no tax inside" is not believed there, or the higher number would stand as the one without tax', () => {
    expect(at({ vatRate: null, taxInclusive: false, region: 'EU' })).toEqual([52.3, null, true]); expect(at({ vatRate: '0', taxInclusive: true, region: 'EU' })).toEqual([52.3, null, true]); expect(at({ vatRate: '100', taxInclusive: true, region: 'EU' })).toEqual([52.3, null, true]); expect(taxOf(null)).toEqual({ taxPct: null, taxInside: true })
  })
  it('is not known for a market that Nexus does not have', () => expect(at()).toEqual([52.3, null, true]))
  it('is not in the prices of North America: both numbers are one', () => expect(at({ vatRate: null, taxInclusive: false, region: 'NA' })).toEqual([52.3, 52.3, false]))
})
