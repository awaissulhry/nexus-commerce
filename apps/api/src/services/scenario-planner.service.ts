/**
 * W5.2 — Scenario planner service.
 *
 * Two layers, mirroring the W4.2 automation pattern:
 *
 *   1. Pure functions (planScenario, applyKind, deltaForRec)
 *      No I/O. Given baseline data + scenario params, returns the
 *      output bag. Tested deterministically.
 *
 *   2. Engine (executeScenarioRun)
 *      Loads baseline ACTIVE recommendations + supplier cost/lead-time
 *      data, runs the planner, persists a ScenarioRun row, updates
 *      the surfaced counters.
 *
 * Three scenario kinds today:
 *
 *   PROMOTIONAL_UPLIFT
 *     params: { upliftPct: 200, fromDate, toDate, skuFilter? }
 *     Multiplies forecasted-demand-in-lead-time by (1 + upliftPct/100)
 *     for matching SKUs. Recomputes reorderQuantity = max(EOQ, demand
 *     × leadTime + safetyStock) and reports the delta vs baseline.
 *
 *   LEAD_TIME_DISRUPTION
 *     params: { extraDays: 14, supplierId?, fromDate, toDate }
 *     Adds extraDays to leadTimeDays on every rec whose recommendation
 *     ties to the affected supplier (or all suppliers when supplierId
 *     is unset). Recomputes reorder point + safety stock; surfaces
 *     SKUs that would stockout under the disruption.
 *
 *   SUPPLIER_SWAP
 *     params: { skuFilter, targetSupplierId, fromDate, toDate }
 *     Switches each matching rec's supplier reference to targetSupplierId.
 *     Reports cost delta (target unit cost vs current) + lead-time
 *     delta. v0 doesn't recompute reorder math against the new lead
 *     time — that's W5.2b. Today: cost-only swap analysis.
 *
 * Output shape:
 *
 *   {
 *     summary: { recsAffected, totalUnitsDelta, totalCostDeltaCents,
 *                stockoutCount, costNotKnown, warnings },
 *     recommendations: [{ id, sku, baselineQty, scenarioQty,
 *                         deltaQty, baselineCostCents,
 *                         scenarioCostCents, deltaCostCents,
 *                         note? }],
 *     warnings: string[]
 *   }
 *
 * Pure: scenario planning never writes to ReplenishmentRecommendation.
 * The output is what-if analysis only — operator decides whether to
 * convert any of it to real recs via the workspace.
 */

import prisma from '../db.js'

export type ScenarioKind =
  | 'PROMOTIONAL_UPLIFT'
  | 'LEAD_TIME_DISRUPTION'
  | 'SUPPLIER_SWAP'

export interface ScenarioParams {
  // Common. The window the hypothesis holds for, inclusive calendar days ('YYYY-MM-DD' or an ISO date-time, read in
  // UTC). Absent: it holds for the whole planning window of every SKU (the behaviour before ISR v2 RP-4c).
  fromDate?: string
  toDate?: string
  skuFilter?: string[] // SKU prefix or exact match list

  // PROMOTIONAL_UPLIFT
  upliftPct?: number

  // LEAD_TIME_DISRUPTION
  extraDays?: number
  supplierId?: string

  // SUPPLIER_SWAP
  targetSupplierId?: string
}

export interface BaselineRec {
  id: string
  sku: string
  productId: string
  reorderQuantity: number
  reorderPoint: number
  velocity: number // units/day
  leadTimeDays: number
  safetyDays: number
  unitCostCents: number | null
  landedCostPerUnitCents: number | null
  preferredSupplierId: string | null
  daysOfStockLeft: number | null
  effectiveStock: number
}

export interface ScenarioRecOutput {
  id: string
  sku: string
  baselineQty: number
  scenarioQty: number
  deltaQty: number
  /** null: nobody knows the cost. Never 0: that would say that the goods are free. */
  baselineCostCents: number | null
  scenarioCostCents: number | null
  deltaCostCents: number | null
  note?: string
}

export interface ScenarioOutput {
  summary: {
    recsAffected: number
    totalUnitsDelta: number
    totalCostDeltaCents: number
    stockoutCount: number
    /** Rows whose cost, or change of cost, nobody knows: they are missing in `totalCostDeltaCents`. */
    costNotKnown: number
  }
  recommendations: ScenarioRecOutput[]
  warnings: string[]
}

