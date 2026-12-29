import type { FactoryClient, Prisma } from '@nexus/factory-db'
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
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { bounceTaskDone } from '../delivery-status/tasks'
import { officeAmong } from '../mailbox/returned'
import { wrongAddressesOf } from '../mailbox/came-back'
import { movedOf, notTrueAnyMore, sentAnew, withMoved, type MovedAddress } from '../mailbox/still-true'
import { suppress } from '../notifications'
import { sendEmail, sendingIdentity, suppressedAmong } from '../outbound'
import { everyCustomerActor } from './log'
import { withoutPrices } from '../../portal/tasks/price-sight'

/**
 * "Send again" on a mail that did not go (POST /email/delivery/:mailId/again): the same mail — its text is its thread's message, its
 * recipients and its subject as they were — goes back into the queue, once, and leaves from the company's address of today (the
 * mailbox it was written for may be gone). Only a mail that never left: one that was sent is not this.
 *
 * "Send to the new address" on a mail that CAME BACK because the address was wrong: once somebody corrected the person's address, the same
 * words go as a new mail on the same thread, only to those whose address came back and only to the address the presser saw. A mail that
 * carried a link or a paper is sent from its own page (a paper that came back says "not sent" there by itself). The sender's task is done.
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

type CameBackRow = Pick<Prisma.EmailOutboundGetPayload<{ select: typeof ROW }>, 'id' | 'status' | 'messageId' | 'threadId' | 'recordType' | 'recordId' | 'to' | 'cc' | 'bcc' | 'queuedAt'>

/** What "Block this address" would block: wrong, not blocked yet, and nobody of our own office. */
export async function toBlock(db: FactoryClient | Prisma.TransactionClient, row: Pick<CameBackRow, 'id' | 'status' | 'to' | 'cc' | 'bcc'>): Promise<readonly string[]> {
  if (row.status !== 'BOUNCED') return []
  const wrong = [...(await wrongAddressesOf(db, row))]
  if (wrong.length === 0) return []
  // One that was blocked before and let go by a person is not asked about again.
  const known = new Set((await db.suppression.findMany({ where: { address: { in: wrong } }, select: { address: true } })).map((entry) => entry.address))
  const ours = await officeAmong(db, wrong)
  return wrong.filter((address) => !known.has(address) && !ours.has(address))
}

/**
 * "Block this address" (POST /email/delivery/:mailId/block): another mail server said that the address is wrong, and a person believes it. No
 * mail goes there any more until somebody lets it (Blocked addresses). Whoever may send mail for the company; the block names them.
 */
export async function blockWrongAddress(caller: CommandCaller, mailId: string, idempotencyKey?: string): Promise<{ id: string; blocked: number }> {
  await mailFor(caller, mailId)
  const { result } = await command(caller, { name: 'email.blockWrongAddress', idempotencyKey, input: { mailId } }, async (tools) => {
    const { tx, now, context } = tools
    if (context.audience !== 'office') throw new ForbiddenError()
    await tx.$queryRaw`SELECT id FROM "EmailOutbound" WHERE id = ${mailId}::uuid FOR UPDATE`
    const row = await tx.emailOutbound.findUniqueOrThrow({ where: { id: mailId }, select: ROW })
    const addresses = await toBlock(tx, row)
    for (const address of addresses) await suppress(tools, address, 'MANUAL', 'came back', now, mailId, context.actorId)
    tools.audit({ recordType: 'EmailOutbound', recordId: mailId, companyId: row.companyId, after: { blocked: addresses.length } })
    return { id: mailId, blocked: addresses.length }
  })
  return result
}

/** Whose address came back and is another one now, of a mail that can go to the new one; none: nothing to send. */
export async function movedAfterReturn(db: FactoryClient | Prisma.TransactionClient, row: CameBackRow): Promise<readonly MovedAddress[]> {
  if (row.status !== 'BOUNCED' || !row.messageId || !row.recordType || !row.recordId) return []
  const moved = await movedOf(db, row)
  if (moved.length === 0) return []
  const wrong = await wrongAddressesOf(db, row)
  const theirs = moved.filter((entry) => wrong.has(entry.from))
  if (theirs.length === 0) return []
  const message = await db.message.findUnique({ where: { id: row.messageId }, select: { bodyText: true, attachmentFileIds: true } })
  // Its words are kept only when the worker made the mail from them; one with a link was made in memory and never had this event.
  const kept = await db.outboxEvent.count({ where: { type: queued.type, subject: row.id } })
  const paper = (message?.attachmentFileIds.length ?? 0) > 0 ? await db.generatedDocument.count({ where: { fileId: { in: message!.attachmentFileIds } } }) : 0
  if (!message?.bodyText || kept === 0 || paper > 0) return []
  const gone = { ...row, to: theirs.map((entry) => entry.to), cc: [], bcc: [] }
  return (await sentAnew(db, gone)) ? [] : theirs
}

