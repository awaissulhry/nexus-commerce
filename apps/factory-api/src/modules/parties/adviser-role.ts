import { ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/permissions'
import { saidAlways, DomainError } from '@nexus/factory-domain/core/errors'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import type { CommandTx } from '../../core/command'

/**
 * The role "consultant" keeps an organisation's own conversation with who sees the accounting (factory-domain threads/chat/account). Taking the role off
 * opens what was written there, so it is for somebody who reads it already; while nothing was written yet, for whoever changes the organisation.
 */
const WORDS = saidAlways('What this organisation wrote to us is only for people who see the accounting. Ask one of them to take the role "consultant" off.', 'Ciò che questa organizzazione ci ha scritto lo vede solo chi vede la contabilità. Chiedi a uno di loro di togliere il ruolo «consulente».')

export async function assertAdviserRoleMayGo(tx: CommandTx, actor: Actor, party: { readonly id: string; readonly companyId: string | null }, before: readonly string[], after: readonly string[]): Promise<void> {
  if (!before.includes('CONSULTANT') || after.includes('CONSULTANT') || can(actor, ACCOUNTING_VIEW, { companyId: party.companyId, partyId: party.id })) return
  const talked = await tx.message.findFirst({ where: { thread: { recordType: 'Party', recordId: party.id } }, select: { id: true } })
  if (talked) throw new DomainError('conflict', WORDS, [{ path: 'body/roles', message: WORDS }])
}
