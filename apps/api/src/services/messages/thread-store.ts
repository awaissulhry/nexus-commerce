/**
 * Messages — the one writer of chats (BuyerThread) and of incoming words (BuyerMessage, direction IN).
 *
 *   upsertIncoming      a message a channel read or a mail brought: one transaction, the chat's row locked, the same message
 *                       twice is one row; the order, the topic, the owner, the clock and the state follow from it.
 *   ensureThreadForOrder  the chat of an order, made when there is none ("Contact buyer", an automatic message).
 *   setState            what a person does to chats: done, nothing to do, open again, snooze, assign, topic, link an order.
 *   recount             a chat's facts from its own messages (thread-facts.ts), after any change of a message.
 *   joinThreads, linkOrder, orderCandidates, adoptOldMessages
 *   deleteThreads, restoreThreads, deleteForGood, purgeDue, eraseBuyer   — keeping and deleting (message-retention rules).
 *
 * Outgoing messages are written by send.service.ts, which calls `recount` here. Every hint to the page goes out after the
 * commit, ids only. Nothing in this file logs a word of a buyer.
 */
import type { Prisma } from '@prisma/client'
import { deadlineOf } from '@nexus/shared/message-clock'
import { chatLanguage, languageOfPlace, sentenceLanguage } from '@nexus/shared/message-language'
import { namesOf, personOfAddress, withoutPerson } from '@nexus/shared/message-privacy'
import { MESSAGE_TOPICS, type MessageTopic, type OrderCandidate, type ThreadChange, type ThreadChangeAnswer } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { likeEscaped } from '../../lib/like-pattern.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { envEnabled } from '../../utils/env-flag.js'
import { logger } from '../../utils/logger.js'
import { forgetWordsOf } from '../agents/buyer-text.js'
import { publishMessageEvent, threadChanged } from '../message-events.service.js'
import { readNumbersForBuyers } from '../orders/number-for-buyer.js'
import { shipToCountryOf } from '../orders/ship-to.js'
import { MESSAGE_AI_SWITCH } from './ai-state.js'
import { removeFiles } from './file-store.js'
import { refuse } from './refusal.js'
import { readSettings } from './settings-store.js'
import { COPIED, NOTICE, threadFacts } from './thread-facts.js'
import { answerableUntil, buyerKeyOf, ebayBuyerOf, marketOf, purgeTimeOf, shownName, threadKeys, topicOf } from './thread-rules.js'

type Tx = Prisma.TransactionClient
type Thread = Prisma.BuyerThreadGetPayload<object>

/** `sourceRef`: the file stands with the channel and is fetched when it is opened. `storageKey`: the buyer gave it to us on our own page, so it lies in our private store. */
export interface IncomingFile { name: string; mime?: string | null; bytes?: number | null; sourceRef?: string; storageKey?: string }
export interface IncomingMessage {
  channel: string
  /** Built with `threadKeys` (thread-rules.ts). */
  threadKey: string
  externalThreadId?: string | null
  /** The channel's id of the message; the same id twice is the same message. */
  externalMessageId: string
  connectionId?: string | null
  sourceId?: string | null
  marketplace?: string | null
  /** BUYER wrote it · US = our own answer, written on the channel's page · CHANNEL = a notice of the channel itself. */
  from: 'BUYER' | 'US' | 'CHANNEL'
  route: string
  body: string
  subject?: string | null
  /** The channel's time of the message. */
  at: Date
  buyerName?: string | null
  /** Where an answer goes: the masked address, the eBay name, the Meta person id. */
  replyTo?: string | null
  /** The mail header the channel's id of a person hides behind; default: replyTo. Makes `buyerKey`. */
  buyer?: string | null
  orderNumber?: string | null
  /** The channel's own item number (eBay legacy item id), to find the order or the product. */
  itemId?: string | null
  readByBuyerAt?: Date | null
  /** A chat of the channel itself, or a mail that is not from who it says. */
  kind?: 'BUYER' | 'SYSTEM' | 'SPAM'
  files?: IncomingFile[]
  /** The buyer pressed what it is about (our own page); without it the words say it. */
  topic?: MessageTopic | null
}

const FACT_SELECT = { direction: true, status: true, via: true, body: true, bodyEn: true, channelAt: true, sentAt: true, sendingAt: true, createdAt: true } as const
const ORDER_SELECT = { id: true, channel: true, marketplace: true, channelOrderId: true, customerId: true, customerName: true, customerEmail: true, channelConnectionId: true, ebayMetadata: true, shippingAddress: true, deliveredAt: true, shippedAt: true } as const
type LinkOrder = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>

export { ebayBuyerOf }
/** An e-mail address Nexus may write to: eBay's placeholder (".invalid") is none. */
export const usableEmail = (email: string | null | undefined): string | null => {
  const value = (email ?? '').trim()
  return value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !/\.invalid$/i.test(value) ? value : null
}

