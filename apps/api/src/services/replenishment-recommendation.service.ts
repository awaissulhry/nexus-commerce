/**
 * R.3 — Replenishment recommendation persistence service.
 *
 * Diff-aware writes: every /replenishment GET computes fresh
 * suggestions; this service writes a new ReplenishmentRecommendation
 * row only when the recommendation actually changed (urgency,
 * reorderQuantity, effectiveStock by ≥1, or needsReorder flip). On
 * no-op reloads we re-use the existing ACTIVE row's id.
 *
 * Lifecycle:
 *   ACTIVE → SUPERSEDED   when a newer recommendation replaces it
 *   ACTIVE → ACTED        when an operator creates a PO/WO from it
 *   ACTIVE → DISMISSED    operator dismissal (R.5 polish wires the UI)
 *
 * Concurrency: a partial unique index on (productId) WHERE status=
 * 'ACTIVE' is the safety net. If two requests race to insert ACTIVE
 * for the same product, one wins, the other gets P2002 and we retry
 * the supersede-then-insert flow once.
 */

import prisma from '../db.js'
import { Prisma } from '@prisma/client'
import { logger } from '../utils/logger.js'

export type Urgency = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
export type VelocitySource = 'FORECAST' | 'TRAILING_VELOCITY'
export type RecStatus = 'ACTIVE' | 'SUPERSEDED' | 'ACTED' | 'DISMISSED' | 'EXPIRED'

export interface RecommendationInput {
  productId: string
  sku: string
  velocity: number
  velocitySource: VelocitySource
  leadTimeDays: number
  leadTimeSource: string
  safetyDays: number
  totalAvailable: number
  inboundWithinLeadTime: number
  effectiveStock: number
  reorderPoint: number
  reorderQuantity: number
  daysOfStockLeft: number | null
  urgency: Urgency
  needsReorder: boolean
  preferredSupplierId: string | null
  isManufactured: boolean
  // R.4 — math snapshot (audit trail)
  safetyStockUnits?: number | null
  eoqUnits?: number | null
  constraintsApplied?: string[]
  unitCostCents?: number | null
  // R.14 — urgency provenance (R.13 added 'EVENT')
  urgencySource?: 'GLOBAL' | 'CHANNEL' | 'EVENT' | null
  worstChannelKey?: string | null
  worstChannelDaysOfCover?: number | null
  // R.11 — σ_LT applied at generation
  leadTimeStdDevDays?: number | null
  // R.13 — event-prep audit
  prepEventId?: string | null
  prepExtraUnits?: number | null
  // R.15 — FX audit
  unitCostCurrency?: string | null
  fxRateUsed?: number | null
  // R.17 — substitution audit
  rawVelocity?: number | null
  substitutionAdjustedDelta?: number | null
  // R.19 — landed-cost audit
  freightCostPerUnitCents?: number | null
  landedCostPerUnitCents?: number | null
  // R.8 — Amazon FBA Restock cross-check audit
  amazonRecommendedQty?: number | null
  amazonDeltaPct?: number | null
  amazonReportAsOf?: Date | null
}

export interface ActiveRecommendationLite {
  id: string
  productId: string
  urgency: string
  reorderQuantity: number
  effectiveStock: number
  needsReorder: boolean
  // R.14 — included in the diff so a per-channel crisis appearing
  // (or its provenance flipping GLOBAL ↔ CHANNEL) forces a rewrite
  // even when urgency/qty/stock/needsReorder are unchanged.
  urgencySource: string | null
  worstChannelKey: string | null
  worstChannelDaysOfCover: number | null
}

/**
 * Pure function: defensively clamp the three stock-related fields
 * to ≥0 before persistence. The math service receives effectiveStock
 * downstream (via the route handler that builds a RecommendationInput);
 * if a large order clears stock between recommendation generation and
 * persistence, those fields could land negative, causing the math
 * service to compute incorrect reorder points / EOQs.
 *
 * The clamp is safe because every downstream consumer treats stock
 * as a non-negative quantity by convention:
 *   - effectiveStock = totalAvailable + inboundWithinLeadTime
 *   - reorderPoint / EOQ assume stock ≥ 0
 *   - daysOfStockLeft = effectiveStock / velocity (negative meaningless)
 *
 * Intentionally NOT clamped: reorderPoint, reorderQuantity,
 * daysOfStockLeft — these are downstream computations that the route
 * handler has already finalised; clamping them here would silently
 * mask handler bugs.
 */
