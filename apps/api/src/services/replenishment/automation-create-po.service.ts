/**
 * Replenishment rules engine, PR 2 — the `create_po` rule action: a DRAFT purchase order from one recommendation.
 *
 * Built from the same pieces a person's one-click draft uses (`POST /fulfillment/replenishment/:productId/draft-po`):
 *   - `makeOrder`                 the one way to make an order (number, warehouse, date, factory names)
 *   - `draftLineCosts`            the line at the supplier's (or the product's) unit cost, in the PO's currency
 *   - `attachPoToRecommendation`  the recommendation carries `resultingPoId`
 *   - `publishPoEvent`            `po.created` (PoEventLog row + live refresh)
 *   - `rankSuppliers`             `supplierStrategy: 'fastest'` (the Stockout emergency template)
 *   - `cheapestOf`                `supplierStrategy: 'cheapest'`: the lowest price of a piece in euro, at the stored rates
 *
 * What it never does:
 *   - It never submits, approves or sends. The PO is created as DRAFT and nothing here calls the PO workflow; sending
 *     to a supplier is the workflow's `send` transition, which a person (or Claude, with approval) presses.
 *   - It never orders units twice. A product whose drafts (DRAFT/REVIEW) cover the need is skipped; when they hold only
 *     a part, it drafts the rest and leaves those drafts alone (`robotOrderQuantity`, order-gap.ts). A recommendation
 *     that already has a PO is skipped. The recommendation is claimed with a guarded update inside the same
 *     transaction that creates the PO and sets `resultingPoId`, so two runs at once still make one draft.
 *   - It never writes in a dry run (PROPOSE, a preview, a demoted run): it reports what it would draft.
 *   - It never creates a PO worth more than what is left of the rule's value cap (`meta.valueCapRemainingCentsEur`).
 *
 * Workspace: every read and write goes through the workspace-scoped client (`db.ts`), as every other rule action does.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { draftOrdersOf, robotOrderQuantity } from '../auto-po.service.js'
import { euroCentsOf } from '../buying/approval-limit.js'
import { publishPoEvent } from '../po-events.service.js'
import { attachPoToRecommendation } from '../replenishment-recommendation.service.js'
import { loadCandidatesForProduct, rankSuppliers } from '../supplier-comparison.service.js'
import { draftLineCosts } from '../supply/draft-line-costs.service.js'
import { makeOrder } from '../buying/make-order.js'
import type { ActionHandler, ActionResult } from '../automation-rule.service.js'

/** Speed only: "fastest" is the shortest lead time, not the weighted best. */
const FASTEST_WEIGHTS = { cost: 0, speed: 1, flex: 0, reliability: 0 }

/** Raised inside the transaction when another run claimed the recommendation first; rolls the PO back. */
class AlreadyClaimed extends Error {}

function recommendationIdOf(action: Record<string, unknown>, context: unknown): string | undefined {
  const rec = (context as { recommendation?: { id?: unknown } } | null | undefined)?.recommendation
  const id = rec?.id ?? action.recommendationId
  return typeof id === 'string' && id ? id : undefined
}

function skipped(type: string, reason: string, extra: Record<string, unknown> = {}): ActionResult {
  return { type, ok: true, output: { skipped: true, reason, ...extra } }
}

/**
 * The active supplier with the lowest price of a piece in euro at the stored rate of today; the same price: the faster one. A supplier whose
 * price or rate is not known is not compared (it was never "free"). Null: no supplier has a known price. The words say how many were
 * compared, never the amount: they also stand in the test of a rule, which people without the right to see costs may read.
 */
async function cheapestOf(productId: string): Promise<{ supplierId: string; why: string } | null> {
  const offers = await prisma.supplierProduct.findMany({
    where: { productId, supplier: { isActive: true } },
    select: { supplierId: true, costCents: true, currencyCode: true, leadTimeDaysOverride: true, supplier: { select: { leadTimeDays: true } } },
  })
  const priced: Array<{ supplierId: string; cents: number; days: number }> = []
  for (const o of offers) {
    const cents = o.costCents != null && o.costCents > 0 ? await euroCentsOf(prisma as never, o.costCents, o.currencyCode) : null
    if (cents != null) priced.push({ supplierId: o.supplierId, cents, days: o.leadTimeDaysOverride ?? o.supplier?.leadTimeDays ?? 14 })
  }
  const top = priced.sort((a, b) => a.cents - b.cents || a.days - b.days || a.supplierId.localeCompare(b.supplierId))[0]
  return top ? { supplierId: top.supplierId, why: `cheapest of ${priced.length} with a known price` } : null
}

async function chooseSupplier(
  strategy: string,
  productId: string,
  preferredSupplierId: string | null,
): Promise<{ supplierId: string | null; why: string }> {
  if (strategy === 'fastest') {
    const ranked = rankSuppliers({ candidates: await loadCandidatesForProduct({ productId }), weights: FASTEST_WEIGHTS })
    const top = ranked[0]
    if (top) return { supplierId: top.supplierId, why: `fastest (${top.leadTimeDays}d lead time)` }
    return { supplierId: null, why: 'no active supplier offers this product' }
  }
  if (strategy === 'cheapest') {
    const cheapest = await cheapestOf(productId)
    if (cheapest) return cheapest
    // Nobody's price is known: the preferred supplier, as before, and the draft says so.
    if (preferredSupplierId) return { supplierId: preferredSupplierId, why: 'preferred supplier: no supplier has a known price' }
  }
  return { supplierId: preferredSupplierId, why: preferredSupplierId ? 'preferred supplier' : 'no preferredSupplierId on ReplenishmentRule' }
}