/**
 * Filter helper: matches if skuFilter is empty OR includes the rec's SKU
 * (exact match or prefix when filter ends with '*').
 */
function matchesFilter(sku: string, filter: string[] | undefined): boolean {
  if (!filter || filter.length === 0) return true
  for (const f of filter) {
    if (f.endsWith('*')) {
      if (sku.startsWith(f.slice(0, -1))) return true
    } else if (sku === f) {
      return true
    }
  }
  return false
}

/** What one piece costs; null = not known (an empty field, or 0). */
function unitCost(rec: BaselineRec): number | null {
  const cost = rec.landedCostPerUnitCents ?? rec.unitCostCents
  return cost != null && cost > 0 ? cost : null
}
const costOf = (qty: number, unit: number | null): number | null => (unit === null ? null : qty * unit)
/** The change of the cost. The same number of pieces costs the same, also when nobody knows how much. */
const costChange = (qty: number, baselineQty: number, unit: number | null): number | null => (qty === baselineQty ? 0 : costOf(qty - baselineQty, unit))

/**
 * PROMOTIONAL_UPLIFT planner. New scenario qty:
 *   newDemand = velocity × (1 + upliftPct/100) × leadTime
 *   newQty    = max(baseline EOQ, newDemand + safety)
 *
 * v0 approximates safety as velocity × safetyDays (per R.4 simple
 * formula; the full Greene σ formula needs σ_d which isn't in the
 * baseline payload). The output flags rec rows whose computed qty
 * jumped > 50% so the operator sees the high-impact SKUs first.
 */
function planPromoUplift(
  rec: BaselineRec,
  params: ScenarioParams,
  /** Days of this SKU's planning window (lead time + safety days) inside the scenario window; undefined = all. */
  upliftDays?: number,
): ScenarioRecOutput {
  const uplift = (params.upliftPct ?? 0) / 100
  const baselineQty = rec.reorderQuantity
  // RP-4c: the uplift applies only on the days the window covers. With the whole window covered this is the old
  // velocity × (1 + uplift) × (leadTime + safetyDays).
  const newVelocity = rec.velocity * (1 + uplift)
  const scenarioDemand =
    upliftDays === undefined
      ? newVelocity * rec.leadTimeDays + newVelocity * rec.safetyDays
      : rec.velocity * (rec.leadTimeDays + rec.safetyDays) + rec.velocity * uplift * upliftDays
  const scenarioQty = Math.max(baselineQty, Math.round(scenarioDemand))
  const note =
    scenarioQty > baselineQty * 1.5
      ? `+${Math.round((scenarioQty / baselineQty - 1) * 100)}% qty vs baseline`
      : undefined
  return {
    id: rec.id,
    sku: rec.sku,
    baselineQty,
    scenarioQty,
    deltaQty: scenarioQty - baselineQty,
    baselineCostCents: costOf(baselineQty, unitCost(rec)),
    scenarioCostCents: costOf(scenarioQty, unitCost(rec)),
    deltaCostCents: costChange(scenarioQty, baselineQty, unitCost(rec)),
    note,
  }
}

/**
 * LEAD_TIME_DISRUPTION planner. New leadTime = old + extraDays.
 * Recompute the reorder math:
 *   newReorderPoint = velocity × newLeadTime + safetyStock
 *   newQty = max(baseline EOQ, newReorderPoint - effectiveStock)
 * Stockout flag fires when daysOfStockLeft < newLeadTime.
 */
function planLeadTimeDisruption(
  rec: BaselineRec,
  params: ScenarioParams,
): { row: ScenarioRecOutput; stockout: boolean } {
  const extra = params.extraDays ?? 0
  const newLT = rec.leadTimeDays + extra
  const baselineQty = rec.reorderQuantity
  const newReorderPoint = Math.round(
    rec.velocity * newLT + rec.velocity * rec.safetyDays,
  )
  const scenarioQty = Math.max(0, baselineQty, newReorderPoint - rec.effectiveStock)
  const stockout =
    rec.daysOfStockLeft != null && rec.daysOfStockLeft < newLT
  return {
    row: {
      id: rec.id,
      sku: rec.sku,
      baselineQty,
      scenarioQty,
      deltaQty: scenarioQty - baselineQty,
      baselineCostCents: costOf(baselineQty, unitCost(rec)),
      scenarioCostCents: costOf(scenarioQty, unitCost(rec)),
      deltaCostCents: costChange(scenarioQty, baselineQty, unitCost(rec)),
      note: stockout
        ? `would stockout — only ${rec.daysOfStockLeft}d cover, new LT ${newLT}d`
        : undefined,
    },
    stockout,
  }
}

