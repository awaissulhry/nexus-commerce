import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * E2 (eBay Ads) — margin math (pure, unit-tested) + the EbayListingEconomics
 * materializer. THE guardrail source: break-even ad rate per listing.
 *
 * Definitions (E8.0-5 — closes the ⚠️VERIFY marker on adFeeBase in
 * E0-ARCHITECTURE §4, using the fee base confirmed by the EA-series research):
 *
 *   A (adFeeBase)        = item price + buyer-paid shipping + tax.
 *                          eBay widened the base from item-price-only on
 *                          2022-06-01. Our listed price is VAT-inclusive, so T
 *                          is already inside P for IT; S is the term that was
 *                          missing. Charging the ad rate on P alone
 *                          UNDERSTATES the fee and therefore OVERSTATES the
 *                          affordable rate — worst on heavy, low-ASP items.
 *   contributionMargin   = price + shipping charged − COGS − eBay fees
 *                          − shipping cost.
 *   breakEvenAdRatePct   = contributionMargin ÷ (A × (1 + VAT_on_fees)) × 100.
 *   breakEvenCpcCents    = contributionMargin × trailing CVR (≥ MIN_CLICKS).
 *
 * The sales tax inside P is not ours. `computeEconomics` counts it as if it were, as it always did; the rebuild writes the
 * number without it beside that one (left-for-ads.ts) and puts into `breakEvenAdRatePct` the one in force.
 *
 * VAT_on_fees: eBay adds VAT to seller fees unless the seller is VAT-registered
 * and reverse-charged. We cannot infer which applies, so it is env-tunable and
 * DEFAULTS TO 0 — i.e. today's behaviour is preserved exactly. Set
 * NEXUS_EBAY_VAT_ON_FEES_PCT=0.22 if eBay does add Italian VAT to our ad fees;
 * every break-even then tightens, which is the conservative direction.
 *
 * Buyer-paid shipping is likewise 0 until per-listing shipping lands in
 * EbayListingIndex (no shipping column exists yet), so A == price today. The
 * arithmetic is correct and inert rather than correct and wrong.
 *
 * Fees: no per-listing fee actuals exist in the DB yet, so v1 uses a
 * CATEGORY_ESTIMATE (env-tunable FVF% + fixed) and LABELS it as such
 * (feesSource + dataStatus='ESTIMATED') — estimates are never presented as
 * actuals. Missing COGS ⇒ dataStatus='MISSING_COGS' ⇒ "manual only": the
 * automation layer must skip these listings entirely.
 *
 * Money: every amount of a row stands in the money of the listing (`currency`). The cost of a product and the fixed part of the fee
 * are kept in euro and changed with the rate of today (cost-money.ts). A listing in a money without any rate ⇒ dataStatus='MISSING_RATE':
 * every guard keeps the limit it always had (the cost taken off as it is), no rule raises its rate, and a page says "not known".
 */

import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { businessPlace, dayOf } from '../numbers/period.js'
import { inSaleMoney, openCostMoney, type CostMoney } from './cost-money.js'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import { limitForAds, moneyLeft, taxInside, type LimitForAds } from './left-for-ads.js'
import { openTax, TAX_ON_EBAY_FEES, type TaxView } from './market-tax.js'
import { moveTaxRates } from './tax-rate-moves.js'

export interface EconomicsInput {
  priceCents: number | null
  cogsCents: number | null
  ebayFeesCents: number | null
  shippingCostCents: number
  /** Buyer-paid shipping (S). Part of the ad-fee base AND of revenue. */
  shippingChargedCents?: number
}

export interface EconomicsResult {
  contributionMarginCents: number | null
  contributionMarginPct: number | null // vs the ad-fee base
  breakEvenAdRatePct: number | null
  /** A = price + buyer-paid shipping (+ tax, already inside our VAT-inclusive price). */
  adFeeBaseCents: number | null
  dataStatus: 'ESTIMATED' | 'OK' | 'MISSING_COGS' | 'MISSING_PRICE' | 'MISSING_RATE'
}

