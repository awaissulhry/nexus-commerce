/**
 * Messages › Automatic — one buyer, two orders on one day: they get ONE size question a day, and it names both orders.
 *
 *   joinQuestion   the second order goes into the question of the first while that one is still an untouched draft: a
 *                  sentence names both orders with their sizes, and the second run follows the first one's message
 *                  (`messageId`; it has no message of its own). Its parcel waits like the first. Is the first question out
 *                  already, or did a person write in it, the second order is not asked: it ships as ordered.
 *   settleJoined   the second run ends as the message it follows ends. When one order falls out (cancelled, released), the
 *                  words are written anew without it; when the first one falls out, the others are asked by themselves.
 *
 * Only orders of one channel: an answer goes to one chat. Amazon never says which orders belong to one person. What a buyer
 * answers to a question about two orders is never read by a machine (`namesSeveral`): "la L" may mean either.
 */
import type { Prisma } from '@prisma/client'
import { blockOf } from '@nexus/shared/message-check'
import { isMessageLanguage, type MessageLanguage } from '@nexus/shared/message-language'
import type { MessageRoute } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { endOrderWait, waitOf, WAIT_SELECT } from '../../fulfillment/order-wait.js'
import { readNumberForBuyer } from '../../orders/number-for-buyer.js'
import { checkText } from '../send.service.js'
import { ebayBuyerOf, recount } from '../thread-store.js'
import { valuesFor } from './compose.js'
import { sizesOf, twoSizesOf } from './decide.js'
import { baseFacts, linesOf, ORDER_FACTS_SELECT, type FactOrder } from './facts.js'
import { dayStart } from './hours.js'
import { joined } from './rule-text.js'
import { ENGINE, runAfter, stopRun, WAIT_REASON } from './run-store.js'

type Tx = Prisma.TransactionClient
const ASKS = ['SIZE_CHECK', 'ADDRESS_CHECK']

export const ASKED_TODAY = 'This buyer gets one question a day, and it is about another order. This one ships as ordered.'

/** The first question this buyer got today, or that waits as a draft, about another order of the same channel. */
async function questionOf(order: FactOrder, now: Date) {
  const name = order.channel === 'EBAY' ? ebayBuyerOf(order) : null
  const same: Prisma.OrderWhereInput[] = order.channel === 'AMAZON' ? [] : [...(order.customerId ? [{ customerId: order.customerId }] : []), ...(name ? [{ ebayMetadata: { path: ['buyer', 'username'], equals: name } }] : [])]
  if (!same.length) return null
  return prisma.messageRuleRun.findFirst({
    where: {
      orderId: { not: order.id }, kind: { in: ASKS }, order: { channel: order.channel, deletedAt: null, OR: same },
      OR: [{ state: 'DRAFT', messages: { some: { deletedAt: null } } }, { state: 'SENT', messages: { some: { status: 'SENT', sentAt: { gte: dayStart(now) } } } }],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, threadId: true },
  })
}

const ABOUT: Record<MessageLanguage, string> = {
  it: 'La domanda riguarda i suoi ordini', de: 'Die Frage betrifft Ihre Bestellungen', fr: 'La question concerne vos commandes', es: 'La pregunta se refiere a sus pedidos', en: 'The question is about your orders',
}
const SIZE: Record<MessageLanguage, string> = { it: 'taglia', de: 'Größe', fr: 'taille', es: 'talla', en: 'size' }
/** "La domanda riguarda i suoi ordini #1001 (Giacca Prova, nero, taglia M) e #1002 (…)." */
export const ordersSentence = (orders: readonly string[], language: MessageLanguage): string => `${ABOUT[language]} ${joined(orders, language)}.`
/** The sentence stands alone at the end, so that a third order can write it anew. */
export const withoutOrders = (text: string, language: MessageLanguage): string => text.split(`\n\n${ABOUT[language]} `)[0]
export const withOrders = (text: string, sentence: string, language: MessageLanguage): string => `${withoutOrders(text, language)}\n\n${sentence}`

