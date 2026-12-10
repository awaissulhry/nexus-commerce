/**
 * W4.6 — Automation rule evaluator cron.
 *
 * Walks enabled rules grouped by trigger, builds the appropriate
 * trigger payload, and fans the evaluator across each context.
 *
 * Schedule: every 15 minutes by default (override via
 * NEXUS_AUTOMATION_RULE_SCHEDULE). Default-OFF in dev — opt in via
 * NEXUS_ENABLE_AUTOMATION_RULE_CRON=1. Even when on, every rule
 * defaults to dryRun=true so a fresh seed produces only audit rows.
 *
 * Triggers handled in this commit:
 *
 *   recommendation_generated
 *     Context per ACTIVE recommendation generated since the previous
 *     run. Carries recommendation + product + (optional) supplier.
 *     Used by templates 1, 5 (auto-approve, overstock-protection).
 *
 *   stockout_imminent
 *     Context per ACTIVE recommendation with urgency='CRITICAL' +
 *     daysOfStockLeft < 3. Used by template 3.
 *
 *   cron_tick
 *     Context per active product (one per cron firing). Used by
 *     templates 7, 8 (auto-markdown, auto-disposal). Carries product
 *     + the latest ACTIVE recommendation if any.
 *
 * Other triggers — recommendation_approved, demand_spike_detected,
 * imbalance_detected — need event hooks (W4.7) or detector services
 * (W4.9 / W4.10). Today this cron is a no-op for those.
 *
 * The facts the templates check (supplier on-time rate, months with the
 * supplier, backup supplier, velocity trend, days of history, last movement,
 * 90-day forecast) come from rule-context-facts.service.ts, one query per fact
 * per batch. Unknown facts are `undefined`, never `null` (see RecommendationContext).
 */

import cron from '../lib/cron/clustered.js'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { evaluateAllRulesForTrigger } from '../services/automation-rule.service.js'
import { detectDemandSpikes } from '../services/demand-spike-detector.service.js'
import { detectStockImbalances } from '../services/stock-imbalance-detector.service.js'
import { workspaceContext, LEGACY_WORKSPACE_ID } from '../lib/workspace-context.js'
import {
  loadProductFacts,
  loadSupplierContexts,
  type ProductFacts,
  type SupplierContext,
} from '../services/replenishment/rule-context-facts.service.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null
// Per business: the clustered cron runs this handler once per active business in a
// row, so one shared timestamp made every business after the first skip its new recs.
const lastRunAtByWorkspace = new Map<string, Date>()
const lastSummaryByWorkspace = new Map<string, string>()

function currentWorkspaceKey(): string {
  return workspaceContext()?.workspaceId ?? LEGACY_WORKSPACE_ID
}

/** Test seam: forget every business's last run. */
export function resetAutomationRuleEvaluatorStateForTests(): void {
  lastRunAtByWorkspace.clear()
  lastSummaryByWorkspace.clear()
}

// Unknown values are `undefined`, never `null`: the condition DSL reads null as 0
// (Number(null) === 0), so a null passed "less than" checks. undefined fails them all.
export interface RecommendationContext {
  recommendation: {
    id: string
    sku: string
    urgency: string
    needsReorder: boolean
    daysOfStockLeft: number | undefined
    reorderQuantity: number
    totalCents: number | undefined
  }
  product: {
    id: string
    sku: string
    abcClass: string | undefined
    daysOfStockLeft: number | undefined
    velocityTrend: number | undefined
    daysOfHistory: number | undefined
  }
  supplier: SupplierContext | null
}

export interface ProductCronTickContext {
  product: {
    id: string
    sku: string
    abcClass: string | undefined
    daysOfStockLeft: number | undefined
    velocityTrend: number | undefined
    daysOfHistory: number | undefined
    daysSinceLastMovement: number | undefined
    forecastedDemand90d: number | undefined
  }
  recommendation: RecommendationContext['recommendation'] | null
}