export function clampStockInputs<T extends RecommendationInput>(input: T): T {
  return {
    ...input,
    totalAvailable: Math.max(0, input.totalAvailable),
    inboundWithinLeadTime: Math.max(0, input.inboundWithinLeadTime),
    effectiveStock: Math.max(0, input.effectiveStock),
  }
}

/**
 * Pure function: did the recommendation change vs the current
 * ACTIVE row? Returns false (no write needed) when prev exists and
 * the operationally meaningful fields all match. effectiveStock
 * compares with `< 1` tolerance so a 0-unit fluctuation doesn't
 * generate spam — anything ≥1 unit is meaningful.
 */
export function recommendationChanged(
  prev: ActiveRecommendationLite | null,
  next: RecommendationInput,
): boolean {
  if (prev == null) return true
  if (prev.urgency !== next.urgency) return true
  if (prev.reorderQuantity !== next.reorderQuantity) return true
  if (Math.abs(prev.effectiveStock - next.effectiveStock) >= 1) return true
  if (prev.needsReorder !== next.needsReorder) return true
  // R.14 — channel-urgency provenance is a meaningful signal change.
  // Without these, pre-R.14 ACTIVE rows never got rewritten when the
  // engine started populating these fields (DB audit found 1/266 with
  // urgencySource set; rest stayed null because urgency/qty/stock/
  // needsReorder didn't change). Including them in the diff means any
  // worstChannelKey appearance/disappearance/flip forces a rewrite.
  if ((prev.urgencySource ?? null) !== (next.urgencySource ?? null)) return true
  if ((prev.worstChannelKey ?? null) !== (next.worstChannelKey ?? null)) return true
  // Don't compare worstChannelDaysOfCover with strict equality — small
  // shifts (28d → 27d) shouldn't generate spam. Only the presence of
  // a worst channel matters for the diff; the cover value flows along
  // as a snapshot.
  return false
}

/**
 * Read every current ACTIVE row for the given productIds in one
 * indexed query.
 */
export async function getActiveRecommendations(
  productIds: string[],
): Promise<Map<string, ActiveRecommendationLite>> {
  const out = new Map<string, ActiveRecommendationLite>()
  if (productIds.length === 0) return out
  const rows = await prisma.replenishmentRecommendation.findMany({
    where: { productId: { in: productIds }, status: 'ACTIVE' },
    select: {
      id: true,
      productId: true,
      urgency: true,
      reorderQuantity: true,
      effectiveStock: true,
      needsReorder: true,
      // R.14 — needed by recommendationChanged() so worstChannelKey
      // / urgencySource appearing or flipping forces a rewrite.
      urgencySource: true,
      worstChannelKey: true,
      worstChannelDaysOfCover: true,
    },
  })
  for (const r of rows) out.set(r.productId, r)
  return out
}

/**
 * Persist one recommendation IF it changed vs the current ACTIVE.
 * Returns the recommendationId of the row that's now ACTIVE for
 * this product (either the newly-inserted one or the existing one
 * we left alone).
 */
// ─── Decisions stick (Replenishment plan R6, PR A7) ─────────────────
/** A dismiss holds this long, unless urgency rises a tier first. */
export const DISMISS_SNOOZE_DAYS = 14
const URGENCY_TIER: Record<string, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 }
const DRAFT_PO = new Set(['DRAFT', 'REVIEW'])
const OPEN_WORK_ORDER = new Set(['PLANNED', 'IN_PROGRESS'])

export interface DecidedRecommendation {
  id: string
  productId: string
  status: string // DISMISSED | ACTED
  urgency: string
  dismissedAt: Date | null
  resultingPoId: string | null
  resultingWorkOrderId: string | null
}

/**
 * Does a person's decision on a product's last suggestion still hold, so no
 * new ACTIVE suggestion should appear? Pure.
 *  - DISMISSED holds until the urgency rises a tier above the dismissed one,
 *    or DISMISS_SNOOZE_DAYS pass.
 *  - ACTED holds while its PO is still a draft (DRAFT / REVIEW, not deleted)
 *    or its work order is open. Once the PO is approved its units count as on
 *    order (atp.service.ts), so the suggestion may come back with true numbers;
 *    a received, cancelled or deleted PO releases it too.
 */
