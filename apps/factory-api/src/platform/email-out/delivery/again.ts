import type { Prisma } from '@nexus/factory-db'
import { EMAIL_SEND } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { EMAIL_DELIVERY_VIEW } from '@nexus/factory-domain/email-delivery/permissions'
import { events as emailEvents } from '@nexus/factory-domain/email/events'
import { fromLine } from '@nexus/factory-domain/email/headers'
import { mailRefused, MAX_AGAIN_AGE_MS } from '@nexus/factory-domain/email/mailbox'
import { isAddress, normalizeAddress } from '@nexus/factory-domain/email/rules'
import { eventFor } from '@nexus/factory-domain/events/define'
import { command, type CommandCaller } from '../../../core/command'
import { movedOf, notTrueAnyMore, withMoved } from '../mailbox/still-true'
import { sendingIdentity, suppressedAmong } from '../outbound'
import { everyCustomerActor } from './log'

/**
 * "Send again" on a mail that did not go (POST /email/delivery/:mailId/again): the same mail — its text is its thread's message, its
 * recipients and its subject as they were — goes back into the queue, once, and leaves from the company's address of today (the
 * mailbox it was written for may be gone). Only a mail that never left: one that came back (a bounce) or was sent is not this.
 *
 * What was right when it was written is asked again (mailbox/still-true.ts): the person, what is due, the paper, the order; and a mail
 * older than 30 days is written new.
 *
 * "Do not send" on a mail that waits for the mailbox (POST /email/delivery/:mailId/stop): it never left, and now it never will. It is
 * taken back (WITHDRAWN), by name; whoever may send mail for the company may do it, not only the person who wrote it.
 *
 * Who may: whoever reads the mail log and may send mail for that company (email.send): no right of its own.
 */

type AgainRow = { readonly status: string; readonly messageId: string | null; readonly sentAt: Date | null; readonly sesMessageId: string | null; readonly to: readonly string[]; readonly textKept: boolean }

/** Is it a mail whose whole text is kept and which never left (nor lost its addresses to an erasure)? One that carried a link is not. */
export const canGoAgain = (row: AgainRow): boolean => row.status === 'FAILED' && row.messageId !== null && row.textKept && row.sentAt === null && row.sesMessageId === null && row.to.every(isAddress)

const sameAddresses = (seen: readonly string[], now: readonly string[]): boolean => {
  const [a, b] = [new Set(seen.map(normalizeAddress)), new Set(now.map(normalizeAddress))]
  return a.size === b.size && [...a].every((address) => b.has(address))
}

const ROW = { id: true, companyId: true, status: true, threadId: true, messageId: true, sentAt: true, sesMessageId: true, textKept: true, to: true, cc: true, bcc: true, identityId: true, failureCode: true, recordType: true, recordId: true, queuedAt: true } as const satisfies Prisma.EmailOutboundSelect
const [queued, statusChanged] = emailEvents

/** The mail as this person may see and send it, or the refusal. */
async function mailFor(caller: CommandCaller, mailId: string) {
  const actor = everyCustomerActor(caller)
  const seen = isUuid(mailId) ? await caller.withClient((client) => client.emailOutbound.findUnique({ where: { id: mailId }, select: { companyId: true } })) : null
  if (!seen || !can(actor, EMAIL_DELIVERY_VIEW, { companyId: seen.companyId })) throw new NotFoundError('Mail not found.')
  if (!can(actor, EMAIL_SEND, { companyId: seen.companyId })) throw new ForbiddenError()
}

/** "Do not send": a mail that waits for the mailbox never leaves. Pressed twice, it stays as it is. */
export async function stopWaiting(caller: CommandCaller, mailId: string, idempotencyKey?: string): Promise<{ id: string }> {
  await mailFor(caller, mailId)
  const { result } = await command(caller, { name: 'email.doNotSend', idempotencyKey, input: { mailId } }, async (tools) => {
    const { tx, now, context } = tools
    // One stop or claim at a time: the worker's claim locks the same row.
    await tx.$queryRaw`SELECT id FROM "EmailOutbound" WHERE id = ${mailId}::uuid FOR UPDATE`
    const row = await tx.emailOutbound.findUniqueOrThrow({ where: { id: mailId }, select: { ...ROW, waitingFor: true } })
    if (row.status !== 'WITHDRAWN') {
      if (row.status !== 'QUEUED' || row.waitingFor === null || context.audience !== 'office') throw mailRefused('NOT_WAITING')
      await tx.emailOutbound.update({ where: { id: mailId }, data: { status: 'WITHDRAWN', withdrawnAt: now, withdrawnById: context.actorId, waitingFor: null, waitingSince: null, version: { increment: 1 } }, select: { id: true } })
      tools.emit(eventFor(statusChanged, { subject: mailId, companyId: row.companyId, payload: { outboundId: mailId, threadId: row.threadId, recordType: row.recordType, recordId: row.recordId, status: 'WITHDRAWN' } }))
    }
    tools.audit({ recordType: 'EmailOutbound', recordId: mailId, companyId: row.companyId, before: { status: row.status, waitingFor: row.waitingFor }, after: { status: 'WITHDRAWN' } })
    return { id: mailId }
  })
  return result
}

