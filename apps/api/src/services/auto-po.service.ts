/**
 * R.6 — Auto-PO trigger service.
 *
 * Nightly cron creates DRAFT POs for the most urgent ACTIVE
 * recommendations whose suppliers have opted in. POs are NEVER
 * auto-submitted — operator review is mandatory before anything
 * goes to a supplier (R.7 will land the explicit approval state
 * machine).
 *
 * Defense-in-depth opt-in:
 *   1. Supplier.autoTriggerEnabled       (default false)
 *   2. ReplenishmentRule.autoTriggerEnabled (default true)
 *
 * Both must be true. Per-PO ceilings cap blast radius even when
 * opted in:
 *   - Supplier.autoTriggerMaxQtyPerPo (null = use env default)
 *   - Supplier.autoTriggerMaxCostCentsPerPo (null = use env default)
 *
 * Idempotency: recommendations move ACTIVE → ACTED on PO creation.
 * Re-running the cron mid-day finds no eligible rows.
 */

import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { FEATURES } from '@nexus/shared/permissions'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../db.js'
import { pooledProductIds } from './stock-pool/pool-demand.js'
import { DRAFT_PO_STATUSES } from './atp.service.js'
import { recomputeStoredRecommendations } from './replenishment/suggestions.service.js'
import { orderGap, type GapOrder } from './replenishment/order-gap.js'
import { logger } from '../utils/logger.js'
import { announceOrder, makeOrder } from './buying/make-order.js'
import { convertCostToEur } from './replenishment-math.service.js'
import { readFlag, type LiveProcesses } from '../lib/runtime-status/process-snapshot.js'

export const DEFAULT_QTY_CEILING_PER_PO =
  Number(process.env.NEXUS_AUTO_PO_QTY_CEILING_DEFAULT) || 5000
export const DEFAULT_COST_CEILING_CENTS_PER_PO =
  Number(process.env.NEXUS_AUTO_PO_COST_CEILING_CENTS_DEFAULT) || 2_000_000 // €20K
export const AUTO_TRIGGER_URGENCIES = ['CRITICAL', 'HIGH'] as const

export type AutoPoDeclineReason =
  | 'NO_SUPPLIER_OPT_IN'
  | 'PER_PRODUCT_OPT_OUT'
  | 'QTY_CEILING_EXCEEDED'
  | 'COST_CEILING_EXCEEDED'
  | 'NO_ELIGIBLE_RULE'
  | 'IS_MANUFACTURED'

/** Why one recommendation line is not ordered (RP-3c). */
export type AutoPoSkipReason =
  | 'PER_PRODUCT_OPT_OUT'
  | 'SHARED_STOCK'
  | 'DRAFT_PO_EXISTS'
  | 'NO_SUPPLIER_OPT_IN'
  | 'QTY_CEILING_EXCEEDED'
  | 'COST_CEILING_EXCEEDED'
  | 'FX_RATE_MISSING'
  | 'PO_CREATE_FAILED'

export interface AutoPoLineDecision {
  recommendationId: string
  productId: string
  sku: string
  quantity: number
  /** In the recommendation's own currency (unitCostCurrency). */
  unitCostCents: number | null
  currency: string | null
  decision: 'ORDER' | 'SKIP'
  skipReason: AutoPoSkipReason | null
}

/** Per supplier: the PO it would make (dry run) or made, and what happened to each line (RP-3c). */
export interface AutoPoSupplierDetail {
  supplierId: string
  supplierName: string | null
  optedIn: boolean
  /** The ceilings that applied: the supplier's own, or the env default when it has none. */
  ceilings: {
    maxQtyPerPo: number
    maxQtySource: 'supplier' | 'default'
    maxCostCentsEurPerPo: number
    maxCostSource: 'supplier' | 'default'
  }
  decision: 'WOULD_CREATE' | 'CREATED' | 'DECLINED' | 'NOTHING_TO_ORDER' | 'FAILED'
  declineReason: AutoPoSkipReason | null
  /** Null when no PO is (or would be) made. */
  po: {
    id: string | null
    status: 'DRAFT'
    lines: number
    totalQty: number
    totalCostCents: number
    currencyCode: string
    totalCostCentsEur: number
  } | null
  lines: AutoPoLineDecision[]
}

