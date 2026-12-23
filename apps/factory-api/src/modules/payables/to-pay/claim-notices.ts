import { can, holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'

/**
 * The supplier's credit note settled a claim of broken goods: who bought the goods, who opened the claim and who sent it hear it, once. No amount
 * in it, and nobody is told of what they did themselves.
 */
interface Payload {
  readonly supplierInvoiceId: string
  readonly supplierClaimId?: string | undefined
}

export const CLAIM_SETTLED_NOTICES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'payables.claimSettled',
    events: ['supplier_invoice.claim_settled', 'supplier_invoice.claim_matched'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const { supplierInvoiceId, supplierClaimId } = raw as Payload
      if (!supplierClaimId) return []
      const claim = await context.tx.supplierClaim.findUnique({
        where: { id: supplierClaimId },
        select: { id: true, number: true, companyId: true, siteId: true, partyId: true, createdById: true, sentById: true, purchaseOrder: { select: { createdById: true, sentById: true } }, party: { select: { legalName: true } } },
      })
      if (!claim) return []
      const by = await context.tx.auditLog.findFirst({ where: { recordType: 'SupplierInvoice', recordId: supplierInvoiceId, action: 'payables.settleClaim' }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { actorId: true } })
      const drafts: Draft[] = []
      for (const userId of new Set([claim.purchaseOrder?.sentById, claim.purchaseOrder?.createdById, claim.createdById, claim.sentById])) {
        if (!userId || userId === by?.actorId) continue
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, 'purchasing.view', { companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId })) continue
        drafts.push({
          userId,
          category: 'SYSTEM',
          record: { type: 'SupplierClaim', id: claim.id, label: claim.number },
          companyId: claim.companyId,
          anchor: null,
          messageKey: 'notifications.payables.claimSettled',
          params: { title: claim.party.legalName },
          actorId: by?.actorId ?? null,
        })
      }
      return drafts
    },
  },
])
