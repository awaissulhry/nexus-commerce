/**
 * What a sale leaves for ads, for every page that OFFERS a goal: Products, a new AI goal, the Simple maker and "One goal for all my ads".
 * One formula (`limitForAds`, @nexus/shared/ads-limit; Products takes it through `adsPiece`) and one reader of the tax, so the same piece
 * gives the same three goals on each of them.
 *
 * An answer carries both numbers (`AdsTaxPair`): the one with the tax still in the price, that the engines take today, and the lower one
 * without it. A page counts a goal from the lower one, and offers none while the tax of the market is not known: then there is no pair.
 *
 * No engine and no guard reads this file, and a goal that is saved keeps its number. Pure; the reads stand in goal-limit-read.ts.
 */
import { limitForAds, taxPair, type LimitForAds, type TaxRate } from '@nexus/shared/ads-limit'
import type { AdsLosing, AdsTaxPair } from '@nexus/shared/ads-places'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import { taxOf, type Taxed } from './products/pure.js'

/** The tax in the prices of a market of Amazon, a part of 1. 0: its prices carry none. null: nobody filled it in. */
export type TaxAt = (market: string | null | undefined) => TaxRate
/** One spelling: some rows of the ads say GB, the list of markets says UK. */
const codeOf = (raw: string | null | undefined): string => { const c = normalizeMarketplaceCode((raw ?? '').trim(), '') || (raw ?? '').trim().toUpperCase(); return c === 'GB' ? 'UK' : c }
export function taxAt(rows: ReadonlyArray<Taxed & { code: string }>): TaxAt {
  const by = new Map(rows.map((r) => [codeOf(r.code), r]))
  return (market) => { const t = taxOf(by.get(codeOf(market))); return !t.taxInside ? 0 : t.taxPct === null ? null : t.taxPct / 100 }
}

/** Of sales with the tax in them, and what they left before ads with that tax still in it. `taxCents` null: the tax of one of them is not known. */
export const goalLimit = (s: { grossCents: number; leftCents: number; taxCents: number | null }): LimitForAds | null =>
  limitForAds({ shop: 'AMAZON', grossCents: s.grossCents, costsCents: s.grossCents - s.leftCents, taxCents: s.taxCents, on: false })
/** What one market or one product sold in all, and what is left of it: below zero for a loss. */
export interface SoldPart { id: string; grossCents: number; leftCents: number; taxCents: number | null }
/**
 * Several markets or products under one goal: first added up, then counted once. A loss takes from the others; a mean of single limits
 * would count it as "nothing left". One tax that is not known, and it is not known for all of them.
 */
export function goalTogether(parts: readonly SoldPart[]): { limit: LimitForAds | null; losing: AdsLosing[] } {
  const all = (of: (p: SoldPart) => number) => parts.reduce((n, p) => n + of(p), 0), loss = (p: SoldPart) => p.leftCents - (p.taxCents ?? 0)
  return {
    limit: goalLimit({ grossCents: all((p) => p.grossCents), leftCents: all((p) => p.leftCents), taxCents: parts.some((p) => p.taxCents === null) ? null : all((p) => p.taxCents!) }),
    losing: parts.filter((p) => loss(p) < 0).sort((a, b) => loss(a) - loss(b)).map((p) => ({ id: p.id, soldCents: Math.round(p.grossCents), costsCents: Math.round(p.grossCents - p.leftCents), taxCents: Math.round(p.taxCents ?? 0) })),
  }
}
/** Percent, one digit: as Products says it, so that a goal of 50% is the same whole number on every page. */
export const onePct = (part: number): number => Math.round(part * 1000) / 10
/** Both numbers in percent; nothing while the tax is not known. */
export const pairPct = (l: LimitForAds | null): AdsTaxPair | undefined => taxPair(l, onePct)