export interface AutoPoSummary {
  runLogId: string
  triggeredBy: 'cron' | 'manual'
  dryRun: boolean
  eligibleCount: number
  posCreated: number
  totalUnitsCreated: number
  totalCostCentsCreated: number
  declinedNoOptIn: number
  declinedQtyCeiling: number
  declinedCostCeiling: number
  declinedPerProductOptOut: number
  errorCount: number
  createdPoIds: string[]
  /** RP-3c — the run log's notes, also returned here. */
  notes: string[]
  /** RP-3c — per supplier, the PO and its line decisions. */
  suppliers: AutoPoSupplierDetail[]
}

// ─── The switch (RP-3) ─────────────────────────────────────────────

export const AUTO_PO_SWITCH_FLAG = 'NEXUS_ENABLE_AUTO_PO_CRON'

/** The auto-PO switch as this process reads it. Unset means on (the scheduler starts the cron unless it is '0'). */
export function autoPoSwitchInThisProcess(): { flag: string; value: string | null; on: boolean } {
  const value = process.env[AUTO_PO_SWITCH_FLAG] ?? null
  return { flag: AUTO_PO_SWITCH_FLAG, value, on: value !== '0' }
}

/** A real (not dry) run while the switch is off. */
export class AutoPoSwitchOffError extends Error {
  readonly statusCode = 409
  readonly code = 'AUTO_PO_OFF'
  constructor() {
    super(`Auto-PO is off (${AUTO_PO_SWITCH_FLAG}=0): no purchase order is made. A dry run still previews what it would do.`)
  }
}

interface RecRow {
  id: string
  productId: string
  sku: string
  reorderQuantity: number
  unitCostCents: number | null
  /** R.15 — currency that unitCostCents is denominated in. EUR-default; non-EUR
   *  requires fxRateUsed for conversion at ceiling-check time. */
  unitCostCurrency: string | null
  /** R.15 — point-in-time FX rate captured at recommendation generation
   *  (one EUR == fxRateUsed units of unitCostCurrency). Re-using the
   *  snapshotted rate keeps the auto-PO ceiling check fair to what the
   *  operator saw on the recommendation when the rec was created.
   *  Prisma Decimal column → either Decimal instance or null. Coerce
   *  to number at use site via `Number()`. */
  fxRateUsed: Prisma.Decimal | null
  preferredSupplierId: string | null
  isManufactured: boolean
}

interface SupplierPolicy {
  id: string
  name: string
  autoTriggerEnabled: boolean
  autoTriggerMaxQtyPerPo: number | null
  autoTriggerMaxCostCentsPerPo: number | null
  /** R.15 — supplier's quoted currency. Persisted onto PO.currencyCode
   *  so the PO ledger preserves which currency the line-item cents are in. */
  defaultCurrency: string | null
}

// ─── Pure-function predicates ─────────────────────────────────────

export function shouldAutoTriggerByRec(rec: {
  urgency: string
  needsReorder: boolean
  preferredSupplierId: string | null
  isManufactured: boolean
}): boolean {
  if (!rec.needsReorder) return false
  if (!rec.preferredSupplierId) return false
  if (rec.isManufactured) return false
  return AUTO_TRIGGER_URGENCIES.includes(rec.urgency as any)
}

export function fitsCeilings(args: {
  totalQty: number
  totalCostCents: number
  supplierMaxQty: number | null
  supplierMaxCostCents: number | null
}): { ok: true } | { ok: false; reason: 'QTY_CEILING_EXCEEDED' | 'COST_CEILING_EXCEEDED' } {
  const qtyLimit = args.supplierMaxQty ?? DEFAULT_QTY_CEILING_PER_PO
  const costLimit = args.supplierMaxCostCents ?? DEFAULT_COST_CEILING_CENTS_PER_PO
  if (args.totalQty > qtyLimit) return { ok: false, reason: 'QTY_CEILING_EXCEEDED' }
  if (args.totalCostCents > costLimit) return { ok: false, reason: 'COST_CEILING_EXCEEDED' }
  return { ok: true }
}