/**
 * SUPPLIER_SWAP planner. v0 cost-only — applies the target supplier's
 * unitCost to the baseline qty. Lead-time + EOQ recompute against the
 * target supplier's leadTimeDays + MOQ ships in W5.2b.
 *
 * targetCostCents: caller pre-resolves target supplier's quoted cost
 * for this SKU (from SupplierProduct). undefined => warning, and the
 * cost with that supplier is not known.
 */
function planSupplierSwap(
  rec: BaselineRec,
  targetCostCents: number | undefined,
): { row: ScenarioRecOutput; warning?: string } {
  const baselineQty = rec.reorderQuantity
  const baselineCost = costOf(baselineQty, unitCost(rec))
  if (targetCostCents == null) {
    return {
      row: {
        id: rec.id,
        sku: rec.sku,
        baselineQty,
        scenarioQty: baselineQty,
        deltaQty: 0,
        baselineCostCents: baselineCost,
        scenarioCostCents: null,
        deltaCostCents: null,
        note: 'no cost known from this supplier',
      },
      warning: `${rec.sku}: Nexus knows no cost from this supplier.`,
    }
  }
  const scenarioCost = baselineQty * targetCostCents
  return {
    row: {
      id: rec.id,
      sku: rec.sku,
      baselineQty,
      scenarioQty: baselineQty,
      deltaQty: 0,
      baselineCostCents: baselineCost,
      scenarioCostCents: scenarioCost,
      deltaCostCents: baselineCost === null ? null : scenarioCost - baselineCost,
      // Nexus knows no cost for it today: a percent of nothing said "+Infinity% cost".
      note: baselineCost === null || baselineCost <= 0
        ? 'no cost known today'
        : scenarioCost < baselineCost
          ? `-${Math.round((1 - scenarioCost / baselineCost) * 100)}% cost`
          : scenarioCost > baselineCost
            ? `+${Math.round((scenarioCost / baselineCost - 1) * 100)}% cost`
            : undefined,
    },
  }
}

const DAY_MS = 86_400_000

/** A params date as the UTC day it names. Throws on text that is not a date (the run is then FAILED with it). */
function windowDay(value: string, field: string): number {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value)
  if (Number.isNaN(d.getTime())) throw new Error(`${field} is not a date: ${value}`)
  return Math.floor(d.getTime() / DAY_MS)
}

export interface ScenarioWindow {
  /** First day, as whole UTC days since 1970; null = open (from today). */
  from: number | null
  /** Last day, inclusive; null = open-ended. */
  to: number | null
}

/** The scenario's window, or null when params set neither date (old behaviour: the whole planning window). */
export function scenarioWindow(params: ScenarioParams): ScenarioWindow | null {
  const hasFrom = typeof params.fromDate === 'string' && params.fromDate !== ''
  const hasTo = typeof params.toDate === 'string' && params.toDate !== ''
  if (!hasFrom && !hasTo) return null
  const from = hasFrom ? windowDay(params.fromDate!, 'fromDate') : null
  const to = hasTo ? windowDay(params.toDate!, 'toDate') : null
  if (from != null && to != null && to < from) throw new Error('toDate is before fromDate')
  return { from, to }
}

/**
 * RP-4c — how many days of a SKU's planning window fall inside the scenario window. The planning window is what a
 * PO placed today has to cover: today .. today + leadTimeDays + safetyDays − 1. 0 = the scenario does not touch this
 * SKU's next order.
 */
export function windowOverlapDays(window: ScenarioWindow, rec: Pick<BaselineRec, 'leadTimeDays' | 'safetyDays'>, todayDay: number): number {
  const planEnd = todayDay + Math.max(0, rec.leadTimeDays + rec.safetyDays) - 1
  const start = Math.max(todayDay, window.from ?? todayDay)
  const end = Math.min(planEnd, window.to ?? planEnd)
  return Math.max(0, end - start + 1)
}

/**
 * Apply a scenario kind to a baseline payload. Pure — caller does
 * the I/O of loading recs and persisting the output.
 *
 * RP-4c — params.fromDate / toDate: a SKU is in the scenario only when the window overlaps its planning window
 * (windowOverlapDays). PROMOTIONAL_UPLIFT lifts only the overlapping days; LEAD_TIME_DISRUPTION and SUPPLIER_SWAP
 * apply in full to a SKU they overlap and skip the rest. No dates = every SKU, the whole window (as before).
 */
