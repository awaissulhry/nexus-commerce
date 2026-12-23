import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { events as purchasingEvents } from '@nexus/factory-domain/purchasing/events'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import { PURCHASING_MANAGE } from '@nexus/factory-domain/purchasing/permissions'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'

/**
 * A supplier answered a claim in its portal (what the office writes down itself tells nobody). Who hears it, while they may keep claims of this
 * supplier: who sent the claim, who made it, and who BUYS there. The buyer is who ordered the goods; without them (nobody ordered, or they are
 * gone) everybody who orders from this supplier. A claim is often sent by the warehouse at the goods-in, and what the answer asks for next (wait
 * for new goods, buy elsewhere, write again) is the buyer's. When none of them is left, everybody who keeps claims. Yes with what comes, or no:
 * never an amount, never the supplier's words (they stand on the claim).
 */
const payloadOf = purchasingEvents.find((event) => event.type === 'supplier_claim.answered')!.payload
const SAYS: Readonly<Record<'CREDIT' | 'REPLACEMENT' | 'NO', MessageKey>> = { CREDIT: 'notifications.claims.credit', REPLACEMENT: 'notifications.claims.replacement', NO: 'notifications.claims.no' }

export const CLAIM_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'purchasing.claimAnswered',
    events: ['supplier_claim.answered'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = payloadOf.parse(raw) as { supplierClaimId: string; status: string; remedy: 'CREDIT' | 'REPLACEMENT' | null; by?: 'PORTAL' }
      if (payload.by !== 'PORTAL') return []
      const claim = await context.tx.supplierClaim.findUnique({ where: { id: payload.supplierClaimId }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true, sentById: true, createdById: true, purchaseOrder: { select: { createdById: true } }, party: { select: { legalName: true, tradeName: true } } } })
      if (!claim) return []
      const place = { companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId }
      /** Of these people: who keeps claims of this supplier; `buys`: and orders from it. */
      const among = async (ids: readonly (string | null | undefined)[], buys = false): Promise<string[]> => {
        const kept: string[] = []
        for (const id of new Set(ids)) {
          const reader = id ? await context.reader(id) : null
          if (reader && holds(reader.actor, HOME_VIEW) && can(reader.actor, PURCHASING_CLAIMS_MANAGE, place) && (!buys || can(reader.actor, PURCHASING_MANAGE, place))) kept.push(id!)
        }
        return kept
      }
      const own = await among([claim.sentById, claim.createdById])
      const ordered = await among([claim.purchaseOrder?.createdById, ...own], true)
      const buyers = ordered.length > 0 ? ordered : await among(await context.people(), true)
      const heard = [...new Set([...own, ...buyers])]
      const people = heard.length > 0 ? heard : await among(await context.people())
      const messageKey = SAYS[payload.status === 'REJECTED' ? 'NO' : (payload.remedy ?? 'CREDIT')]
      return people.map((userId): Draft => ({ userId, category: 'ASSIGNMENT', record: { type: 'SupplierClaim', id: claim.id, label: claim.number }, companyId: claim.companyId, anchor: null, messageKey, params: { supplier: claim.party.tradeName ?? claim.party.legalName }, actorId: null }))
    },
  },
])