async function orderWords(order: FactOrder, itemId: string | null, language: MessageLanguage, now: Date): Promise<string> {
  const lines = linesOf(order.items)
  const line = lines.find((l) => l.itemId === itemId) ?? lines[0] ?? null
  const two = twoSizesOf(lines)
  const sizes = two?.some((l) => l.itemId === line?.itemId) ? sizesOf(two) : line ? sizesOf([line]) : []
  const values = await valuesFor({ order, facts: baseFacts(order, now), line, sizes, waitUntil: null }, language)
  return `${values['order number']} (${[values.product, values.colour, values.size && `${SIZE[language]} ${values.size}`].filter(Boolean).join(', ')})`
}

const LEAD = {
  id: true, state: true, kind: true, orderItemId: true, waitUntil: true, lastMoment: true, order: { select: ORDER_FACTS_SELECT },
  messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' as const }, take: 1, select: { id: true, status: true, savedByUserId: true, body: true, bodyEn: true, language: true, route: true, updatedAt: true } },
} satisfies Prisma.MessageRuleRunSelect
type Lead = Prisma.MessageRuleRunGetPayload<{ select: typeof LEAD }>
type Who = { order: FactOrder; itemId: string | null }
const followersOf = (messageId: string, leadId: string) => prisma.messageRuleRun.findMany({ where: { messageId, id: { not: leadId }, state: 'DRAFT' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { orderItemId: true, order: { select: ORDER_FACTS_SELECT } } })

/** The words of the question for these orders; null = the channel would refuse them. One order: without the sentence. */
async function wordsFor(message: Lead['messages'][number], orders: readonly Who[], now: Date): Promise<{ body: string; bodyEn: string | null } | null> {
  const language = message.language as MessageLanguage
  const say = async (text: string, l: MessageLanguage) => orders.length < 2 ? withoutOrders(text, l) : withOrders(text, ordersSentence(await Promise.all(orders.map((o) => orderWords(o.order, o.itemId, l, now))), l), l)
  const body = await say(message.body, language)
  if (blockOf(checkText({ text: body, route: message.route as MessageRoute, language, proactive: true, keep: orders.map((o) => o.order.channelOrderId) }))) return null
  return { body, bodyEn: message.bodyEn && await say(message.bodyEn, 'en') }
}
/** Writes them, only while nobody touched the draft since it was read. */
const rewrite = async (tx: Tx, message: Lead['messages'][number], words: { body: string; bodyEn: string | null }): Promise<boolean> =>
  (await tx.buyerMessage.updateMany({ where: { id: message.id, status: 'DRAFT', savedByUserId: null, updatedAt: message.updatedAt }, data: words })).count === 1

export interface Joining { runId: string; order: FactOrder; itemId: string | null; waitUntil: Date }
/** null = no question of today about another order: this one is asked as always. */
export async function joinQuestion(input: Joining, now: Date): Promise<{ joined: true; threadId: string } | { joined: false } | null> {
  const first = await questionOf(input.order, now)
  if (!first) return null
  const lead = await prisma.messageRuleRun.findUnique({ where: { id: first.id }, select: LEAD })
  const message = lead?.messages[0]
  const threadId = first.threadId
  // The words say "answer until …": an order that must leave before that cannot wait for this answer.
  if (!threadId || lead?.state !== 'DRAFT' || lead.kind !== 'SIZE_CHECK' || message?.status !== 'DRAFT' || message.savedByUserId || !lead.waitUntil || lead.waitUntil > input.waitUntil || !isMessageLanguage(message.language)) return { joined: false }
  const others = await followersOf(message.id, lead.id)
  const words = await wordsFor(message, [{ order: lead.order, itemId: lead.orderItemId }, ...others.map((o) => ({ order: o.order, itemId: o.orderItemId })), { order: input.order, itemId: input.itemId }], now)
  if (!words) return { joined: false }
  return prisma.$transaction(async (tx): Promise<{ joined: true; threadId: string } | { joined: false }> => {
    await tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${threadId} FOR UPDATE`
    const row = await tx.order.findUniqueOrThrow({ where: { id: input.order.id }, select: { ...WAIT_SELECT, shipSnoozeRunId: true } })
    // Somebody released this parcel, or a cancel is asked: there is nothing to ask any more.
    if (!waitOf(row, now) || row.shipSnoozeRunId !== input.runId || row.cancelOpen) return { joined: false }
    if (!(await rewrite(tx, message, words))) return { joined: false }
    const { count } = await tx.messageRuleRun.updateMany({ where: { id: input.runId, state: 'PLANNED' }, data: { state: 'DRAFT', threadId, messageId: message.id, waitUntil: input.waitUntil, lastMoment: lead.lastMoment } })
    if (!count) throw new Error('This run was stopped while its question was written.')
    await recount(tx, threadId)
    return { joined: true, threadId }
  })
}

/** Somebody said no to the whole question: then nobody of the others is asked either. */
const SAID_NO: readonly (string | null)[] = ['STOPPED', 'PAUSED', 'RULE_OFF', 'NOT_SENT_IN_TIME', 'SENDING_OFF']
const FOLLOWS = { messageId: { not: null }, messages: { none: {} } } satisfies Prisma.MessageRuleRunWhereInput

/** The runs that follow another run's message: sent with it, refused with it, gone with it. */
export async function settleJoined(now: Date): Promise<{ sent: number; refused: number }> {
  const done = { sent: 0, refused: 0 }
  const runs = await prisma.messageRuleRun.findMany({ where: { state: 'DRAFT', ...FOLLOWS }, take: 500, select: { id: true, kind: true, orderId: true, messageId: true, order: { select: { id: true, channel: true, channelOrderId: true } } } })
  for (const run of runs) {
    const message = await prisma.buyerMessage.findFirst({ where: { id: run.messageId!, deletedAt: null }, select: { status: true, error: true, errorCode: true, body: true } })
    if (!message) {
      const no = await prisma.messageRuleRun.count({ where: { messageId: run.messageId, state: 'SKIPPED', reason: { in: SAID_NO as string[] } } })
      if (no) await stopRun(run.id, { reason: 'STOPPED', words: 'The question to this buyer was taken away. It ships as ordered.', actor: ENGINE })
      else await prisma.messageRuleRun.updateMany({ where: { id: run.id, state: 'DRAFT' }, data: { state: 'PLANNED', threadId: null, messageId: null, plannedFor: now } })
      continue
    }
    const next = runAfter('DRAFT', message)
    if (!next) continue
    // The person who sent it may have taken the sentence out, or had the words from before on the page.
    if (next.state === 'SENT' && !message.body.includes(await readNumberForBuyer(run.order))) { await stopRun(run.id, { reason: 'ASKED_ALREADY', words: ASKED_TODAY, actor: ENGINE }); continue }
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.messageRuleRun.updateMany({ where: { id: run.id, state: 'DRAFT' }, data: { state: next.state, reason: next.reason, reasonWords: next.words } })
      if (!count) return
      if (next.state === 'REFUSED') { done.refused++; await endOrderWait(tx, { orderId: run.orderId, runId: run.id, actor: ENGINE, why: next.words ?? 'refused', now }); return }
      done.sent++
      if (WAIT_REASON[run.kind]) await tx.order.updateMany({ where: { id: run.orderId, shipSnoozeRunId: run.id }, data: { shipSnoozeReason: WAIT_REASON[run.kind].sent } })
    })
  }
  // An order that fell out of a question that still waits for its yes: the words go on without it.
  const out = await prisma.messageRuleRun.findMany({ where: { state: 'SKIPPED', ...FOLLOWS, updatedAt: { gte: new Date(now.getTime() - 86_400_000) } }, take: 500, select: { messageId: true, order: { select: { id: true, channel: true, channelOrderId: true } } } })
  for (const run of out) {
    const lead = await prisma.messageRuleRun.findFirst({ where: { state: 'DRAFT', messages: { some: { id: run.messageId!, status: 'DRAFT', savedByUserId: null, deletedAt: null } } }, select: LEAD })
    const message = lead?.messages[0]
    if (!lead || !message || !message.body.includes(await readNumberForBuyer(run.order))) continue
    const words = await wordsFor(message, [{ order: lead.order, itemId: lead.orderItemId }, ...(await followersOf(message.id, lead.id)).map((o) => ({ order: o.order, itemId: o.orderItemId }))], now)
    if (words) await prisma.$transaction((tx) => rewrite(tx, message, words))
  }
  return done
}
