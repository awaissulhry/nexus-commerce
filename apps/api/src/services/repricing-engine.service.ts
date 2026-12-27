/**
 * W4.7 — RepricingEngineService.
 *
 * Strategy engine for the W4.6 RepricingRule schema. Distinct from
 * the legacy `repricing.service.ts` (in-memory MATCH_LOW /
 * PERCENTAGE_BELOW shapes) — this one drives the DB-backed rule
 * model with W4.6's strategy enum.
 *
 * Pure resolver (`pickPrice`) is exported separately from the DB-
 * bound evaluator so the strategy logic is unit-testable without a
 * database.
 *
 * Strategies (dispatched on rule.strategy):
 *
 *   match_buy_box
 *     If marketContext.buyBoxPrice is known, target it.
 *     If not, hold the current price (reason: 'hold-no-buy-box-data').
 *
 *   beat_lowest_by_pct
 *     Undercut the lowest competitor price by `beatPct` percent.
 *     Hold if lowestCompPrice is unknown.
 *
 *   beat_lowest_by_amount
 *     Undercut by absolute beatAmount. Hold if lowestCompPrice is
 *     unknown.
 *
 *   fixed_to_buy_box_minus
 *     Buy-box price minus beatAmount. Hold if buyBoxPrice is
 *     unknown.
 *
 *   manual
 *     Engine never moves the price; the rule still acts as a
 *     guard rail (the floor/ceiling clamp doesn't kick in because
 *     the resolver never proposes a new price). Useful when the
 *     operator wants the rule row to exist (so min/max are
 *     visible / future-engine-toggle is one click) without engine
 *     pushes today.
 *
 * Floor/ceiling clamp:
 *   Every strategy that proposes a new price runs through the
 *   clamp-to-[minPrice, maxPrice] step. Clamps record `capped`
 *   ('floor' | 'ceiling') so the operator sees why the engine
 *   didn't go all the way to its strategy target.
 *
 * Schedule:
 *   `isWithinSchedule(rule, now)` returns true when the rule's
 *   activeFromHour/activeToHour/activeDays allow execution at
 *   `now` (UTC). null/empty schedule fields = always on.
 *   Out-of-schedule returns hold with reason='outside-schedule'.
 */

