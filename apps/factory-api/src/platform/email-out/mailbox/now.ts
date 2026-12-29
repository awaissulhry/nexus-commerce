import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { INTEGRATIONS_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { isMailboxIdentity } from '@nexus/factory-domain/email/mailbox'
import { identityReady } from '@nexus/factory-domain/email/rules'
import { mailboxOf, statusOf } from './account'

/**
 * Can mail go from here now, and from which address: said on every page of the office (GET /shell/notices), so each window that sends
 * says the truth before the press — never "sent" where nothing can go. No secret, and nothing about a customer: our own address only.
 */

export type NoMailBecause = 'NOT_CONNECTED' | 'PAUSED' | 'STOPPED' | 'NO_ANSWER'

export interface MailNow {
  readonly ready: boolean
  /** The address mail leaves from; null: none can. */
  readonly from: string | null
  /** It is the factory's own mailbox: answers come to it. */
  readonly ownMailbox: boolean
  readonly because: NoMailBecause | null
  /** May this person connect a mailbox (integrations.manage over every company)? */
  readonly canConnect: boolean
}

/**
 * Can a mail to a partner leave now? Asked as its sender asks (auth/partners/mail.ts: the company's own address, else another one of the group), for a page
 * outside the office, which must not promise one that never goes.
 */
export async function mailCanLeave(client: FactoryClient | Prisma.TransactionClient): Promise<boolean> {
  const identities = await client.emailIdentity.findMany({
    where: { status: 'ACTIVE', isDefault: true, kind: { in: ['NOTIFICATION', 'CONVERSATION'] } },
    select: { kind: true, fromAddress: true, replyDomain: true, status: true, verificationStatus: true, dkimStatus: true },
  })
  return identities.some((identity) => identityReady(identity))
}

export async function mailNow(client: FactoryClient | Prisma.TransactionClient, actor: Actor, companyId: string | null, now: Date): Promise<MailNow> {
  const [identities, mailbox, companies] = await Promise.all([
    client.emailIdentity.findMany({
      where: { status: 'ACTIVE', isDefault: true, ...(companyId ? { companyId } : {}) },
      select: { kind: true, fromAddress: true, replyDomain: true, status: true, verificationStatus: true, dkimStatus: true },
      orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    }),
    mailboxOf(client),
    client.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true } }),
  ])
  const canConnect = can(actor, INTEGRATIONS_MANAGE, {}) && companies.every((company) => can(actor, INTEGRATIONS_MANAGE, { companyId: company.id }))
  const sender = identities.find((identity) => identity.kind === 'CONVERSATION' && identityReady(identity)) ?? identities.find((identity) => identityReady(identity)) ?? null
  if (sender) return { ready: true, from: sender.fromAddress, ownMailbox: isMailboxIdentity(sender), because: null, canConnect }
  const status = statusOf(mailbox, now)
  return { ready: false, from: null, ownMailbox: false, because: status === 'PAUSED' || status === 'STOPPED' || status === 'NO_ANSWER' ? status : 'NOT_CONNECTED', canConnect }
}
