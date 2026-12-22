/**
 * Replenishment rules engine, PR 2 — the `create_po` rule action: a DRAFT purchase order from one recommendation.
 *
 * Built from the same pieces a person's one-click draft uses (`POST /fulfillment/replenishment/:productId/draft-po`):
 *   - `generatePoNumber`          the standard PO-YYMMDD-XXXX number
 *   - `draftLineCosts`            the line at the supplier's (or the product's) unit cost, in the PO's currency
 *   - `attachPoToRecommendation`  the recommendation carries `resultingPoId`
 *   - `publishPoEvent`            `po.created` (PoEventLog row + live refresh)
 *   - `rankSuppliers`             `supplierStrategy: 'fastest'` (the Stockout emergency template)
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
import { convertCentsToEur } from '../fx-rate.service.js'
import { publishPoEvent } from '../po-events.service.js'
import { attachPoToRecommendation } from '../replenishment-recommendation.service.js'
import { loadCandidatesForProduct, rankSuppliers } from '../supplier-comparison.service.js'
import { draftLineCosts } from '../supply/draft-line-costs.service.js'
import { generatePoNumber } from '../supply/purchase-order.service.js'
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
  const totalCentsEur = await convertCentsToEur(prisma as never, costs.currencyCode, totalCents)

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
  const warehouseId = (await prisma.warehouse.findFirst({ where: { isDefault: true }, select: { id: true } }))?.id ?? null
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
      const created = await tx.purchaseOrder.create({
        data: {
          poNumber: generatePoNumber(),
          supplierId,
          warehouseId,
          status: 'DRAFT',
          totalCents,
          currencyCode: costs.currencyCode,
          createdBy: `automation:${meta.ruleId}`,
          notes: `Draft by automation rule ${meta.ruleId} from recommendation ${recId} (${why}). Review and send it yourself.`,
          items: { create: [{ productId: rec.productId, sku: rec.sku, quantityOrdered: quantity, unitCostCents, lineOrder: 0 }] },
        },
        select: { id: true, poNumber: true },
      })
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