// ─── Main entry point ─────────────────────────────────────────────

/** Per product: its undeleted draft POs (DRAFT / REVIEW) and the units each holds, matched by productId or, for lines
 *  without one, by SKU. A product with no draft is not in the map. */
export async function draftOrdersOf(recs: ReadonlyArray<{ productId: string; sku: string }>): Promise<Map<string, GapOrder[]>> {
  const out = new Map<string, GapOrder[]>()
  if (recs.length === 0) return out
  const lines = await prisma.purchaseOrderItem.findMany({
    where: {
      OR: [{ productId: { in: recs.map((r) => r.productId) } }, { sku: { in: recs.map((r) => r.sku) } }],
      purchaseOrder: { status: { in: [...DRAFT_PO_STATUSES] }, deletedAt: null },
    },
    select: {
      productId: true, sku: true, quantityOrdered: true,
      purchaseOrder: { select: { id: true, poNumber: true, status: true, supplierId: true } },
    },
  })
  const productBySku = new Map(recs.map((r) => [r.sku, r.productId]))
  for (const line of lines) {
    const productId = line.productId ?? productBySku.get(line.sku)
    if (!productId) continue
    const po = line.purchaseOrder
    const orders = out.get(productId) ?? []
    const same = orders.find((o) => o.purchaseOrderId === po.id)
    if (same) same.remainingUnits += line.quantityOrdered
    else orders.push({ purchaseOrderId: po.id, poNumber: po.poNumber, status: po.status, supplierId: po.supplierId, remainingUnits: line.quantityOrdered, countsAsSupply: false })
    out.set(productId, orders)
  }
  return out
}

/**
 * What a robot orders of one suggestion: 0 when the drafts cover the need, else the rest on a draft of its own. It
 * never changes a draft that exists (order-gap.ts `leaveDrafts`). `offer` = the supplier's minimum and case pack.
 */
export function robotOrderQuantity(
  need: number, drafts: ReadonlyArray<GapOrder>, offer: { moq: number | null; casePack: number | null } | null,
): number {
  return orderGap({
    needsReorder: true, reorderQuantity: need, preferredSupplierId: null, isManufactured: false,
    moq: offer?.moq ?? null, casePack: offer?.casePack ?? null, openOrders: drafts, leaveDrafts: true,
  }).ask
}