/**
 * VAT eBay adds on top of seller fees. 0 = reverse-charged / no VAT on fees.
 * See the header — deliberately defaults to 0 so this correction does not
 * silently move live guardrails.
 */
const VAT_ON_FEES = TAX_ON_EBAY_FEES

/** A = item price + buyer-paid shipping + tax (tax already inside our price). */
export function adFeeBaseCents(priceCents: number, shippingChargedCents = 0): number {
  return priceCents + shippingChargedCents
}

/** Pure economics — the single formula every surface and guardrail uses. */
export function computeEconomics(i: EconomicsInput, feesAreEstimate = true): EconomicsResult {
  if (i.priceCents == null || i.priceCents <= 0) {
    return { contributionMarginCents: null, contributionMarginPct: null, breakEvenAdRatePct: null, adFeeBaseCents: null, dataStatus: 'MISSING_PRICE' }
  }
  if (i.cogsCents == null) {
    return { contributionMarginCents: null, contributionMarginPct: null, breakEvenAdRatePct: null, adFeeBaseCents: null, dataStatus: 'MISSING_COGS' }
  }
  const shipCharged = i.shippingChargedCents ?? 0
  const base = adFeeBaseCents(i.priceCents, shipCharged)
  // Buyer-paid shipping is revenue as well as fee base — count it on both
  // sides, or a listing with paid shipping looks artificially unprofitable.
  const margin = i.priceCents + shipCharged - i.cogsCents - (i.ebayFeesCents ?? 0) - i.shippingCostCents
  // The ad fee is charged on A and then itself carries VAT, so the rate the
  // margin can absorb is m ÷ (A × (1 + VAT_on_fees)).
  const pct = (margin / (base * (1 + VAT_ON_FEES))) * 100
  return {
    contributionMarginCents: margin,
    contributionMarginPct: round2(pct),
    // Never negative: a loss-making listing has a 0% break-even (any ad fee deepens the loss).
    breakEvenAdRatePct: round2(Math.max(0, pct)),
    adFeeBaseCents: base,
    dataStatus: feesAreEstimate ? 'ESTIMATED' : 'OK',
  }
}

export function computeBreakEvenCpcCents(contributionMarginCents: number, clicks: number, soldQty: number, minClicks = 50): number | null {
  if (clicks < minClicks || clicks <= 0) return null
  const cvr = soldQty / clicks
  return Math.max(0, Math.round(contributionMarginCents * cvr))
}

const round2 = (n: number) => Math.round(n * 100) / 100
const pctOf = (fraction: number) => round2(fraction * 100)

type Stored = { toString(): string } | null
/** What a stored row says of its limit; the last four are what the nightly run counted it from. */
export interface StoredLimit { breakEvenAdRatePct: Stored; breakEvenTodayPct?: Stored; breakEvenWithoutTaxPct?: Stored; marketplace?: string; priceCents?: number | null; cogsCents?: number | null; ebayFeesCents?: number | null; shippingCostCents?: number | null; dataStatus?: string | null }
/** The columns of a page that shows both numbers. */
export const LIMIT_COLUMNS = { marketplace: true, breakEvenAdRatePct: true, breakEvenTodayPct: true, breakEvenWithoutTaxPct: true, priceCents: true, cogsCents: true, ebayFeesCents: true, shippingCostCents: true, dataStatus: true } as const
/**
 * The limit in force, in percent, and both numbers beside it; `tax` is not there while the tax of the market is not known.
 *
 * `view`: the tax rates, for a page. A row that no run has written since the two columns came holds only the limit of today: the page
 * counts the other one from the row itself, by the same formula, so nothing says "the tax is not known" that is known. null: an engine,
 * which takes the limit in force and the one of today, and both stand in the row.
 *
 * A cost without an exchange rate (`MISSING_RATE`): the row keeps the limit of before for the engines, and a page does not show it.
 */
