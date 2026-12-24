/**
 * Auto-pricing: the rules look at the prices every few minutes and write SUGGESTIONS (`pricing/auto/auto-run.ts`).
 *
 * 24 December 2026 — it never writes a price, also with NEXUS_REPRICER_LIVE=1: the Owner chose that automatic pricing only
 * suggests. Before, that flag let this job pin each rule's price on its listing by itself.
 *
 * On by default; NEXUS_ENABLE_REPRICING_EVALUATOR=0 stops it on the server, "Stop all" (the engine switch `repricer`)
 * stops it for one business. Safe to run twice at once: one suggestion waits for a listing at most.
 *
 * `repricingMarketFor` is the market one old rule is shown against (Claude's preview-automation and save-price-rule).
 */

import cron from '../lib/cron/clustered.js'
import { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { maxMarginWinPrice, type MarketContext } from '../services/repricing-engine.service.js'
import { lookForPrices, type LookAnswer } from '../services/pricing/auto/auto-run.js'
import { recordCronRun } from '../utils/cron-observability.js'

const RECENT_OBSERVATION_HOURS = 6

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

/**
 * R8 (MCP full control, part 06) — the market a repricing rule is priced against: its listing's price, the latest
 * buy-box observation (within RECENT_OBSERVATION_HOURS) and, for maximize_margin_win_box, the highest price that won
 * the box. Read-only. The cron prices with it, and Claude's preview-automation runs the rule's own pickPrice on it
 * (no decision row, never applied). Null when the rule has no listing.
 */
export async function repricingMarketFor(
  rule: { productId: string; channel: string; marketplace: string | null; strategy: string },
  { observationCutoff, winBoxLookback }: { observationCutoff: Date; winBoxLookback: Date },
): Promise<{ listingId: string; observed: boolean; market: MarketContext } | null> {
  const listing = await prisma.channelListing.findFirst({
    where: {
      productId: rule.productId,
      channel: rule.channel,
      ...(rule.marketplace ? { marketplace: rule.marketplace } : {}),
    },
    select: {
      id: true,
      price: true,
      marketplace: true,
      product: { select: { sku: true } },
    },
    orderBy: { updatedAt: 'desc' },
  })
  if (!listing) return null

  // Find latest BuyBoxHistory for the same key.
  const obs = await prisma.buyBoxHistory.findFirst({
    where: {
      productId: rule.productId,
      channel: rule.channel,
      ...(rule.marketplace
        ? { marketplace: rule.marketplace }
        : { marketplace: listing.marketplace }),
      observedAt: { gte: observationCutoff },
    },
    orderBy: { observedAt: 'desc' },
  })

  // No recent observation: still evaluate (manual + match_buy_box-
  // with-no-data strategies hold gracefully via the service's
  // own no-data branches); the caller counts it (`observed`).

  // CE.3 — MAXIMIZE_MARGIN_WIN_BOX: compute the highest price at
  // which we won ≥70% of buy-box observations in the last 14 days.
  let maxMarginWinPriceNow: number | null = null
  if (rule.strategy === 'maximize_margin_win_box') {
    const observations = await prisma.buyBoxHistory.findMany({
      where: {
        productId: rule.productId,
        channel: rule.channel,
        marketplace: rule.marketplace ?? listing.marketplace,
        observedAt: { gte: winBoxLookback },
        buyBoxPrice: { not: null },
      },
      select: { buyBoxPrice: true, isOurOffer: true },
      orderBy: { observedAt: 'desc' },
      take: 200,
    })

    maxMarginWinPriceNow = maxMarginWinPrice(observations.map((o) => ({ price: Number(o.buyBoxPrice), won: o.isOurOffer })))
  }

  return {
    listingId: listing.id,
    observed: obs != null,
    market: {
      currentPrice: Number(
        listing.price as unknown as Prisma.Decimal,
      ),
      buyBoxPrice:
        obs?.buyBoxPrice == null
          ? null
          : Number(obs.buyBoxPrice as unknown as Prisma.Decimal),
      lowestCompPrice:
        obs?.lowestCompetitorPrice == null
          ? null
          : Number(
              obs.lowestCompetitorPrice as unknown as Prisma.Decimal,
            ),
      competitorCount: null,
      maxMarginWinPrice: maxMarginWinPriceNow,
    },
  }
}

/** The windows the cron reads a market over, as of now. */
export function repricingWindows(now = Date.now()): { observationCutoff: Date; winBoxLookback: Date } {
  return {
    observationCutoff: new Date(now - RECENT_OBSERVATION_HOURS * 3600 * 1000),
    winBoxLookback: new Date(now - 14 * 24 * 3600 * 1000),
  }
}

export async function runRepricingEvaluatorOnce(): Promise<LookAnswer | null> {
  if (process.env.NEXUS_ENABLE_REPRICING_EVALUATOR === '0') return null
  return lookForPrices()
}

export function startRepricingEvaluatorCron(): void {
  if (scheduledTask) {
    logger.warn('repricing-evaluator cron already started — skipping')
    return
  }
  const schedule =
    process.env.NEXUS_REPRICING_EVALUATOR_SCHEDULE ?? '*/5 * * * *'
  if (!cron.validate(schedule)) {
    logger.error('repricing-evaluator cron: invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    if (process.env.NEXUS_ENABLE_REPRICING_EVALUATOR === '0') return
    await recordCronRun('repricing-evaluator', async () => {
      const r = await runRepricingEvaluatorOnce()
      return r ? `mode=${r.mode} rules=${r.rules} prices=${r.prices} new=${r.made} changed=${r.changed} same=${r.same} gone=${r.gone}` : 'skipped: NEXUS_ENABLE_REPRICING_EVALUATOR=0'
    }).catch((err) => {
      logger.error('repricing-evaluator cron: top-level failure', {
        error: err instanceof Error ? err.message : String(err),
      })
    })
  })
  logger.info('repricing-evaluator cron: scheduled', { schedule })
}

export function stopRepricingEvaluatorCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}