export function planScenario(args: {
  kind: ScenarioKind
  params: ScenarioParams
  baseline: BaselineRec[]
  /** Target supplier cost lookup for SUPPLIER_SWAP. SKU → cents. */
  targetSupplierCostBySku?: Map<string, number>
  /** "Today" for the date window; defaults to now. */
  today?: Date
}): ScenarioOutput {
  const out: ScenarioRecOutput[] = []
  const warnings: string[] = []
  let stockoutCount = 0
  const window = scenarioWindow(args.params)
  const todayDay = Math.floor((args.today ?? new Date()).getTime() / DAY_MS)
  let outsideWindow = 0
  if (window && window.to != null && window.to < todayDay) {
    warnings.push('The scenario window ended before today: it changes no order.')
  }

  for (const rec of args.baseline) {
    if (!matchesFilter(rec.sku, args.params.skuFilter)) continue
    // A disruption of one supplier never touches another supplier's SKUs (checked before the window so they are not
    // counted as "left out by the window").
    if (args.kind === 'LEAD_TIME_DISRUPTION' && args.params.supplierId && rec.preferredSupplierId !== args.params.supplierId) continue
    let overlapDays: number | undefined
    if (window) {
      overlapDays = windowOverlapDays(window, rec, todayDay)
      if (overlapDays === 0) {
        outsideWindow += 1
        continue
      }
    }

    if (args.kind === 'PROMOTIONAL_UPLIFT') {
      out.push(planPromoUplift(rec, args.params, overlapDays))
      continue
    }
    if (args.kind === 'LEAD_TIME_DISRUPTION') {
      // Filter by supplier when params.supplierId is set.
      if (
        args.params.supplierId &&
        rec.preferredSupplierId !== args.params.supplierId
      ) {
        continue
      }
      const r = planLeadTimeDisruption(rec, args.params)
      out.push(r.row)
      if (r.stockout) stockoutCount += 1
      continue
    }
    if (args.kind === 'SUPPLIER_SWAP') {
      const target = args.targetSupplierCostBySku?.get(rec.sku)
      const r = planSupplierSwap(rec, target)
      out.push(r.row)
      if (r.warning) warnings.push(r.warning)
      continue
    }
  }

  if (outsideWindow > 0) {
    warnings.push(`${outsideWindow} SKU${outsideWindow === 1 ? '' : 's'} left out: the window does not reach their next order (lead time + safety days).`)
  }

  // Another supplier with a known price changes a row also when nobody knows what it costs today.
  const recsAffected = out.filter((r) => r.deltaQty !== 0 || (r.deltaCostCents === null ? r.scenarioCostCents !== null : r.deltaCostCents !== 0)).length
  const totalUnitsDelta = out.reduce((s, r) => s + r.deltaQty, 0)
  const totalCostDeltaCents = out.reduce((s, r) => s + (r.deltaCostCents ?? 0), 0)
  const blind = out.filter((r) => r.deltaCostCents === null), costNotKnown = blind.length
  // A supplier without a price has its own line above for each SKU.
  const unsaid = blind.filter((r) => args.kind !== 'SUPPLIER_SWAP' || r.scenarioCostCents !== null).length
  if (unsaid > 0) warnings.push(`The cost of ${unsaid === 1 ? '1 SKU is not known, so it is' : `${unsaid} SKUs is not known, so they are`} not in the cost of this what-if.`)

  return {
    summary: {
      recsAffected,
      totalUnitsDelta,
      totalCostDeltaCents,
      stockoutCount,
      costNotKnown,
    },
    recommendations: out,
    warnings,
  }
}

// ─── Engine ────────────────────────────────────────────────────────

export interface ExecuteScenarioRunArgs {
  scenarioId: string
}

export interface ExecuteScenarioRunResult {
  runId: string
  status: 'SUCCESS' | 'FAILED'
  durationMs: number
  output?: ScenarioOutput
  errorMessage?: string
}

/**
 * Load baseline ACTIVE recommendations, run the planner, persist a
 * ScenarioRun row.
 *
 * Baseline: ACTIVE recs with needsReorder=true. Lookup pulls the
 * landed-cost columns (R.19) so promotional uplift + supplier swap
 * use the freight-loaded number where available.
 */
