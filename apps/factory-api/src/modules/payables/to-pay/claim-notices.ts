import { can, holds, type Permission } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { PAYABLES_MANAGE } from '@nexus/factory-domain/payables/permissions'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { openNoticesOn } from '../../../platform/notifications/store'
import { whoMay } from '../../../platform/auth/roles/who'
import { INVOICE_COLUMNS, RECORD } from '../store'
import { likelyClaims, sureClaimFor } from './claims'
import { TIE_ACTIONS } from './tie-state'

/**
 * A supplier's credit note and the claim of broken goods it may be for. Who bought the goods, who opened the claim and who sent it hear, once each:
 *
 *   it settled the claim            also when the app tied them by itself
 *   it was not for it after all     the claim is open again
 *   it may be for it, is it?        only who may answer; when none of them may, everybody who looks after claims. Not when the app will know it itself
 *
 * No amount in any of them, and nobody is told of what they did themselves.
 */
interface Payload {
  readonly supplierInvoiceId: string
  readonly supplierClaimId?: string | undefined
  readonly claimOpened?: boolean | undefined
}

const claimOf = (context: RuleContext, claimId: string) =>
  context.tx.supplierClaim.findUnique({
    where: { id: claimId },
    select: { id: true, number: true, companyId: true, siteId: true, partyId: true, createdById: true, sentById: true, purchaseOrder: { select: { createdById: true, sentById: true } }, party: { select: { legalName: true } } },
  })
type Claim = NonNullable<Awaited<ReturnType<typeof claimOf>>>
const aroundIt = (claim: Claim): string[] => [...new Set([claim.purchaseOrder?.sentById, claim.purchaseOrder?.createdById, claim.createdById, claim.sentById])].filter((id): id is string => typeof id === 'string')
const reads = async (context: RuleContext, userId: string, claim: Claim, rights: readonly Permission[]): Promise<boolean> => {
  const reader = await context.reader(userId)
  return !!reader && holds(reader.actor, HOME_VIEW) && rights.every((right) => can(reader.actor, right, right === PAYABLES_MANAGE ? { companyId: claim.companyId, partyId: claim.partyId } : { companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId }))
}

const aboutTheClaim = (name: string, events: FanOutRule['events'], action: string, messageKey: Draft['messageKey'], tells: (payload: Payload) => boolean): FanOutRule => ({
  name,
  events,
  async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
    const payload = raw as Payload
    const claim = payload.supplierClaimId && tells(payload) ? await claimOf(context, payload.supplierClaimId) : null
    if (!claim) return []
    const by = await context.tx.auditLog.findFirst({ where: { recordType: RECORD, recordId: payload.supplierInvoiceId, action }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { actorId: true } })
    const drafts: Draft[] = []
    for (const userId of aroundIt(claim)) {
      if (userId === by?.actorId || !(await reads(context, userId, claim, ['purchasing.view']))) continue
      drafts.push({ userId, category: 'SYSTEM', record: { type: 'SupplierClaim', id: claim.id, label: claim.number }, companyId: claim.companyId, anchor: null, messageKey, params: { title: claim.party.legalName }, actorId: by?.actorId ?? null })
    }
    return drafts
  },
})

const ASKED = 'notifications.payables.claimAsked' as const
const ASKS = ['supplier_invoice.received', 'supplier_invoice.approved'] as const
const creditOf = (context: RuleContext, raw: unknown) => context.tx.supplierInvoice.findUnique({ where: { id: (raw as Payload).supplierInvoiceId }, select: INVOICE_COLUMNS })

export const CLAIM_SETTLED_NOTICES: readonly FanOutRule[] = Object.freeze([
  aboutTheClaim('payables.claimSettled', ['supplier_invoice.claim_settled', 'supplier_invoice.claim_matched'], TIE_ACTIONS.TIED, 'notifications.payables.claimSettled', () => true),
  aboutTheClaim('payables.claimUntied', ['supplier_invoice.claim_untied'], TIE_ACTIONS.UNTIED, 'notifications.payables.claimUntied', (payload) => payload.claimOpened === true),
  {
    name: 'payables.claimAsked',
    events: ASKS,
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const credit = await creditOf(context, raw)
      if (!credit || credit.kind !== 'CREDIT_NOTE' || credit.claimId !== null) return []
      const likely = await likelyClaims(context.tx, credit)
      // With its yes the app ties it by itself: nobody has to say it.
      if (likely.length === 0 || (await sureClaimFor(context.tx, credit))) return []
      const rights = ['purchasing.view', PURCHASING_CLAIMS_MANAGE, PAYABLES_MANAGE] as const
      const claims = (await Promise.all(likely.map(({ id }) => claimOf(context, id)))).filter((claim): claim is Claim => claim !== null)
      const [first] = claims
      if (!first) return []
      const people = new Set<string>()
      for (const claim of claims) for (const userId of aroundIt(claim)) if (await reads(context, userId, claim, rights)) people.add(userId)
      if (people.size === 0) for (const person of (await whoMay(context.tx, [PURCHASING_CLAIMS_MANAGE], credit.companyId, context.now, PAYABLES_MANAGE)).get(PURCHASING_CLAIMS_MANAGE) ?? []) if (await reads(context, person.id, first, rights)) people.add(person.id)
      // Once for a credit note, whatever happens to it later.
      const told = new Set((await context.tx.notification.findMany({ where: { recordType: RECORD, recordId: credit.id, messageKey: ASKED, userId: { in: [...people] } }, select: { userId: true } })).map((row) => row.userId))
      return [...people].filter((userId) => !told.has(userId)).map((userId) => ({ userId, category: 'SYSTEM', record: { type: RECORD, id: credit.id, label: credit.number }, companyId: credit.companyId, anchor: null, messageKey: ASKED, params: { title: first.party.legalName }, actorId: null }))
    },
  },
  {
    name: 'payables.claimAnswered',
    events: ['supplier_invoice.claim_settled', 'supplier_invoice.claim_matched', 'supplier_invoice.changed', 'supplier_invoice.voided'],
    drafts: async () => [],
    // Said, by a yes or by a no to each: nobody is asked any more.
    async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
      const credit = await creditOf(context, raw)
      if (!credit || credit.kind !== 'CREDIT_NOTE') return []
      if (credit.claimId === null && credit.status !== 'VOIDED' && (await likelyClaims(context.tx, credit)).length > 0) return []
      return (await openNoticesOn(context.tx, { eventTypes: [...ASKS], messageKeys: [ASKED], recordType: RECORD, recordIds: [credit.id] })).map((row) => row.id)
    },
  },
])