export function decisionStillHolds(
  decided: DecidedRecommendation,
  nextUrgency: string,
  now: Date,
  linked: { poStatus?: string | null; poDeleted?: boolean; workOrderStatus?: string | null },
): boolean {
  if (decided.status === 'DISMISSED') {
    if (!decided.dismissedAt) return false
    if (now.getTime() - decided.dismissedAt.getTime() >= DISMISS_SNOOZE_DAYS * 86_400_000) return false
    return (URGENCY_TIER[nextUrgency] ?? 0) <= (URGENCY_TIER[decided.urgency] ?? 0)
  }
  if (decided.status === 'ACTED') {
    if (decided.resultingPoId) {
      return !linked.poDeleted && linked.poStatus != null && DRAFT_PO.has(linked.poStatus)
    }
    if (decided.resultingWorkOrderId) {
      return linked.workOrderStatus != null && OPEN_WORK_ORDER.has(linked.workOrderStatus)
    }
  }
  return false
}

/**
 * For products with no ACTIVE suggestion: the id of the latest decided row
 * whose decision still holds, keyed by productId.
 */
export async function holdingDecisions(
  inputs: ReadonlyArray<Pick<RecommendationInput, 'productId' | 'urgency'>>,
  now = new Date(),
): Promise<Map<string, string>> {
  return new Map([...(await heldDecisions(inputs, now))].map(([productId, d]) => [productId, d.id] as const))
}

/** A dismissal that still holds: the SKU does not wait for a decision until `until`, or until it turns more urgent. */
export interface DismissalHold {
  recommendationId: string
  dismissedAt: string
  until: string
}

/**
 * The products whose last suggestion is dismissed and still held (decisionStillHolds, the one rule). A product with an
 * ACTIVE suggestion is never one. `urgency` is the canonical one; a filtered or what-if view has no say in when a
 * dismissal ends, so it passes 'LOW' (only the days count: the canonical read stores an ACTIVE row on a rise).
 */
export async function heldDismissals(
  inputs: ReadonlyArray<Pick<RecommendationInput, 'productId' | 'urgency'>>,
  now = new Date(),
): Promise<Map<string, DismissalHold>> {
  const out = new Map<string, DismissalHold>()
  if (inputs.length === 0) return out
  const active = await getActiveRecommendations(inputs.map((i) => i.productId))
  for (const [productId, d] of await heldDecisions(inputs.filter((i) => !active.has(i.productId)), now)) {
    if (d.status !== 'DISMISSED' || !d.dismissedAt) continue
    out.set(productId, {
      recommendationId: d.id,
      dismissedAt: d.dismissedAt.toISOString(),
      until: new Date(d.dismissedAt.getTime() + DISMISS_SNOOZE_DAYS * 86_400_000).toISOString(),
    })
  }
  return out
}

/** The latest decided row per product whose decision still holds. Three batched reads. */
async function heldDecisions(
  inputs: ReadonlyArray<Pick<RecommendationInput, 'productId' | 'urgency'>>,
  now: Date,
): Promise<Map<string, DecidedRecommendation>> {
  const out = new Map<string, DecidedRecommendation>()
  if (inputs.length === 0) return out
  const rows = await prisma.replenishmentRecommendation.findMany({
    where: { productId: { in: inputs.map((i) => i.productId) }, status: { in: ['DISMISSED', 'ACTED'] } },
    orderBy: { generatedAt: 'desc' },
    select: { id: true, productId: true, status: true, urgency: true, dismissedAt: true, actedAt: true, generatedAt: true, resultingPoId: true, resultingWorkOrderId: true },
  })
  const latest = new Map<string, (typeof rows)[number]>()
  const when = (r: (typeof rows)[number]) => (r.dismissedAt ?? r.actedAt ?? r.generatedAt).getTime()
  for (const r of rows) {
    const seen = latest.get(r.productId)
    if (!seen || when(r) > when(seen)) latest.set(r.productId, r)
  }
  if (latest.size === 0) return out
  const poIds = [...latest.values()].map((r) => r.resultingPoId).filter((id): id is string => !!id)
  const woIds = [...latest.values()].map((r) => r.resultingWorkOrderId).filter((id): id is string => !!id)
  const [pos, wos] = await Promise.all([
    poIds.length
      ? prisma.purchaseOrder.findMany({ where: { id: { in: poIds } }, select: { id: true, status: true, deletedAt: true } })
      : Promise.resolve([] as Array<{ id: string; status: string; deletedAt: Date | null }>),
    woIds.length
      ? prisma.workOrder.findMany({ where: { id: { in: woIds } }, select: { id: true, status: true } })
      : Promise.resolve([] as Array<{ id: string; status: string }>),
  ])
  const poById = new Map(pos.map((p) => [p.id, p]))
  const woById = new Map(wos.map((w) => [w.id, w]))
  for (const input of inputs) {
    const d = latest.get(input.productId)
    if (!d) continue
    const po = d.resultingPoId ? poById.get(d.resultingPoId) : undefined
    const wo = d.resultingWorkOrderId ? woById.get(d.resultingWorkOrderId) : undefined
    const holds = decisionStillHolds(d, input.urgency, now, {
      poStatus: po?.status ?? null,
      poDeleted: d.resultingPoId ? !po || po.deletedAt != null : false,
      workOrderStatus: wo?.status ?? null,
    })
    if (holds) out.set(input.productId, d)
  }
  return out
}