export function storedLimit(row: StoredLimit | null | undefined, view: TaxView | null): { pct: number | null; todayPct: number | null; tax: AdsTaxPair | undefined } {
  if (view && row?.dataStatus === 'MISSING_RATE') return { pct: null, todayPct: null, tax: undefined }
  const n = (v: Stored | undefined) => (v == null ? null : Number(v.toString())), pct = n(row?.breakEvenAdRatePct), withTax = n(row?.breakEvenTodayPct) ?? pct, unwritten = row != null && row.breakEvenTodayPct == null
  const counted = unwritten && view && row.marketplace && row.priceCents && row.cogsCents != null ? listingLimit({ marketplace: row.marketplace, grossCents: row.priceCents, costsCents: row.cogsCents + (row.ebayFeesCents ?? 0) + (row.shippingCostCents ?? 0) }, view)?.withoutTax ?? null : null
  // Never over the number that stands in the row, whatever its rounding.
  const withoutTax = n(row?.breakEvenWithoutTaxPct) ?? (counted === null || withTax === null ? null : Math.min(withTax, pctOf(counted)))
  return { pct, todayPct: withTax, tax: withTax == null || withoutTax == null ? undefined : { withTax, withoutTax, held: !unwritten && pct === withoutTax ? null : view?.on && row?.marketplace && !view.onIn(row.marketplace) ? 'waits' : 'off' } }
}

/** The two fields of an answer: `breakEvenAdRatePct`, the limit in force, and `breakEvenTax` beside it. */
export function limitFields(row: StoredLimit | null | undefined, view: TaxView): { breakEvenAdRatePct: number | null; breakEvenTax?: AdsTaxPair } {
  const { pct, tax } = storedLimit(row, view)
  return { breakEvenAdRatePct: pct, ...(tax ? { breakEvenTax: tax } : {}) }
}

/** The limit under the tax rate that counted before the last change, in percent; null: it never changed, or the switch is off there. For the steps of a rule. */
export function limitBefore(row: StoredLimit | null | undefined, tax: TaxView): number | null {
  const was = tax.before(row?.marketplace)
  if (was === null || !row?.marketplace || !row.priceCents || !row.cogsCents) return null
  const l = listingLimit({ marketplace: row.marketplace, grossCents: row.priceCents, costsCents: row.cogsCents + (row.ebayFeesCents ?? 0) + (row.shippingCostCents ?? 0) }, { ...tax, rate: () => was })
  return l && pctOf(l.inForce)
}

// ── Fee estimator (labeled CATEGORY_ESTIMATE) ────────────────────────────────
const FVF_PCT = Number(process.env.NEXUS_EBAY_FVF_PCT ?? 0.115) // motor-gear IT typical
const FEE_FIXED_CENTS = Number(process.env.NEXUS_EBAY_FEE_FIXED_CENTS ?? 35)

/**
 * Final-value fee estimate. eBay charges FVF on the SAME total sale amount the
 * ad rate uses (item + shipping + tax), so pass the ad-fee base A, not the
 * bare item price. Identical while buyer-paid shipping is 0. (E8.0-5)
 * `rate`: how much of the listing's money one euro is; the fixed part is kept in euro.
 */
export function estimateEbayFeesCents(adFeeBaseCentsValue: number, rate = 1): number {
  return Math.round(adFeeBaseCentsValue * FVF_PCT) + Math.round(FEE_FIXED_CENTS * rate)
}

/** The limit of one listing, both numbers and the one in force. `grossCents`: the whole amount eBay takes its rate from. Pure. */
export function listingLimit(l: { marketplace: string; grossCents: number; costsCents: number }, tax: TaxView): LimitForAds | null {
  return limitForAds({ shop: 'EBAY', grossCents: l.grossCents, costsCents: l.costsCents, taxCents: taxInside(l.grossCents, tax.rate(l.marketplace)), taxOnFees: VAT_ON_FEES, on: tax.onIn(l.marketplace), shopOn: tax.on })
}

