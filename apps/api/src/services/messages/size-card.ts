/**
 * Messages — the card on top of a chat: what the buyer said about the size, and the steps this channel lets us do, each with
 * its ready answer.
 *
 *   noteSizeAnswer   a message came in: the word rules read it (size-answer.ts). Asked, and not understood → a model reads it,
 *                    marked as read by it.
 *   sizeCard         the card for the page. READ ONLY.
 *   setSizeAnswer    a person says it: "not right" takes the card away, or it is another size.
 *   keepSize         one piece of the wanted size for 24 hours.
 *
 * READING DECIDES NOTHING. No parcel is released, no order cancelled, no message sent and no stock held by what was read: a
 * person picks the step and presses Send. What they confirm goes on the run of the size question (`confirmSize`).
 */
import { Prisma } from '@prisma/client'
import { readSizeAnswer } from '@nexus/shared/size-answer'
import type { SizeCardView, SizeStockView } from '@nexus/shared/messages'
import { sizeSteps } from '@nexus/shared/size-steps'
import { timeWords } from '@nexus/shared/copy-for-ai'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { threadChanged } from '../message-events.service.js'
import { sizeOfVariant } from '../reviews/review-fit.js'
import { waitOf } from '../fulfillment/order-wait.js'
import { changeSizeIsOn } from '../orders/change-size/changes.js'
import { wayBackOfOrder } from '../returns/desk/order-rule.js'
import { shipToCountryOf } from '../orders/ship-to.js'
import { aiProblem } from './ai-state.js'
import { cancelIsLive } from './order-cancel.js'
import { amazonShips, hasLeft, loadPanelOrder, type PanelOrder } from './order-panel.js'
import { refuse } from './refusal.js'
import { sizeNames, sizeStock } from './size-stock.js'
import { stepReply } from './size-texts.js'
import { NOTICE } from './thread-facts.js'
import { marketOf, placeOf } from './thread-rules.js'
import { ebayItemOf } from './thread-store.js'

type Kind = 'RIGHT' | 'OTHER' | 'QUESTION' | 'UNCLEAR'
/** `BuyerThread.sizeAnswer`: what the newest message says. It counts only while that message is the newest one. */
export interface StoredSize { kind: Kind; size?: string | null; by: 'RULE' | 'AI' | 'PERSON'; readBy?: string | null; messageId?: string; gone?: boolean }
export const storedSize = (value: unknown): StoredSize | null => (value && typeof value === 'object' && typeof (value as StoredSize).kind === 'string' ? (value as StoredSize) : null)

/** The one line of the order that has a size; null when there is none, or more than one (a person reads that). */
export function sizedLine(order: PanelOrder | null): { itemId: string; productId: string; size: string } | null {
  const lines = (order?.items ?? []).flatMap((item) => { const size = item.product && sizeOfVariant(item.product); return size && item.productId ? [{ itemId: item.id, productId: item.productId, size }] : [] })
  return lines.length === 1 ? lines[0] : null
}
/** Did we ask about the size of this order? 'SEVERAL' = in one question with another order of the buyer: "la L" may mean either. */
async function wasAsked(orderId: string): Promise<false | 'ONE' | 'SEVERAL'> {
  const run = await prisma.messageRuleRun.findFirst({ where: { orderId, kind: 'SIZE_CHECK', state: 'SENT' }, select: { messageId: true } })
  if (!run) return false
  return run.messageId && (await prisma.messageRuleRun.count({ where: { messageId: run.messageId, state: { in: ['DRAFT', 'SENT'] } } })) > 1 ? 'SEVERAL' : 'ONE'
}

/** What the word rules read. Without a question of ours only "another size" means something: "ok, thanks" is no answer to it. */
function readByRules(text: string, line: { size: string }, sizes: readonly string[], asked: boolean): StoredSize | null {
  if (text.length > 1_500) return asked ? { kind: 'UNCLEAR', by: 'RULE' } : null
  const { kind, size } = readSizeAnswer({ text, ordered: line.size, sizes })
  return asked || (kind === 'OTHER' && size) ? { kind, size: size ?? null, by: 'RULE' } : null
}