export async function runAutoPoSweep(args: {
  triggeredBy: 'cron' | 'manual'
  dryRun?: boolean
}): Promise<AutoPoSummary> {
  const dryRun = args.dryRun ?? false
  // RP-3 — with the switch off a real run makes nothing, not even a run log row. A dry run still previews.
  if (!dryRun && !autoPoSwitchInThisProcess().on) throw new AutoPoSwitchOffError()
  const startedAt = new Date()

  // Open a run-log row up front so we can attribute counts/errors.
  const runLog = await prisma.autoPoRunLog.create({
    data: {
      startedAt,
      triggeredBy: args.triggeredBy,
      dryRun,
    },
    select: { id: true },
  })

  const counters = {
    eligibleCount: 0,
    posCreated: 0,
    totalUnitsCreated: 0,
    totalCostCentsCreated: 0,
    declinedNoOptIn: 0,
    declinedQtyCeiling: 0,
    declinedCostCeiling: 0,
    declinedPerProductOptOut: 0,
    errorCount: 0,
  }
  const createdPoIds: string[] = []
  const notes: string[] = []
  // RP-3c — per supplier, the PO and what happened to each line.
  const details = new Map<string, AutoPoSupplierDetail>()

  try {
    // Replenishment plan R5 — order only from numbers computed this minute,
    // with the canonical inputs. If the recompute fails, no PO is made.
    try {
      const r = await recomputeStoredRecommendations()
      notes.push(`recomputed ${r.products} suggestion(s) first; ${r.stored} stored`)
    } catch (err) {
      counters.errorCount++
      notes.push(`stopped: the suggestions could not be recomputed (${err instanceof Error ? err.message : String(err)}); no PO made`)
      logger.error('auto-po: recompute failed, sweep stopped', { error: err instanceof Error ? err.message : String(err) })
      await finalizeRun(runLog.id, counters, createdPoIds, notes)
      return summary(runLog.id, args.triggeredBy, dryRun, counters, createdPoIds, notes, details)
    }

    // 1. Fetch ACTIVE recommendations matching basic shape.
    const recs = await prisma.replenishmentRecommendation.findMany({
      where: {
        status: 'ACTIVE',
        urgency: { in: ['CRITICAL', 'HIGH'] },
        needsReorder: true,
        preferredSupplierId: { not: null },
        isManufactured: false,
      },
      select: {
        id: true,
        productId: true,
        sku: true,
        reorderQuantity: true,
        unitCostCents: true,
        unitCostCurrency: true,
        fxRateUsed: true,
        preferredSupplierId: true,
        isManufactured: true,
      },
    })
    counters.eligibleCount = recs.length
    if (recs.length === 0) {
      await finalizeRun(runLog.id, counters, createdPoIds, notes)
      return summary(runLog.id, args.triggeredBy, dryRun, counters, createdPoIds, notes, details)
    }

    // 2. Resolve per-product opt-out via ReplenishmentRule.
    const ruleByProduct = new Map<string, { autoTriggerEnabled: boolean }>()
    const rules = await prisma.replenishmentRule.findMany({
      where: { productId: { in: recs.map((r) => r.productId) } },
      select: { productId: true, autoTriggerEnabled: true },
    })
    for (const r of rules) ruleByProduct.set(r.productId, r)

    // Filter out per-product opt-outs (default-on so missing rule = allowed).
    // RP-3c — lines skipped before the supplier grouping, attached to their supplier below.
    const earlySkips: Array<{ rec: RecRow; reason: AutoPoSkipReason }> = []
    const afterProductOptOut: RecRow[] = []
    for (const rec of recs) {
      const rule = ruleByProduct.get(rec.productId)
      if (rule && rule.autoTriggerEnabled === false) {
        counters.declinedPerProductOptOut++
        earlySkips.push({ rec: rec as RecRow, reason: 'PER_PRODUCT_OPT_OUT' })
        continue
      }
      afterProductOptOut.push(rec as RecRow)
    }

    // Shared stock step 7b — a product that sells from another business's pool is that lender's to restock.
    // A recommendation made before its switch stays ACTIVE but is never ordered here (§8.1 item 4). Noted, not
    // counted: the counters are this run log's columns.
    const pooled = await pooledProductIds(prisma, afterProductOptOut.map((r) => r.productId))
    if (pooled.ids.size > 0) {
      const skipped = afterProductOptOut.filter((r) => pooled.ids.has(r.productId))
      for (const rec of skipped) earlySkips.push({ rec, reason: 'SHARED_STOCK' })
      notes.push(`${skipped.length} recommendation(s) skipped: the product sells from shared stock of ${pooled.lenders.join(', ')}, who restocks it (${skipped.map((r) => r.sku).join(', ')})`)
      afterProductOptOut.splice(0, afterProductOptOut.length, ...afterProductOptOut.filter((r) => !pooled.ids.has(r.productId)))
    }

    // Replenishment plan R2 — units already on a draft (DRAFT or REVIEW) are not ordered twice: a draft that covers
    // the need skips the product, a smaller one leaves the rest to order. Noted, not counted, like the pool skip above.
    const drafts = await draftOrdersOf(afterProductOptOut)
    if (drafts.size > 0) {
      const drafted = afterProductOptOut.filter((r) => drafts.has(r.productId))
      const offers = await prisma.supplierProduct.findMany({
        where: { OR: drafted.map((r) => ({ productId: r.productId, supplierId: r.preferredSupplierId! })) },
        select: { productId: true, supplierId: true, moq: true, casePack: true },
      })
      const covered: RecRow[] = []
      const part: string[] = []
      const toOrder = afterProductOptOut.flatMap((r) => {
        const held = drafts.get(r.productId)
        if (!held) return [r]
        const offer = offers.find((o) => o.productId === r.productId && o.supplierId === r.preferredSupplierId) ?? null
        const quantity = robotOrderQuantity(r.reorderQuantity, held, offer)
        if (quantity === 0) {
          covered.push(r)
          return []
        }
        if (quantity !== r.reorderQuantity) part.push(`${r.sku}: ${quantity} of ${r.reorderQuantity}`)
        return [{ ...r, reorderQuantity: quantity }]
      })
      for (const rec of covered) earlySkips.push({ rec, reason: 'DRAFT_PO_EXISTS' })
      if (covered.length > 0) notes.push(`${covered.length} recommendation(s) skipped: a draft PO already holds the units (${covered.map((r) => r.sku).join(', ')})`)
      if (part.length > 0) notes.push(`${part.length} recommendation(s): a draft PO holds a part, only the rest is ordered (${part.join(', ')})`)
      afterProductOptOut.splice(0, afterProductOptOut.length, ...toOrder)
    }

    // 3. Group by supplier.
    const bySupplier = new Map<string, RecRow[]>()
    for (const rec of afterProductOptOut) {
      const sid = rec.preferredSupplierId!
      const arr = bySupplier.get(sid) ?? []
      arr.push(rec)
      bySupplier.set(sid, arr)
    }

    // 4. Resolve supplier policies for everyone in the candidate set (and for the
    //    suppliers whose lines were all skipped above, so the detail names them).
    const supplierIds = [...new Set(recs.map((r) => r.preferredSupplierId!))]
    const suppliers = await prisma.supplier.findMany({
      where: { id: { in: supplierIds } },
      select: {
        id: true,
        name: true,
        autoTriggerEnabled: true,
        autoTriggerMaxQtyPerPo: true,
        autoTriggerMaxCostCentsPerPo: true,
        defaultCurrency: true,
      },
    })
    const supplierById = new Map<string, SupplierPolicy>(suppliers.map((s) => [s.id, s]))
    for (const sid of supplierIds) details.set(sid, newSupplierDetail(sid, supplierById.get(sid) ?? null))
    for (const skip of earlySkips) details.get(skip.rec.preferredSupplierId!)?.lines.push(lineDecision(skip.rec, skip.reason))

    // 5. For each supplier-group, gate + ceiling-check + create one PO.
    for (const [supplierId, group] of bySupplier) {
      const supplier = supplierById.get(supplierId)
      const detail = details.get(supplierId)!
      const decline = (reason: AutoPoSkipReason, decision: 'DECLINED' | 'FAILED' = 'DECLINED') => {
        detail.decision = decision
        detail.declineReason = reason
        for (const rec of group) detail.lines.push(lineDecision(rec, reason))
      }
      if (!supplier || !supplier.autoTriggerEnabled) {
        counters.declinedNoOptIn += group.length
        decline('NO_SUPPLIER_OPT_IN')
        continue
      }

      // Recompute totals at apply time (prices may have shifted since
      // recommendation generation).
      const totalQty = group.reduce((s, r) => s + r.reorderQuantity, 0)
      const totalCostCents = group.reduce(
        (s, r) => s + (r.unitCostCents ?? 0) * r.reorderQuantity,
        0,
      )

      // R.15 — Convert totalCostCents to EUR before the ceiling check.
      // Cost ceilings (autoTriggerMaxCostCentsPerPo + the env default
      // NEXUS_AUTO_PO_COST_CEILING_CENTS_DEFAULT) are EUR-denominated.
      // Without this conversion, a non-EUR supplier's totalCostCents
      // (e.g. 7800 CNY-cents ≈ €100) is compared against the ceiling
      // as if it were 7800 EUR-cents, declining valid POs.
      //
      // Per-rec conversion (not bulk) because recs in a group can in
      // principle have different fxRateUsed snapshots even for the
      // same supplier (recs span generation runs). Sum the converted
      // values for the ceiling.
      let totalCostCentsEur = 0
      let fxFailed = false
      for (const r of group) {
        const eur = convertCostToEur({
          amountCents: (r.unitCostCents ?? 0) * r.reorderQuantity,
          currency: r.unitCostCurrency,
          fxRate: r.fxRateUsed != null ? Number(r.fxRateUsed) : null,
        })
        if (eur == null) {
          fxFailed = true
          break
        }
        totalCostCentsEur += eur
      }
      if (fxFailed) {
        // Conservative: decline rather than potentially overshoot the
        // ceiling. The operator will see this in the run log and can
        // either set Supplier.defaultCurrency='EUR' on the rec or
        // wait for the next forecast pass to repopulate fxRateUsed.
        counters.declinedCostCeiling += group.length
        decline('FX_RATE_MISSING')
        notes.push(
          `${supplier.name}: declined (FX_RATE_MISSING — non-EUR rec without fxRateUsed; cannot validate ceiling)`,
        )
        continue
      }

      const fit = fitsCeilings({
        totalQty,
        totalCostCents: totalCostCentsEur,
        supplierMaxQty: supplier.autoTriggerMaxQtyPerPo,
        supplierMaxCostCents: supplier.autoTriggerMaxCostCentsPerPo,
      })
      if (fit.ok === false) {
        if (fit.reason === 'QTY_CEILING_EXCEEDED') counters.declinedQtyCeiling += group.length
        else counters.declinedCostCeiling += group.length
        decline(fit.reason)
        notes.push(
          `${supplier.name}: declined (${fit.reason}, qty=${totalQty}, costEur=${totalCostCentsEur}c, costSupplier=${totalCostCents}c)`,
        )
        continue
      }

      const plannedPo = {
        id: null as string | null,
        status: 'DRAFT' as const,
        lines: group.length,
        totalQty,
        totalCostCents,
        currencyCode: supplier.defaultCurrency ?? 'EUR',
        totalCostCentsEur,
      }
      if (dryRun) {
        detail.decision = 'WOULD_CREATE'
        detail.po = plannedPo
        for (const rec of group) detail.lines.push(lineDecision(rec, null))
        notes.push(
          `${supplier.name}: would create PO (${group.length} lines, ${totalQty} units, ${totalCostCentsEur}c EUR / ${totalCostCents}c supplier)`,
        )
        // Count as "created" in summary so the preview accurately
        // shows what the real run would do.
        counters.posCreated++
        counters.totalUnitsCreated += totalQty
        // Counter is in EUR-cents so sums across multi-currency
        // suppliers are comparable.
        counters.totalCostCentsCreated += totalCostCentsEur
        continue
      }

      try {
        // The suggestions and their order in one transaction: a second sweep at the same moment finds them taken.
        const { order: po } = await prisma.$transaction(async (tx) => {
          const taken = await tx.replenishmentRecommendation.updateMany({
            where: { id: { in: group.map((r) => r.id) }, status: 'ACTIVE' },
            data: { status: 'ACTED', actedAt: new Date(), actedByUserId: null },
          })
          if (taken.count !== group.length) throw new Error('a suggestion was ordered or dismissed in the meantime')
          const currency = (supplier.defaultCurrency ?? 'EUR').toUpperCase()
          const made = await makeOrder({
            source: 'ROBOT', supplierId, currencyCode: currency, createdBy: 'auto-replenishment',
            remark: `Auto-created by R.6 cron at ${new Date().toISOString()} from ${group.length} CRITICAL/HIGH recommendation(s).`,
            // A suggestion's cost can be the product's own, in euro. In an order in dollars that is no price: then the
            // supplier's price counts, and 0 says "not known".
            lines: group.map((rec) => ({
              productId: rec.productId, sku: rec.sku, quantity: rec.reorderQuantity,
              unitCostCents: (rec.unitCostCurrency ?? 'EUR').toUpperCase() === currency ? rec.unitCostCents : null,
            })),
          }, tx)
          await tx.replenishmentRecommendation.updateMany({ where: { id: { in: group.map((r) => r.id) } }, data: { resultingPoId: made.order.id } })
          return made
        }, { maxWait: 10_000, timeout: 30_000 })
        announceOrder(po)
        createdPoIds.push(po.id)
        detail.decision = 'CREATED'
        detail.po = { ...plannedPo, id: po.id, totalCostCents: po.totalCents }
        for (const rec of group) detail.lines.push(lineDecision(rec, null))
        counters.posCreated++
        counters.totalUnitsCreated += totalQty
        // Counter is in EUR-cents so sums across multi-currency
        // suppliers are comparable.
        counters.totalCostCentsCreated += totalCostCentsEur
      } catch (err) {
        counters.errorCount++
        decline('PO_CREATE_FAILED', 'FAILED')
        notes.push(`${supplier.name}: PO create failed — ${err instanceof Error ? err.message : String(err)}`)
        logger.error('auto-po: PO create failed', {
          supplierId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    // 6. The bell, for a run of the night. Who presses "Run now" reads the answer on the page.
    if (!dryRun && args.triggeredBy === 'cron' && counters.posCreated > 0) {
      try {
        await tellOfDrafts(startedAt, { orders: counters.posCreated, pieces: counters.totalUnitsCreated, runLogId: runLog.id })
      } catch (err) {
        // The orders stand; that nobody was told is said in the run log and in the log of the server.
        notes.push('the notice for the team could not be saved')
        logger.error('auto-po: the notice could not be saved', { runLogId: runLog.id, error: err instanceof Error ? err.message : String(err) })
      }
    }
  } catch (err) {
    counters.errorCount++
    notes.push(`fatal: ${err instanceof Error ? err.message : String(err)}`)
    logger.error('auto-po: fatal', { error: err instanceof Error ? err.message : String(err) })
  }

  await finalizeRun(runLog.id, counters, createdPoIds, notes)
  return summary(runLog.id, args.triggeredBy, dryRun, counters, createdPoIds, notes, details)
}

/**
 * The bell for the people of this business who may send orders to suppliers: the owners, and whoever has the right to make an order. Once
 * a night for each of them: the id is made of the business, the night and the person, so a run that comes twice rings once. No cost in it
 * (everybody who may make orders reads it, also without the money right), and no mail.
 */
async function tellOfDrafts(night: Date, made: { orders: number; pieces: number; runLogId: string }): Promise<void> {
  const workspaceId = workspaceIdForQuery()
  const people = await prisma.workspaceMembership.findMany({
    where: { workspaceId, status: 'active', user: { status: 'active' }, roles: { some: { role: { OR: [{ key: 'OWNER' }, { permissions: { has: FEATURES.poCreate } }] } } } },
    select: { userId: true },
  })
  const one = made.orders === 1
  await prisma.notification.createMany({
    skipDuplicates: true,
    data: people.map(({ userId }) => ({
      id: `auto-po-${createHash('sha256').update(JSON.stringify([workspaceId, night.toISOString().slice(0, 10), userId])).digest('hex')}`,
      userId, type: 'auto-po-drafts', severity: 'info',
      title: `${made.orders} ${one ? 'order to a supplier was' : 'orders to suppliers were'} made in the night`,
      body: `${made.pieces} ${made.pieces === 1 ? 'piece' : 'pieces'}. Nothing was sent yet. Look at ${one ? 'it' : 'them'} in Purchase orders › To send.`,
      entityType: 'AutoPoRunLog', entityId: made.runLogId,
      // A bare path: the bell's router adds the business prefix.
      href: '/fulfillment/replenishment/purchase-orders?view=to-send',
    })),
  })
}

function lineDecision(rec: RecRow, skipReason: AutoPoSkipReason | null): AutoPoLineDecision {
  return {
    recommendationId: rec.id,
    productId: rec.productId,
    sku: rec.sku,
    quantity: rec.reorderQuantity,
    unitCostCents: rec.unitCostCents,
    currency: rec.unitCostCurrency,
    decision: skipReason ? 'SKIP' : 'ORDER',
    skipReason,
  }
}

function newSupplierDetail(supplierId: string, supplier: SupplierPolicy | null): AutoPoSupplierDetail {
  const ownQty = supplier?.autoTriggerMaxQtyPerPo ?? null
  const ownCost = supplier?.autoTriggerMaxCostCentsPerPo ?? null
  return {
    supplierId,
    supplierName: supplier?.name ?? null,
    optedIn: !!supplier?.autoTriggerEnabled,
    ceilings: {
      maxQtyPerPo: ownQty ?? DEFAULT_QTY_CEILING_PER_PO,
      maxQtySource: ownQty != null ? 'supplier' : 'default',
      maxCostCentsEurPerPo: ownCost ?? DEFAULT_COST_CEILING_CENTS_PER_PO,
      maxCostSource: ownCost != null ? 'supplier' : 'default',
    },
    decision: 'NOTHING_TO_ORDER',
    declineReason: null,
    po: null,
    lines: [],
  }
}

async function finalizeRun(
  id: string,
  counters: any,
  createdPoIds: string[],
  notes: string[],
): Promise<void> {
  await prisma.autoPoRunLog.update({
    where: { id },
    data: {
      finishedAt: new Date(),
      ...counters,
      createdPoIds,
      notes: notes.length > 0 ? notes.join('\n') : null,
    },
  })
}

function summary(
  runLogId: string,
  triggeredBy: 'cron' | 'manual',
  dryRun: boolean,
  counters: any,
  createdPoIds: string[],
  notes: string[],
  details: Map<string, AutoPoSupplierDetail>,
): AutoPoSummary {
  return {
    runLogId,
    triggeredBy,
    dryRun,
    ...counters,
    createdPoIds,
    notes: [...notes],
    suppliers: [...details.values()],
  }
}

export async function getAutoPoStatus() {
  const last = await prisma.autoPoRunLog.findFirst({
    orderBy: { startedAt: 'desc' },
  })
  return {
    lastRun: last,
    defaultQtyCeiling: DEFAULT_QTY_CEILING_PER_PO,
    defaultCostCeilingCents: DEFAULT_COST_CEILING_CENTS_PER_PO,
    triggerUrgencies: AUTO_TRIGGER_URGENCIES,
  }
}

/**
 * RP-3d — the auto-PO switch and the ceilings, for the status read. Read only: nothing in Nexus writes the env flag.
 * The cron runs in the scheduler, so its published flag decides whether the cron starts; a manual real run checks
 * this (API) process's value.
 */
export async function readAutoPoControls(live: LiveProcesses) {
  const scheduler = readFlag(live, 'scheduler', AUTO_PO_SWITCH_FLAG, 'env.scheduler')
  const apiProcess = autoPoSwitchInThisProcess()
  const optedIn = await prisma.supplier.findMany({
    where: { autoTriggerEnabled: true },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, autoTriggerMaxQtyPerPo: true, autoTriggerMaxCostCentsPerPo: true, autoTriggerEventPrep: true },
  })
  return {
    env: {
      flag: AUTO_PO_SWITCH_FLAG,
      /** The cron's switch: on unless the scheduler's value is '0'. Null when the scheduler has not reported. */
      cronOn: scheduler.known ? scheduler.raw !== '0' : null,
      scheduler: scheduler.known
        ? { value: scheduler.raw, on: scheduler.raw !== '0' }
        : { value: null, on: null, unknown: scheduler.unknown },
      /** A manual real run (POST …/auto-po/run without dryRun) refuses when this is off. */
      apiProcess: { value: apiProcess.value, on: apiProcess.on },
      writable: false,
      note: `${AUTO_PO_SWITCH_FLAG} is set in the server environment; nothing in Nexus changes it.`,
    },
    ceilings: {
      defaultQtyPerPo: DEFAULT_QTY_CEILING_PER_PO,
      defaultQtyFlag: 'NEXUS_AUTO_PO_QTY_CEILING_DEFAULT',
      defaultCostCentsEurPerPo: DEFAULT_COST_CEILING_CENTS_PER_PO,
      defaultCostFlag: 'NEXUS_AUTO_PO_COST_CEILING_CENTS_DEFAULT',
      optedInSuppliers: optedIn.map((s) => ({
        supplierId: s.id,
        name: s.name,
        maxQtyPerPo: s.autoTriggerMaxQtyPerPo ?? DEFAULT_QTY_CEILING_PER_PO,
        maxQtySource: s.autoTriggerMaxQtyPerPo != null ? 'supplier' as const : 'default' as const,
        maxCostCentsEurPerPo: s.autoTriggerMaxCostCentsPerPo ?? DEFAULT_COST_CEILING_CENTS_PER_PO,
        maxCostSource: s.autoTriggerMaxCostCentsPerPo != null ? 'supplier' as const : 'default' as const,
        eventPrep: s.autoTriggerEventPrep,
      })),
    },
  }
}
