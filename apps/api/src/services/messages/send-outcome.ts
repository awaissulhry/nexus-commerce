/**
 * Messages — how a send ended, written in ONE place for every door (the page, an automatic rule, "Contact buyer", Claude):
 * the row, the chat it stands in, the account it went through, and the event other parts read.
 *
 *   SENT        the channel took it. (Nobody tells us "delivered".)
 *   FAILED      the channel said no, or nothing left: it may be sent again.
 *   UNKNOWN     the call left and no clear answer came: only a person, or the next read of the chat, may settle it.
 *   SUPPRESSED  the buyer wants no mails.   DRY_RUN   sending is switched off.
 *
 * A late answer may still settle a row the tick already called UNKNOWN; nothing else is written twice.
 */
import type { Prisma } from '@prisma/client'
import { withoutPerson } from '@nexus/shared/message-privacy'
import prisma from '../../db.js'
import { publishEvent } from '../../lib/events/publish.js'
import { threadChanged } from '../message-events.service.js'
import { recount } from './thread-store.js'

export type SendOutcome = 'SENT' | 'FAILED' | 'UNKNOWN' | 'SUPPRESSED' | 'DRY_RUN'
export interface SendResult {
  outcome: SendOutcome
  providerRef?: string | null
  externalMessageId?: string | null
  /** Our short code; the page chooses its help by it. */
  errorCode?: string | null
  /** The channel's own words. */
  words?: string | null
}

type Tx = Prisma.TransactionClient
/** The routes of the release before Messages: only their event has a shape that release accepts (events, catalog.ts). */
const OLD_ROUTES = ['EMAIL', 'AMAZON', 'EBAY']
const OLD_OUTCOMES = ['SENT', 'DRY_RUN', 'SUPPRESSED', 'FAILED']

/**
 * The channel's id for this message, when it is free. A read of the chat can bring our own message back a moment before the
 * send is written down: then that second row goes, in the same chat. In another chat it stays, and this row has no id.
 * A message that surely went out must never end as "not sure" because of its number.
 */
async function freeOf(tx: Tx, messageId: string, externalMessageId: string | null): Promise<string | null> {
  if (!externalMessageId) return null
  const mine = await tx.buyerMessage.findUnique({ where: { id: messageId }, select: { threadId: true, channel: true } })
  const twin = mine && await tx.buyerMessage.findUnique({ where: { workspace_externalMessage: { channel: mine.channel, externalMessageId } } as never, select: { id: true, threadId: true, direction: true, sendKey: true } })
  if (!twin || twin.id === messageId) return externalMessageId
  if (twin.threadId !== mine!.threadId || twin.direction !== 'OUT' || twin.sendKey) return null
  await tx.buyerMessage.delete({ where: { id: twin.id } })
  return externalMessageId
}

/** The chat of a message, locked. Everybody takes the chat first and the message second: two that meet stand in line, they never block each other. */
export async function lockChatOf(tx: Tx, messageId: string): Promise<void> {
  const row = await tx.buyerMessage.findUnique({ where: { id: messageId }, select: { threadId: true } })
  if (row?.threadId) await tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${row.threadId} FOR UPDATE`
}

export async function finishSend(messageId: string, result: SendResult): Promise<boolean> {
  const threadId = await prisma.$transaction(async (tx) => {
    await lockChatOf(tx, messageId)
    const now = new Date()
    const externalMessageId = await freeOf(tx, messageId, result.externalMessageId ?? null)
    const { count } = await tx.buyerMessage.updateMany({
      where: { id: messageId, status: { in: ['SENDING', 'UNKNOWN'] } },
      data: {
        status: result.outcome, providerRef: result.providerRef ?? null, error: result.words ?? null, errorCode: result.errorCode ?? null,
        ...(externalMessageId ? { externalMessageId } : {}), ...(result.outcome === 'SENT' || result.outcome === 'DRY_RUN' ? { sentAt: now } : {}),
      },
    })
    if (count === 0) return null
    const row = await tx.buyerMessage.findUniqueOrThrow({ where: { id: messageId }, select: { threadId: true, orderId: true, channel: true, route: true } })
    await settleThread(tx, row.threadId, result.outcome, result.words ?? null, now)
    if (row.orderId && OLD_ROUTES.includes(row.route) && OLD_OUTCOMES.includes(result.outcome)) {
      await publishEvent(tx, 'customer.message.sent', { messageId, orderId: row.orderId, channel: row.channel, route: row.route as 'EMAIL', outcome: result.outcome as 'SENT' })
    }
    return row.threadId ?? ''
  })
  if (threadId) threadChanged(threadId)
  return threadId !== null
}

/**
 * The channel refused a message AFTER it had taken it: Amazon says so by a mail ("the sender is not permitted"). "Sent" (or
 * "not sure") becomes "Not sent" with the channel's words, and the chat stands on top again. Only the reader of incoming
 * mail calls it, for a mail proven to be the channel's own, in the transaction that notes the mail as used. Null = the message is not
 * one that can be refused any more.
 */
export async function refuseSentIn(tx: Tx, messageId: string, words: string): Promise<{ threadId: string | null } | null> {
  const { count } = await tx.buyerMessage.updateMany({ where: { id: messageId, direction: 'OUT', status: { in: ['SENT', 'UNKNOWN'] } }, data: { status: 'FAILED', errorCode: 'REFUSED_LATER', error: words.slice(0, 1000), sentAt: null } })
  if (count === 0) return null
  const { threadId } = await tx.buyerMessage.findUniqueOrThrow({ where: { id: messageId }, select: { threadId: true } })
  await settleThread(tx, threadId, 'FAILED', words, new Date())
  return { threadId }
}
export async function refuseSent(messageId: string, words: string): Promise<boolean> {
  const done = await prisma.$transaction((tx) => refuseSentIn(tx, messageId, words))
  if (done?.threadId) threadChanged(done.threadId)
  return done !== null
}

/** What an outcome means for the chat: answered = it waits for the buyer; not gone = it is on top again. */
export async function settleThread(tx: Tx, threadId: string | null, outcome: SendOutcome, words: string | null, now: Date): Promise<void> {
  if (!threadId) return
  if (outcome === 'FAILED' || outcome === 'UNKNOWN') {
    const thread = await tx.buyerThread.findUnique({ where: { id: threadId }, select: { sourceId: true } })
    if (outcome === 'FAILED' && thread?.sourceId) await tx.messageSource.updateMany({ where: { id: thread.sourceId }, data: { lastFailureAt: now, lastFailureWords: words ? withoutPerson(words).slice(0, 500) : null } })
    return recount(tx, threadId, { state: 'TO_ANSWER', doneAt: null, doneBy: null, doneAs: null, snoozedUntil: null })
  }
  await recount(tx, threadId)
  if (outcome !== 'SENT') return
  const after = await tx.buyerThread.findUnique({ where: { id: threadId }, select: { state: true, answerSince: true, sourceId: true } })
  // Our answer went out and nothing newer waits: the chat waits for the buyer now.
  if (after && (after.state !== 'TO_ANSWER' || !after.answerSince)) await recount(tx, threadId, { state: 'WAITING', doneAt: null, doneBy: null, doneAs: null, unread: 0, snoozedUntil: null })
  if (after?.sourceId) await tx.messageSource.updateMany({ where: { id: after.sourceId, lastFailureAt: { not: null } }, data: { lastFailureAt: null, lastFailureWords: null } })
}
