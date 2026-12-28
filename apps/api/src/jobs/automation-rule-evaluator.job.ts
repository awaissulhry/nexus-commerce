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
 *   demand_spike_detected / imbalance_detected (RP-5b)
 *     Detector triggers, built here — no cron, no bus event of their own.
 *     Each tick with at least one enabled rule for the trigger runs the
 *     detector (demand-spike-detector / stock-imbalance-detector) and hands
 *     every hit, with its product (id, sku, abcClass) and open
 *     recommendation, to the rules. A hit counts as an event once per
 *     product (spike: per channel + marketplace) per UTC day per business:
 *     the next 95 ticks of the day do not fire it again. Templates 4 and 6.
 *
 * recommendation_approved needs an event hook (W4.7); this cron is a no-op for it.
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
import { detectDemandSpikes, type DetectedSpike } from '../services/demand-spike-detector.service.js'
import { detectStockImbalances, type DetectedImbalance } from '../services/stock-imbalance-detector.service.js'
import { workspaceContext, LEGACY_WORKSPACE_ID } from '../lib/workspace-context.js'
import { hitsOf, sendRuleNotices, type RuleHit } from '../services/replenishment/rule-notice.service.js'
import { readCeiling } from '../services/replenishment/automation-state.service.js'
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
// RP-5b — detector hits already handed to the rules today, per business: a detector "event" fires once a day.
const detectorSeenByWorkspace = new Map<string, { day: string; keys: Set<string> }>()

function currentWorkspaceKey(): string {
  return workspaceContext()?.workspaceId ?? LEGACY_WORKSPACE_ID
}

/** Test seam: forget every business's last run. */
export function resetAutomationRuleEvaluatorStateForTests(): void {
  lastRunAtByWorkspace.clear()
  lastSummaryByWorkspace.clear()
  detectorSeenByWorkspace.clear()
}

