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

import { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { pooledProductIds } from './stock-pool/pool-demand.js'
import { DRAFT_PO_STATUSES } from './atp.service.js'
import { recomputeStoredRecommendations } from './replenishment/suggestions.service.js'
import { logger } from '../utils/logger.js'
import { publishPoEvent } from './po-events.service.js'
import {
  attachPoToRecommendation,
} from './replenishment-recommendation.service.js'
import { convertCostToEur } from './replenishment-math.service.js'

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

/** Products with an undeleted PO line in a draft status (DRAFT / REVIEW),
 *  matched by productId or, for lines without one, by SKU. */
export async function productsWithDraftPo(recs: Array<{ productId: string; sku: string }>): Promise<Set<string>> {
  if (recs.length === 0) return new Set()
  const lines = await prisma.purchaseOrderItem.findMany({
    where: {
      OR: [{ productId: { in: recs.map((r) => r.productId) } }, { sku: { in: recs.map((r) => r.sku) } }],
      purchaseOrder: { status: { in: [...DRAFT_PO_STATUSES] }, deletedAt: null },
    },
    select: { productId: true, sku: true },
  })
  const ids = new Set(lines.map((l) => l.productId).filter((id): id is string => id != null))
  const skus = new Set(lines.map((l) => l.sku))
  return new Set(recs.filter((r) => ids.has(r.productId) || skus.has(r.sku)).map((r) => r.productId))
}

/** The recommendations whose product has no draft PO. */
export function dropProductsWithDraftPo<T extends { productId: string }>(recs: T[], drafting: Set<string>): T[] {
  return recs.filter((r) => !drafting.has(r.productId))
}

export async function runAutoPoSweep(args: {
  triggeredBy: 'cron' | 'manual'
  dryRun?: boolean
}): Promise<AutoPoSummary> {
  const dryRun = args.dryRun ?? false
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
      return summary(runLog.id, args.triggeredBy, dryRun, counters, createdPoIds)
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
      return summary(runLog.id, args.triggeredBy, dryRun, counters, createdPoIds)
    }

    // 2. Resolve per-product opt-out via ReplenishmentRule.
    const ruleByProduct = new Map<string, { autoTriggerEnabled: boolean }>()
    const rules = await prisma.replenishmentRule.findMany({
      where: { productId: { in: recs.map((r) => r.productId) } },
      select: { productId: true, autoTriggerEnabled: true },
    })
    for (const r of rules) ruleByProduct.set(r.productId, r)

    // Filter out per-product opt-outs (default-on so missing rule = allowed).
    const afterProductOptOut: RecRow[] = []
    for (const rec of recs) {
      const rule = ruleByProduct.get(rec.productId)
      if (rule && rule.autoTriggerEnabled === false) {
        counters.declinedPerProductOptOut++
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
      notes.push(`${skipped.length} recommendation(s) skipped: the product sells from shared stock of ${pooled.lenders.join(', ')}, who restocks it (${skipped.map((r) => r.sku).join(', ')})`)
      afterProductOptOut.splice(0, afterProductOptOut.length, ...afterProductOptOut.filter((r) => !pooled.ids.has(r.productId)))
    }

    // Replenishment plan R2 — a product with a PO still in DRAFT or REVIEW is
    // already being ordered: the robot never drafts a second one. Noted, not
    // counted, like the pool skip above.
    const drafting = await productsWithDraftPo(afterProductOptOut)
    if (drafting.size > 0) {
      const skipped = afterProductOptOut.filter((r) => drafting.has(r.productId))
      notes.push(`${skipped.length} recommendation(s) skipped: a draft PO already exists (${skipped.map((r) => r.sku).join(', ')})`)
      afterProductOptOut.splice(0, afterProductOptOut.length, ...dropProductsWithDraftPo(afterProductOptOut, drafting))
    }

    // 3. Group by supplier.
    const bySupplier = new Map<string, RecRow[]>()
    for (const rec of afterProductOptOut) {
      const sid = rec.preferredSupplierId!
      const arr = bySupplier.get(sid) ?? []
      arr.push(rec)
      bySupplier.set(sid, arr)
    }

    // 4. Resolve supplier policies for everyone in the candidate set.
    const supplierIds = [...bySupplier.keys()]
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

    // 5. For each supplier-group, gate + ceiling-check + create one PO.
    for (const [supplierId, group] of bySupplier) {
      const supplier = supplierById.get(supplierId)
      if (!supplier || !supplier.autoTriggerEnabled) {
        counters.declinedNoOptIn += group.length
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
        notes.push(
          `${supplier.name}: declined (${fit.reason}, qty=${totalQty}, costEur=${totalCostCentsEur}c, costSupplier=${totalCostCents}c)`,
        )
        continue
      }

      if (dryRun) {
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
        const po = await prisma.purchaseOrder.create({
          data: {
            poNumber: `AUTO-${Date.now()}-${supplierId.slice(-6)}`,
            supplierId,
            status: 'DRAFT',
            // PO.totalCents stays in supplier currency so it matches
            // sum(PurchaseOrderItem.unitCostCents). EUR ceiling check
            // already happened above.
            totalCents: totalCostCents,
            currencyCode: supplier.defaultCurrency ?? 'EUR',
            createdBy: 'auto-replenishment',
            notes: `Auto-created by R.6 cron at ${new Date().toISOString()} from ${group.length} CRITICAL/HIGH recommendation(s).`,
            items: {
              create: group.map((rec) => ({
                productId: rec.productId,
                sku: rec.sku,
                quantityOrdered: rec.reorderQuantity,
                unitCostCents: rec.unitCostCents,
              })),
            },
          },
          select: { id: true, poNumber: true },
        })
        createdPoIds.push(po.id)
        counters.posCreated++
        counters.totalUnitsCreated += totalQty
        // Counter is in EUR-cents so sums across multi-currency
        // suppliers are comparable.
        counters.totalCostCentsCreated += totalCostCentsEur
        // FB-2 — the same po.created the manual create path publishes, so the PO pages refresh.
        publishPoEvent({ type: 'po.created', poId: po.id, poNumber: po.poNumber, ts: Date.now() })

        // Link recs to the PO (status → ACTED).
        for (const rec of group) {
          await attachPoToRecommendation({
            recommendationId: rec.id,
            poId: po.id,
            userId: null,
          }).catch((err) => {
            logger.warn('auto-po: attach failed', {
              recId: rec.id,
              poId: po.id,
              error: err instanceof Error ? err.message : String(err),
            })
          })
        }
      } catch (err) {
        counters.errorCount++
        notes.push(`${supplier.name}: PO create failed — ${err instanceof Error ? err.message : String(err)}`)
        logger.error('auto-po: PO create failed', {
          supplierId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    // 6. Notification on real-run with non-zero creations.
    if (!dryRun && counters.posCreated > 0) {
      // Use prisma.notification only if the model exists. Soft-fail
      // otherwise — the run log + the POs themselves are the audit.
      try {
        await (prisma as any).notification?.create?.({
          data: {
            kind: 'AUTO_PO_BATCH',
            title: `${counters.posCreated} draft PO${counters.posCreated === 1 ? '' : 's'} created overnight`,
            body: `${counters.totalUnitsCreated} units, ${(counters.totalCostCentsCreated / 100).toFixed(2)} EUR. Review at /fulfillment/inbound.`,
            severity: 'INFO',
          },
        })
      } catch {
        // Notification model may not exist or shape differs; soft-fail.
      }
    }
  } catch (err) {
    counters.errorCount++
    notes.push(`fatal: ${err instanceof Error ? err.message : String(err)}`)
    logger.error('auto-po: fatal', { error: err instanceof Error ? err.message : String(err) })
  }

  await finalizeRun(runLog.id, counters, createdPoIds, notes)
  return summary(runLog.id, args.triggeredBy, dryRun, counters, createdPoIds)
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
): AutoPoSummary {
  return {
    runLogId,
    triggeredBy,
    dryRun,
    ...counters,
    createdPoIds,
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
