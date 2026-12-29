import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can } from '@nexus/factory-domain/core/permissions'
import { PORTAL_HOME_VIEW } from '@nexus/factory-domain/portal/tasks/permissions'
import { PORTAL_PROJECTS_VIEW } from '@nexus/factory-domain/projects/permissions'
import { readsPortalClaims } from '@nexus/factory-domain/purchasing/claims/portal'
import { PORTAL_ORDER_DRAFTS_EDIT } from '@nexus/factory-domain/sales/portal-ordering/permissions'
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall'
import type { CommandTx } from '../../../../core/command'
import { groupFactsOf, mayOnThread, portalReadsThread } from '../../../threads/records'
import type { PartnerReader } from '../../tasks/people'

/**
 * Who of a party reads one of its conversations: asked when its news is made (./records.ts) and again before a mail or a summary says it
 * (../still-theirs.ts). The walls of the record's kind:
 *
 *   every one         portal.home.view, threads.read, and what the kind asks (a quote's, an invoice's or a reminder's: who sees prices)
 *   a project's       its MEMBERS only: the people the office added one by one, and who did not mute it
 *   a chat group's    its people and the customer's buyer, by the group's own wall; a group that is gone: nobody
 *   a draft order's   who keeps the party's drafts
 *   a claim's         who opens our claims
 */

type Reads = (reader: PartnerReader, companyId: string) => boolean

export async function conversationReaders(tx: FactoryClient | CommandTx, thread: { readonly companyId: string | null; readonly recordType: string; readonly recordId: string }, partyId: string): Promise<Reads | null> {
  const scope = { companyId: thread.companyId, partyId }
  const members = thread.recordType === 'Project' ? await projectMembers(tx, thread.recordId, partyId) : null
  const group = thread.recordType === CHAT_GROUP_RECORD ? ((await groupFactsOf(tx, [thread.recordId])).get(thread.recordId) ?? null) : undefined
  if (group === null) return null
  const isDraft = thread.recordType === 'PortalOrderRequest' && (await tx.portalOrderRequest.findUnique({ where: { id: thread.recordId }, select: { status: true } }))?.status === 'DRAFT'
  return (reader, companyId) =>
    can(reader.actor, PORTAL_HOME_VIEW, { companyId, partyId }) &&
    can(reader.actor, THREADS_READ, scope) &&
    portalReadsThread(reader.actor, thread.recordType, scope) &&
    (members === null || (members.has(reader.personId) && can(reader.actor, PORTAL_PROJECTS_VIEW, scope))) &&
    (group === undefined || mayOnThread({ ...reader.actor, userId: reader.personId }, THREADS_READ, CHAT_GROUP_RECORD, group)) &&
    (!isDraft || can(reader.actor, PORTAL_ORDER_DRAFTS_EDIT, scope)) &&
    (thread.recordType !== 'SupplierClaim' || readsPortalClaims(reader.actor, { companyId, partyId }))
}

/** A project's portal members (their rows name the project's party), muted ones left out. */
export async function projectMembers(tx: FactoryClient | CommandTx, projectId: string, partyId: string): Promise<Set<string>> {
  const rows = await tx.recordFollower.findMany({ where: { recordType: 'Project', recordId: projectId, partyId, muted: false }, select: { userId: true } })
  return new Set(rows.map((row) => row.userId))
}