export async function persistRecommendationIfChanged(
  rawInput: RecommendationInput,
  prev?: ActiveRecommendationLite | null,
): Promise<{ recommendationId: string; persisted: boolean }> {
  // Defensive clamp before any downstream comparison or persistence.
  // See clampStockInputs() for rationale.
  const input = clampStockInputs(rawInput)

  const current =
    prev !== undefined
      ? prev
      : (await getActiveRecommendations([input.productId])).get(input.productId) ?? null

  if (!recommendationChanged(current, input)) {
    return { recommendationId: current!.id, persisted: false }
  }

  // Replenishment plan R6: no ACTIVE row and a decision that still holds →
  // keep the decision, insert nothing. (The bulk path checks this in one
  // batch and passes prev = null only for products it has cleared.)
  if (!current && prev === undefined) {
    const held = (await holdingDecisions([input])).get(input.productId)
    if (held) return { recommendationId: held, persisted: false }
  }

  // Transaction: supersede old, insert new, link old.supersededById.
  // Retry once on P2002 — the partial unique index will reject a
  // racing concurrent insert.
  const attempt = async (): Promise<{ recommendationId: string }> => {
    return prisma.$transaction(async (tx) => {
      if (current) {
        await tx.replenishmentRecommendation.update({
          where: { id: current.id },
          data: { status: 'SUPERSEDED', supersededAt: new Date() },
        })
      }
      const created = await tx.replenishmentRecommendation.create({
        data: {
          productId: input.productId,
          sku: input.sku,
          velocity: input.velocity,
          velocitySource: input.velocitySource,
          leadTimeDays: input.leadTimeDays,
          leadTimeSource: input.leadTimeSource,
          safetyDays: input.safetyDays,
          totalAvailable: input.totalAvailable,
          inboundWithinLeadTime: input.inboundWithinLeadTime,
          effectiveStock: input.effectiveStock,
          reorderPoint: input.reorderPoint,
          reorderQuantity: input.reorderQuantity,
          daysOfStockLeft: input.daysOfStockLeft,
          urgency: input.urgency,
          needsReorder: input.needsReorder,
          preferredSupplierId: input.preferredSupplierId,
          isManufactured: input.isManufactured,
          status: 'ACTIVE',
          // R.4 — math snapshot
          safetyStockUnits: input.safetyStockUnits ?? null,
          eoqUnits: input.eoqUnits ?? null,
          constraintsApplied: input.constraintsApplied ?? [],
          unitCostCents: input.unitCostCents ?? null,
          // R.14 — urgency provenance
          urgencySource: input.urgencySource ?? null,
          worstChannelKey: input.worstChannelKey ?? null,
          worstChannelDaysOfCover: input.worstChannelDaysOfCover ?? null,
          // R.11 — σ_LT snapshot
          leadTimeStdDevDays: input.leadTimeStdDevDays ?? null,
          // R.13 — event prep
          prepEventId: input.prepEventId ?? null,
          prepExtraUnits: input.prepExtraUnits ?? null,
          // R.15 — FX audit
          unitCostCurrency: input.unitCostCurrency ?? null,
          fxRateUsed: input.fxRateUsed ?? null,
          // R.17 — substitution audit
          rawVelocity: input.rawVelocity ?? null,
          substitutionAdjustedDelta: input.substitutionAdjustedDelta ?? null,
          // R.19 — landed-cost audit
          freightCostPerUnitCents: input.freightCostPerUnitCents ?? null,
          landedCostPerUnitCents: input.landedCostPerUnitCents ?? null,
          // R.8 — Amazon FBA Restock cross-check audit
          amazonRecommendedQty: input.amazonRecommendedQty ?? null,
          amazonDeltaPct: input.amazonDeltaPct ?? null,
          amazonReportAsOf: input.amazonReportAsOf ?? null,
        },
      })
      if (current) {
        await tx.replenishmentRecommendation.update({
          where: { id: current.id },
          data: { supersededById: created.id },
        })
      }
      return { recommendationId: created.id }
    })
  }

  try {
    const r = await attempt()
    return { recommendationId: r.recommendationId, persisted: true }
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      // Concurrent request beat us. Re-read ACTIVE and try once more.
      const refreshed = await getActiveRecommendations([input.productId])
      const fresh = refreshed.get(input.productId) ?? null
      if (!recommendationChanged(fresh, input)) {
        return { recommendationId: fresh!.id, persisted: false }
      }
      const r = await attempt()
      return { recommendationId: r.recommendationId, persisted: true }
    }
    throw err
  }
}