export async function executeScenarioRun(
  args: ExecuteScenarioRunArgs,
): Promise<ExecuteScenarioRunResult> {
  const startedAt = Date.now()
  const scenario = await prisma.scenario.findUnique({
    where: { id: args.scenarioId },
  })
  if (!scenario) {
    return {
      runId: '',
      status: 'FAILED',
      durationMs: Date.now() - startedAt,
      errorMessage: 'Scenario not found',
    }
  }

  const baselineRows = await prisma.replenishmentRecommendation.findMany({
    where: { status: 'ACTIVE', needsReorder: true },
    select: {
      id: true,
      sku: true,
      productId: true,
      reorderQuantity: true,
      reorderPoint: true,
      velocity: true,
      leadTimeDays: true,
      safetyDays: true,
      unitCostCents: true,
      landedCostPerUnitCents: true,
      daysOfStockLeft: true,
      effectiveStock: true,
    },
  })

  // Map preferredSupplierId via ReplenishmentRule for supplier-aware
  // scenarios. Avoids an N+1 by batching.
  const productIds = baselineRows.map((r) => r.productId)
  const rules = await prisma.replenishmentRule.findMany({
    where: { productId: { in: productIds } },
    select: { productId: true, preferredSupplierId: true },
  })
  const supplierByProduct = new Map(
    rules.map((r) => [r.productId, r.preferredSupplierId]),
  )

  const baseline: BaselineRec[] = baselineRows.map((r) => ({
    id: r.id,
    sku: r.sku,
    productId: r.productId,
    reorderQuantity: r.reorderQuantity,
    reorderPoint: r.reorderPoint,
    velocity: Number(r.velocity),
    leadTimeDays: r.leadTimeDays,
    safetyDays: r.safetyDays,
    unitCostCents: r.unitCostCents,
    landedCostPerUnitCents: r.landedCostPerUnitCents,
    preferredSupplierId: supplierByProduct.get(r.productId) ?? null,
    daysOfStockLeft: r.daysOfStockLeft,
    effectiveStock: r.effectiveStock,
  }))

  // For SUPPLIER_SWAP, pre-load target supplier costs.
  const params = (scenario.params ?? {}) as ScenarioParams
  let targetSupplierCostBySku: Map<string, number> | undefined
  if (
    scenario.kind === 'SUPPLIER_SWAP' &&
    typeof params.targetSupplierId === 'string'
  ) {
    const sps = await prisma.supplierProduct.findMany({
      where: {
        supplierId: params.targetSupplierId,
        productId: { in: productIds },
      },
      select: { productId: true, costCents: true },
    })
    const productById = new Map(baselineRows.map((r) => [r.productId, r.sku]))
    targetSupplierCostBySku = new Map()
    for (const sp of sps) {
      const sku = productById.get(sp.productId)
      if (sku && sp.costCents != null) {
        targetSupplierCostBySku.set(sku, sp.costCents)
      }
    }
  }

  let output: ScenarioOutput
  let runRowStatus: 'SUCCESS' | 'FAILED' = 'SUCCESS'
  let errorMessage: string | null = null
  try {
    output = planScenario({
      kind: scenario.kind as ScenarioKind,
      params,
      baseline,
      targetSupplierCostBySku,
    })
  } catch (err) {
    runRowStatus = 'FAILED'
    errorMessage = err instanceof Error ? err.message : String(err)
    output = {
      summary: {
        recsAffected: 0,
        totalUnitsDelta: 0,
        totalCostDeltaCents: 0,
        stockoutCount: 0,
        costNotKnown: 0,
      },
      recommendations: [],
      warnings: [errorMessage],
    }
  }

  const durationMs = Date.now() - startedAt
  const run = await prisma.scenarioRun.create({
    data: {
      scenarioId: scenario.id,
      inputs: {
        params,
        baselineRecCount: baseline.length,
        kind: scenario.kind,
        // Beside the counters of the row, for the list (scenario-read.service.ts): how many rows are missing in the cost.
        costNotKnown: output.summary.costNotKnown,
      } as object,
      output: output as object,
      recsAffected: output.summary.recsAffected,
      totalUnitsDelta: output.summary.totalUnitsDelta,
      totalCostDeltaCents: output.summary.totalCostDeltaCents,
      status: runRowStatus,
      errorMessage,
      finishedAt: new Date(),
      durationMs,
    },
    select: { id: true },
  })

  return {
    runId: run.id,
    status: runRowStatus,
    durationMs,
    output,
    errorMessage: errorMessage ?? undefined,
  }
}
