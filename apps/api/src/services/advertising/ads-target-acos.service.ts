/**
 * Apex C.2 — profit-native per-SKU target ACOS.
 *
 * The bid optimizer (AX.8) hardcoded a flat 30% target ACOS. That's wrong: a
 * 30% ACOS is healthy on a 50%-margin SKU and loss-making on a 20%-margin one.
 * This derives each product's target ACOS from its REAL margin:
 *
 *   break-even ACOS = (revenue − COGS − referral − FBA − storage − returns −
 *                      other) / revenue
 *     = the share of revenue you can spend on ads before profit hits zero.
 *   target ACOS    = break-even × (1 − profitShare)
 *     = leave `profitShare` of the contribution margin as profit.
 *
 * Also surfaces TACOS (ad spend / total sales) and TACoP (ad spend / true
 * profit) — the organic-health + profit-efficiency metrics. All from
 * ProductProfitDaily, which we already roll up nightly. Pure helpers are
 * unit-tested; the DB aggregation degrades to a documented fallback (30%)
 * when a SKU has no profit data yet.
 */

import prisma from '../../db.js'
import { costIsKnown } from './profit-coverage.js'

export interface ProfitComponents {
  grossRevenueCents: number
  cogsCents: number
  referralFeesCents: number
  fbaFulfillmentFeesCents: number
  fbaStorageFeesCents: number
  returnsRefundsCents: number
  otherFeesCents: number
}

export type AcosMode = 'profit' | 'balanced' | 'growth'
export const FALLBACK_TARGET_ACOS = 0.3

/** What the sales leave before ads, in money: below zero for a loss. Pure. */
export function leftBeforeAds(c: ProfitComponents): number {
  return (
    c.grossRevenueCents -
    c.cogsCents -
    c.referralFeesCents -
    c.fbaFulfillmentFeesCents -
    c.fbaStorageFeesCents -
    c.returnsRefundsCents -
    c.otherFeesCents
  )
}

/**
 * Break-even ACOS as a fraction of revenue (0..1). null when there's no
 * revenue to reason about; 0 when the non-ad cost stack already exceeds
 * revenue (no room for ad spend → bid to the floor). Pure.
 */
export function breakevenAcos(c: ProfitComponents): number | null {
  if (c.grossRevenueCents <= 0) return null
  const contributionBeforeAds = leftBeforeAds(c)
  if (contributionBeforeAds <= 0) return 0
  return contributionBeforeAds / c.grossRevenueCents
}

/**
 * Whether a product's profit rows over a window may set a bid target (computeProductTargetAcos): rows exist, it sold
 * something, its cost price is loaded (ACR.0.5) and not only estimated (ACR.4). Pure — one rule, every reader.
 */
export function profitDataUsable(w: { dataPoints: number; grossRevenueCents: number; cogsCents: number; rowsWithEstimate: number }): boolean {
  if (w.dataPoints === 0 || w.grossRevenueCents <= 0) return false
  if (!costIsKnown({ grossRevenueCents: w.grossRevenueCents, cogsCents: w.cogsCents })) return false
  return !(w.rowsWithEstimate > 0 && w.rowsWithEstimate >= w.dataPoints)
}

/**
 * BID BRAIN BB-8 — break-even ACoS of many products at once (two grouped reads instead of two per product), by the same
 * rule as computeProductTargetAcos: null for a product whose profit rows may not set a target (profitDataUsable).
 * `marketplaces`: the values the market's rows may carry (its code and its campaigns' own spelling). `leftCents`: what is left in money,
 * below zero for a loss (the break-even stops at 0).
 */