const ROW = { id: true, companyId: true, status: true, threadId: true, messageId: true, sentAt: true, sesMessageId: true, textKept: true, textWithSums: true, to: true, cc: true, bcc: true, identityId: true, failureCode: true, recordType: true, recordId: true, queuedAt: true } as const satisfies Prisma.EmailOutboundSelect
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
    if (kept.status === 'BOUNCED') return toTheNewAddress(tools, kept, body.newAddresses)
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
    await askWhoReadsPrices(tx, row, [...row.to, ...row.cc, ...row.bcc])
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

/** Mails whose words name sums, by what they are about. */
const NAMES_SUMS: readonly string[] = ['PaymentReminder', 'Invoice', 'Quote']

/** Whether everybody at these addresses reads the prices of the customer this mail's conversation is with. */
async function readAllPrices(tx: CommandTools['tx'], row: { readonly companyId: string; readonly threadId: string }, emails: readonly string[]): Promise<boolean> {
  const { partyId } = await tx.thread.findUniqueOrThrow({ where: { id: row.threadId }, select: { partyId: true } })
  return partyId !== null && (await withoutPrices(tx, { companyId: row.companyId, partyId }, emails)).size === 0
}

/** A mail with sums, in its words or in a file of it, goes again only to who sees prices now. */
async function askWhoReadsPrices(tx: CommandTools['tx'], row: { readonly companyId: string; readonly threadId: string | null; readonly messageId: string | null; readonly recordType: string | null }, emails: readonly string[]): Promise<void> {
  const thread = row.threadId ? await tx.thread.findUnique({ where: { id: row.threadId }, select: { partyId: true } }) : null
  if (!thread?.partyId) return
  const files = row.messageId ? ((await tx.message.findUnique({ where: { id: row.messageId }, select: { attachmentFileIds: true } }))?.attachmentFileIds ?? []) : []
  const priced = NAMES_SUMS.includes(row.recordType ?? '') || (files.length > 0 && (await tx.storedFile.count({ where: { id: { in: files }, priced: true } })) > 0)
  if (priced && (await withoutPrices(tx, { companyId: row.companyId, partyId: thread.partyId }, emails)).size > 0) throw mailRefused('SEES_NO_PRICES')
}

/** The same words as a new mail, to the people whose address came back and is corrected now; inside the command. */
async function toTheNewAddress(tools: CommandTools, kept: Prisma.EmailOutboundGetPayload<{ select: typeof ROW }>, seen: readonly string[] | undefined): Promise<{ id: string; from: string }> {
  const { tx, context, now } = tools
  if (context.audience !== 'office') throw new ForbiddenError()
  const moved = await movedAfterReturn(tx, kept)
  if (moved.length === 0) throw mailRefused('WENT_ALREADY')
  const to = moved.map((entry) => entry.to)
  if (!seen || !sameAddresses(seen, to)) throw mailRefused('ADDRESS_CHANGED')
  if (now.getTime() - kept.queuedAt.getTime() > MAX_AGAIN_AGE_MS) throw mailRefused('TOO_OLD')
  const over = await notTrueAnyMore(tx, withMoved(kept, moved), now)
  if (over) throw mailRefused(over)
  if ((await suppressedAmong(tx, to)).size > 0) throw mailRefused('BLOCKED_ADDRESS')
  await askWhoReadsPrices(tx, kept, to)
  const message = await tx.message.findUniqueOrThrow({ where: { id: kept.messageId! }, select: { bodyText: true, attachmentFileIds: true } })
  const mail = await tx.emailOutbound.findUniqueOrThrow({ where: { id: kept.id }, select: { subject: true, locale: true } })
  // Its own words, with the sums, go on to who reads prices; to another one it says what its message says.
  const own = kept.textWithSums !== null && kept.threadId !== null && (await readAllPrices(tx, { companyId: kept.companyId, threadId: kept.threadId }, to)) ? kept.textWithSums : null
  const sender = await tx.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { displayName: true, email: true } })
  // From the company the first one left from (a customer's conversation may belong to no single company).
  const identity = await sendingIdentity(tx, kept.companyId, null, 'CONVERSATION')
  const { outbound } = await sendEmail(tools, { asBefore: true, record: { type: kept.recordType!, id: kept.recordId! }, identityId: identity.id, sender: { userId: context.actorId, name: sender.displayName, email: sender.email }, to, subject: mail.subject, body: message.bodyText!, ...(own === null ? {} : { textWithSums: own }), attachments: message.attachmentFileIds, locale: mail.locale })
  await bounceTaskDone(tools, kept.id)
  tools.audit({ action: 'email.sentToTheNewAddress', recordType: 'EmailOutbound', recordId: kept.id, companyId: kept.companyId, before: { status: 'BOUNCED' }, after: { newMail: outbound.id, toTheNewAddressOf: moved.map((entry) => entry.at) } })
  const from = await tx.emailOutbound.findUniqueOrThrow({ where: { id: outbound.id }, select: { fromAddress: true } })
  return { id: outbound.id, from: from.fromAddress }
}