const newestIncoming = (db: Prisma.TransactionClient | typeof prisma, threadId: string) => db.buyerMessage.findFirst({ where: { threadId, direction: 'IN', via: { not: NOTICE }, deletedAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, body: true, channelAt: true, createdAt: true } })
/** Writes it on the chat, only while `messageId` is still the newest message of the buyer. */
async function store(threadId: string, messageId: string, answer: StoredSize | null): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${threadId} FOR UPDATE`
    if ((await newestIncoming(tx, threadId))?.id !== messageId) return false
    await tx.buyerThread.update({ where: { id: threadId }, data: { sizeAnswer: answer ? ({ ...answer, messageId } as unknown as Prisma.InputJsonValue) : Prisma.DbNull, version: { increment: 1 } } })
    return true
  })
  return done
}

/** A message came in. Never throws: a chat is there also when nobody can read a size out of it. */
export async function noteSizeAnswer(threadId: string, messageId: string): Promise<void> {
  try {
    const thread = await prisma.buyerThread.findUnique({ where: { id: threadId }, select: { orderId: true, kind: true, sizeAnswer: true } })
    if (thread?.kind !== 'BUYER') return
    const order = await loadPanelOrder(thread.orderId)
    const line = sizedLine(order)
    const message = await prisma.buyerMessage.findUnique({ where: { id: messageId }, select: { body: true } })
    const sizes = line && message ? await sizeNames(line.productId) : []
    const asked = line ? await wasAsked(order!.id) : false
    const read = line && message && sizes.length > 1 && order!.status !== 'CANCELLED' ? asked === 'SEVERAL' ? { kind: 'UNCLEAR' as const, by: 'RULE' as const } : readByRules(message.body, line, sizes, !!asked) : null
    if (read || thread.sizeAnswer) await store(threadId, messageId, read)
    if (read?.kind === 'UNCLEAR' && asked === 'ONE' && !(await aiProblem('message-size'))) void readWithModel(threadId, messageId, order!, line!, message!.body, sizes)
  } catch (error) {
    logger.warn('messages: a size answer was not read', { threadId, kind: error instanceof Error ? error.name : 'unknown' })
  }
}
async function readWithModel(threadId: string, messageId: string, order: PanelOrder, line: { size: string }, text: string, sizes: readonly string[]): Promise<void> {
  try {
    const [{ readSizeWithModel }, { personOf, readThreadRow }] = await Promise.all([import('./message-ai.service.js'), import('./thread-read.js')])
    const thread = await readThreadRow(threadId)
    if (!thread) return
    const { kind, size, by } = await readSizeWithModel(threadId, text, personOf(thread, order), { ordered: line.size, sizes })
    if (kind !== 'UNCLEAR' && (await store(threadId, messageId, { kind, size, by: 'AI', readBy: by }))) threadChanged(threadId)
  } catch (error) {
    logger.info('messages: the AI did not read a size', { threadId, reason: (error as { code?: string }).code ?? 'unknown' })
  }
}

const EBAY_SITE: Record<string, string> = { IT: 'it', DE: 'de', FR: 'fr', ES: 'es', UK: 'co.uk', IE: 'ie', NL: 'nl', AT: 'at', BE: 'be', CH: 'ch', PL: 'pl' }
/** The eBay page of the wanted size: its own listing, else the one of the order (all sizes on one page). */
async function ebayLink(order: PanelOrder, productId: string | null, country: string | null): Promise<string | null> {
  const own = productId ? await prisma.channelListing.findFirst({ where: { productId, channel: 'EBAY', listingStatus: 'ACTIVE', externalListingId: { not: null } }, orderBy: { updatedAt: 'desc' }, select: { externalListingId: true } }) : null
  const item = /^\d{6,}$/.test(own?.externalListingId ?? '') ? own!.externalListingId : await ebayItemOf(prisma, order.id)
  return item ? `https://www.ebay.${EBAY_SITE[marketOf(country) ?? ''] ?? 'com'}/itm/${item}` : null
}