/** What the product costs, from its cost price, else the average of its stock; null when neither says more than 0. Pure. */
export function knownCostCents(p: { costPrice: { toString(): string } | null; weightedAvgCostCents: number | null } | null): number | null {
  const own = p?.costPrice == null ? 0 : Math.round(Number(p.costPrice.toString()) * 100)
  return own > 0 ? own : (p?.weightedAvgCostCents ?? 0) > 0 ? p!.weightedAvgCostCents! : null
}

/** The money of today: what the rebuild and the rules put the costs into. */
export interface MoneyToday { money: CostMoney; day: string }
export async function moneyToday(): Promise<MoneyToday> {
  const [money, place] = await Promise.all([openCostMoney(), businessPlace()])
  return { money, day: dayOf(new Date(), place.timeZone) }
}
export const RULE_COLUMNS = { ...LIMIT_COLUMNS, currency: true } as const
/** What a rule that works alone goes by. `held`: it may lower a rate and never raise it. */
export interface RuleLimit { be: number | null; withTax: number | null; before: number | null; held: boolean }
/**
 * The limit of a listing for a rule, which can set a rate with nobody looking.
 *
 *   held     nobody knows what a sale leaves: the product costs 0, or its cost cannot be put into the money of the listing. The limit of
 *            before counts (as if the product cost nothing; as if its cost were in the money of the listing), so a rule that lowers a rate or
 *            takes an ad out goes on; the highest rate is the one of now. The same for a listing in other money until the first rebuild has
 *            counted its cost in that money.
 *   before   for the steps up (`stepForTax`): the limit under the tax rate of before, or with the cost taken off as if it were the money of
 *            the listing, as Nexus counted until its costs were put into other money. The lower one.
 *
 * A listing whose cost was never typed has no limit at all (`be` null), and a rule leaves its rate alone, as ever.
 */
export function limitForRules(row: StoredLimit & { currency?: string | null }, tax: TaxView, { money, day }: MoneyToday): RuleLimit {
  const l = storedLimit(row, null), currency = money.moneyOf('EBAY', row.marketplace ?? '', row.currency), other = currency !== null && currency !== money.master
  if (row.cogsCents === 0 || row.dataStatus === 'MISSING_RATE') {
    const price = row.priceCents ?? null, top = l.pct ?? computeEconomics({ priceCents: price, cogsCents: 0, ebayFeesCents: row.ebayFeesCents ?? (price === null ? null : Math.round(price * FVF_PCT)), shippingCostCents: 0 }).breakEvenAdRatePct
    return { be: top, withTax: l.todayPct ?? top, before: null, held: true }
  }
  const rate = other ? money.rate(currency, day) : null, cost = row.cogsCents
  const asOne = other && rate && cost && row.priceCents ? computeEconomics({ priceCents: row.priceCents, cogsCents: Math.round(cost / rate), ebayFeesCents: estimateEbayFeesCents(row.priceCents), shippingCostCents: 0 }).breakEvenAdRatePct : null
  const were = [limitBefore(row, tax), asOne].filter((x): x is number => x !== null)
  return { be: l.pct, withTax: l.todayPct, before: were.length ? Math.min(...were) : null, held: other && row.breakEvenTodayPct == null }
}

// ── Materializer ─────────────────────────────────────────────────────────────
export interface EconomicsRebuildReport { listings: number; ok: number; estimated: number; missingCogs: number; missingPrice: number; /** A cost, and no rate for the money of the listing. */ missingRate: number }

/**
 * Writes the limits of all listings again. Two can write at once: the nightly run, and the press of the switch. One that read the switch
 * before the press would leave its old limits behind it. So each reads the switch again when it is done, and writes once more when the
 * switch, its markets or a tax rate changed meanwhile: the last one that writes has counted with what holds now. A tax rate that a
 * person changed is taken over first, with its line in the log.
 */