export async function breakevenByProduct(productIds: readonly string[], marketplaces: readonly string[], windowDays = 30): Promise<Map<string, { breakevenAcos: number; grossRevenueCents: number; leftCents: number }>> {
  const ids = [...new Set(productIds)]
  const out = new Map<string, { breakevenAcos: number; grossRevenueCents: number; leftCents: number }>()
  if (!ids.length || !marketplaces.length) return out
  const since = new Date()
  since.setUTCDate(since.getUTCDate() - Math.max(1, Math.min(180, windowDays)))
  since.setUTCHours(0, 0, 0, 0)
  const where = { productId: { in: ids }, marketplace: { in: [...new Set(marketplaces)] }, date: { gte: since } }
  const [sums, estimated] = await Promise.all([
    prisma.productProfitDaily.groupBy({
      by: ['productId'],
      where,
      _sum: { grossRevenueCents: true, cogsCents: true, referralFeesCents: true, fbaFulfillmentFeesCents: true, fbaStorageFeesCents: true, returnsRefundsCents: true, otherFeesCents: true },
      _count: { _all: true },
    }),
    prisma.productProfitDaily.groupBy({ by: ['productId'], where: { ...where, coverage: { path: ['costEstimated'], equals: true } }, _count: { _all: true } })
      .catch((): Array<{ productId: string; _count: { _all: number } }> => []),
  ])
  const estimatedOf = new Map<string, number>(estimated.map((e): [string, number] => [e.productId, e._count._all]))
  for (const r of sums) {
    const c: ProfitComponents = {
      grossRevenueCents: r._sum.grossRevenueCents ?? 0, cogsCents: r._sum.cogsCents ?? 0, referralFeesCents: r._sum.referralFeesCents ?? 0,
      fbaFulfillmentFeesCents: r._sum.fbaFulfillmentFeesCents ?? 0, fbaStorageFeesCents: r._sum.fbaStorageFeesCents ?? 0,
      returnsRefundsCents: r._sum.returnsRefundsCents ?? 0, otherFeesCents: r._sum.otherFeesCents ?? 0,
    }
    if (!profitDataUsable({ dataPoints: r._count._all, grossRevenueCents: c.grossRevenueCents, cogsCents: c.cogsCents, rowsWithEstimate: estimatedOf.get(r.productId) ?? 0 })) continue
    const be = breakevenAcos(c)
    if (be != null) out.set(r.productId, { breakevenAcos: be, grossRevenueCents: c.grossRevenueCents, leftCents: leftBeforeAds(c) })
  }
  return out
}

/** Default profit share kept back, per lifecycle mode. */
export function profitShareFor(mode: AcosMode): number {
  return mode === 'profit' ? 0.35 : mode === 'balanced' ? 0.2 : 0.05 // growth spends almost the whole margin
}

/**
 * Target ACOS from break-even, keeping `profitShare` of the contribution as
 * profit. Clamped to [5%, 150%]. Pure.
 */
export function targetFromBreakeven(breakeven: number, opts: { mode?: AcosMode; profitShare?: number } = {}): number {
  const profitShare = opts.profitShare ?? profitShareFor(opts.mode ?? 'profit')
  const t = breakeven * (1 - Math.max(0, Math.min(1, profitShare)))
  return Math.max(0.05, Math.min(1.5, t))
}

export interface TargetAcosResult {
  productId: string
  marketplace: string | null
  windowDays: number
  dataPoints: number
  basis: 'profit-data' | 'estimated-cost' | 'fallback'
  // Fractions (0..1+). targetAcos is always set (fallback when no data).
  breakevenAcos: number | null
  targetAcos: number
  marginPct: number | null
  tacos: number | null // ad spend / gross revenue
  tacop: number | null // ad spend / true profit (null if profit ≤ 0)
  grossRevenueCents: number
  adSpendCents: number
  /** ACR.0.5 — null when no cost price is loaded, so callers can't read "unknown" as "€0". */
  trueProfitCents: number | null
}

/**
 * Per-product target ACOS from trailing ProductProfitDaily. Filters by
 * marketplace when given (a SKU's economics differ per market). Falls back to
 * FALLBACK_TARGET_ACOS when the SKU has no profit rows in the window.
 */
