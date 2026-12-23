import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { events as purchasingEvents } from '@nexus/factory-domain/purchasing/events'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'

/**
 * A supplier answered a claim in its portal (what the office writes down itself tells nobody). Who hears it: the people who sent and who made
 * the claim, while they may keep claims of this supplier; when neither can any more, everybody who may. Yes with what comes, or no: never an
 * amount, never the supplier's words (they stand on the claim).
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
      const claim = await context.tx.supplierClaim.findUnique({ where: { id: payload.supplierClaimId }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true, sentById: true, createdById: true, party: { select: { legalName: true, tradeName: true } } } })
      if (!claim) return []
      const keeps = async (userId: string): Promise<boolean> => {
        const reader = await context.reader(userId)
        return reader !== null && holds(reader.actor, HOME_VIEW) && can(reader.actor, PURCHASING_CLAIMS_MANAGE, { companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId })
      }
      const among = async (ids: readonly string[]): Promise<string[]> => {
        const kept: string[] = []
        for (const id of ids) if (await keeps(id)) kept.push(id)
        return kept
      }
      const own = await among([...new Set([claim.sentById, claim.createdById].filter((id): id is string => id !== null))])
      const people = own.length > 0 ? own : await among(await context.people())
      const messageKey = SAYS[payload.status === 'REJECTED' ? 'NO' : (payload.remedy ?? 'CREDIT')]
      return people.map((userId): Draft => ({ userId, category: 'ASSIGNMENT', record: { type: 'SupplierClaim', id: claim.id, label: claim.number }, companyId: claim.companyId, anchor: null, messageKey, params: { supplier: claim.party.tradeName ?? claim.party.legalName }, actorId: null }))
    },
  },
])
