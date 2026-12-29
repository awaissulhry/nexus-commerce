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
import type { AdsLosing, AdsTaxPair } from './ads-places.js'

export type TaxedShop = 'AMAZON' | 'EBAY'
/** What the shop's ad sales count; null: not proven against our own orders yet (the API's market-tax.ts). */
export type AdSalesCount = 'without_tax' | 'with_tax' | null
/** `waits`: the switch is on, and this market got ready after the press: it counts after a yes of its own. */
export type TaxHeld = 'off' | 'no_rate' | 'not_proven' | 'waits'

export interface LimitForAds {
  /** Fractions of a sale, 0 and up: 0 = nothing is left for ads. */
  today: number
  withoutTax: number | null
  inForce: number
  /** Why the number of today is still in force; null: the number without tax is. */
  held: TaxHeld | null
  /** Only of several products together for an engine: how many of them lose money. `today` does not count a loss there (it stops at 0), `withoutTax` does. */
  loses?: number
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
  /** The switch of the shop is on, also where this market does not count without the tax (`on` false). It moves no number: `held` says what the market waits for. */
  shopOn?: boolean
}

/** What is kept of the sale without the tax, below zero for a loss, and the amount the shop measures the ads against. Null: the tax is not known. */
function withoutTaxOf(m: SaleMoney): { kept: number; base: number } | null {
  // A tax below zero or as big as the price is a broken number, not a tax.
  if (m.taxCents == null || !(m.taxCents >= 0) || m.taxCents >= m.grossCents) return null
  const net = m.grossCents - m.taxCents
  return { kept: net - m.costsCents, base: m.shop === 'EBAY' || m.counts === 'with_tax' ? baseOf(m) : net }
}
const baseOf = (m: SaleMoney): number => (m.shop === 'EBAY' ? m.grossCents * (1 + (m.taxOnFees ?? 0)) : m.grossCents)
/** Costs below zero (a credit bigger than the fees) would turn the formula round: held at the number of today. */
const partOf = (x: { kept: number; base: number }, today: number): number => Math.min(today, Math.max(0, x.kept / x.base))