export const createPoAction: ActionHandler = async (action, context, meta) => {
  const type = action.type
  const recId = recommendationIdOf(action, context)
  if (!recId) return { type, ok: false, error: 'No recommendation.id in context' }

  const rec = await prisma.replenishmentRecommendation.findUnique({
    where: { id: recId },
    select: { id: true, productId: true, sku: true, status: true, reorderQuantity: true, resultingPoId: true, actedByUserId: true },
  })
  if (!rec) return { type, ok: false, error: 'Recommendation not found' }
  if (rec.resultingPoId) return skipped(type, 'RECOMMENDATION_HAS_PO', { recommendationId: recId, purchaseOrderId: rec.resultingPoId })
  // ACTIVE, or marked by another rule (Auto-approve) without a PO yet. Anything a person decided is left alone.
  const markedByRule = rec.status === 'ACTED' && (rec.actedByUserId ?? '').startsWith('automation:')
  if (rec.status !== 'ACTIVE' && !markedByRule) {
    return { type, ok: false, error: `Recommendation status=${rec.status} (need ACTIVE)` }
  }
  if (!(rec.reorderQuantity > 0)) return { type, ok: false, error: 'Recommendation has no reorder quantity' }

  const drafts = (await draftOrdersOf([rec])).get(rec.productId) ?? []
  if (robotOrderQuantity(rec.reorderQuantity, drafts, null) === 0) {
    return skipped(type, 'PRODUCT_HAS_DRAFT_PO', { recommendationId: recId, productId: rec.productId })
  }

  const rule = await prisma.replenishmentRule.findUnique({
    where: { workspace_productId: workspaceKey({ productId: rec.productId }) },
    select: { preferredSupplierId: true, isManufactured: true },
  })
  if (rule?.isManufactured) return { type, ok: false, error: 'Manufactured product — use work-order path' }

  const strategy = typeof action.supplierStrategy === 'string' ? action.supplierStrategy : 'preferred'
  const { supplierId, why } = await chooseSupplier(strategy, rec.productId, rule?.preferredSupplierId ?? null)
  if (!supplierId) return { type, ok: false, error: `No supplier: ${why}` }

  const offer = drafts.length > 0
    ? (await prisma.supplierProduct.findMany({ where: { supplierId, productId: rec.productId }, select: { moq: true, casePack: true } }))[0] ?? null
    : null
  const quantity = robotOrderQuantity(rec.reorderQuantity, drafts, offer)
  const costs = await draftLineCosts(supplierId, [rec.productId])
  const unitCostCents = costs.costOf(rec.productId)
  const totalCents = unitCostCents * quantity
  // No stored rate: the value is not known, so no cap can hold it (it was taken 1:1 before).
  const totalCentsEur = await euroCentsOf(prisma as never, totalCents, costs.currencyCode)
  if (totalCentsEur == null) return { type, ok: false, error: `No exchange rate is stored for ${costs.currencyCode}: the value of this order is not known, so no rule may make it` }

  // The engine checks the cap against what earlier actions spent; this checks the PO's own value before it exists.
  const capLeft = meta.valueCapRemainingCentsEur
  if (capLeft != null && totalCentsEur > capLeft) {
    return {
      type,
      ok: false,
      error: 'VALUE_CAP_EXCEEDED',
      output: { recommendationId: recId, supplierId, quantity, totalCents, totalCentsEur, capRemainingCentsEur: capLeft },
    }
  }

  const plan = { recommendationId: recId, supplierId, supplierChoice: why, quantity, unitCostCents, totalCents, currencyCode: costs.currencyCode }
  if (meta.dryRun) {
    return { type, ok: true, estimatedValueCentsEur: totalCentsEur, output: { dryRun: true, wouldCreateDraftPo: plan } }
  }

  const actor = markedByRule ? rec.actedByUserId! : `automation:${meta.ruleId}`
  let po: { id: string; poNumber: string }
  try {
    po = await prisma.$transaction(async (tx) => {
      // The claim: only the run that moves this exact row on makes the PO. A second run waits for the first to commit,
      // then finds `resultingPoId` set and matches nothing.
      const claimed = await tx.replenishmentRecommendation.updateMany({
        where: { id: recId, status: rec.status, resultingPoId: null, ...(markedByRule ? { actedByUserId: rec.actedByUserId } : {}) },
        data: { status: 'ACTED', actedByUserId: actor },
      })
      if (claimed.count === 0) throw new AlreadyClaimed()
      const { order: created } = await makeOrder({
        source: 'RULE', supplierId, currencyCode: costs.currencyCode, createdBy: `automation:${meta.ruleId}`,
        remark: `Draft by automation rule ${meta.ruleId} from recommendation ${recId} (${why}). Review and send it yourself.`,
        lines: [{ productId: rec.productId, sku: rec.sku, quantity, unitCostCents }],
      }, tx)
      await attachPoToRecommendation({ recommendationId: recId, poId: created.id, userId: actor }, tx)
      return created
    })
  } catch (err) {
    if (err instanceof AlreadyClaimed) return skipped(type, 'RECOMMENDATION_CLAIMED', { recommendationId: recId })
    if ((err as { code?: string })?.code === 'P2002') return { type, ok: false, error: 'PO number collision — try again on the next run' }
    throw err
  }

  publishPoEvent({ type: 'po.created', poId: po.id, poNumber: po.poNumber, ts: Date.now() })
  return {
    type,
    ok: true,
    estimatedValueCentsEur: totalCentsEur,
    output: { ...plan, purchaseOrderId: po.id, purchaseOrderNumber: po.poNumber, status: 'DRAFT' },
  }
}