export async function computeProductTargetAcos(opts: {
  productId: string
  marketplace?: string | null
  windowDays?: number
  mode?: AcosMode
  profitShare?: number
}): Promise<TargetAcosResult> {
  const windowDays = Math.max(1, Math.min(180, opts.windowDays ?? 30))
  const since = new Date()
  since.setUTCDate(since.getUTCDate() - windowDays)
  since.setUTCHours(0, 0, 0, 0)
  const rows = await prisma.productProfitDaily.aggregate({
    where: {
      productId: opts.productId,
      ...(opts.marketplace ? { marketplace: opts.marketplace } : {}),
      date: { gte: since },
    },
    _sum: {
      grossRevenueCents: true, cogsCents: true, referralFeesCents: true,
      fbaFulfillmentFeesCents: true, fbaStorageFeesCents: true,
      returnsRefundsCents: true, otherFeesCents: true,
      advertisingSpendCents: true, trueProfitCents: true,
    },
    _count: true,
  })
  const s = rows._sum
  const gross = s.grossRevenueCents ?? 0
  const adSpend = s.advertisingSpendCents ?? 0
  const trueProfit = s.trueProfitCents // null when every row in the window lacks a cost price
  const dataPoints = rows._count ?? 0
  /**
   * ACR.0.5 — revenue without a cost price cannot produce a break-even ACOS.
   *
   * `breakevenAcos` subtracts cogsCents, and cogsCents is 0 for every product with no cost
   * loaded — which, measured on prod 2026-08-05, is ALL of them: costPrice null on 362/362,
   * weightedAvgCostCents 240 null / 122 zero / 0 real. With a zero cost the contribution
   * margin collapses to revenue-minus-fees, so break-even comes back near 0.85 and the
   * derived target ACOS is the most permissive number the formula can produce.
   *
   * That is not a rounding problem, it is the wrong direction: an unbounded-looking budget
   * for a product whose real margin is unknown. And it mattered because callers act ONLY on
   * `basis: 'profit-data'` — so the rows with no cost were exactly the rows being trusted.
   *
   * A missing cost belongs in the same branch as missing data: fall back and say so.
   */
  const costMissing = !costIsKnown({ grossRevenueCents: gross, cogsCents: s.cogsCents ?? 0 })

  /**
   * ACR.4 — an ESTIMATED cost must not set a bid target.
   *
   * The operator's interim €50 makes the profit surfaces useful, but it is a guess, and this
   * function is the one place a cost turns into money: callers act only on `basis: 'profit-data'`.
   * Measured before shipping it — against a catalogue running €21.98–€399.95 and an account
   * currently at 38% actual ACOS, the estimate implies targets of 11–29%, so trusting it here
   * would cut bids across the board. That is the opposite of the coverage it exists to support.
   *
   * So estimated rows take the documented fallback and say `estimated-cost` rather than
   * `fallback`, which lets a caller opt in later without this function having to guess for them.
   * The moment a real cost lands the row stops being estimated and the target becomes live.
   */
  const rowsWithEstimate = await prisma.productProfitDaily.count({
    where: {
      productId: opts.productId,
      ...(opts.marketplace ? { marketplace: opts.marketplace } : {}),
      date: { gte: since },
      coverage: { path: ['costEstimated'], equals: true },
    },
  }).catch(() => 0)
  const costIsEstimate = rowsWithEstimate > 0 && rowsWithEstimate >= dataPoints

  if (!profitDataUsable({ dataPoints, grossRevenueCents: gross, cogsCents: s.cogsCents ?? 0, rowsWithEstimate })) {
    return {
      productId: opts.productId, marketplace: opts.marketplace ?? null, windowDays, dataPoints,
      basis: costIsEstimate && !costMissing ? 'estimated-cost' : 'fallback',
      breakevenAcos: null, targetAcos: FALLBACK_TARGET_ACOS,
      marginPct: null, tacos: null, tacop: null,
      grossRevenueCents: gross, adSpendCents: adSpend, trueProfitCents: trueProfit,
    }
  }
  const components: ProfitComponents = {
    grossRevenueCents: gross,
    cogsCents: s.cogsCents ?? 0,
    referralFeesCents: s.referralFeesCents ?? 0,
    fbaFulfillmentFeesCents: s.fbaFulfillmentFeesCents ?? 0,
    fbaStorageFeesCents: s.fbaStorageFeesCents ?? 0,
    returnsRefundsCents: s.returnsRefundsCents ?? 0,
    otherFeesCents: s.otherFeesCents ?? 0,
  }
  const be = breakevenAcos(components)
  return {
    productId: opts.productId, marketplace: opts.marketplace ?? null, windowDays, dataPoints,
    basis: 'profit-data',
    breakevenAcos: be,
    targetAcos: be == null ? FALLBACK_TARGET_ACOS : targetFromBreakeven(be, { mode: opts.mode, profitShare: opts.profitShare }),
    marginPct: trueProfit != null && gross > 0 ? trueProfit / gross : null,
    tacos: gross > 0 ? adSpend / gross : null,
    tacop: trueProfit != null && trueProfit > 0 ? adSpend / trueProfit : null,
    grossRevenueCents: gross, adSpendCents: adSpend, trueProfitCents: trueProfit,
  }
}

