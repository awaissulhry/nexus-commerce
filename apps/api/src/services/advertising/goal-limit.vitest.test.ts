import { describe, expect, it } from 'vitest'
import { blendLimits, limitForAds, onePct, taxInside, taxPair, type LimitForAds } from '@nexus/shared/ads-limit'
import { adsPiece, pieceLimit } from '@nexus/shared/ads-left'
import { taxView } from '../ads-core/market-tax.js'
import { taxOf } from './products/pure.js'

/** As the makers, "One goal for all my ads" and the engines count it, with the switch off. */
const goalLimit = (s: { grossCents: number; leftCents: number; taxCents: number | null }) => limitForAds({ shop: 'AMAZON', grossCents: s.grossCents, costsCents: s.grossCents - s.leftCents, taxCents: s.taxCents, on: false })
const pairPct = (l: LimitForAds | null) => taxPair(l, onePct), taxAt = (rows: ReturnType<typeof row>[]) => taxView('AMAZON', false, rows).rate
const row = (code: string, o: object = {}) => ({ channel: 'AMAZON', code, vatRate: '22.00', taxInclusive: true, region: 'EU', ...o })
describe('the number that every page counts a goal from', () => {
  it('one piece of 122.00 in Italy: 52.3% with the tax, 41.8% without it, as Products says it', () => {
    const l = goalLimit({ grossCents: 12200, leftCents: 6380, taxCents: taxInside(12200, taxAt([row('IT')])('IT')) }); expect(pairPct(l)).toEqual({ withTax: 52.3, withoutTax: 41.8, held: 'off' })
    const p = adsPiece({ priceCents: 12200, ...taxOf(taxAt([row('IT')])('IT')), costCents: 4000, feeCents: 1220, shippingCents: 600, returnsCents: null }); expect(p.ofNetPct).toBe(41.8)
  })
  it('🔴 it is the number of Products for any piece, whatever its tax and its cost', () => {
    for (let i = 0; i < 600; i++) {
      const priceCents = 500 + ((i * 7919) % 40_000), costCents = 100 + ((i * 104_729) % 30_000), feeCents = Math.round(priceCents * 0.15), tax = [22, 19, 25, 20.5][i % 4]!, one = { priceCents, taxPct: tax, taxInside: true, costCents, feeCents, shippingCents: 300, returnsCents: null }, p = adsPiece(one)
      const said = pieceLimit(p, { shop: 'AMAZON', counts: null, on: false }), pair = pairPct(goalLimit({ grossCents: priceCents, leftCents: priceCents - costCents - feeCents - 300, taxCents: p.taxCents })); expect([pair?.withTax, pair?.withoutTax], JSON.stringify(one)).toEqual([said.todayPct, said.withoutTaxPct]); expect(p.ofNetPct).toBe(said.withoutTaxPct)
    }
  })
  it('no pair while the tax is not known, so no goal is offered; prices without a tax have one number twice', () => {
    const left = { grossCents: 12200, leftCents: 6380 }; expect(pairPct(goalLimit({ ...left, taxCents: null }))).toBeUndefined(); expect(pairPct(goalLimit({ ...left, taxCents: 0 }))).toEqual({ withTax: 52.3, withoutTax: 52.3, held: 'off' }); expect(goalLimit({ grossCents: 0, leftCents: 0, taxCents: 0 })).toBeNull()
  })
  it('the tax of a market: an empty row is not "no tax", but in North America; GB is UK', () => {
    const at = taxAt([row('IT'), row('UK', { vatRate: '20' }), row('DE', { vatRate: null, taxInclusive: false }), row('US', { vatRate: null, taxInclusive: false, region: 'NA' })]); expect([at('IT'), at('GB'), at('UK'), at('DE'), at('US'), at('SE'), at(null)]).toEqual([0.22, 0.2, 0.2, null, 0, null, null])
  })
  it('several markets: each by its own tax, together by what it sold; one without a tax on record, and there is no pair', () => {
    const it22 = goalLimit({ grossCents: 12200, leftCents: 6380, taxCents: 2200 })!, us = goalLimit({ grossCents: 12200, leftCents: 6380, taxCents: 0 })!, none = goalLimit({ grossCents: 100, leftCents: 50, taxCents: null })!
    const both = blendLimits([{ limit: it22, weight: 12200 }, { limit: us, weight: 12200 }]); expect(pairPct(both)).toEqual({ withTax: 52.3, withoutTax: 47.0, held: 'off' }); expect(onePct(both!.inForce)).toBe(52.3); expect(pairPct(blendLimits([{ limit: it22, weight: 12200 }, { limit: none, weight: 100 }]))).toBeUndefined()
  })
})