/** Null without a sale to reason about. */
export function limitForAds(m: SaleMoney): LimitForAds | null {
  if (!(m.grossCents > 0)) return null
  const today = Math.max(0, (m.grossCents - m.costsCents) / baseOf(m)), x = withoutTaxOf(m)
  if (!x) return { today, withoutTax: null, inForce: today, held: 'no_rate' }
  const withoutTax = partOf(x, today)
  const held: TaxHeld | null = !m.on && !m.shopOn ? 'off' : m.shop === 'AMAZON' && !m.counts ? 'not_proven' : m.on ? null : 'waits'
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

/**
 * What several markets left together. The tax goes off where its rate is known and the switch is on; a market without a rate keeps it. So
 * a sum over markets is always what its days add up to.
 */
export function moneyTogether(parts: ReadonlyArray<{ leftCents: number; taxCents: number | null; on: boolean }>): MoneyLeft {
  const each = parts.map((p) => moneyLeft(p.leftCents, p.taxCents, p.on)), sum = (of: (m: MoneyLeft) => number) => each.reduce((n, m) => n + of(m), 0)
  return { today: sum((m) => m.today), withoutTax: each.every((m) => m.withoutTax != null) ? sum((m) => m.withoutTax!) : null, inForce: sum((m) => m.inForce), held: each.find((m) => m.held === 'no_rate')?.held ?? each.find((m) => m.held)?.held ?? null }
}

/** A part of 1 as a percent with one digit: the pages with goals round a limit like this, so one piece never says 41 here and 42 there. */
export const onePct = (part: number): number => Math.round(part * 1000) / 10

/** Both numbers for an answer, in the unit of `of`; nothing while there is only the one with the tax in it (AdsTaxPair). */
export function taxPair(l: LimitForAds | MoneyLeft | null, of: (x: number) => number): AdsTaxPair | undefined {
  return l?.withoutTax == null || l.held === 'no_rate' ? undefined : { withTax: of(l.today), withoutTax: of(l.withoutTax), held: l.held, ...('loses' in l && l.loses ? { loses: l.loses } : {}) }
}

/** What one product, or one market, sold in all and what was left of it before ads, the tax still in both: below zero for a loss. */
export interface SoldPart { id: string; grossCents: number; leftCents: number; /** The tax inside `grossCents`; null: not known. */ taxCents: number | null; /** The switch, in this market and of the shop, and what its market's ad sales count. */ on?: boolean; shopOn?: boolean; counts?: AdSalesCount }

/**
 * Several products (or markets) under one limit or one goal.
 *
 *   today        as it was before the tax went out, and there it was counted in two ways. A page adds the parts up first, so a loss takes
 *                from the others. An engine (`lossAsZero`) takes the mean of the single limits, the bigger seller counting more: a part
 *                that loses money counts there as "nothing left", not as a loss, so the mean is too high by that loss (`loses`).
 *   withoutTax   added up first, then counted once: a loss takes from the others. Null as soon as one tax is not known.
 *                Costs without a sale (returns of a market that sold nothing) are a loss too.
 *   losing       the parts that lose money before any ad once the tax is out, the biggest loss first: why the two are so far apart.
 *
 * `withoutTax` is never above `today`: every loss and every tax only takes away. A part whose market still counts with the number of
 * today keeps it in `inForce`, whatever the others do.
 */
export function goalTogether(parts: readonly SoldPart[], { lossAsZero = false, ...how }: Pick<SaleMoney, 'shop' | 'taxOnFees'> & { lossAsZero?: boolean } = { shop: 'AMAZON' }): { limit: LimitForAds | null; losing: AdsLosing[] } {
  const all = parts.filter((p) => p.grossCents > 0).map((p) => {
    const m: SaleMoney = { ...how, grossCents: p.grossCents, costsCents: p.grossCents - p.leftCents, taxCents: p.taxCents, counts: p.counts, on: p.on ?? false, shopOn: p.shopOn ?? false }
    return { p, x: withoutTaxOf(m), limit: limitForAds(m)! }
  })
  const sum = (list: typeof all, of: (a: (typeof all)[number]) => number) => list.reduce((n, a) => n + of(a), 0), sold = (list: typeof all) => sum(list, (a) => a.p.grossCents)
  const loss = (p: SoldPart) => p.leftCents - (p.taxCents ?? 0), losing = parts.filter((p) => loss(p) < 0).sort((a, b) => loss(a) - loss(b)).map((p) => ({ id: p.id, soldCents: Math.round(p.grossCents), costsCents: Math.round(p.grossCents - p.leftCents), taxCents: Math.round(p.taxCents ?? 0) }))
  if (!all.length) return { limit: null, losing }
  const unsold = parts.reduce((n, p) => n + (p.grossCents > 0 ? 0 : Math.min(0, p.leftCents)), 0)
  // Added up, and then the formula of one sale: to the last digit what the pages said before.
  const gross = parts.reduce((n, p) => n + p.grossCents, 0), costsCents = gross - parts.reduce((n, p) => n + p.leftCents, 0), taxCents = parts.reduce<number | null>((n, p) => (n === null || p.taxCents === null ? null : n + p.taxCents), 0)
  const added = lossAsZero ? null : limitForAds({ ...how, grossCents: gross, costsCents, taxCents, on: false }), oneBase = !all.some((a) => a.p.counts === 'with_tax')
  const today = lossAsZero ? sum(all, (a) => a.limit.today * a.p.grossCents) / sold(all) : added?.today ?? 0
  const once = (list: typeof all, most = today) => (added?.withoutTax != null && oneBase && list.length === all.length ? added.withoutTax : partOf({ kept: sum(list, (a) => a.x!.kept) + unsold, base: sum(list, (a) => a.x!.base) }, most))
  const free = all.filter((a) => !a.limit.held), held = all.filter((a) => a.limit.held)
  return {
    limit: {
      today,
      withoutTax: all.every((a) => a.x) && (lossAsZero || taxCents !== null) ? once(all) : null,
      inForce: Math.min(today, !free.length ? today : !held.length ? once(free) : (sum(held, (a) => a.limit.today * a.p.grossCents) + once(free, 1) * sold(free)) / sold(all)),
      held: held[0]?.limit.held ?? null,
      ...(lossAsZero && losing.length && parts.length > 1 ? { loses: losing.length } : {}),
    },
    losing,
  }
}