export async function rebuildEbayListingEconomics(): Promise<EconomicsRebuildReport> {
  await moveTaxRates('EBAY')
  for (let tax = await openTax('EBAY'), n = 1; ; n++) {
    const report = await writeLimits(tax), now = await openTax('EBAY')
    if (now.key === tax.key) return report
    if (n === MOST_ROUNDS) throw new Error(`The switch of the tax changed ${n} times while the limits were written`)
    tax = now
  }
}
const MOST_ROUNDS = 5

/** A tax rate moved, and the limits of a live listing are still those of before it: that run was cut off. While the switch is off, none counts with it. */
export async function limitsBehindTax(): Promise<boolean> {
  const [r] = await prisma.$queryRaw<Array<{ behind: boolean }>>`
    SELECT EXISTS (SELECT 1 FROM "MarketingAutomationState" WHERE channel = 'EBAY' AND "taxOutAt" IS NOT NULL) AND EXISTS (
      SELECT 1 FROM "EbayListingEconomics" e JOIN "EbayListingIndex" l ON l."workspaceId" = e."workspaceId" AND l.marketplace = e.marketplace AND l."itemId" = e."itemId"
      WHERE l."endedAt" IS NULL AND e."computedAt" <= (SELECT max("createdAt") FROM "AdvertisingActionLog" WHERE "entityType" = 'TAX_SWITCH' AND "entityId" = 'EBAY' AND "actionType" = 'tax_rate_moved')
    ) AS behind`
  return r?.behind === true
}

/** A listing without a row, and another run that makes it in the same moment: the second one is refused. By then the row is there, so it writes into it. */
async function againWhenMade<T>(write: () => Promise<T>): Promise<T> {
  try { return await write() } catch (e) {
    if ((e as { code?: string }).code !== 'P2002') throw e
    return write()
  }
}

