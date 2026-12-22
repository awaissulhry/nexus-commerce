import type { Prisma } from '@nexus/factory-db'
import { EMAIL_SEND } from '@nexus/factory-domain/auth/permissions/catalogue'
import { DomainError, ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { EMAIL_DELIVERY_VIEW } from '@nexus/factory-domain/email-delivery/permissions'
import { events as emailEvents } from '@nexus/factory-domain/email/events'
import { fromLine } from '@nexus/factory-domain/email/headers'
import { isAddress } from '@nexus/factory-domain/email/rules'
import { eventFor } from '@nexus/factory-domain/events/define'
import { command, type CommandCaller } from '../../../core/command'
import { sendingIdentity, suppressedAmong } from '../outbound'
import { everyCustomerActor } from './log'

/**
 * "Send again" on a mail that did not go (POST /email/delivery/:mailId/again): the same mail — its text is its thread's message, its
 * recipients and its subject as they were — goes back into the queue, once, and leaves from the company's address of today (the
 * mailbox it was written for may be gone). Only a mail that never left: one that came back (a bounce) or was sent is not this.
 *
 * Who may: whoever reads the mail log and may send mail for that company (email.send): no right of its own.
 */

type AgainRow = { readonly status: string; readonly messageId: string | null; readonly sentAt: Date | null; readonly sesMessageId: string | null; readonly to: readonly string[] }

/** Is it a mail whose text is kept and which never left (nor lost its addresses to an erasure)? */
export const canGoAgain = (row: AgainRow): boolean => row.status === 'FAILED' && row.messageId !== null && row.sentAt === null && row.sesMessageId === null && row.to.every(isAddress)

const ROW = { id: true, companyId: true, status: true, threadId: true, messageId: true, sentAt: true, sesMessageId: true, to: true, cc: true, bcc: true, identityId: true, failureCode: true, recordType: true, recordId: true } as const satisfies Prisma.EmailOutboundSelect
const [queued, statusChanged] = emailEvents

export async function sendAgain(caller: CommandCaller, mailId: string, body: { readonly twice?: boolean | undefined }, idempotencyKey?: string): Promise<{ id: string; from: string }> {
  const actor = everyCustomerActor(caller)
  const seen = isUuid(mailId) ? await caller.withClient((client) => client.emailOutbound.findUnique({ where: { id: mailId }, select: ROW })) : null
  if (!seen || !can(actor, EMAIL_DELIVERY_VIEW, { companyId: seen.companyId })) throw new NotFoundError('Mail not found.')
  if (!can(actor, EMAIL_SEND, { companyId: seen.companyId })) throw new ForbiddenError()

  const { result } = await command(caller, { name: 'email.sendAgain', idempotencyKey, input: { mailId, twice: body.twice === true } }, async (tools) => {
    const { tx } = tools
    await tx.$queryRaw`SELECT id FROM "EmailOutbound" WHERE id = ${mailId}::uuid FOR UPDATE`
    const row = await tx.emailOutbound.findUniqueOrThrow({ where: { id: mailId }, select: ROW })
    if (!canGoAgain(row)) throw new InvalidStateError('Only a mail that did not go can be sent again.')
    if (row.failureCode === 'NOT_SURE' && body.twice !== true) {
      const words = 'The mail service gave no answer: this mail may have arrived. Send it again only if it did not.'
      throw new DomainError('conflict', words, [{ path: 'refusal/MAY_ARRIVE_TWICE', message: words }])
    }
    const blocked = await suppressedAmong(tx, [...row.to, ...row.cc, ...row.bcc])
    if (blocked.size > 0) {
      const words = 'An address of this mail is blocked. Let it go first, under Blocked addresses.'
      throw new DomainError('conflict', words, [{ path: 'refusal/BLOCKED_ADDRESS', message: words }])
    }
    const identity = await sendingIdentity(tx, row.companyId, null, 'CONVERSATION')
    const message = await tx.message.findUnique({ where: { id: row.messageId! }, select: { authorId: true, authorName: true, authorKind: true } })
    const writer = message?.authorKind === 'USER' && message.authorId ? await tx.user.findUnique({ where: { id: message.authorId }, select: { displayName: true, email: true } }) : null
    const from = fromLine(identity, writer ? { name: writer.displayName, email: writer.email } : message?.authorName ? { name: message.authorName, email: null } : null)
    await tx.emailOutbound.update({
      where: { id: mailId },
      data: { status: 'QUEUED', failedAt: null, failureCode: null, lastError: null, claimedUntil: null, identityId: identity.id, fromAddress: from.address, fromName: from.name },
      select: { id: true },
    })
    tools.audit({ recordType: 'EmailOutbound', recordId: mailId, companyId: row.companyId, before: { status: 'FAILED', identityId: row.identityId, failureCode: row.failureCode }, after: { status: 'QUEUED', identityId: identity.id } })
    tools.emit(eventFor(queued, { subject: mailId, companyId: row.companyId, payload: { outboundId: mailId, threadId: row.threadId!, messageId: row.messageId! } }))
    tools.emit(eventFor(statusChanged, { subject: mailId, companyId: row.companyId, payload: { outboundId: mailId, threadId: row.threadId, recordType: row.recordType, recordId: row.recordId, status: 'QUEUED' } }))
    return { id: mailId, from: from.address }
  })
  return result
}