/**
 * Bulk version for the page's typical 1000-product call. Reads all
 * current ACTIVE rows in one query, then loops persistRecommendation-
 * IfChanged so per-product diffs can short-circuit. Total writes
 * scale with the number of *changed* products, not the catalog size.
 */
export async function bulkPersistRecommendationsIfChanged(
  inputs: RecommendationInput[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (inputs.length === 0) return out
  const productIds = inputs.map((i) => i.productId)
  const current = await getActiveRecommendations(productIds)
  // Replenishment plan R6: a dismissed or ordered suggestion stays decided.
  const held = await holdingDecisions(inputs.filter((i) => !current.has(i.productId)))

  let persisted = 0
  for (const input of inputs) {
    const heldId = held.get(input.productId)
    if (heldId) {
      out.set(input.productId, heldId)
      continue
    }
    const prev = current.get(input.productId) ?? null
    try {
      const r = await persistRecommendationIfChanged(input, prev)
      out.set(input.productId, r.recommendationId)
      if (r.persisted) persisted++
    } catch (err) {
      // A single product's persistence failure mustn't block the
      // page render. Log + return the prev id (or skip).
      logger.warn('replenishment-rec: persist failed', {
        productId: input.productId,
        error: err instanceof Error ? err.message : String(err),
      })
      if (prev) out.set(input.productId, prev.id)
    }
  }
  if (persisted > 0) {
    logger.info('replenishment-rec: persisted', { changed: persisted, total: inputs.length })
  }
  return out
}

/**
 * Transition a recommendation to ACTED when an operator creates a
 * PO or WorkOrder from it. Idempotent: re-acting an already-ACTED
 * row updates the override fields but doesn't move state again.
 */
/**
 * Dismiss a recommendation. Status ACTIVE → DISMISSED. Captures
 * dismissal audit (who + when + reason). Idempotent on a non-ACTIVE
 * row — returns the row's current status without mutating.
 *
 * Use cases:
 *   - Operator reviews a CRITICAL rec and decides "we have alternates,
 *     don't need to reorder this one"
 *   - Forecast spike was a one-off (clearance event), shouldn't trigger
 *     standing reorder
 *   - Substitute product covers the demand
 *
 * It holds DISMISS_SNOOZE_DAYS, or until the urgency rises a tier (decisionStillHolds);
 * restoreRecommendations brings it back sooner.
 */
export async function dismissRecommendation(args: {
  recommendationId: string
  userId?: string | null
  reason?: string | null
}): Promise<{ id: string; status: string; previousStatus: string }> {
  const existing = await prisma.replenishmentRecommendation.findUnique({
    where: { id: args.recommendationId },
    select: { id: true, status: true },
  })
  if (!existing) {
    throw new Error(`Recommendation not found: ${args.recommendationId}`)
  }
  if (existing.status !== 'ACTIVE') {
    // Idempotent: already in a terminal state. Return current state
    // without raising — operators clicking dismiss twice shouldn't see
    // an error.
    return {
      id: existing.id,
      status: existing.status,
      previousStatus: existing.status,
    }
  }
  const updated = await prisma.replenishmentRecommendation.update({
    where: { id: args.recommendationId },
    data: {
      status: 'DISMISSED',
      dismissedAt: new Date(),
      dismissedByUserId: args.userId ?? null,
      dismissedReason: args.reason ?? null,
    },
    select: { id: true, status: true },
  })
  return {
    id: updated.id,
    status: updated.status,
    previousStatus: 'ACTIVE',
  }
}

/**
 * Bulk-dismiss N recommendations in one call. Sequentially applies
 * dismissRecommendation() to each id. Returns per-id results so the
 * caller can render a success-N / failed-M summary toast.
 *
 * Each id is independent — one failed row doesn't abort the rest.
 * Idempotent: dismissing an already-dismissed row returns its
 * current state (matches single-id behavior).
 */
export async function bulkDismissRecommendations(args: {
  recommendationIds: string[]
  userId?: string | null
  reason?: string | null
}): Promise<{
  succeeded: number
  alreadyTerminal: number
  failed: Array<{ id: string; error: string }>
}> {
  let succeeded = 0
  let alreadyTerminal = 0
  const failed: Array<{ id: string; error: string }> = []

  for (const id of args.recommendationIds) {
    try {
      const r = await dismissRecommendation({
        recommendationId: id,
        userId: args.userId,
        reason: args.reason,
      })
      if (r.previousStatus === 'ACTIVE') succeeded++
      else alreadyTerminal++
    } catch (err) {
      failed.push({
        id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  return { succeeded, alreadyTerminal, failed }
}

/**
 * Bring dismissed suggestions back: DISMISSED → ACTIVE, the dismissal cleared. One ACTIVE row per product, so a product
 * that has one already keeps it. Each id stands alone and repeats safely: a row that is not dismissed is left as it is.
 * The page's Undo / Bring back and Claude's replenishment-action both use it.
 */
export async function restoreRecommendations(recommendationIds: string[]): Promise<{
  restored: number
  alreadyOpen: number
  failed: Array<{ id: string; error: string }>
}> {
  let restored = 0
  let alreadyOpen = 0
  const failed: Array<{ id: string; error: string }> = []
  for (const id of new Set(recommendationIds)) {
    try {
      const row = await prisma.replenishmentRecommendation.findUnique({ where: { id }, select: { productId: true, status: true } })
      if (!row) { failed.push({ id, error: 'Suggestion not found' }); continue }
      if (row.status === 'ACTIVE' || (await getActiveRecommendations([row.productId])).has(row.productId)) { alreadyOpen++; continue }
      const { count } = await prisma.replenishmentRecommendation.updateMany({
        where: { id, status: 'DISMISSED' },
        data: { status: 'ACTIVE', dismissedAt: null, dismissedByUserId: null, dismissedReason: null },
      })
      if (count) restored++
      else failed.push({ id, error: 'This suggestion is not dismissed any more' })
    } catch (err) {
      // P2002: a read stored a new ACTIVE suggestion for the product in between.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') alreadyOpen++
      else failed.push({ id, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return { restored, alreadyOpen, failed }
}

export async function attachPoToRecommendation(args: {
  recommendationId: string
  poId?: string | null
  workOrderId?: string | null
  overrideQuantity?: number | null
  overrideNotes?: string | null
  userId?: string | null
}, db: Pick<typeof prisma, 'replenishmentRecommendation'> = prisma): Promise<void> {
  // `db` — a transaction client when the PO and the link must commit together (the create_po rule action).
  await db.replenishmentRecommendation.update({
    where: { id: args.recommendationId },
    data: {
      status: 'ACTED',
      actedAt: new Date(),
      actedByUserId: args.userId ?? null,
      resultingPoId: args.poId ?? null,
      resultingWorkOrderId: args.workOrderId ?? null,
      overrideQuantity: args.overrideQuantity ?? null,
      overrideNotes: args.overrideNotes ?? null,
      overrideByUserId: args.overrideQuantity != null ? args.userId ?? null : null,
    },
  })
}

export async function getRecommendationHistory(
  productId: string,
  limit = 50,
) {
  return prisma.replenishmentRecommendation.findMany({
    where: { productId },
    orderBy: { generatedAt: 'desc' },
    take: Math.max(1, Math.min(500, limit)),
  })
}

export async function getRecommendationById(id: string) {
  return prisma.replenishmentRecommendation.findUnique({ where: { id } })
}
