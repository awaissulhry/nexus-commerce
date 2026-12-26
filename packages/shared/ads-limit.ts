/**
 * ads-limit.ts — what a sale leaves for ads, with the tax taken out of it. The one formula for both shops: the engines and guards of
 * the API take it, and a page that tries another price. Pure.
 *
 *   gross   what the buyers paid, the tax inside where the market's prices carry it
 *   costs   the product, the shop's fees, the shipping: without tax
 *
 * The LIMIT is the part of a sale the ads may cost before it loses money. It is measured against what the shop itself
 * counts, and the two shops count differently:
 *   Amazon   ACoS = ads cost ÷ ad sales, and its ads reports take the tax out of the ad sales → (net − costs) ÷ net.
 *            Would they leave it in (`counts: 'with_tax'`): (net − costs) ÷ gross.
 *   eBay     the ad rate is taken from the whole amount, tax and shipping inside → (net − costs) ÷ (gross × (1 + tax on the fee)).
 *
 * Three numbers, always together:
 *   today        the tax counted as if it stayed with us, as it always was: (gross − costs) ÷ gross
 *   withoutTax   the right one; null while the tax rate is not known
 *   inForce      what engines, guards and start values take: one of the two. `held` says why it is still the number of today.
 *
 * Neither is ever above `today`, whatever the rate or the costs say: a mistake here may make ads cheaper, never dearer.
 *
 * A rate that is not known keeps the number of today. "Not known" would send every reader to its next source (a flat 30 %,
 * no ceiling at all), and most of those are higher.
 */
import type { AdsTaxPair } from './ads-places.js'

export type TaxedShop = 'AMAZON' | 'EBAY'
/** What the shop's ad sales count; null: not proven against our own orders yet (the API's market-tax.ts). */
export type AdSalesCount = 'without_tax' | 'with_tax' | null
export type TaxHeld = 'off' | 'no_rate' | 'not_proven'

export interface LimitForAds {
  /** Fractions of a sale, 0 and up: 0 = nothing is left for ads. */
  today: number
  withoutTax: number | null
  inForce: number
  /** Why the number of today is still in force; null: the number without tax is. */
  held: TaxHeld | null
}

/** A tax rate as a fraction (0.22); 0 = the prices carry no tax; null = not known. */
export type TaxRate = number | null
export const isTaxRate = (rate: unknown): rate is number => typeof rate === 'number' && rate >= 0 && rate < 1

/** The tax inside an amount the buyers paid; null when the rate is not known. */
export function taxInside(grossCents: number, rate: TaxRate): number | null {
  return isTaxRate(rate) ? grossCents - grossCents / (1 + rate) : null
}

export interface SaleMoney {
  shop: TaxedShop
  grossCents: number
  costsCents: number
  /** The tax inside `grossCents` (`taxInside`; over several markets their sum); null when one of the rates is not known. */
  taxCents: number | null
  /** Amazon only. */
  counts?: AdSalesCount
  /** eBay only: the tax eBay puts on its fee, a fraction. */
  taxOnFees?: number
  /** The switch: engines take the number without tax. */
  on: boolean
}

/** Null without a sale to reason about. */
export function limitForAds(m: SaleMoney): LimitForAds | null {
  const { grossCents: gross, costsCents: costs } = m
  if (!(gross > 0)) return null
  const base = m.shop === 'EBAY' ? gross * (1 + (m.taxOnFees ?? 0)) : gross
  const today = Math.max(0, (gross - costs) / base)
  // A tax below zero or as big as the price is a broken number, not a tax.
  const tax = m.taxCents != null && m.taxCents >= 0 && m.taxCents < gross ? m.taxCents : null
  if (tax == null) return { today, withoutTax: null, inForce: today, held: 'no_rate' }
  const net = gross - tax
  // Costs below zero (a credit bigger than the fees) would turn the formula round: held at the number of today.
  const withoutTax = Math.min(today, Math.max(0, (net - costs) / (m.shop === 'EBAY' || m.counts === 'with_tax' ? base : net)))
  const held: TaxHeld | null = !m.on ? 'off' : m.shop === 'AMAZON' && !m.counts ? 'not_proven' : null
  return { today, withoutTax, inForce: held ? today : withoutTax, held }
}

/**
 * What sales left in money, below zero for a loss: the same three numbers. The tax is not ours whatever the shop's ad sales
 * count, so this one needs no proof.
 */
export interface MoneyLeft { today: number; withoutTax: number | null; inForce: number; held: 'off' | 'no_rate' | null }
export function moneyLeft(leftCents: number, taxCents: number | null, on: boolean): MoneyLeft {
  const tax = taxCents != null && taxCents >= 0 ? taxCents : null
  if (tax == null) return { today: leftCents, withoutTax: null, inForce: leftCents, held: 'no_rate' }
  return { today: leftCents, withoutTax: leftCents - tax, inForce: on ? leftCents - tax : leftCents, held: on ? null : 'off' }
}

/** A part of 1 as a percent with one digit: every page rounds a limit like this, so one piece never says 41 here and 42 there. */
export const onePct = (part: number): number => Math.round(part * 1000) / 10

/** Both numbers for an answer, in the unit of `of`; nothing while there is only the one with the tax in it (AdsTaxPair). */
export function taxPair(l: LimitForAds | MoneyLeft | null, of: (x: number) => number): AdsTaxPair | undefined {
  return l?.withoutTax == null || l.held === 'no_rate' ? undefined : { withTax: of(l.today), withoutTax: of(l.withoutTax), held: l.held }
}

/**
 * The limit of several products together, each weighing what it sold. The weight is the sale WITH tax, as it always was:
 * weighing by the sale without tax shifts the blend toward the products with the lower tax, and it can then go UP.
 */
export function blendLimits(parts: ReadonlyArray<{ limit: LimitForAds; weight: number }>): LimitForAds | null {
  const known = parts.filter((p) => p.weight > 0)
  const sum = known.reduce((n, p) => n + p.weight, 0)
  if (!(sum > 0)) return null
  const blend = (of: (l: LimitForAds) => number) => known.reduce((n, p) => n + of(p.limit) * p.weight, 0) / sum
  const today = blend((l) => l.today)
  return {
    today,
    withoutTax: known.every((p) => p.limit.withoutTax != null) ? blend((l) => l.withoutTax!) : null,
    inForce: Math.min(today, blend((l) => l.inForce)),
    held: known.find((p) => p.limit.held)?.limit.held ?? null,
  }
}