/**
 * Revenue-weighted target ACOS for an ad group — the blend of its advertised
 * products' targets. Used to feed a per-ad-group target into the bid optimizer.
 * Returns null when no advertised product has profit data (caller keeps flat).
 */
export async function computeAdGroupTargetAcos(
  adGroupId: string,
  opts: { marketplace?: string | null; windowDays?: number; mode?: AcosMode } = {},
): Promise<{ targetAcos: number | null; products: number }> {
  const ads = await prisma.adProductAd.findMany({
    where: { adGroupId, productId: { not: null } },
    select: { productId: true },
  })
  const productIds = [...new Set(ads.map((a) => a.productId).filter((id): id is string => !!id))]
  if (productIds.length === 0) return { targetAcos: null, products: 0 }
  let wSum = 0
  let weightedAcos = 0
  let withData = 0
  for (const pid of productIds) {
    const r = await computeProductTargetAcos({ productId: pid, marketplace: opts.marketplace, windowDays: opts.windowDays, mode: opts.mode })
    if (r.basis !== 'profit-data') continue
    const w = Math.max(1, r.grossRevenueCents) // revenue weight (floor 1 so zero-rev profit rows still count a little)
    weightedAcos += r.targetAcos * w
    wSum += w
    withData += 1
  }
  if (withData === 0 || wSum === 0) return { targetAcos: null, products: productIds.length }
  return { targetAcos: weightedAcos / wSum, products: productIds.length }
}

/** Fleet view — per advertised product, for the intel endpoint + dashboards. */
export async function computeFleetTargetAcos(opts: { marketplace?: string | null; windowDays?: number; mode?: AcosMode } = {}): Promise<TargetAcosResult[]> {
  const windowDays = Math.max(1, Math.min(180, opts.windowDays ?? 30))
  const since = new Date()
  since.setUTCDate(since.getUTCDate() - windowDays)
  since.setUTCHours(0, 0, 0, 0)
  const groups = await prisma.productProfitDaily.groupBy({
    by: ['productId'],
    where: { ...(opts.marketplace ? { marketplace: opts.marketplace } : {}), date: { gte: since }, grossRevenueCents: { gt: 0 } },
    _sum: { grossRevenueCents: true },
    orderBy: { _sum: { grossRevenueCents: 'desc' } },
    take: 1000,
  })
  const out: TargetAcosResult[] = []
  for (const g of groups) {
    out.push(await computeProductTargetAcos({ productId: g.productId, marketplace: opts.marketplace, windowDays, mode: opts.mode }))
  }
  return out
}