/** True the first time this business sees `key` today (UTC); false after. */
function firstTimeToday(workspaceKey: string, key: string, now = new Date()): boolean {
  const day = now.toISOString().slice(0, 10)
  let seen = detectorSeenByWorkspace.get(workspaceKey)
  if (!seen || seen.day !== day) {
    seen = { day, keys: new Set() }
    detectorSeenByWorkspace.set(workspaceKey, seen)
  }
  if (seen.keys.has(key)) return false
  seen.keys.add(key)
  return true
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

export interface DemandSpikeContext {
  spike: DetectedSpike['spike']
  product: { id: string | undefined; sku: string; abcClass: string | undefined }
  recommendation: RecommendationContext['recommendation'] | null
  channel: string
  marketplace: string
}

export interface ImbalanceContext {
  imbalance: DetectedImbalance['imbalance']
  product: { id: string; sku: string; abcClass: string | undefined }
  recommendation: RecommendationContext['recommendation'] | null
}

/** The product (by id or sku) and its open recommendation, for a batch of detector hits: two queries. */
async function productsAndRecsFor(where: { ids?: string[]; skus?: string[] }) {
  const products = await prisma.product.findMany({
    where: where.ids ? { id: { in: where.ids } } : { sku: { in: where.skus ?? [] }, isParent: false },
    select: { id: true, sku: true, abcClass: true },
  })
  const recs = products.length
    ? await prisma.replenishmentRecommendation.findMany({
        where: { status: 'ACTIVE', productId: { in: products.map((p) => p.id) } },
        select: REC_SELECT,
      })
    : []
  const recByProduct = new Map(recs.map((r) => [r.productId, r]))
  const recOf = (product: { id: string; sku: string; abcClass: string | null }) => {
    const rec = recByProduct.get(product.id)
    return rec ? buildRecContext({ rec, product, supplier: null }).recommendation : null
  }
  return { products, recOf }
}

/**
 * RP-5b — demand_spike_detected contexts: the detector's hits with their product and open recommendation. Pure
 * given the detector's output and the two reads. A SKU with no product keeps `product.id` undefined (never null).
 */
export async function demandSpikeContexts(spikes?: DetectedSpike[]): Promise<DemandSpikeContext[]> {
  const hits = spikes ?? (await detectDemandSpikes())
  if (hits.length === 0) return []
  const { products, recOf } = await productsAndRecsFor({ skus: [...new Set(hits.map((h) => h.product.sku))] })
  const productBySku = new Map(products.map((p) => [p.sku, p]))
  return hits.map((hit) => {
    const product = productBySku.get(hit.product.sku)
    return {
      spike: hit.spike,
      product: { id: product?.id, sku: hit.product.sku, abcClass: orUndefined(product?.abcClass) },
      recommendation: product ? recOf(product) : null,
      channel: hit.channel,
      marketplace: hit.marketplace,
    }
  })
}

/** RP-5b — imbalance_detected contexts: the detector's hits with the product's class and open recommendation. */
export async function imbalanceContexts(imbalances?: DetectedImbalance[]): Promise<ImbalanceContext[]> {
  const hits = imbalances ?? (await detectStockImbalances())
  if (hits.length === 0) return []
  const { products, recOf } = await productsAndRecsFor({ ids: [...new Set(hits.map((h) => h.product.id))] })
  const productById = new Map(products.map((p) => [p.id, p]))
  return hits.map((hit) => {
    const product = productById.get(hit.product.id)
    return {
      imbalance: hit.imbalance,
      product: { id: hit.product.id, sku: hit.product.sku, abcClass: orUndefined(product?.abcClass) },
      recommendation: product ? recOf(product) : null,
    }
  })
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
 * stockout_imminent, active products for cron_tick, the detectors' hits for demand_spike_detected and
 * imbalance_detected (RP-5b; read-only, and the once-a-day memory of the tick is not touched).
 * recommendation_approved comes from an event: none to build.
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
  if (trigger === 'demand_spike_detected') return (await demandSpikeContexts()).slice(0, limit)
  if (trigger === 'imbalance_detected') return (await imbalanceContexts()).slice(0, limit)
  return []
}

/** What a rule's trigger would hand it for ONE product now; null: nothing, the rule never sees this SKU now. */
export interface ProductRuleContext {
  context: unknown
  /** False: these are the SKU's facts, but the trigger does not fire for them now (stockout_imminent: not that close). */
  fires: boolean
}

/** As `replenishmentContextsFor`, for one product (Rules › Automation › Test). Read only. */
export async function replenishmentContextForProduct(trigger: string, productId: string): Promise<ProductRuleContext | null> {
  if (trigger === 'recommendation_generated' || trigger === 'recommendation_approved' || trigger === 'stockout_imminent') {
    const recs = await prisma.replenishmentRecommendation.findMany({ where: { status: 'ACTIVE', productId }, select: REC_SELECT, orderBy: { generatedAt: 'desc' }, take: 1 })
    const [found] = await recContextsFor(recs)
    if (!found) return null
    const near = found.rec.urgency === 'CRITICAL' && (found.rec.daysOfStockLeft ?? Infinity) < 3
    return { context: found.ctx, fires: trigger !== 'stockout_imminent' || near }
  }
  if (trigger === 'cron_tick') {
    const products = await prisma.product.findMany({ where: { id: productId, isParent: false, status: 'ACTIVE' }, select: { id: true, sku: true, abcClass: true } })
    const [context] = await cronTickContextsFor(products)
    return context ? { context, fires: true } : null
  }
  const hits: Array<DemandSpikeContext | ImbalanceContext> = trigger === 'demand_spike_detected' ? await demandSpikeContexts() : trigger === 'imbalance_detected' ? await imbalanceContexts() : []
  const mine = hits.find((h) => h.product.id === productId)
  return mine ? { context: mine, fires: true } : null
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

  // Rules › the level of all rules is Off: nothing is evaluated, and what came in meanwhile is not caught up later.
  if (await readCeiling() === 'OFF') {
    lastRunAtByWorkspace.set(workspaceKey, new Date())
    const summary = 'evals=0 matches=0 (all replenishment rules are Off)'
    lastSummaryByWorkspace.set(workspaceKey, summary)
    return summary
  }

  // What the rules say to the operators ("Notify operators"), sent together when the tick is through.
  const notices: RuleHit[] = []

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
    notices.push(...hitsOf(results, ctx))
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
      notices.push(...hitsOf(sResults, ctx))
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
      notices.push(...hitsOf(results, ctx))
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
    const spikes = (await demandSpikeContexts()).filter((c) =>
      firstTimeToday(workspaceKey, `spike:${c.product.sku}:${c.channel}:${c.marketplace}`))
    for (const spikeCtx of spikes) {
      const results = await evaluateAllRulesForTrigger({
        domain: 'replenishment',
        trigger: 'demand_spike_detected',
        context: spikeCtx,
      })
      notices.push(...hitsOf(results, spikeCtx))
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
    const imbalances = (await imbalanceContexts()).filter((c) => firstTimeToday(workspaceKey, `imbalance:${c.product.id}`))
    for (const imbCtx of imbalances) {
      const results = await evaluateAllRulesForTrigger({
        domain: 'replenishment',
        trigger: 'imbalance_detected',
        context: imbCtx,
      })
      notices.push(...hitsOf(results, imbCtx))
      counts.imbalance_detected += results.length
      matched.imbalance_detected += results.filter((r) => r.matched).length
    }
  }

  // A notice that cannot be written never undoes what the rules did.
  await sendRuleNotices(notices).catch((err) => logger.warn('automation-rule-evaluator: the notices could not be sent', { error: err instanceof Error ? err.message : String(err) }))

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
