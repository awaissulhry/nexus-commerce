/**
 * RP-5c — the `hold_auto_reorder` rule action: the Overstock protection template really holds.
 *
 * "Hold auto-reorder for the SKU" = `ReplenishmentRule.autoTriggerEnabled = false` for the product in the context.
 * That is the per-product opt-out the auto-PO sweep already reads (auto-po.service.ts: a product needs its rule's
 * autoTriggerEnabled AND its supplier's), so a held SKU gets no automatic draft PO. A person can still order it.
 *
 * - No rule row yet → one is created with only `autoTriggerEnabled: false` (every other column keeps its default).
 * - Already held → skipped, nothing written, no audit row (idempotent across ticks).
 * - A dry run (the template's default, PROPOSE, a preview) reports what it would hold and writes nothing.
 * - Every hold writes one AuditLog row (entityType ReplenishmentRule, before/after autoTriggerEnabled), actor
 *   `automation:<ruleId>` in metadata (AuditLog.userId is for people).
 *
 * Workspace: reads and writes go through the workspace-scoped client (`db.ts`), keyed `workspace_productId`.
 * It never releases a hold: a person turns auto-reorder back on.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import type { ActionHandler } from '../automation-rule.service.js'

export const HOLD_AUTO_REORDER_AUDIT_ACTION = 'automation.hold_auto_reorder'

function productOf(context: unknown): { id?: string; sku?: string } {
  const product = (context as { product?: { id?: unknown; sku?: unknown } } | null | undefined)?.product
  return {
    id: typeof product?.id === 'string' && product.id ? product.id : undefined,
    sku: typeof product?.sku === 'string' ? product.sku : undefined,
  }
}

export const holdAutoReorderAction: ActionHandler = async (action, context, meta) => {
  const type = action.type
  const product = productOf(context)
  const productId = product.id ?? (typeof action.productId === 'string' ? action.productId : undefined)
  if (!productId) return { type, ok: false, error: 'No product.id in context' }
  const recommendationId = (context as { recommendation?: { id?: unknown } } | null)?.recommendation?.id
  const tag = typeof action.tag === 'string' ? action.tag : null

  const where = { workspace_productId: workspaceKey({ productId }) }
  const existing = await prisma.replenishmentRule.findUnique({ where, select: { id: true, autoTriggerEnabled: true } })
  if (existing && existing.autoTriggerEnabled === false) {
    return { type, ok: true, output: { skipped: true, reason: 'ALREADY_HELD', productId, replenishmentRuleId: existing.id } }
  }

  const plan = { productId, sku: product.sku ?? null, autoTriggerEnabled: { from: true, to: false }, createsRule: !existing }
  if (meta.dryRun) return { type, ok: true, output: { dryRun: true, wouldHold: plan } }

  const rule = await prisma.replenishmentRule.upsert({
    where,
    create: { productId, autoTriggerEnabled: false },
    update: { autoTriggerEnabled: false },
    select: { id: true },
  })
  await auditLogService.write({
    userId: null,
    entityType: 'ReplenishmentRule',
    entityId: rule.id,
    action: HOLD_AUTO_REORDER_AUDIT_ACTION,
    before: { autoTriggerEnabled: true },
    after: { autoTriggerEnabled: false },
    metadata: {
      actor: `automation:${meta.ruleId}`,
      automationRuleId: meta.ruleId,
      productId,
      sku: product.sku ?? null,
      recommendationId: typeof recommendationId === 'string' ? recommendationId : null,
      tag,
      createdRule: !existing,
    },
  })
  return { type, ok: true, output: { ...plan, held: true, replenishmentRuleId: rule.id } }
}