async function writeLimits(tax: TaxView): Promise<EconomicsRebuildReport> {
  const report: EconomicsRebuildReport = { listings: 0, ok: 0, estimated: 0, missingCogs: 0, missingPrice: 0, missingRate: 0 }
  const { money, day: today } = await moneyToday()
  const live = await prisma.ebayListingIndex.findMany({
    where: { endedAt: null },
    select: { marketplace: true, itemId: true, price: true, currency: true, productIds: true },
  })

  // Trailing 30d listing-grain facts for CVR (break-even CPC).
  const since = new Date(); since.setUTCDate(since.getUTCDate() - 30)
  type FactAgg = { entityId: string; _sum: { clicks: number | null; soldQty: number | null } }
  let facts: FactAgg[] = []
  try {
    facts = (await prisma.ebayAdsDailyPerformance.groupBy({
      by: ['entityId'],
      where: { entityType: 'LISTING', date: { gte: since } },
      _sum: { clicks: true, soldQty: true },
    })) as unknown as FactAgg[]
  } catch { facts = [] }
  const cvrByItem = new Map<string, { clicks: number; sold: number }>()
  for (const f of facts) cvrByItem.set(f.entityId, { clicks: f._sum.clicks ?? 0, sold: f._sum.soldQty ?? 0 })

  for (const l of live) {
    report.listings++
    const priceCents = l.price != null ? Math.round(Number(l.price.toString()) * 100) : null
    const currency = money.moneyOf('EBAY', l.marketplace, l.currency), rate = money.rate(currency, today)
    let costCents: number | null = null, free = false
    const productId = l.productIds[0] ?? null
    if (productId) {
      // Cost sources in precedence order: explicit costPrice, then the WAC
      // cost master (Product.weightedAvgCostCents, fed by StockCostLayer).
      // Whichever gets populated first lights up break-evens — no code change.
      const p = await prisma.product.findUnique({ where: { id: productId }, select: { costPrice: true, weightedAvgCostCents: true } })
      // A cost of 0 is a missing cost, not a free product (as profit-coverage.ts judges it on Amazon): counted as a cost, it
      // left about 88 % of the price for ads.
      costCents = knownCostCents(p); free = costCents === null && p?.costPrice != null
    }
    const cogsCents = inSaleMoney(costCents, rate)
    // A cost that somebody typed as 0 stays in the row as 0: a rule may not raise the rate of such a listing (`limitForRules`).
    const storedCost = free ? 0 : cogsCents
    // Buyer-paid shipping is not yet captured per listing (no shipping column
    // on EbayListingIndex), so S = 0 and A == price for now. When it lands,
    // feed it here and both the fee estimate and the break-even tighten.
    const shippingChargedCents = 0
    const base = priceCents != null ? adFeeBaseCents(priceCents, shippingChargedCents) : null
    const fees = base != null ? estimateEbayFeesCents(base, rate ?? 1) : null
    const counted = computeEconomics({ priceCents, cogsCents, ebayFeesCents: fees, shippingCostCents: 0, shippingChargedCents }, true)
    const eco: EconomicsResult = counted.dataStatus === 'ESTIMATED' && rate === null ? { ...counted, dataStatus: 'MISSING_RATE' } : counted
    const known = base != null && cogsCents != null && eco.contributionMarginCents != null
    const taxCents = known ? taxInside(base, tax.rate(l.marketplace)) : null
    const limit = known ? listingLimit({ marketplace: l.marketplace, grossCents: base, costsCents: cogsCents! + (fees ?? 0) }, tax) : null
    const inForce = limit && !limit.held ? limit.inForce : null
    const marginCents = known ? Math.round(moneyLeft(eco.contributionMarginCents!, taxCents, tax.onIn(l.marketplace)).inForce) : null
    const numbers = {
      contributionMarginCents: marginCents,
      contributionMarginPct: inForce != null ? ((marginCents! / (base! * (1 + VAT_ON_FEES))) * 100).toFixed(2) : eco.contributionMarginPct?.toFixed(2) ?? null,
      breakEvenAdRatePct: inForce != null ? pctOf(inForce).toFixed(2) : eco.breakEvenAdRatePct?.toFixed(2) ?? null,
      breakEvenTodayPct: eco.breakEvenAdRatePct?.toFixed(2) ?? null,
      breakEvenWithoutTaxPct: limit?.withoutTax != null ? pctOf(limit.withoutTax).toFixed(2) : null,
    }

    let breakEvenCpcCents: number | null = null
    if (marginCents != null) {
      const f = cvrByItem.get(l.itemId)
      if (f) breakEvenCpcCents = computeBreakEvenCpcCents(marginCents, f.clicks, f.sold)
    }

    await againWhenMade(() => prisma.ebayListingEconomics.upsert({
      where: { marketplace_itemId: workspaceKey({ marketplace: l.marketplace, itemId: l.itemId }) },
      create: {
        marketplace: l.marketplace,
        itemId: l.itemId,
        productId,
        priceCents,
        currency: currency ?? 'EUR',
        cogsCents: storedCost,
        ebayFeesCents: fees,
        feesSource: fees != null ? 'CATEGORY_ESTIMATE' : null,
        shippingCostCents: 0,
        ...numbers,
        breakEvenCpcCents,
        dataStatus: eco.dataStatus,
        computedAt: new Date(),
      },
      update: {
        productId,
        priceCents,
        currency: currency ?? 'EUR',
        cogsCents: storedCost,
        ebayFeesCents: fees,
        feesSource: fees != null ? 'CATEGORY_ESTIMATE' : null,
        ...numbers,
        breakEvenCpcCents,
        dataStatus: eco.dataStatus,
        computedAt: new Date(),
      },
    }))
    if (eco.dataStatus === 'ESTIMATED') report.estimated++
    else if (eco.dataStatus === 'OK') report.ok++
    else if (eco.dataStatus === 'MISSING_COGS') report.missingCogs++
    else if (eco.dataStatus === 'MISSING_RATE') report.missingRate++
    else report.missingPrice++
  }

  logger.info('[E2][ebay-ads] economics rebuild', report as unknown as Record<string, unknown>)
  return report
}