export interface RecRow {
  id: string
  productId: string
  sku: string
  urgency: string
  needsReorder: boolean
  daysOfStockLeft: number | null
  reorderQuantity: number
  unitCostCents: number | null
  landedCostPerUnitCents: number | null
}

const REC_SELECT = {
  id: true,
  productId: true,
  sku: true,
  urgency: true,
  needsReorder: true,
  daysOfStockLeft: true,
  reorderQuantity: true,
  unitCostCents: true,
  landedCostPerUnitCents: true,
} as const

const orUndefined = <T>(v: T | null | undefined): T | undefined => (v == null ? undefined : v)

/**
 * Build a recommendation-shaped context bag from a recommendation row, its
 * product, the product's facts and the supplier the PO would go to. Pure given inputs.
 */
export function buildRecContext(args: {
  rec: RecRow
  product: { id: string; sku: string; abcClass: string | null }
  facts?: ProductFacts
  supplier: SupplierContext | null
}): RecommendationContext {
  const unitCostCents = args.rec.landedCostPerUnitCents ?? args.rec.unitCostCents ?? null
  const totalCents = unitCostCents != null ? unitCostCents * args.rec.reorderQuantity : undefined
  return {
    recommendation: {
      id: args.rec.id,
      sku: args.rec.sku,
      urgency: args.rec.urgency,
      needsReorder: args.rec.needsReorder,
      daysOfStockLeft: orUndefined(args.rec.daysOfStockLeft),
      reorderQuantity: args.rec.reorderQuantity,
      totalCents,
    },
    product: {
      id: args.product.id,
      sku: args.product.sku,
      abcClass: orUndefined(args.product.abcClass),
      daysOfStockLeft: orUndefined(args.rec.daysOfStockLeft),
      velocityTrend: args.facts?.velocityTrend,
      daysOfHistory: args.facts?.daysOfHistory,
    },
    supplier: args.supplier,
  }
}

/** Product cron_tick context: the product, its facts and its open recommendation. Pure given inputs. */
export function buildCronTickContext(args: {
  product: { id: string; sku: string; abcClass: string | null }
  rec: RecRow | undefined
  facts?: ProductFacts
}): ProductCronTickContext {
  const { product, rec, facts } = args
  return {
    product: {
      id: product.id,
      sku: product.sku,
      abcClass: orUndefined(product.abcClass),
      daysOfStockLeft: orUndefined(rec?.daysOfStockLeft),
      velocityTrend: facts?.velocityTrend,
      daysOfHistory: facts?.daysOfHistory,
      daysSinceLastMovement: facts?.daysSinceLastMovement,
      forecastedDemand90d: facts?.forecastedDemand90d,
    },
    recommendation: rec ? buildRecContext({ rec, product, facts, supplier: null }).recommendation : null,
  }
}

/** Recommendation contexts for a batch of recs: one query per fact for the whole batch. */
async function recContextsFor(recs: RecRow[]): Promise<Array<{ rec: RecRow; ctx: RecommendationContext }>> {
  if (recs.length === 0) return []
  const productIds = [...new Set(recs.map((r) => r.productId))]
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, sku: true, abcClass: true },
  })
  const [factsByProduct, supplierByProduct] = await Promise.all([
    loadProductFacts(products),
    loadSupplierContexts(productIds),
  ])
  const productById = new Map(products.map((p) => [p.id, p]))
  return recs.flatMap((rec) => {
    const product = productById.get(rec.productId)
    if (!product) return []
    const ctx = buildRecContext({
      rec,
      product,
      facts: factsByProduct.get(product.id),
      supplier: supplierByProduct.get(product.id) ?? null,
    })
    return [{ rec, ctx }]
  })
}

/** cron_tick contexts for a batch of products, with the disposal facts. */
async function cronTickContextsFor(products: Array<{ id: string; sku: string; abcClass: string | null }>): Promise<ProductCronTickContext[]> {
  if (products.length === 0) return []
  const productIds = products.map((p) => p.id)
  const [recs, factsByProduct] = await Promise.all([
    prisma.replenishmentRecommendation.findMany({ where: { status: 'ACTIVE', productId: { in: productIds } }, select: REC_SELECT }),
    loadProductFacts(products, { withDisposal: true }),
  ])
  const recByProduct = new Map(recs.map((r) => [r.productId, r]))
  return products.map((product) =>
    buildCronTickContext({ product, rec: recByProduct.get(product.id), facts: factsByProduct.get(product.id) }),
  )
}