export async function sendAgain(caller: CommandCaller, mailId: string, body: { readonly twice?: boolean | undefined; readonly newAddresses?: readonly string[] | undefined }, idempotencyKey?: string): Promise<{ id: string; from: string }> {
  await mailFor(caller, mailId)
  const { result } = await command(caller, { name: 'email.sendAgain', idempotencyKey, input: { mailId, twice: body.twice === true, newAddresses: body.newAddresses ?? null } }, async (tools) => {
    const { tx } = tools
    await tx.$queryRaw`SELECT id FROM "EmailOutbound" WHERE id = ${mailId}::uuid FOR UPDATE`
    const kept = await tx.emailOutbound.findUniqueOrThrow({ where: { id: mailId }, select: ROW })
    if (!canGoAgain(kept)) throw mailRefused(kept.status === 'FAILED' && !kept.textKept ? 'TEXT_NOT_KEPT' : 'WENT_ALREADY')
    // The person has another address now: they saw both, and it goes to the new one (never by itself, and never to one that changed again
    // since the look: nobody saw that one).
    const moved = body.newAddresses ? await movedOf(tx, kept) : []
    if (body.newAddresses && !sameAddresses(body.newAddresses, moved.map((entry) => entry.to))) throw mailRefused('ADDRESS_CHANGED')
    const row = withMoved(kept, moved)
    if (!canGoAgain(row)) throw mailRefused(row.status === 'FAILED' && !row.textKept ? 'TEXT_NOT_KEPT' : 'WENT_ALREADY')
    if (row.failureCode === 'NOT_SURE' && body.twice !== true) throw mailRefused('MAY_ARRIVE_TWICE')
    if (tools.now.getTime() - row.queuedAt.getTime() > MAX_AGAIN_AGE_MS) throw mailRefused('TOO_OLD')
    const over = await notTrueAnyMore(tx, row, tools.now)
    if (over) throw mailRefused(over)
    const blocked = await suppressedAmong(tx, [...row.to, ...row.cc, ...row.bcc])
    if (blocked.size > 0) throw mailRefused('BLOCKED_ADDRESS')
    const identity = await sendingIdentity(tx, row.companyId, null, 'CONVERSATION')
    const message = await tx.message.findUnique({ where: { id: row.messageId! }, select: { authorId: true, authorName: true, authorKind: true } })
    const writer = message?.authorKind === 'USER' && message.authorId ? await tx.user.findUnique({ where: { id: message.authorId }, select: { displayName: true, email: true } }) : null
    const from = fromLine(identity, writer ? { name: writer.displayName, email: writer.email } : message?.authorName ? { name: message.authorName, email: null } : null)
    await tx.emailOutbound.update({
      where: { id: mailId },
      data: { ...(moved.length > 0 ? { to: [...row.to], cc: [...row.cc], bcc: [...row.bcc] } : {}), status: 'QUEUED', failedAt: null, failureCode: null, lastError: null, claimedUntil: null, identityId: identity.id, fromAddress: from.address, fromName: from.name },
      select: { id: true },
    })
    tools.audit({ recordType: 'EmailOutbound', recordId: mailId, companyId: row.companyId, before: { status: 'FAILED', identityId: row.identityId, failureCode: row.failureCode }, after: { status: 'QUEUED', identityId: identity.id, ...(moved.length > 0 ? { toTheNewAddressOf: moved.map((entry) => entry.at) } : {}) } })
    tools.emit(eventFor(queued, { subject: mailId, companyId: row.companyId, payload: { outboundId: mailId, threadId: row.threadId!, messageId: row.messageId! } }))
    tools.emit(eventFor(statusChanged, { subject: mailId, companyId: row.companyId, payload: { outboundId: mailId, threadId: row.threadId, recordType: row.recordType, recordId: row.recordId, status: 'QUEUED' } }))
    return { id: mailId, from: from.address }
  })
  return result
}