export interface SizeCardInput {
  thread: { id: string; kind: string; state: string; channel: string; marketplace: string | null; sizeAnswer: unknown }
  order: PanelOrder | null
  sizes: SizeStockView | null
  image: string | null
  buyer: string
  language: string
  /** The clock of the business, for the page; the buyer's own stands in the texts. */
  timeZone: string
  now: Date
}
export async function sizeCard({ thread, order, sizes, image, buyer, language, timeZone, now }: SizeCardInput): Promise<SizeCardView | null> {
  const line = sizedLine(order)
  if (!line || !sizes || thread.kind !== 'BUYER' || thread.state !== 'TO_ANSWER' || order!.status === 'CANCELLED') return null
  const newest = await newestIncoming(prisma, thread.id)
  if (!newest) return null
  const kept = storedSize(thread.sizeAnswer)
  const fresh = kept && (!kept.messageId || kept.messageId === newest.id) ? kept : null
  if (fresh?.gone) return null
  const read = fresh ?? readByRules(newest.body, line, sizes.cells.map((cell) => cell.size), false)
  if (!read) return null
  // The size they want is in the order already ("Change size"): what is left is to say so.
  const answer: StoredSize = read.kind === 'OTHER' && read.size && read.size === line.size ? { ...read, kind: 'RIGHT' } : read
  const left = hasLeft(order!)
  if (left && answer.kind !== 'OTHER') return null
  const cell = (size: string | null | undefined) => sizes.cells.find((c) => c.size === size) ?? null
  const wanted = answer.size && answer.size !== line.size ? cell(answer.size) : null
  const wait = waitOf(order!, now)
  const ships = amazonShips(order!) ? 'AMAZON' as const : 'US' as const
  const canCancel = cancelIsLive(order!.channel)
  // Only the step "send it back" says who pays, and only what Returns › Rules says.
  const wayBack = left || ships === 'AMAZON' ? await wayBackOfOrder(order!.id) : { pays: null, days: null }
  const card = sizeSteps({
    kind: answer.kind, channel: thread.channel, ships, shipped: left, buyer: buyer.replace(/[.\s]+$/, ''), ordered: line.size, wanted: wanted?.size ?? null, wantedHere: wanted?.here ?? null,
    orderedHere: !!sizes.kept || (cell(line.size)?.here ?? 0) > 0, waitEnds: wait ? timeWords(wait.until, now, timeZone) : null, canCancel,
    canChangeOrder: changeSizeIsOn() && order!.channel === 'SHOPIFY', canSwap: changeSizeIsOn() && order!.channel !== 'SHOPIFY', wayBack,
  })
  const country = shipToCountryOf(order!)
  const link = thread.channel === 'EBAY' && answer.kind === 'OTHER' ? await ebayLink(order!, wanted?.productId ?? null, country) : null
  const place = placeOf(marketOf(thread.marketplace) ?? marketOf(order!.marketplace), country)
  return {
    ...card,
    steps: card.steps.map((step) => ({
      ...step,
      reply: stepReply(step, { kind: answer.kind === 'RIGHT' ? 'RIGHT' : 'OTHER', channel: thread.channel, ships, shipped: left, ordered: line.size, wanted: wanted?.size ?? null, language, until: wait?.until ?? null, timeZone: place?.timeZone ?? timeZone, link, cancels: step.action === 'CANCEL_ORDER', changes: step.action === 'CHANGE_SIZE', wayBack }),
    })),
    kind: answer.kind, ordered: line.size, wanted: wanted?.size ?? null, wantedProductId: wanted?.productId ?? null, by: answer.by, readBy: answer.readBy ?? null, product: sizes.name, image, here: wanted?.here ?? null, picked: null,
    keep: wanted && !left && ships === 'US' ? await keepState(thread.id, wanted.productId, wanted.here) : null,
  }
}

export interface SizeAnswerPlan { messageId: string; answer: StoredSize; was: StoredSize | null }
/** What "a person says it" would store: which size, for which message of the buyer. Refuses in words. READ ONLY. */
export async function planSizeAnswer(threadId: string, input: Record<string, unknown>): Promise<SizeAnswerPlan> {
  const kind = (['RIGHT', 'OTHER', 'UNCLEAR'] as const).find((k) => k === input.kind) ?? refuse('BAD_INPUT', 'Say what the buyer wants: the size is right, another size, or nothing of both.')
  const thread = await prisma.buyerThread.findUnique({ where: { id: threadId }, select: { orderId: true, deletedAt: true, sizeAnswer: true } })
  if (!thread || thread.deletedAt) return refuse('NOT_FOUND')
  const newest = await newestIncoming(prisma, threadId)
  if (!newest) return refuse('BAD_INPUT', 'The buyer wrote nothing yet.')
  let size: string | null = null
  if (kind === 'OTHER') {
    const line = sizedLine(await loadPanelOrder(thread.orderId))
    if (!line) return refuse('BAD_INPUT', 'This order has no single size to change.')
    size = typeof input.size === 'string' ? (await sizeNames(line.productId)).find((name) => name === input.size && name !== line.size) ?? refuse('BAD_INPUT', 'This product does not have that size.') : null
  }
  return { messageId: newest.id, answer: { kind, size, by: 'PERSON', ...(kind === 'UNCLEAR' ? { gone: true } : {}) }, was: storedSize(thread.sizeAnswer) }
}
/** A person says what the buyer wants, or that the card is wrong (`UNCLEAR`: it goes away). */
export async function setSizeAnswer(threadId: string, input: Record<string, unknown>): Promise<void> {
  const { messageId, answer } = await planSizeAnswer(threadId, input)
  await putSizeAnswer(threadId, messageId, answer)
}
/** Writes an answer as it is given (also back to an earlier one, or to none), while `messageId` is still the buyer's newest message. */
export async function putSizeAnswer(threadId: string, messageId: string, answer: StoredSize | null): Promise<void> {
  if (!(await store(threadId, messageId, answer))) refuse('NEW_MESSAGE')
  threadChanged(threadId)
}