/**
 * R8 (MCP full control, part 06) — the contexts a replenishment rule's trigger would hand it now, built as the tick
 * builds them (read-only), for Claude's preview-automation: open recommendations for recommendation_generated and
 * stockout_imminent, active products for cron_tick. Other triggers come from events: none to build.
 */
export async function replenishmentContextsFor(trigger: string, limit = 20): Promise<unknown[]> {
  if (trigger === 'recommendation_generated' || trigger === 'stockout_imminent') {
    const recs = await prisma.replenishmentRecommendation.findMany({
      where: { status: 'ACTIVE', ...(trigger === 'stockout_imminent' ? { urgency: 'CRITICAL', daysOfStockLeft: { lt: 3 } } : {}) },
      select: REC_SELECT,
      orderBy: { generatedAt: 'desc' },
      take: limit,
    })
    return (await recContextsFor(recs)).map((r) => r.ctx)
  }
  if (trigger === 'cron_tick') {
    const products = await prisma.product.findMany({ where: { isParent: false, status: 'ACTIVE' }, select: { id: true, sku: true, abcClass: true }, take: limit })
    return cronTickContextsFor(products)
  }
  return []
}

/**
 * Run one tick: evaluate every enabled rule across the appropriate
 * trigger payloads. Returns a summary string for the CronRun row.
 */