import type { PrismaClient } from '@prisma/client'
import { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { writeChannelPrices } from './pim/channel-price-write.service.js'

export type RepricingStrategyV2 =
  | 'match_buy_box'
  | 'beat_lowest_by_pct'
  | 'beat_lowest_by_amount'
  | 'fixed_to_buy_box_minus'
  | 'maximize_margin_win_box'
  | 'manual'

export interface RuleConfig {
  strategy: RepricingStrategyV2
  minPrice: number
  maxPrice: number
  beatPct?: number | null
  beatAmount?: number | null
  // Schedule (UTC). null/empty = always on.
  activeFromHour?: number | null
  activeToHour?: number | null
  activeDays?: number[]
}

export interface MarketContext {
  /** Current store price for this product on this channel. */
  currentPrice: number
  /** Current marketplace buy-box price (Amazon mostly). */
  buyBoxPrice?: number | null
  /** Lowest active competitor price. */
  lowestCompPrice?: number | null
  /** Number of active competitor offers. */
  competitorCount?: number | null
  /**
   * CE.3 — MAXIMIZE_MARGIN_WIN_BOX: the highest buy-box price at which
   * we historically won ≥70% of observations over the last 14 days.
   * Pre-computed by the evaluator from BuyBoxHistory before calling pickPrice.
   * null = insufficient history, strategy falls back to match_buy_box.
   */
  maxMarginWinPrice?: number | null
}

export interface PickResult {
  /** The price the engine proposes (after clamp). */
  price: number
  /** True when the proposed price differs from currentPrice. */
  changed: boolean
  /** Free-form reason. Stored on RepricingDecision.reason. */
  reason: string
  /** Floor/ceiling marker when the clamp held back a more
   *  aggressive target. */
  capped: 'floor' | 'ceiling' | null
}

/** Pure schedule check. Inclusive on both ends.
 *
 *  - Both null + activeDays empty/missing → always-on
 *  - activeDays present but doesn't include now's day → out
 *  - hour range present and now's hour out of range → out
 *  - hour range crosses midnight (from > to) handled correctly
 */
export function isWithinSchedule(
  rule: Pick<RuleConfig, 'activeFromHour' | 'activeToHour' | 'activeDays'>,
  now: Date,
): boolean {
  const day = now.getUTCDay() // 0-6
  const hour = now.getUTCHours() // 0-23

  if (rule.activeDays && rule.activeDays.length > 0) {
    if (!rule.activeDays.includes(day)) return false
  }

  const from = rule.activeFromHour
  const to = rule.activeToHour
  if (from == null && to == null) return true
  if (from == null || to == null) {
    // Half-specified — treat as always-on. Operator UI should
    // prevent partial entry; runtime is forgiving.
    return true
  }
  if (from <= to) {
    return hour >= from && hour <= to
  }
  // Crosses midnight: e.g. 22 → 6.
  return hour >= from || hour <= to
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/**
 * Pure pricing resolver. Tested without DB.
 *
 * Returns the proposed price + change flag + reason + capped flag.
 * Caller decides whether to push to the marketplace + persist a
 * decision row.
 */
export function pickPrice(
  rule: RuleConfig,
  market: MarketContext,
  now: Date = new Date(),
): PickResult {
  // Schedule gate.
  if (!isWithinSchedule(rule, now)) {
    return {
      price: market.currentPrice,
      changed: false,
      reason: 'outside-schedule',
      capped: null,
    }
  }

  // Strategy dispatch. Each branch returns a target price + reason
  // BEFORE the floor/ceiling clamp. If the strategy can't compute
  // a target (missing market data), it returns currentPrice with a
  // 'hold-*' reason.
  let target: number = market.currentPrice
  let reason: string = ''

  switch (rule.strategy) {
    case 'manual':
      return {
        price: market.currentPrice,
        changed: false,
        reason: 'manual-strategy',
        capped: null,
      }

    case 'match_buy_box':
      if (market.buyBoxPrice != null) {
        target = market.buyBoxPrice
        reason = `match-buy-box at ${market.buyBoxPrice}`
      } else {
        return {
          price: market.currentPrice,
          changed: false,
          reason: 'hold-no-buy-box-data',
          capped: null,
        }
      }
      break

    case 'beat_lowest_by_pct':
      if (market.lowestCompPrice != null && rule.beatPct != null) {
        target = round2(market.lowestCompPrice * (1 - rule.beatPct / 100))
        reason = `beat-lowest-by-${rule.beatPct}% (lowest ${market.lowestCompPrice})`
      } else {
        return {
          price: market.currentPrice,
          changed: false,
          reason: 'hold-no-competitor-data',
          capped: null,
        }
      }
      break

    case 'beat_lowest_by_amount':
      if (market.lowestCompPrice != null && rule.beatAmount != null) {
        target = round2(market.lowestCompPrice - rule.beatAmount)
        reason = `beat-lowest-by-${rule.beatAmount} (lowest ${market.lowestCompPrice})`
      } else {
        return {
          price: market.currentPrice,
          changed: false,
          reason: 'hold-no-competitor-data',
          capped: null,
        }
      }
      break

    case 'fixed_to_buy_box_minus':
      if (market.buyBoxPrice != null && rule.beatAmount != null) {
        target = round2(market.buyBoxPrice - rule.beatAmount)
        reason = `buy-box-minus-${rule.beatAmount} (buy box ${market.buyBoxPrice})`
      } else {
        return {
          price: market.currentPrice,
          changed: false,
          reason: 'hold-no-buy-box-data',
          capped: null,
        }
      }
      break

    case 'maximize_margin_win_box':
      // CE.3 — target the highest price at which we historically won ≥70%
      // of buy-box observations over the last 14 days. Pre-computed by the
      // evaluator from BuyBoxHistory and passed in as maxMarginWinPrice.
      if (market.maxMarginWinPrice != null) {
        target = market.maxMarginWinPrice
        reason = `max-margin-win-box at ${market.maxMarginWinPrice} (14d win-rate analysis)`
      } else if (market.buyBoxPrice != null) {
        // Insufficient history — fall back to matching the current buy box
        target = market.buyBoxPrice
        reason = `max-margin-win-box fallback: match-buy-box at ${market.buyBoxPrice} (no 14d history)`
      } else {
        return {
          price: market.currentPrice,
          changed: false,
          reason: 'hold-no-win-box-history',
          capped: null,
        }
      }
      break

    default:
      return {
        price: market.currentPrice,
        changed: false,
        reason: `hold-unknown-strategy:${rule.strategy}`,
        capped: null,
      }
  }

  // Clamp to floor / ceiling.
  let capped: 'floor' | 'ceiling' | null = null
  let clamped = target
  if (clamped < rule.minPrice) {
    clamped = rule.minPrice
    capped = 'floor'
  } else if (clamped > rule.maxPrice) {
    clamped = rule.maxPrice
    capped = 'ceiling'
  }

  const finalPrice = round2(clamped)
  const changed = finalPrice !== round2(market.currentPrice)
  return {
    price: finalPrice,
    changed,
    reason: capped ? `${reason} → capped at ${capped} ${clamped}` : reason,
    capped,
  }
}

/**
 * DB-bound evaluator. Reads the rule, runs pickPrice, writes a
 * RepricingDecision row, updates the rule's last* fields.
 *
 * W4.10b — when opts.applyToProduct=true AND the decision is `changed`, the new price is PINNED on the matching
 * ChannelListing through the ONE channel price door (`writeChannelPrices`, 2026-10-01): `price` + `priceOverride` +
 * `followMasterPrice = false`, the override audit row, the price timeline row (source REPRICER) and one PRICE_UPDATE
 * row on the 30 s hold. Before, this wrote `priceOverride` alone — never `price`, which is what the push reads — and
 * queued nothing (the cron queued a row of its own; the manual route queued none). The rule's own min/max clamp
 * (`pickPrice`) still decides the price; the door then holds it to the product's own floor and ceiling in the master
 * currency, and refuses a price of 0. A refusal is not applied: the decision says `applied: false` and why.
 *
 * Callers: the evaluator cron (`jobs/repricing-evaluator.job.ts`, every 5 min, applyToProduct only with
 * NEXUS_REPRICER_LIVE=1) and `POST /api/repricing-rules/:id/evaluate` (applyToProduct from the body).
 */
export class RepricingEngineService {
  constructor(private readonly client: PrismaClient = prisma) {}

  async evaluate(
    ruleId: string,
    market: MarketContext,
    opts: { applyToProduct?: boolean } = {},
  ): Promise<PickResult & { ruleId: string; decisionId: string; applied: boolean; notApplied?: string }> {
    const rule = await this.client.repricingRule.findUnique({
      where: { id: ruleId },
    })
    // A rule without a product is one of the next version: this engine prices one product.
    if (!rule?.productId) {
      throw new Error(
        `RepricingEngineService: rule ${ruleId} not found`,
      )
    }
    if (!rule.enabled) {
      return {
        ruleId,
        decisionId: '',
        price: market.currentPrice,
        changed: false,
        reason: 'rule-disabled',
        capped: null,
        applied: false,
      }
    }

    const result = pickPrice(
      {
        strategy: rule.strategy as RepricingStrategyV2,
        minPrice: Number(rule.minPrice as unknown as Prisma.Decimal),
        maxPrice: Number(rule.maxPrice as unknown as Prisma.Decimal),
        beatPct:
          rule.beatPct == null
            ? null
            : Number(rule.beatPct as unknown as Prisma.Decimal),
        beatAmount:
          rule.beatAmount == null
            ? null
            : Number(rule.beatAmount as unknown as Prisma.Decimal),
        activeFromHour: rule.activeFromHour,
        activeToHour: rule.activeToHour,
        activeDays: rule.activeDays,
      },
      market,
    )

    // W4.10b — pin the new price on the matching ChannelListing when the caller opts in, through the ONE channel
    // price door (a pin: price + priceOverride + followMasterPrice=false, audit, timeline, one PRICE_UPDATE row).
    let appliedToListing = false
    let notApplied: string | undefined
    if (opts.applyToProduct && result.changed) {
      try {
        const listing = await this.client.channelListing.findFirst({
          where: {
            productId: rule.productId,
            channel: rule.channel,
            ...(rule.marketplace ? { marketplace: rule.marketplace } : {}),
          },
          select: { id: true },
          orderBy: { updatedAt: 'desc' },
        })
        if (!listing) {
          notApplied = 'No listing matches this rule\'s channel and market.'
        } else {
          // A machine decision holds no operator-seen version: the door is told why (`repricer`).
          const written = await writeChannelPrices({
            targets: [{ listingId: listing.id, price: result.price, unguardedReason: 'repricer' }],
            actor: `repricer:${ruleId}`, source: 'REPRICER', reason: `Repricer rule ${ruleId} (${result.reason})`,
          })
          const outcome = written.results[0]
          appliedToListing = outcome?.outcome === 'applied' || outcome?.outcome === 'noop'
          if (!appliedToListing) notApplied = outcome?.reason ?? 'The price was not changed.'
        }
      } catch (err) {
        // Don't fail the evaluator — the decision row still records what the engine intended, and why it did not land.
        notApplied = err instanceof Error ? err.message : String(err)
      }
    }

    const decision = await this.client.repricingDecision.create({
      data: {
        ruleId,
        oldPrice: market.currentPrice,
        newPrice: result.price,
        // A requested apply that did not land says why on the decision the operator reads.
        reason: notApplied ? `${result.reason} — not applied: ${notApplied}` : result.reason,
        buyBoxPrice: market.buyBoxPrice ?? null,
        lowestCompPrice: market.lowestCompPrice ?? null,
        competitorCount: market.competitorCount ?? null,
        // applied=true means the override actually landed on the
        // ChannelListing. When applyToProduct was requested but the
        // listing lookup/update failed, applied stays false so the
        // operator sees the divergence.
        applied: appliedToListing,
        capped: result.capped,
      },
      select: { id: true },
    })

    await this.client.repricingRule.update({
      where: { id: ruleId },
      data: {
        lastEvaluatedAt: new Date(),
        lastDecisionPrice: result.price,
        lastDecisionReason: result.reason,
      },
    })

    return { ...result, ruleId, decisionId: decision.id, applied: appliedToListing, ...(notApplied ? { notApplied } : {}) }
  }
}

export const repricingEngineService = new RepricingEngineService()