/** A person's answer to a size question went out: what they confirmed stands on the run (the log and the numbers). */
export async function confirmSize(threadId: string, seenMessageId: string | null, actor: string | null): Promise<void> {
  if (!seenMessageId || !actor) return
  const [thread, message] = await Promise.all([
    prisma.buyerThread.findUnique({ where: { id: threadId }, select: { orderId: true, sizeAnswer: true } }),
    prisma.buyerMessage.findUnique({ where: { id: seenMessageId }, select: { channelAt: true, createdAt: true } }),
  ])
  const answer = storedSize(thread?.sizeAnswer)
  if (!thread?.orderId || !message || !answer || answer.gone || answer.messageId !== seenMessageId || !['RIGHT', 'OTHER'].includes(answer.kind)) return
  await prisma.messageRuleRun.updateMany({ where: { orderId: thread.orderId, kind: 'SIZE_CHECK', state: 'SENT', confirmedBy: null }, data: { answer: answer.kind, answerSize: answer.size ?? null, answeredAt: message.channelAt ?? message.createdAt, confirmedBy: actor } })
}

// ── One piece for 24 hours ──────────────────────────────────────────

const KEEP_MS = 24 * 3_600_000
const KEEP_FOR = 'BuyerThread'
async function keptNow(threadId: string, productId: string): Promise<{ id: string; expiresAt: Date } | null> {
  const made = await prisma.stockMovement.findMany({ where: { referenceType: KEEP_FOR, referenceId: threadId, productId, reason: 'RESERVATION_CREATED' }, select: { reservationId: true } })
  const ids = made.flatMap((row) => row.reservationId ?? [])
  return ids.length ? prisma.stockReservation.findFirst({ where: { id: { in: ids }, releasedAt: null, consumedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, expiresAt: true } }) : null
}
/** A kept piece leaves every shop for that time. If it is the last one, the buyer could not order it: so never the last one. */
const LAST_ONE = 'Only 1 is here. A kept piece leaves the shop, so the buyer could not order it.'
async function keepState(threadId: string, productId: string, here: number): Promise<SizeCardView['keep']> {
  const kept = await keptNow(threadId, productId)
  return { until: kept?.expiresAt.toISOString() ?? null, held: kept ? null : here <= 0 ? 'No piece is here.' : here === 1 ? LAST_ONE : null }
}

/** Keeps one piece of a size in our own warehouse for 24 hours; it is free again by itself. `keep: false` gives it back now. */
export async function keepSize(threadId: string, input: Record<string, unknown>, actor: string): Promise<{ until: string | null }> {
  const thread = await prisma.buyerThread.findUnique({ where: { id: threadId }, select: { orderId: true, deletedAt: true } })
  if (!thread || thread.deletedAt) return refuse('NOT_FOUND')
  const order = await loadPanelOrder(thread.orderId)
  const line = sizedLine(order)
  const sizes = line ? await sizeStock({ productId: line.productId, orderId: order!.id, orderedProductIds: [line.productId] }) : null
  const cell = sizes?.cells.find((c) => c.size === input.size) ?? refuse('BAD_INPUT', 'This product does not have that size.')
  const { releaseReservation, reserveStock } = await import('../stock-level.service.js')
  const kept = await keptNow(threadId, cell.productId)
  if (input.keep === false) {
    if (kept) await releaseReservation(kept.id, { actor, reason: 'Kept for a buyer, given back' })
    threadChanged(threadId)
    return { until: null }
  }
  if (kept) return { until: kept.expiresAt.toISOString() }
  if (cell.here < 2) refuse('HELD', cell.here === 1 ? LAST_ONE : 'No piece is here.')
  const { pooledNow } = await import('../stock-pool/pool-guard.js')
  if ((await pooledNow(prisma as never, [cell.productId])).has(cell.productId)) refuse('HELD', 'This product sells from shared stock. Hold a piece in Stock.')
  const level = await prisma.stockLevel.findFirst({ where: { productId: cell.productId, variationId: null, available: { gte: 1 }, location: { type: 'WAREHOUSE', isActive: true } }, orderBy: { available: 'desc' }, select: { locationId: true } })
  if (!level) return refuse('HELD', 'No piece is here.')
  const hold = await reserveStock({ productId: cell.productId, locationId: level.locationId, quantity: 1, reason: 'PENDING_ORDER', ttlMs: KEEP_MS, actor, note: 'Kept for a buyer for 24 hours (Messages)', reference: { type: KEEP_FOR, id: threadId } })
  threadChanged(threadId)
  return { until: hold.expiresAt.toISOString() }
}