/** The chat's row, locked until the transaction ends. */
async function lockThread(tx: Tx, id: string): Promise<Thread | null> {
  const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "BuyerThread" WHERE id = ${id} FOR UPDATE`
  return row ? tx.buyerThread.findUnique({ where: { id } }) : null
}

/**
 * Who answers (Settings): the line of the topic, else "All other chats". A chat keeps the person it has. One exception: it
 * stood with "All other chats" because nobody knew the topic yet ("Buongiorno"), and the next message says it.
 */
function ownerFor(thread: { assignedToUserId: string | null; topic: string | null }, topic: string | null, owners: { topic: string; userId: string }[]): { assignedToUserId?: string } {
  const rest = owners.find((owner) => owner.topic === 'ALL')?.userId ?? null
  const own = topic && topic !== 'ALL' ? owners.find((owner) => owner.topic === topic)?.userId ?? null : null
  const free = !thread.assignedToUserId || (!thread.topic && thread.assignedToUserId === rest)
  const next = free ? own ?? (thread.assignedToUserId ? null : rest) : null
  return next ? { assignedToUserId: next } : {}
}

/** New reply goals hold for the chats that wait now too. */
export async function resetClocks(): Promise<void> {
  const { goals } = await readSettings()
  const waiting = await prisma.buyerThread.findMany({ where: { answerSince: { not: null }, deletedAt: null }, select: { id: true, channel: true, answerSince: true, firstInAt: true, lastInAt: true, answerBy: true, clockKind: true } })
  for (const { id, answerBy, clockKind, ...facts } of waiting) {
    const clock = deadlineOf({ ...facts, goals })
    if (!clock || (clock.kind === clockKind && clock.answerBy.getTime() === answerBy?.getTime())) continue
    // A message that came in meanwhile has written its own clock already.
    await prisma.buyerThread.updateMany({ where: { id, answerSince: facts.answerSince, lastInAt: facts.lastInAt }, data: { answerBy: clock.answerBy, clockKind: clock.kind } })
  }
}

/** What the day of the clean depends on (thread-rules.ts, `purgeTimeOf`). */
const PURGE_ORDER = { status: true, deliveredAt: true, shippedAt: true, cancelledAt: true } as const

/** Writes on the chat what its messages say now. Call it in the transaction that changed a message. */
export async function recount(tx: Tx, threadId: string, extra: Prisma.BuyerThreadUncheckedUpdateInput = {}): Promise<void> {
  const [thread, messages, settings] = await Promise.all([
    tx.buyerThread.findUnique({ where: { id: threadId }, select: { channel: true, doneAt: true, state: true, purgedAt: true, replyTo: true, order: { select: PURGE_ORDER } } }),
    tx.buyerMessage.findMany({ where: { threadId, deletedAt: null }, select: FACT_SELECT }),
    readSettings(tx),
  ])
  if (!thread) return
  const state = (extra.state as string | undefined) ?? thread.state
  const doneAt = extra.doneAt !== undefined ? (extra.doneAt as Date | null) : thread.doneAt
  const facts = threadFacts(messages, { channel: thread.channel, doneAt, goals: settings.goals })
  const open = state === 'TO_ANSWER'
  const lastAt = facts.lastAt ?? undefined
  await tx.buyerThread.update({
    where: { id: threadId },
    data: {
      firstInAt: facts.firstInAt, lastInAt: facts.lastInAt, lastOutAt: facts.lastOutAt, lastWords: facts.lastWords, lastWordsEn: facts.lastWordsEn, hasFailed: facts.hasFailed,
      answerSince: open ? facts.answerSince : null, answerBy: open ? facts.answerBy : null, clockKind: open ? facts.clockKind : null,
      ...(lastAt ? { lastAt, purgeAt: purgeTimeOf({ channel: thread.channel, lastAt, purgedAt: thread.purgedAt, lastInAt: facts.lastInAt, replyTo: thread.replyTo, order: thread.order, keepMonths: settings.keepMonths }) } : {}),
      ...extra,
      version: { increment: 1 },
    },
  })
}

/** The order a message is about, and how it was found; two possible orders = none (a person picks). */
async function findOrder(tx: Tx, input: Pick<IncomingMessage, 'channel' | 'orderNumber' | 'itemId' | 'replyTo' | 'route'>): Promise<{ order: LinkOrder; basis: 'NUMBER' | 'ONLY_ONE' } | null> {
  if (input.orderNumber) {
    const order = await tx.order.findUnique({ where: { channel_channelOrderId: { channel: input.channel as never, channelOrderId: input.orderNumber } } as never, select: ORDER_SELECT })
    if (order) return { order, basis: 'NUMBER' }
  }
  const found = await ordersOfBuyer(tx, input)
  return found.length === 1 ? { order: found[0], basis: 'ONLY_ONE' } : null
}

/** The orders this buyer may mean, newest first: eBay by the buyer's name (and the item), a shop by the e-mail address. */
async function ordersOfBuyer(tx: Tx | typeof prisma, who: { channel: string; replyTo?: string | null; itemId?: string | null }): Promise<LinkOrder[]> {
  if (!who.replyTo) return []
  if (who.channel === 'EBAY') {
    return tx.order.findMany({
      where: {
        channel: 'EBAY', deletedAt: null, ebayMetadata: { path: ['buyer', 'username'], equals: who.replyTo },
        ...(who.itemId ? { items: { some: { ebayMetadata: { path: ['legacyItemId'], equals: who.itemId } } } } : {}),
      },
      orderBy: [{ purchaseDate: 'desc' }, { id: 'desc' }], take: 10, select: ORDER_SELECT,
    })
  }
  if (['SHOPIFY', 'WOOCOMMERCE', 'MANUAL', 'ETSY'].includes(who.channel) && usableEmail(who.replyTo)) {
    // An `equals` without case is an ILIKE: "_" and "%" of an address must stand for themselves, or a buyer gets the order of somebody else.
    return tx.order.findMany({ where: { channel: who.channel as never, deletedAt: null, customerEmail: { equals: likeEscaped(who.replyTo), mode: 'insensitive' } }, orderBy: [{ purchaseDate: 'desc' }, { id: 'desc' }], take: 10, select: ORDER_SELECT })
  }
  return []
}

/** A new message of a person, not one of the old ones a first read brings (those get their line when the chat is opened). */
const fromTheBuyerNow = (input: IncomingMessage, kind: string) => kind === 'BUYER' && input.from === 'BUYER' && Date.now() - input.at.getTime() < 48 * 3_600_000
/** The English line, after the commit and beside it: it can never stop or slow a message that comes in. */
function englishLineSoon(messageId: string): void {
  if (!envEnabled(MESSAGE_AI_SWITCH)) return
  void import('./message-ai.service.js').then(({ translateSoon }) => translateSoon([messageId])).catch(() => {})
}

const sameWords = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()

/**
 * eBay's answer to a FIRST message names no conversation. When our own message comes back in a chat Nexus does not know, it
 * is looked for in the chats we started. The best proof is the channel's own id of the message, when eBay gave it with the
 * send; else the same account, the same buyer and the same words in a message without an id. One chat fits → it is that
 * one. Two fit → none: never a guess.
 */
async function startedByUs(tx: Tx, input: IncomingMessage): Promise<string | null> {
  if (input.from !== 'US') return null
  const sent = await tx.buyerMessage.findUnique({
    where: { workspace_externalMessage: { channel: input.channel, externalMessageId: input.externalMessageId } } as never,
    select: { direction: true, thread: { select: { id: true, threadKey: true, connectionId: true, deletedAt: true } } },
  })
  if (sent) return sent.direction === 'OUT' && sent.thread && !sent.thread.deletedAt && sent.thread.threadKey.startsWith(threadKeys.order('')) && sent.thread.connectionId === (input.connectionId ?? null) ? sent.thread.id : null
  if (!input.replyTo) return null
  const chats = await tx.buyerThread.findMany({
    where: { threadKey: { startsWith: threadKeys.order('') }, channel: input.channel, connectionId: input.connectionId ?? null, replyTo: input.replyTo, deletedAt: null },
    select: { id: true, messages: { where: { direction: 'OUT', externalMessageId: null, deletedAt: null, status: { in: ['SENDING', 'UNKNOWN', 'SENT', 'PENDING'] } }, select: { body: true } } },
  })
  const fits = chats.filter((chat) => chat.messages.some((m) => sameWords(m.body, input.body)))
  return fits.length === 1 ? fits[0].id : null
}

/**
 * Our own answer read back from the channel: it proves that a message we were not sure about went out. The same for words a person copied
 * to send them there: "Did you send it?" is answered by the channel, and the words do not stand in the chat twice.
 */
async function settleOwn(tx: Tx, threadId: string, input: IncomingMessage): Promise<string | null> {
  const rows = await tx.buyerMessage.findMany({
    where: { threadId, direction: 'OUT', externalMessageId: null, deletedAt: null, OR: [{ status: { in: ['SENDING', 'UNKNOWN', 'SENT', 'PENDING'] } }, { status: 'DRAFT', errorCode: COPIED }] },
    orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, body: true, status: true, sendingAt: true, createdAt: true },
  })
  const hit = rows.find((row) => sameWords(row.body, input.body) && input.at.getTime() >= (row.sendingAt ?? row.createdAt).getTime() - 5 * 60_000)
  if (!hit) return null
  await tx.buyerMessage.update({ where: { id: hit.id }, data: { status: 'SENT', externalMessageId: input.externalMessageId, channelAt: input.at, sentAt: input.at, error: null, errorCode: null, ...(hit.status === 'DRAFT' ? { via: 'copied' } : {}), ...(input.readByBuyerAt ? { readByBuyerAt: input.readByBuyerAt } : {}) } })
  return hit.id
}

/** We answered on the channel's own page, or an answer nobody was sure about did go out: the chat waits for the buyer now. */
async function nobodyWaits(tx: Tx, threadId: string): Promise<void> {
  const after = await tx.buyerThread.findUniqueOrThrow({ where: { id: threadId }, select: { state: true, answerSince: true } })
  if (after.state === 'TO_ANSWER' && !after.answerSince) await recount(tx, threadId, { state: 'WAITING', unread: 0 })
}

/** The ONLY way a message from outside gets into Nexus. Twice the same message answers the first row. */
export async function upsertIncoming(input: IncomingMessage): Promise<{ threadId: string; messageId: string; isNew: boolean }> {
  const workspaceId = workspaceIdForQuery()
  const kind = input.kind ?? 'BUYER'
  const answer = await prisma.$transaction(async (tx) => {
    const settings = await readSettings(tx)
    const known = await tx.buyerThread.findUnique({ where: { threadKey: input.threadKey } as never, select: { id: true } })
    let threadId = known?.id
    const ours = threadId ? null : await startedByUs(tx, input)
    if (ours) {
      await tx.buyerThread.update({ where: { id: ours }, data: { threadKey: input.threadKey, externalThreadId: input.externalThreadId ?? null, ...(input.sourceId ? { sourceId: input.sourceId } : {}) } })
      threadId = ours
    }
    if (!threadId) {
      const link = await findOrder(tx, input)
      // A chat we started for this order gets the channel's key: one chat, not two. Only the buyer may take it over: a
      // notice of the channel, or a forged mail, that names the order stands apart.
      const started = link && kind === 'BUYER' ? await tx.buyerThread.findUnique({ where: { threadKey: threadKeys.order(link.order.id) } as never, select: { id: true, channel: true } }) : null
      if (started && started.channel === input.channel) {
        await tx.buyerThread.update({ where: { id: started.id }, data: { threadKey: input.threadKey, externalThreadId: input.externalThreadId ?? null, sourceId: input.sourceId ?? null, orderBasis: link!.basis } })
        threadId = started.id
      } else {
        const listing = !link && input.itemId ? await tx.channelListing.findFirst({ where: { channel: input.channel as never, externalListingId: input.itemId }, select: { productId: true } }) : null
        // Two readers at the same time: the second insert does nothing, and both lock the one row below.
        await tx.buyerThread.createMany({
          data: [{
            channel: input.channel, threadKey: input.threadKey, externalThreadId: input.externalThreadId ?? null, connectionId: input.connectionId ?? link?.order.channelConnectionId ?? null, sourceId: input.sourceId ?? null,
            marketplace: input.marketplace ?? link?.order.marketplace ?? null, orderId: link?.order.id ?? null, orderBasis: link?.basis ?? null, customerId: link?.order.customerId ?? null,
            productId: listing?.productId ?? null, externalListingId: input.itemId ?? null, subject: input.subject ?? null,
            // A talk we began on the channel's own page has a buyer too, before they wrote a word.
            ...(input.from === 'US' ? { buyerName: shownName(input.buyerName), replyTo: input.replyTo ?? null, buyerKey: buyerKeyOf(workspaceId, input.channel, input.buyer ?? input.replyTo ?? input.buyerName) } : {}),
            kind, state: kind !== 'BUYER' || input.from === 'CHANNEL' ? 'DONE' : input.from === 'US' ? 'WAITING' : 'TO_ANSWER', lastAt: input.at,
          }],
          skipDuplicates: true,
        })
        threadId = (await tx.buyerThread.findUniqueOrThrow({ where: { threadKey: input.threadKey } as never, select: { id: true } })).id
      }
    }
    const thread = await lockThread(tx, threadId)
    if (!thread) throw new Error('The chat went away while a message was stored.')

    const own = input.from === 'US' ? await settleOwn(tx, thread.id, input) : null
    const about = thread.orderId ? await tx.order.findUnique({ where: { id: thread.orderId }, select: { marketplace: true, shippingAddress: true, shippingAddressOverride: true } }) : null
    // "No, la L" in an Italian chat is Italian, also when its words look Spanish.
    const language = input.from === 'CHANNEL' ? thread.language : chatLanguage({ words: input.body, chat: thread.language, market: about?.marketplace ?? thread.marketplace ?? input.marketplace, country: about ? shipToCountryOf(about) : null })
    const { count } = own ? { count: 0 } : await tx.buyerMessage.createMany({
      data: [{
        threadId: thread.id, orderId: thread.orderId, direction: input.from === 'US' ? 'OUT' : 'IN', channel: input.channel, route: input.route, connectionId: input.connectionId ?? thread.connectionId, externalMessageId: input.externalMessageId,
        authorName: input.from === 'BUYER' ? shownName(input.buyerName) : null, language: sentenceLanguage(input.body) ?? language ?? 'und', subject: input.subject ?? null, body: input.body,
        status: input.from === 'US' ? 'SENT' : 'RECEIVED', channelAt: input.at, ...(input.from === 'US' ? { sentAt: input.at } : {}), via: input.from === 'CHANNEL' ? NOTICE : 'channel', readByBuyerAt: input.readByBuyerAt ?? null,
      }],
      skipDuplicates: true,
    })
    const row = own ? { id: own } : await tx.buyerMessage.findUniqueOrThrow({ where: { workspace_externalMessage: { channel: input.channel, externalMessageId: input.externalMessageId } } as never, select: { id: true, threadId: true } })
    if (count === 0) {
      if (input.readByBuyerAt) await tx.buyerMessage.updateMany({ where: { id: row.id, readByBuyerAt: null }, data: { readByBuyerAt: input.readByBuyerAt } })
      if (own) { await recount(tx, thread.id); await nobodyWaits(tx, thread.id) }
      return { threadId: 'threadId' in row && row.threadId ? row.threadId : thread.id, messageId: row.id, isNew: false }
    }
    if (input.files?.length) await tx.buyerMessageFile.createMany({ data: input.files.map((file) => ({ messageId: row.id, name: file.name.slice(0, 200), mime: file.mime ?? null, bytes: file.bytes ?? null, origin: input.from === 'US' ? 'US' : 'BUYER', sourceRef: file.sourceRef ?? null, storageKey: file.storageKey ?? null })) })

    const fromBuyer = input.from === 'BUYER' && kind === 'BUYER'
    // A question before the sale, and now an order: the chat finds it with the next message.
    const late = fromBuyer && known && !thread.orderId && !thread.orderBasis ? await findOrder(tx, { ...input, replyTo: input.replyTo ?? thread.replyTo, itemId: input.itemId ?? thread.externalListingId }) : null
    if (late) await tx.buyerMessage.updateMany({ where: { threadId: thread.id }, data: { orderId: late.order.id } })
    const topic = fromBuyer && thread.topicBy !== 'PERSON' ? input.topic ?? topicOf(input.body) : null
    // An old message (the first read goes 30 days back) changes the chat only when it is its newest.
    const newest = !thread.lastInAt || input.at >= thread.lastInAt
    const closed = thread.doneAt && input.at <= thread.doneAt
    await recount(tx, thread.id, {
      ...(fromBuyer ? {
        buyerName: shownName(input.buyerName) ?? thread.buyerName, buyerKey: buyerKeyOf(workspaceId, input.channel, input.buyer ?? input.replyTo ?? input.buyerName) ?? thread.buyerKey,
        ...(newest && input.replyTo ? { replyTo: input.replyTo } : {}), ...(newest && input.subject ? { subject: input.subject } : {}),
        ...(newest ? { language } : {}), unread: { increment: 1 },
        ...(newest && !closed ? { state: 'TO_ANSWER', doneAt: null, doneBy: null, doneAs: null, snoozedUntil: null, deletedAt: null, deletedBy: null } : {}),
        ...(newest && topic && !(topic === 'THANKS' && thread.topic) ? { topic, topicBy: RULE_TOPIC } : {}),
        ...ownerFor(thread, topic, settings.owners),
        // The new mail brings the person back into a chat that was cleaned: the next night takes them out again.
        ...(thread.purgedAt ? { purgedAt: null } : {}),
      } : {}),
      ...(input.externalThreadId && !thread.externalThreadId ? { externalThreadId: input.externalThreadId } : {}),
      ...(late ? { orderId: late.order.id, orderBasis: late.basis, customerId: late.order.customerId, marketplace: thread.marketplace ?? late.order.marketplace } : {}),
    })
    if (input.from === 'US') await nobodyWaits(tx, thread.id)
    return { threadId: thread.id, messageId: row.id, isNew: true }
  }, { timeout: 20_000 })
  if (answer.isNew && fromTheBuyerNow(input, kind)) {
    // What the buyer says about the size stands on the chat at once (rules only); the English line comes beside it.
    await import('./size-card.js').then(({ noteSizeAnswer }) => noteSizeAnswer(answer.threadId, answer.messageId)).catch(() => {})
    englishLineSoon(answer.messageId)
  }
  if (answer.isNew) publishMessageEvent({ type: 'message.received', threadId: answer.threadId, channel: input.channel, marketplace: input.marketplace ?? null, ts: Date.now() })
  else threadChanged(answer.threadId)
  return answer
}
const RULE_TOPIC = 'RULE'

/** eBay's item number of an order: eBay takes a first message to a buyer only about an item. */
export async function ebayItemOf(tx: Tx | typeof prisma, orderId: string): Promise<string | null> {
  const lines = await tx.orderItem.findMany({ where: { orderId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { ebayMetadata: true } })
  for (const { ebayMetadata } of lines) {
    const id = (ebayMetadata as { legacyItemId?: unknown } | null)?.legacyItemId
    if ((typeof id === 'string' || typeof id === 'number') && /^\d{6,}$/.test(String(id))) return String(id)
  }
  return null
}

/** What the chat of an order looks like before it is made: also for a look at "could we write to this buyer" that makes nothing (composer-read.ts). */
async function newChatOf(order: LinkOrder, tx: Tx | typeof prisma) {
  const buyer = order.channel === 'EBAY' ? ebayBuyerOf(order) : order.channel === 'AMAZON' ? null : usableEmail(order.customerEmail)
  return {
    channel: order.channel, marketplace: order.marketplace, connectionId: order.channelConnectionId, threadKey: threadKeys.order(order.id), orderId: order.id, orderBasis: 'CHANNEL', customerId: order.customerId,
    buyerName: shownName(order.customerName), buyerKey: buyerKeyOf(workspaceIdForQuery(), order.channel, buyer), replyTo: order.channel === 'EBAY' ? buyer : null, externalListingId: order.channel === 'EBAY' ? await ebayItemOf(tx, order.id) : null,
    language: languageOfPlace(order.marketplace, shipToCountryOf(order)), state: 'WAITING',
  }
}
/** The newest chat of an order, as `ensureThreadForOrder` finds it, or how a new one would look; null = no such order. READ ONLY. */
export async function chatOfOrder(orderId: string): Promise<{ id: string } | { data: Awaited<ReturnType<typeof newChatOf>> } | null> {
  const open = await prisma.buyerThread.findFirst({ where: { orderId, deletedAt: null, kind: 'BUYER' }, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }], select: { id: true } })
  if (open) return open
  const order = await prisma.order.findFirst({ where: { id: orderId, deletedAt: null }, select: ORDER_SELECT })
  return order && { data: await newChatOf(order, prisma) }
}

/** The newest chat of an order, made when there is none. Nobody waits in a new one. */
export async function ensureThreadForOrder(orderId: string, tx: Tx | typeof prisma = prisma): Promise<string | null> {
  const open = await tx.buyerThread.findFirst({ where: { orderId, deletedAt: null, kind: 'BUYER' }, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }], select: { id: true, channel: true, externalListingId: true, externalThreadId: true } })
  if (open) {
    // A chat that was started before its item was known.
    if (open.channel === 'EBAY' && !open.externalThreadId && !open.externalListingId) {
      const item = await ebayItemOf(tx, orderId)
      if (item) await tx.buyerThread.update({ where: { id: open.id }, data: { externalListingId: item } })
    }
    return open.id
  }
  const order = await tx.order.findFirst({ where: { id: orderId }, select: ORDER_SELECT })
  if (!order) return null
  const chat = await newChatOf(order, tx)
  const { threadKey } = chat
  await tx.buyerThread.createMany({ data: [chat], skipDuplicates: true })
  const row = await tx.buyerThread.findUniqueOrThrow({ where: { threadKey } as never, select: { id: true, deletedAt: true } })
  if (row.deletedAt) await tx.buyerThread.update({ where: { id: row.id }, data: { deletedAt: null, deletedBy: null } })
  return row.id
}

/** Moves the messages of `from` into `into` and takes the empty chat away. Both rows are locked, always in the same order. */
export async function joinThreads(tx: Tx, from: string, into: string): Promise<void> {
  if (from === into) return
  for (const id of [from, into].sort()) await lockThread(tx, id)
  await tx.buyerMessage.updateMany({ where: { threadId: from }, data: { threadId: into } })
  await tx.messageRuleRun.updateMany({ where: { threadId: from }, data: { threadId: into } })
  await tx.buyerThread.delete({ where: { id: from } })
  await recount(tx, into)
}

/** May this chat be linked to this order? Refuses in words; `joins` = the chat we started for the order, which becomes a part of this one. READ ONLY. */
export async function checkLink(tx: Tx | typeof prisma, thread: { id: string; channel: string }, orderId: string | null): Promise<{ order: LinkOrder | null; joins: string | null }> {
  const order = orderId ? await tx.order.findFirst({ where: { id: orderId }, select: ORDER_SELECT }) : null
  if (orderId && !order) refuse('NOT_FOUND', 'This order is not here.')
  // Also for Instagram, Messenger and WhatsApp: the chat of an order is where the mails and notes about it leave, and they must not leave there.
  if (order && String(order.channel) !== thread.channel) refuse('BAD_INPUT', 'This order is from another channel.')
  const started = order ? await tx.buyerThread.findUnique({ where: { threadKey: threadKeys.order(order.id) } as never, select: { id: true } }) : null
  return { order, joins: started && started.id !== thread.id ? started.id : null }
}

/** Links a chat to an order (or takes the link away). A chat we started for the same order is joined into this one. */
export async function linkOrder(tx: Tx, threadId: string, orderId: string | null, basis: 'NUMBER' | 'ONLY_ONE' | 'PERSON'): Promise<void> {
  const thread = await lockThread(tx, threadId)
  if (!thread) return refuse('NOT_FOUND')
  const { order, joins } = await checkLink(tx, thread, orderId)
  if (joins) await joinThreads(tx, joins, threadId)
  await tx.buyerMessage.updateMany({ where: { threadId, OR: [{ orderId: null }, { orderId: { not: orderId ?? '' } }] }, data: { orderId } })
  await recount(tx, threadId, { orderId, orderBasis: order ? basis : null, customerId: order?.customerId ?? null, ...(order?.marketplace && !thread.marketplace ? { marketplace: order.marketplace } : {}) })
}

/** The orders a chat without an order may be about, newest first. */
export async function orderCandidates(thread: { channel: string; replyTo: string | null; externalListingId: string | null; orderId: string | null }): Promise<OrderCandidate[]> {
  if (thread.orderId) return []
  let orders = await ordersOfBuyer(prisma, { channel: thread.channel, replyTo: thread.replyTo, itemId: thread.externalListingId })
  if (!orders.length && thread.externalListingId) orders = await ordersOfBuyer(prisma, { channel: thread.channel, replyTo: thread.replyTo })
  if (!orders.length) return []
  const lines = await prisma.order.findMany({ where: { id: { in: orders.map((o) => o.id) } }, select: { id: true, purchaseDate: true, createdAt: true, items: { select: { sku: true, quantity: true, product: { select: { name: true } } } } } })
  const byId = new Map(lines.map((o) => [o.id, o]))
  const numbers = await readNumbersForBuyers(orders.map((o) => ({ id: o.id, channel: String(o.channel), channelOrderId: o.channelOrderId })))
  return orders.map((order) => {
    const full = byId.get(order.id)
    return { orderId: order.id, number: numbers.get(order.id)!, at: (full?.purchaseDate ?? full?.createdAt)?.toISOString() ?? null, words: (full?.items ?? []).map((item) => `${item.quantity} × ${item.product?.name ?? item.sku}`).join(', ') }
  })
}

/** Is this order one of the buyer of the chat, by what Nexus knows of them (the eBay name, the e-mail address)? No also when it cannot know. */
export async function isOrderOfChat(threadId: string, orderId: string): Promise<boolean> {
  const thread = await prisma.buyerThread.findUnique({ where: { id: threadId }, select: { channel: true, replyTo: true, externalListingId: true } })
  return !!thread && (await orderCandidates({ ...thread, orderId: null })).some((order) => order.orderId === orderId)
}

// ── What a person does ──────────────────────────────────────────────

const UNDO_FIELDS = ['state', 'doneAt', 'doneBy', 'doneAs', 'snoozedUntil', 'assignedToUserId', 'topic', 'topicBy', 'unread'] as const
type UndoField = (typeof UNDO_FIELDS)[number]
/** Fields that decide whether somebody sees the chat: they never go back over a newer message of the buyer. */
const SEEN_FIELDS: readonly string[] = ['state', 'doneAt', 'doneBy', 'doneAs', 'snoozedUntil', 'unread'] satisfies UndoField[]
/** What this one press changed, as it was before, and the buyer's newest message at that moment. */
const undoOf = (thread: Thread, changed: object): Record<string, unknown> => ({ ...Object.fromEntries(UNDO_FIELDS.filter((field) => field in changed).map((field) => [field, thread[field]])), lastInAt: thread.lastInAt })

/** The fields of an Undo, checked one by one: it may only put back what a press here can change. */
function readUndo(fields: Record<string, unknown>): Prisma.BuyerThreadUncheckedUpdateInput {
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
  const date = (value: unknown) => { const at = typeof value === 'string' ? new Date(value) : null; return at && !Number.isNaN(at.getTime()) ? at : null }
  const oneOf = <T extends string>(value: unknown, list: readonly T[]): T | null => (list.includes(value as T) ? (value as T) : null)
  const all: Record<UndoField, unknown> = {
    state: 'state' in fields ? oneOf(fields.state, ['TO_ANSWER', 'WAITING', 'DONE']) ?? refuse('BAD_INPUT') : null, doneAt: date(fields.doneAt), doneBy: text(fields.doneBy), doneAs: oneOf(fields.doneAs, ['ANSWERED', 'NOTHING_TO_DO', 'DONE']),
    snoozedUntil: date(fields.snoozedUntil), assignedToUserId: text(fields.assignedToUserId), topic: oneOf(fields.topic, MESSAGE_TOPICS), topicBy: oneOf(fields.topicBy, ['RULE', 'PERSON']),
    unread: Number.isInteger(fields.unread) && (fields.unread as number) >= 0 ? (fields.unread as number) : 0,
  }
  return Object.fromEntries(UNDO_FIELDS.filter((field) => field in fields).map((field) => [field, all[field]]))
}

export const STATE_CHANGE_MAX = 100

function fieldsOf(change: ThreadChange, thread: Thread, actor: string, now: Date): Prisma.BuyerThreadUncheckedUpdateInput | string {
  switch (change.change) {
    case 'read': return thread.unread ? { unread: 0 } : 'It is read already.'
    case 'unread': return { unread: Math.max(1, thread.unread) }
    case 'done': return thread.state === 'DONE' ? 'It is done already.' : { state: 'DONE', doneAt: now, doneBy: actor, doneAs: thread.answerSince ? 'DONE' : 'ANSWERED', unread: 0, snoozedUntil: null }
    case 'nothing': return thread.state === 'DONE' ? 'It is done already.' : { state: 'DONE', doneAt: now, doneBy: actor, doneAs: 'NOTHING_TO_DO', unread: 0, snoozedUntil: null }
    case 'open': return { state: 'TO_ANSWER', doneAt: null, doneBy: null, doneAs: null, snoozedUntil: null }
    case 'snooze': {
      if (!change.until) return { snoozedUntil: null }
      const until = new Date(change.until)
      if (Number.isNaN(until.getTime()) || until <= now || until.getTime() > now.getTime() + 90 * 86_400_000) return refuse('BAD_INPUT', 'Choose a time in the next 90 days.')
      return { snoozedUntil: until }
    }
    case 'assign': return { assignedToUserId: change.userId }
    case 'topic': return { topic: change.topic, topicBy: change.topic ? 'PERSON' : null }
    default: return refuse('BAD_INPUT')
  }
}

export function readThreadChange(body: Record<string, unknown>): ThreadChange {
  const change = body.change
  if (['read', 'unread', 'done', 'nothing', 'open'].includes(change as string)) return { change } as ThreadChange
  const until = body.until
  if (change === 'snooze' && (until === null || typeof until === 'string')) return { change: 'snooze', until: until as string | null }
  if (change === 'assign' && (body.userId === null || (typeof body.userId === 'string' && body.userId))) return { change: 'assign', userId: body.userId as string | null }
  if (change === 'topic' && (body.topic === null || (MESSAGE_TOPICS as readonly unknown[]).includes(body.topic))) return { change: 'topic', topic: body.topic as MessageTopic | null }
  if (change === 'link' && (body.orderId === null || (typeof body.orderId === 'string' && body.orderId))) return { change: 'link', orderId: body.orderId as string | null }
  return refuse('BAD_INPUT')
}

/** What a change here can change on a chat, as it stands now: for a record of the change, and to see whether somebody changed it since. */
export async function chatsAsTheyStand(ids: readonly string[]) {
  return prisma.buyerThread.findMany({ where: { id: { in: [...ids] } }, select: { id: true, ...(Object.fromEntries(UNDO_FIELDS.map((field) => [field, true])) as Record<UndoField, true>), lastInAt: true, orderId: true, sizeAnswer: true } })
}

/**
 * One change on up to 100 chats. Each chat is its own small transaction; one that cannot change does not stop the others. `seen`: the time of the
 * buyer's newest message as it was when somebody decided this; a chat where the buyer wrote after it stays as it is.
 */
export async function setState(ids: readonly string[], change: ThreadChange, actor: string, now = new Date(), seen?: ReadonlyMap<string, string | null>): Promise<ThreadChangeAnswer> {
  if (!ids.length || ids.length > STATE_CHANGE_MAX) refuse('BAD_INPUT', `Pick 1 to ${STATE_CHANGE_MAX} chats.`)
  if (change.change === 'link' && ids.length !== 1) refuse('BAD_INPUT', 'Link one chat at a time.')
  if (change.change === 'assign' && change.userId && !(await prisma.workspaceMembership.findFirst({ where: { userId: change.userId, workspaceId: workspaceIdForQuery(), status: 'active' }, select: { id: true } }))) refuse('BAD_INPUT', 'This person is not in the team.')
  const answer: ThreadChangeAnswer = { done: [], skipped: [], undo: { items: [] } }
  for (const id of [...new Set(ids)]) {
    const result = await prisma.$transaction(async (tx) => {
      const thread = await lockThread(tx, id)
      if (!thread) return { skipped: 'This chat is not here.' }
      if (seen?.has(id) && (thread.lastInAt?.getTime() ?? 0) > Date.parse(seen.get(id) ?? '1970-01-01')) return { skipped: 'The buyer wrote again. Read it first.' }
      if (change.change === 'link') {
        await linkOrder(tx, id, change.orderId, 'PERSON')
        return { undo: null }
      }
      const fields = fieldsOf(change, thread, actor, now)
      if (typeof fields === 'string') return { skipped: fields }
      await recount(tx, id, fields)
      return { undo: undoOf(thread, fields) }
    })
    if ('skipped' in result) { answer.skipped.push({ id, words: result.skipped! }); continue }
    answer.done.push(id)
    if (result.undo) answer.undo!.items.push({ id, fields: result.undo })
    threadChanged(id)
  }
  if (!answer.undo!.items.length) answer.undo = null
  return answer
}

/** Puts back what an earlier `setState` changed. A buyer who wrote meanwhile stays on top: their chat is not closed over the new message. */
export async function undoState(items: readonly { id: string; fields: Record<string, unknown> }[]): Promise<ThreadChangeAnswer> {
  if (!items.length || items.length > STATE_CHANGE_MAX) refuse('BAD_INPUT')
  const answer: ThreadChangeAnswer = { done: [], skipped: [], undo: null }
  for (const item of items) {
    const fields = readUndo(item.fields ?? {})
    const found = await prisma.$transaction(async (tx) => {
      const thread = await lockThread(tx, item.id)
      if (!thread) return false
      const then = item.fields?.lastInAt ? new Date(String(item.fields.lastInAt)) : null
      const wroteSince = 'lastInAt' in (item.fields ?? {}) && !!thread.lastInAt && (!then || thread.lastInAt > then)
      await recount(tx, item.id, wroteSince ? Object.fromEntries(Object.entries(fields).filter(([field]) => !SEEN_FIELDS.includes(field))) : fields)
      return true
    })
    if (found) { answer.done.push(item.id); threadChanged(item.id) } else answer.skipped.push({ id: item.id, words: 'This chat is not here.' })
  }
  return answer
}

// ── Old rows ────────────────────────────────────────────────────────

/** Messages written before the Messages area get their chat, a few at a time. Safe to run twice and at the same time. */
export async function adoptOldMessages(limit = 200): Promise<number> {
  const rows = await prisma.buyerMessage.findMany({ where: { threadId: null, orderId: { not: null } }, select: { orderId: true }, distinct: ['orderId'], take: limit })
  for (const { orderId } of rows) {
    await prisma.$transaction(async (tx) => {
      const threadId = await ensureThreadForOrder(orderId!, tx)
      if (!threadId || !(await lockThread(tx, threadId))) return
      const { count } = await tx.buyerMessage.updateMany({ where: { orderId, threadId: null }, data: { threadId } })
      if (count > 0) await recount(tx, threadId)
    })
  }
  return rows.length
}

// ── Keeping and deleting ────────────────────────────────────────────

const audit = (tx: Tx, actor: string, action: string, ids: readonly string[]) =>
  tx.auditLog.createMany({ data: ids.map((id) => ({ userId: actor, entityType: 'BuyerThread', entityId: id, action })) })

export async function deleteThreads(ids: readonly string[], actor: string): Promise<{ done: number }> {
  const rows = await prisma.buyerThread.findMany({ where: { id: { in: [...ids] }, deletedAt: null }, select: { id: true } })
  await prisma.$transaction(async (tx) => {
    await tx.buyerThread.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { deletedAt: new Date(), deletedBy: actor } })
    await audit(tx, actor, 'message-thread.delete', rows.map((r) => r.id))
  })
  rows.forEach((row) => threadChanged(row.id))
  return { done: rows.length }
}

export async function restoreThreads(ids: readonly string[], actor: string): Promise<{ done: number }> {
  const rows = await prisma.buyerThread.findMany({ where: { id: { in: [...ids] }, deletedAt: { not: null } }, select: { id: true } })
  await prisma.$transaction(async (tx) => {
    await tx.buyerThread.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { deletedAt: null, deletedBy: null } })
    await audit(tx, actor, 'message-thread.restore', rows.map((r) => r.id))
  })
  rows.forEach((row) => threadChanged(row.id))
  return { done: rows.length }
}

/** Only a chat that lies in "Deleted" already. Its automatic run stays (it holds no buyer data), so nobody is asked twice. */
export async function deleteForGood(ids: readonly string[], actor: string): Promise<{ done: number }> {
  const rows = await prisma.buyerThread.findMany({ where: { id: { in: [...ids] }, deletedAt: { not: null } }, select: { id: true } })
  await removeStoredFiles(rows.map((r) => r.id))
  await forgetWordsOf(rows.map((r) => r.id))
  await prisma.$transaction(async (tx) => {
    await audit(tx, actor, 'message-thread.delete-for-good', rows.map((r) => r.id))
    await tx.buyerThread.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } })
  })
  return { done: rows.length }
}

/** The bytes of our files go first: a store that does not answer stops the delete, and it is tried again. */
async function removeStoredFiles(threadIds: string[]): Promise<void> {
  const files = await prisma.buyerMessageFile.findMany({ where: { storageKey: { not: null }, message: { threadId: { in: threadIds } } }, select: { storageKey: true } })
  await removeFiles(files.flatMap((file) => file.storageKey ?? []))
}

/**
 * Takes the person out of one chat: name, address, subject and files go; the words stay without them. Amazon's masked answer
 * address goes later (`answerableUntil`): the chat is cleaned a second time then.
 */
export async function purgeThread(threadId: string, now = new Date()): Promise<void> {
  await removeStoredFiles([threadId])
  await prisma.$transaction(async (tx) => {
    const thread = await lockThread(tx, threadId)
    if (!thread || (thread.purgedAt && !thread.replyTo && thread.lastInAt && thread.purgedAt >= thread.lastInAt)) return
    const until = answerableUntil(thread)
    const answerable = until && until > now ? until : null
    const order = thread.orderId ? await tx.order.findUnique({ where: { id: thread.orderId }, select: { channelOrderId: true, customerName: true, customerEmail: true, shippingAddress: true, shippingAddressOverride: true } }) : null
    const places = [personOfAddress(order?.shippingAddress), personOfAddress(order?.shippingAddressOverride)]
    const messages = await tx.buyerMessage.findMany({ where: { threadId }, select: { id: true, body: true, bodyEn: true, authorName: true, error: true } })
    const names = [...namesOf(thread.buyerName), ...namesOf(order?.customerName), ...messages.flatMap((m) => namesOf(m.authorName)), ...places.flatMap((p) => p.names)]
    const person = { names, address: places.flatMap((p) => p.address), keep: [order?.channelOrderId] }
    for (const m of messages) await tx.buyerMessage.update({ where: { id: m.id }, data: { body: withoutPerson(m.body, person), bodyEn: m.bodyEn && withoutPerson(m.bodyEn, person), authorName: null, subject: null, error: m.error && withoutPerson(m.error, person) } })
    await tx.buyerMessageFile.deleteMany({ where: { messageId: { in: messages.map((m) => m.id) } } })
    await recount(tx, threadId, { buyerName: null, replyTo: answerable ? thread.replyTo : null, subject: null, purgedAt: now, purgeAt: answerable })
  }, { timeout: 30_000 })
  threadChanged(threadId)
}

/** So many chats in one search through the requests: a group that fails takes no other group with it. */
const WORDS_AT_ONCE = 50
/** A database that did not answer is asked once more. When it still fails the chats are cleaned all the same: Amazon gives a day. */
async function forgetWordsTwice(ids: string[]): Promise<void> {
  for (let left = 1; ; left--) {
    try { await forgetWordsOf(ids); return } catch (error) {
      if (left) continue
      logger.error('messages: the requests of cleaned chats keep their words', { chatIds: ids, error: error instanceof Error ? error.name : 'unknown' })
      return
    }
  }
}

/** The nightly clean of this business: first the dates that depend on a delivery, then every chat whose time has come. */
export async function purgeDue(now = new Date(), limit = 500): Promise<{ purged: number }> {
  const settings = await readSettings()
  // An Amazon order delivered (or shipped) after its last message moves the date: ask again for every chat not yet cleaned.
  const waiting = await prisma.buyerThread.findMany({ where: { channel: 'AMAZON', purgedAt: null, kind: 'BUYER' }, select: { id: true, lastAt: true, lastInAt: true, purgedAt: true, purgeAt: true, replyTo: true, order: { select: PURGE_ORDER } } })
  for (const row of waiting) {
    const at = purgeTimeOf({ channel: 'AMAZON', lastAt: row.lastAt, lastInAt: row.lastInAt, purgedAt: row.purgedAt, replyTo: row.replyTo, order: row.order, keepMonths: settings.keepMonths })
    if (at?.getTime() !== row.purgeAt?.getTime()) await prisma.buyerThread.update({ where: { id: row.id }, data: { purgeAt: at } })
  }
  const due = await prisma.buyerThread.findMany({ where: { purgeAt: { lte: now } }, orderBy: { purgeAt: 'asc' }, take: limit, select: { id: true } })
  let purged = 0
  // Our own words in the requests of Claude for these chats go too.
  for (let from = 0; from < due.length; from += WORDS_AT_ONCE) await forgetWordsTwice(due.slice(from, from + WORDS_AT_ONCE).map((row) => row.id))
  for (const { id } of due) {
    try { await purgeThread(id, now); purged++ } catch (error) { logger.error('messages: a chat could not be cleaned', { threadId: id, error: error instanceof Error ? error.message : String(error) }) }
  }
  return { purged }
}

/**
 * Every chat of a buyer: by their addresses, and by orders and buyers that are known to be theirs. In SQL and letter for letter: a
 * Prisma `equals` without case is an ILIKE, where the `_` of "a_b@…" stands for any sign and finds somebody else's chat.
 */
export async function chatsOfBuyer(who: { emails: readonly string[]; orderIds?: readonly string[]; customerIds?: readonly string[]; /** eBay writes the name of the buyer where the others have an address. */ ebayNames?: readonly string[] }, db: Tx | typeof prisma = prisma): Promise<string[]> {
  const workspaceId = workspaceIdForQuery(), emails = [...new Set(who.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))], orderIds = [...(who.orderIds ?? [])], customerIds = [...(who.customerIds ?? [])], ebayNames = [...(who.ebayNames ?? [])]
  if (!emails.length && !orderIds.length && !customerIds.length && !ebayNames.length) return []
  const keys = [...['SHOPIFY', 'WOOCOMMERCE', 'ETSY', 'MANUAL'].flatMap((channel) => emails.map((email) => buyerKeyOf(workspaceId, channel, email)!)), ...ebayNames.flatMap((name) => buyerKeyOf(workspaceId, 'EBAY', name) ?? [])]
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT t.id FROM "BuyerThread" t LEFT JOIN "Order" o ON o.id = t."orderId" LEFT JOIN "Customer" c ON c.id = t."customerId"
     WHERE t."workspaceId" = ${workspaceId} AND (t."buyerKey" = ANY(${keys}) OR lower(t."replyTo") = ANY(${emails}) OR lower(o."customerEmail") = ANY(${emails}) OR lower(c.email) = ANY(${emails})
       OR t."orderId" = ANY(${orderIds}) OR t."customerId" = ANY(${customerIds}) OR (t.channel = 'EBAY' AND t."replyTo" = ANY(${ebayNames})))
     ORDER BY t.id`
  return rows.map((row) => row.id)
}