export async function runAutomationRuleEvaluatorOnce(): Promise<string> {
  const workspaceKey = currentWorkspaceKey()
  const since = lastRunAtByWorkspace.get(workspaceKey) ?? new Date(Date.now() - 30 * 60 * 1000) // 30m fallback
  const startedAt = Date.now()

  const counts = {
    recommendation_generated: 0,
    stockout_imminent: 0,
    cron_tick: 0,
    demand_spike_detected: 0,
    imbalance_detected: 0,
  }
  const matched = {
    recommendation_generated: 0,
    stockout_imminent: 0,
    cron_tick: 0,
    demand_spike_detected: 0,
    imbalance_detected: 0,
  }

  // ── recommendation_generated ────────────────────────────────────
  // Hydrate rec + product + facts + PO supplier in one batch.
  const newRecs = await prisma.replenishmentRecommendation.findMany({
    where: { status: 'ACTIVE', generatedAt: { gte: since } },
    select: REC_SELECT,
    take: 5000,
  })

  for (const { rec, ctx } of await recContextsFor(newRecs)) {
    const results = await evaluateAllRulesForTrigger({
      domain: 'replenishment',
      trigger: 'recommendation_generated',
      context: ctx,
    })
    counts.recommendation_generated += results.length
    matched.recommendation_generated += results.filter((r) => r.matched).length

    // Stockout-imminent piggy-backs on the same rec walk so we
    // don't run the same query twice.
    if (rec.urgency === 'CRITICAL' && (rec.daysOfStockLeft ?? Infinity) < 3) {
      const sResults = await evaluateAllRulesForTrigger({
        domain: 'replenishment',
        trigger: 'stockout_imminent',
        context: ctx,
      })
      counts.stockout_imminent += sResults.length
      matched.stockout_imminent += sResults.filter((r) => r.matched).length
    }
  }

  // ── cron_tick (per-product) ─────────────────────────────────────
  // Only fire if at least one cron_tick rule is enabled — otherwise
  // we'd walk 3K products for nothing.
  const cronTickRuleCount = await prisma.automationRule.count({
    where: { domain: 'replenishment', trigger: 'cron_tick', enabled: true },
  })

  if (cronTickRuleCount > 0) {
    const products = await prisma.product.findMany({
      where: { isParent: false, status: 'ACTIVE' },
      select: { id: true, sku: true, abcClass: true },
      take: 5000,
    })
    for (const ctx of await cronTickContextsFor(products)) {
      const results = await evaluateAllRulesForTrigger({
        domain: 'replenishment',
        trigger: 'cron_tick',
        context: ctx,
      })
      counts.cron_tick += results.length
      matched.cron_tick += results.filter((r) => r.matched).length
    }
  }

  // ── demand_spike_detected ────────────────────────────────────────
  // Only run the detector if at least one spike rule is enabled —
  // a full DailySalesAggregate scan per tick is wasted when nothing
  // can match.
  const spikeRuleCount = await prisma.automationRule.count({
    where: { domain: 'replenishment', trigger: 'demand_spike_detected', enabled: true },
  })
  if (spikeRuleCount > 0) {
    const spikes = await detectDemandSpikes()
    for (const spikeCtx of spikes) {
      const results = await evaluateAllRulesForTrigger({
        domain: 'replenishment',
        trigger: 'demand_spike_detected',
        context: spikeCtx,
      })
      counts.demand_spike_detected += results.length
      matched.demand_spike_detected += results.filter((r) => r.matched).length
    }
  }

  // ── imbalance_detected ───────────────────────────────────────────
  // Same gate pattern: skip the full StockLevel cross-location scan
  // when no rebalancing rule is enabled.
  const imbalanceRuleCount = await prisma.automationRule.count({
    where: { domain: 'replenishment', trigger: 'imbalance_detected', enabled: true },
  })
  if (imbalanceRuleCount > 0) {
    const imbalances = await detectStockImbalances()
    for (const imbCtx of imbalances) {
      const results = await evaluateAllRulesForTrigger({
        domain: 'replenishment',
        trigger: 'imbalance_detected',
        context: imbCtx,
      })
      counts.imbalance_detected += results.length
      matched.imbalance_detected += results.filter((r) => r.matched).length
    }
  }

  lastRunAtByWorkspace.set(workspaceKey, new Date())
  const totalEvals =
    counts.recommendation_generated +
    counts.stockout_imminent +
    counts.cron_tick +
    counts.demand_spike_detected +
    counts.imbalance_detected
  const totalMatches =
    matched.recommendation_generated +
    matched.stockout_imminent +
    matched.cron_tick +
    matched.demand_spike_detected +
    matched.imbalance_detected
  const summary = `evals=${totalEvals} matches=${totalMatches} (rec_gen=${counts.recommendation_generated} stockout=${counts.stockout_imminent} cron_tick=${counts.cron_tick} spike=${counts.demand_spike_detected} imbalance=${counts.imbalance_detected}) durationMs=${Date.now() - startedAt}`
  lastSummaryByWorkspace.set(workspaceKey, summary)
  return summary
}

export async function runAutomationRuleCronOnce(): Promise<void> {
  try {
    await recordCronRun('automation-rule-evaluator', async () => {
      const summary = await runAutomationRuleEvaluatorOnce()
      logger.info('automation-rule-evaluator cron: completed', { summary })
      return summary
    })
  } catch (err) {
    logger.error('automation-rule-evaluator cron: failure', {
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

export function startAutomationRuleEvaluatorCron(): void {
  if (scheduledTask) {
    logger.warn('automation-rule-evaluator cron already started')
    return
  }
  const schedule = process.env.NEXUS_AUTOMATION_RULE_SCHEDULE ?? '*/15 * * * *'
  if (!cron.validate(schedule)) {
    logger.error('automation-rule-evaluator cron: invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    await runAutomationRuleCronOnce()
  })
  logger.info('automation-rule-evaluator cron: scheduled', { schedule })
}

export function stopAutomationRuleEvaluatorCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

/** Status of the cron for the current business. */
export function getAutomationRuleCronStatus(): {
  scheduled: boolean
  lastRunAt: Date | null
  lastSummary: string | null
} {
  const key = currentWorkspaceKey()
  return {
    scheduled: scheduledTask !== null,
    lastRunAt: lastRunAtByWorkspace.get(key) ?? null,
    lastSummary: lastSummaryByWorkspace.get(key) ?? null,
  }
}
