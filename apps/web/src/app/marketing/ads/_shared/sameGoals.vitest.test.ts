/**
 * One piece, the same three goals on every page that offers them: Products, the new AI goal, the Simple maker and "One goal for all my
 * ads". The piece costs 122.00 in Italy with 22.00 of tax in it, and leaves 41.8% of its price without the tax (52.3% with it).
 */
import { expect, it } from 'vitest'
import { adsPiece, pieceLimit } from '@nexus/shared/ads-left'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import { goalTarget, leavesOf } from '../_overview/_model/goal'
import { targetFor } from '../ai-advertising/new-goal/goal'
import { together } from '../create/_makers/useEarns'
import { acosFor } from '../create/simple/simple'
import { goalPct } from '../products/_one/one'
import { limitsOf } from './leaves'

const GOALS = ['earn', 'balance', 'grow'] as const, PAIR = { withTax: 0.523, withoutTax: 0.418, held: 'off' as const }
const piece = (taxPct: number | null, on = false) => pieceLimit(adsPiece({ priceCents: 12200, taxPct, taxInside: true, costCents: 4000, feeCents: 1220, shippingCents: 600, returnsCents: null }), { shop: 'AMAZON', counts: 'without_tax', on })
const summary = (leavesTax?: object) => ({ shop: { sums: [], profit: { sums: [{ currency: 'EUR', spendCents: 1, costKnownPct: 100, leavesPct: 52.3, ...(leavesTax ? { leavesTax } : {}) }] } } }) as unknown as AdsPlacesSummary

it('🔴 it is 20 / 29 / 41 on every page: counted from the number without the tax', () => {
  const made = together({ all: { earns: 0.523, earnsTax: PAIR, soldCents: 1 } })!.safe! / 100, all = leavesOf(summary({ withTax: 52.3, withoutTax: 41.8, held: 'off' }))
  expect(GOALS.map((g) => goalPct(limitsOf(piece(22))!.safe!, g))).toEqual([20, 29, 41])
  expect(GOALS.map((g) => targetFor(g, made))).toEqual([20, 29, 41]); expect(GOALS.map((g) => acosFor(g, made))).toEqual([20, 29, 41]); expect(GOALS.map((g) => goalTarget(all, g))).toEqual([20, 29, 41])
})
it('🔴 the switch changes which number is in force, not one goal', () => {
  const made = together({ all: { earns: 0.418, earnsTax: { ...PAIR, held: null }, soldCents: 1 } })!, all = leavesOf({ shop: { sums: [], profit: { sums: [{ currency: 'EUR', spendCents: 1, costKnownPct: 100, leavesPct: 41.8, leavesTax: { withTax: 52.3, withoutTax: 41.8, held: null } }] } } } as unknown as AdsPlacesSummary), one = limitsOf(piece(22, true))!
  expect([one.first, made.first, all!.first]).toEqual([41.8, 41.8, 41.8]); expect(GOALS.map((g) => [goalPct(one.safe!, g), acosFor(g, made.safe! / 100), targetFor(g, made.safe! / 100), goalTarget(all, g)])).toEqual([20, 29, 41].map((n) => [n, n, n, n]))
})
it('🔴 the tax is not known: nothing to count from, on every page', () => {
  expect([limitsOf(piece(null))!.safe, together({ all: { earns: 0.523, soldCents: 1 } })!.safe, leavesOf(summary())!.safe]).toEqual([null, null, null]); expect(goalTarget(leavesOf(summary()), 'grow')).toBeNull()
})