/**
 * Did this buyer ever write to this business: about this order, about an older one, or before they bought (a chat that names no order)? Then a
 * person answers, and nothing goes to them by itself. Amazon hides who a buyer is: there only its own masked address says it.
 */
export async function buyerWrote(order: { id: string; channel: string; customerId: string | null; customerEmail: string | null; ebayMetadata: unknown }, db: Tx | typeof prisma = prisma): Promise<boolean> {
  const email = usableEmail(order.customerEmail), name = order.channel === 'EBAY' ? ebayBuyerOf(order) : null
  const ids = await chatsOfBuyer({ emails: email ? [email] : [], orderIds: [order.id], customerIds: order.customerId ? [order.customerId] : [], ebayNames: name ? [name] : [] }, db)
  return ids.length > 0 && (await db.buyerThread.count({ where: { id: { in: ids }, kind: 'BUYER', lastInAt: { not: null } } })) > 0
}

/** A buyer asked to be forgotten (Shopify customers/redact, or a person in Settings › Data and privacy): their chats are cleaned at once. */
export async function eraseBuyer(who: { email: string | null | undefined }): Promise<{ purged: number }> {
  const email = (who.email ?? '').trim().toLowerCase()
  const ids = await chatsOfBuyer({ emails: [email] })
  // Also our own words to them, and where they live, in the requests that carried them (Claude's, a person's in Approvals).
  const theirs = email ? await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Order" WHERE "workspaceId" = ${workspaceIdForQuery()} AND lower("customerEmail") = ${email}` : []
  await forgetWordsOf(ids, theirs.map((order) => order.id))
  for (const id of ids) await purgeThread(id)
  return { purged: ids.length }
}

/** The chat's market as two letters, for the mark on the page. */
export const threadMarket = (thread: { marketplace: string | null }) => marketOf(thread.marketplace)
