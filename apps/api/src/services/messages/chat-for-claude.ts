/**
 * Messages — the chats for Claude: the list, ONE chat with everything around it, and the pictures of a buyer. The same reads as the page
 * (thread-read.ts, order-panel.ts, size-card.ts, template-read.ts), put into one answer for a reader that cannot look at the next column.
 *
 *   chatList      a page of the list with the counts of every place
 *   oneChat       by the id of the chat, an order or the number of an order: the messages of both sides, what the buyer wants, the order
 *                 beside it, the sizes, what else we know of this buyer, can it be answered now, until when and how, the draft in the box,
 *                 the saved answers that fit
 *   chatPictures  pictures the buyer sent, made small
 *
 * READ ONLY. A chat Claude reads stays unread for the team, no wait ends, nothing is sent. No model is asked: Claude reads the languages itself.
 *
 * THE PERSON STAYS IN NEXUS. Of a buyer Claude gets the first name, the town and the country (orders/buyer-mask.ts). Every word of a chat goes
 * through message-privacy.ts, as in "Copy chat for AI": [name], [address], [phone], [e-mail], [number] stand where the person was, and
 * `personTakenOut` says so. A text that still holds one of these cannot be sent (message-check.ts, GAP).
 *
 * WORDS OF OUTSIDE stand under `buyerWrote` and nowhere else: what a buyer typed, the name of their file, the reason of a return, a review, a
 * notice of the channel (tools/buyer-words.ts). A new field with such words goes there too.
 */
import type { Prisma } from '@prisma/client'
import sharp from 'sharp'
import {
  channelName, DONE_WORDS, TOPIC_WORDS,
  type MessageFileView, type MessageTopic, type MessageView, type OrderView, type SizeCardView, type SizeStockView, type ThreadDetail, type ThreadRow, type ThreadSort, type ThreadView,
} from '@nexus/shared/messages'
import { withoutPerson, type PersonInText } from '@nexus/shared/message-privacy'
import { templateBox, templatesFor } from '@nexus/shared/saved-answer'
import prisma from '../../db.js'
import { cursorScope, decodeCursor, encodeCursor, InvalidCursorError, MAX_RESULT_BYTES } from '../../lib/pagination/cursor.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { buyerWords } from '../agents/tools/buyer-words.js'
import { firstNameOf, maskBuyer } from '../orders/buyer-mask.js'
import { readNumbersForBuyers } from '../orders/number-for-buyer.js'
import { userNames } from '../pim/publication-history/users.js'
import { visibleReviewWhere } from '../reviews/review-visibility.js'
import { goodsOf, moneyOf } from '../returns/return-facts.js'
import { fileKind, openFile } from './message-files.js'
import { BY_HAND_MS, FREE_MS } from './meta-window.js'
import { loadPanelOrder, orderLines, orderView, type PanelOrder } from './order-panel.js'
import { readPeople } from './people.js'
import { MessageRefusal, refuse } from './refusal.js'
import { refreshEbayChatSoon } from './sources/ebay-read.js'
import { refreshMetaChatSoon } from './sources/meta-read.js'
import { readTemplates } from './template-read.js'
import { everyMessage, laterCount, LIST_LIMIT, listThreads, messageView, personOf, readThreadRow, threadDetail } from './thread-read.js'
import { answerableUntil, marketOf, shownName } from './thread-rules.js'

const iso = (at: Date | null | undefined): string | null => at?.toISOString() ?? null
const isNothing = (value: unknown): boolean => value === null || value === undefined || value === false || value === '' || (typeof value === 'object' && Object.keys(value as object).length === 0)
/** Without the empty fields: an answer must be short, and a missing field says "nothing of it". A zero stays. */
const lean = (value: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([, v]) => !isNothing(v)))

// ── The person stays here ───────────────────────────────────────────

type PersonSource = Parameters<typeof personOf>[0]
type PersonOrder = Parameters<typeof personOf>[1]
const NAME_MAX = 40
/** The first name for a greeting; null = not known. One word, never a sentence somebody typed as a name, and never a stand-in ("Amazon customer"). */
const callName = (name: string | null | undefined): string | null => firstNameOf(shownName(name))?.slice(0, NAME_MAX) ?? null

function cleanerOf(thread: PersonSource, order: PersonOrder) {
  const person = personOf(thread, order)
  const first = callName(thread.buyerName ?? order?.customerName)?.toLowerCase()
  const known: PersonInText = { ...person, names: person.names.filter((name) => name.toLowerCase() !== first) }
  return {
    /** Words of somebody outside. */
    theirs: (text: string | null | undefined, max?: number): string | null => buyerWords(withoutPerson(text ?? '', known), max),
    /** Our own words: under "Kind regards" stands our shop or the team, no buyer. That rule asks for the end of the text, so the text gets another end. */
    ours: (text: string | null | undefined, max?: number): string | null => buyerWords(withoutPerson(`${text ?? ''}\n§`, known).slice(0, -2), max),
  }
}
type Cleaner = ReturnType<typeof cleanerOf>
const GAPS = /\[(?:name|phone|address|e-mail|number)\]/i
const takenOut = (...texts: (string | null)[]): boolean => texts.some((text) => !!text && GAPS.test(text))

// ── The list ────────────────────────────────────────────────────────

/** The places of the page, and "later" = put off to another day (on the page these stand inside "Waiting"). */
export const CHAT_PLACES = ['to-answer', 'waiting', 'later', 'drafts', 'done', 'all', 'notices', 'deleted'] as const
export type ChatPlace = (typeof CHAT_PLACES)[number]
const VIEW_OF: Record<ChatPlace, ThreadView> = { 'to-answer': 'answer', waiting: 'waiting', later: 'all', drafts: 'drafts', done: 'done', all: 'all', notices: 'notices', deleted: 'deleted' }
export const CHAT_SORTS = ['most-urgent', 'newest', 'oldest'] as const
const SORT_OF: Record<(typeof CHAT_SORTS)[number], ThreadSort> = { 'most-urgent': 'urgent', newest: 'newest', oldest: 'oldest' }

function placeOfChat(chat: { state: string; kind: string; deleted: boolean; later: boolean }): ChatPlace {
  if (chat.deleted) return 'deleted'
  if (chat.kind !== 'BUYER') return 'notices'
  return chat.state === 'DONE' ? 'done' : chat.state === 'WAITING' ? 'waiting' : chat.later ? 'later' : 'to-answer'
}
const placeOfRow = (row: ThreadRow): ChatPlace => placeOfChat({ ...row, later: !!row.snoozedUntil })

export interface ChatListInput {
  place?: ChatPlace
  channel?: string
  market?: string
  topic?: MessageTopic
  /** "me", "nobody", a name of the team or its id. */
  whoAnswers?: string
  search?: string
  sort?: (typeof CHAT_SORTS)[number]
  limit?: number
  cursor?: string
}

async function ownerOf(whoAnswers: string | undefined, userId: string | null): Promise<string | null> {
  const who = whoAnswers?.trim()
  if (!who) return null
  if (/^(nobody|none)$/i.test(who)) return 'none'
  if (/^me$/i.test(who)) return userId ?? refuse('BAD_INPUT', 'Nexus does not know who "me" is here. Name the person.')
  const { people } = await readPeople()
  const plain = (name: string) => name.toLowerCase().replace(/\s+/g, ' ')
  const exact = people.filter((p) => p.id === who || plain(p.name) === plain(who))
  const found = exact.length ? exact : people.filter((p) => plain(p.name).startsWith(plain(who)))
  if (found.length === 1) return found[0].id
  return refuse('BAD_INPUT', `${found.length ? 'More than one person has' : 'Nobody in this business has'} this name. These people can answer: ${people.map((p) => p.name).join(', ') || 'nobody yet'}. Or say "me" or "nobody".`)
}

const PERSON_SELECT = { id: true, buyerName: true, replyTo: true, purgedAt: true, order: { select: { id: true, channel: true, channelOrderId: true, customerName: true, shippingAddress: true, shippingAddressOverride: true } } } satisfies Prisma.BuyerThreadSelect
type Who = Prisma.BuyerThreadGetPayload<{ select: typeof PERSON_SELECT }>

/** One row: enough to say who waits, for what and how long, without opening the chat. */
function rowForClaude(row: ThreadRow, who: Who, numbers: ReadonlyMap<string, string>, now: Date) {
  const clean = cleanerOf(who, who.order)
  const topic = row.topic ? TOPIC_WORDS[row.topic].words : null
  const say = row.lastFrom === 'BUYER' ? clean.theirs : clean.ours
  const words = lean({ text: say(row.words), english: say(row.wordsEn) })
  return lean({
    chatId: row.id, place: placeOfRow(row), channel: row.channel, market: row.market, buyer: who.purgedAt ? null : callName(who.buyerName ?? who.order?.customerName), about: topic,
    wants: row.tag && row.tag.words !== topic ? row.tag.words : null, stillOpen: row.waits,
    ...(row.lastFrom === 'BUYER' ? { buyerWrote: words } : { weWrote: words }),
    lastAt: row.lastAt, language: row.language === 'und' ? null : row.language, unread: row.unread || null,
    clock: row.clock && lean({ answerBy: row.clock.answerBy, words: row.clock.words, late: row.clock.kind !== 'WINDOW' && Date.parse(row.clock.answerBy) < now.getTime(), urgent: row.clock.tone === 'danger', countsForTheShop: row.clock.kind === 'SCORE' }),
    order: row.order && lean({ orderId: row.order.id, number: row.order.number, numberForTheBuyer: numbers.get(row.order.id) === row.order.number ? null : numbers.get(row.order.id) }), product: row.productName, whoAnswers: row.assignedTo?.name, laterUntil: row.snoozedUntil, draftWaits: row.hasDraft, ourMessageDidNotGoOut: row.hasFailed,
  })
}

export async function chatList(input: ChatListInput, options: { userId: string | null; now?: Date }): Promise<Record<string, unknown>> {
  const now = options.now ?? new Date()
  const place = input.place ?? 'to-answer'
  const { limit: _limit, cursor: _cursor, ...filters } = input
  const scope = cursorScope('buyer-chats', { business: workspaceIdForQuery(), ...filters })
  const position = decodeCursor(scope, input.cursor)
  const cursor = position?.values[0] ?? null
  if (position && typeof cursor !== 'string') throw new InvalidCursorError()
  // A market the list cannot read would filter nothing, and the answer would look like one for it.
  if (input.market && !marketOf(input.market)) refuse('BAD_INPUT', `“${input.market}” is no market of a chat. Give the two letters of the country, for example IT or DE, or leave it out.`)
  const filter = { channel: input.channel ?? null, market: input.market ?? null, owner: await ownerOf(input.whoAnswers, options.userId), topic: input.topic ?? null }
  const later = await laterCount(filter, now)
  const page = async (limit: number): Promise<Record<string, unknown>> => {
    const list = await listThreads({ ...filter, view: VIEW_OF[place], later: place === 'later', q: input.search ?? null, sort: SORT_OF[input.sort ?? (place === 'to-answer' ? 'most-urgent' : 'newest')], cursor: cursor as string | null, limit }, now)
    const people = new Map((await prisma.buyerThread.findMany({ where: { id: { in: list.rows.map((row) => row.id) } }, select: PERSON_SELECT })).map((row) => [row.id, row]))
    const numbers = await readNumbersForBuyers([...people.values()].flatMap((who) => (who.order ? [{ ...who.order, channel: String(who.order.channel) }] : [])))
    const chats = list.rows.flatMap((row) => { const who = people.get(row.id); return who ? [rowForClaude(row, who, numbers, now)] : [] })
    if (limit > 1 && Buffer.byteLength(JSON.stringify(chats)) > MAX_RESULT_BYTES) return page(Math.ceil(limit / 2))
    const { answer, red, waiting, drafts, done, all, notices, deleted } = list.counts
    return {
      place, readAt: list.readAt, counts: { toAnswer: answer, urgent: red, waiting, later, drafts, done, all, notices, deleted }, week: list.week,
      count: chats.length, chats, nextCursor: list.next ? encodeCursor(scope, { values: [list.next], id: 'chats' }) : null,
    }
  }
  return page(Math.min(LIST_LIMIT, input.limit ?? 25))
}

// ── Finding one ─────────────────────────────────────────────────────

export interface ChatName { chatId?: string; orderId?: string; orderNumber?: string }
interface Found { chatId: string | null; orderId: string | null; others: { chatId: string; channel: string; place: ChatPlace; lastAt: string }[] }

async function orderNamed(name: ChatName): Promise<string> {
  if (name.orderId) return (await prisma.order.findFirst({ where: { id: name.orderId, deletedAt: null }, select: { id: true } }))?.id ?? refuse('NOT_FOUND', 'This order is not here. It may be in the bin, or it belongs to another business.')
  const number = name.orderNumber!.trim()
  const spoken = [...new Set([number, number.startsWith('#') ? number.slice(1) : `#${number}`])]
  // The number the buyer knows ("#1499") is another one than Shopify's own (orders/number-for-buyer.ts).
  const orders = await prisma.order.findMany({ where: { deletedAt: null, OR: [{ channelOrderId: number }, ...spoken.map((n) => ({ channel: 'SHOPIFY' as const, shopifyMetadata: { path: ['name'], equals: n } }))] }, take: 6, orderBy: { createdAt: 'desc' }, select: { id: true, channel: true } })
  if (orders.length > 1) refuse('BAD_INPUT', `${orders.length} orders have this number: ${orders.map((o) => `${channelName(o.channel)} (orderId ${o.id})`).join(', ')}. Say which one with orderId.`)
  return orders[0]?.id ?? refuse('NOT_FOUND', 'No order of this business has this number. Look it up with order-search.')
}

async function findChat(name: ChatName, now: Date): Promise<Found> {
  if ([name.chatId, name.orderId, name.orderNumber].filter(Boolean).length !== 1) refuse('BAD_INPUT', 'Name ONE of chatId, orderId or orderNumber.')
  if (name.chatId) return { chatId: name.chatId, orderId: null, others: [] }
  const orderId = await orderNamed(name)
  const rows = await prisma.buyerThread.findMany({ where: { orderId, deletedAt: null }, orderBy: { lastAt: 'desc' }, take: 10, select: { id: true, channel: true, kind: true, state: true, snoozedUntil: true, lastAt: true } })
  const seen = rows.map((row) => ({ chatId: row.id, channel: row.channel, place: placeOfChat({ kind: row.kind, state: row.state, deleted: false, later: !!row.snoozedUntil && row.snoozedUntil > now }), lastAt: row.lastAt.toISOString() }))
  const chat = seen.find((row) => row.place !== 'notices') ?? seen[0]
  return { chatId: chat?.chatId ?? null, orderId, others: seen.filter((row) => row !== chat) }
}

// ── One chat ────────────────────────────────────────────────────────

/** The messages of one answer, in bytes. What is older comes with `before`. */
export const MESSAGES_MAX_BYTES = 60_000
const isPicture = (file: { mime: string | null; name: string }): boolean => /^image\//i.test(file.mime ?? '') || (!/^(?:video|audio|application|text)\//i.test(file.mime ?? '') && /\.(?:jpe?g|png|gif|webp)$/i.test(file.name))
const fileForClaude = (file: MessageFileView, clean: Cleaner) => lean({
  fileId: file.id, kind: isPicture(file) ? 'picture' : 'file', type: file.mime, bytes: file.bytes, gone: file.href === null,
  ...(file.from === 'BUYER' ? { buyerWrote: { fileName: clean.theirs(file.name, 120) } } : { name: file.name }),
})

function messageForClaude(m: MessageView, clean: Cleaner, isBuyer: boolean) {
  const outside = m.side !== 'us'
  const say = outside ? clean.theirs : clean.ours
  const words = { text: say(m.body), english: say(m.bodyEn) }
  return lean({
    messageId: m.id, at: m.at, from: !outside ? 'us' : m.side === 'channel' ? 'a notice of the channel' : isBuyer ? 'buyer' : 'not a buyer', by: outside ? null : m.author, language: m.language,
    ...(outside ? { buyerWrote: lean(words) } : { weWrote: lean(words) }), personTakenOut: takenOut(words.text, words.english),
    files: m.files.map((file) => fileForClaude(file, clean)), state: m.state?.words,
    didNotGoOut: m.failed && { channelSaid: clean.ours(m.failed.channelWords, 300), aPersonMustSayIfItWent: m.failed.needsYesOrNo }, does: m.action?.words,
  })
}

/** The newest messages that fit, and how to get the older ones. */
function messagesThatFit(all: MessageView[], clean: Cleaner, isBuyer: boolean, before: string | null | undefined) {
  const end = before ? all.findIndex((m) => m.id === before) : all.length
  if (end < 0) refuse('NOT_FOUND', 'This message is not in this chat (any more). Read the chat again without "before".')
  const said: Record<string, unknown>[] = []
  let bytes = 0
  let from = end
  while (from > 0) {
    const one = messageForClaude(all[from - 1], clean, isBuyer)
    bytes += Buffer.byteLength(JSON.stringify(one))
    if (said.length && bytes > MESSAGES_MAX_BYTES) break
    said.unshift(one)
    from--
  }
  return { messages: said, ...(from > 0 ? { olderMessages: { howMany: from, before: all[from].id, words: 'This chat is long. For the older messages call buyer-chat again with this "before".' } } : {}) }
}

function orderForClaude(order: OrderView, clean: Cleaner, to: { city: string | null; country: string | null }) {
  return {
    orderId: order.id, number: order.number, channel: order.channel, state: order.statusWords.words, total: order.total,
    lines: order.lines.map((line) => lean({ sku: line.sku, productId: line.productId, name: line.name, colour: line.colour, size: line.size, quantity: line.quantity })),
    ships: order.shipsWords,
    ...lean({
      numberForTheBuyer: order.buyerNumber === order.number ? null : order.buyerNumber, marketplace: order.marketplace, orderedAt: order.orderedAt, goesTo: lean({ city: to.city, country: to.country }),
      shipBy: order.shipBy && lean({ at: order.shipBy.at, urgent: order.shipBy.tone === 'danger' }), shippedAt: order.shippedAt, deliveredAt: order.deliveredAt, tracking: order.tracking && lean({ ...order.tracking }), labelBought: order.hasLabel,
      parcelWaits: order.wait && lean({ why: clean.ours(order.wait.reason, 300), until: order.wait.until, stopsTheParcel: order.wait.stopsParcel }), alsoTrue: order.notes.map((note) => clean.ours(note.words, 300)),
      // What nobody can do with this order now, and why. What is not named here can be asked for.
      cannotNow: Object.fromEntries(Object.entries(order.actions).flatMap(([action, { held }]) => (held ? [[action, held]] : []))),
    }),
  }
}

const range = (value: [number, number]) => (value[0] === value[1] ? `${value[0]}` : `${value[0]}–${value[1]}`)
const sizesForClaude = (sizes: SizeStockView) => lean({
  product: sizes.name, colour: sizes.colour, kept: sizes.kept,
  sizes: sizes.cells.map((cell, i) => lean({
    size: cell.size, sku: cell.sku, productId: cell.productId, freeHere: cell.here, atAmazon: cell.amazon, comingToUs: cell.coming || null, ordered: cell.ordered, wanted: cell.wanted,
    body: Object.fromEntries(sizes.measures.flatMap((m) => (m.values[i] ? [[m.label, range(m.values[i]!)]] : []))),
  })),
  noSizeTable: sizes.measures.length ? null : 'Nexus has no table with centimetres for this product.',
})

const SAYS: Record<SizeCardView['kind'], string> = { RIGHT: 'The size is right', OTHER: 'Wants another size', QUESTION: 'Asks about the size', UNCLEAR: 'Not clear: read the words' }
const READ_BY: Record<SizeCardView['by'], string> = { PERSON: 'a person', AI: 'an AI: read the words yourself', RULE: 'a word rule: read the words yourself' }
const cardForClaude = (card: SizeCardView) => lean({
  says: SAYS[card.kind], readBy: READ_BY[card.by], ordered: card.ordered, wanted: card.wanted, wantedProductId: card.wantedProductId, freePiecesOfTheWantedSize: card.here, keptForThisBuyerUntil: card.keep?.until, why: card.why, effect: card.effect,
  ways: card.steps.map((step) => lean({ step: step.title, what: step.what, best: step.best, careful: step.warn, notNowBecause: step.held, readyAnswer: step.reply && { text: step.reply.text, english: step.reply.textEn } })),
})

const NO_RIGHT = (what: string, right: string) => `You may not see the ${what}: the right ${right} is missing.`
/** The returns and the reviews of the order: each only for a reader who may open that page. */
async function afterTheSale(order: PanelOrder, clean: Cleaner, sees: { returns: boolean; reviews: boolean }) {
  const [returns, reviews, request] = await Promise.all([
    sees.returns ? prisma.return.findMany({
      where: { orderId: order.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 10,
      select: {
        id: true, rmaNumber: true, status: true, reason: true, buyerComment: true, buyerCommentEn: true, isFbaReturn: true, refundStatus: true, refundCents: true, currencyCode: true, createdAt: true, requestedAt: true, channelRespondBy: true, returnTrackingNumber: true, buyerKeeps: true,
        authorizedAt: true, inTransitAt: true, receivedAt: true, inspectedAt: true, restockedAt: true, scrappedAt: true,
        items: { select: { sku: true, quantity: true } }, refunds: { select: { channelStatus: true } }, swaps: { select: { state: true } },
      },
    }) : null,
    sees.reviews ? prisma.review.findMany({ where: visibleReviewWhere({ orderId: order.id }), orderBy: { postedAt: 'desc' }, take: 5, select: { id: true, channel: true, rating: true, title: true, body: true, bodyEnglish: true, postedAt: true, responses: { where: { status: 'SENT' }, take: 1, select: { id: true } } } }) : null,
    sees.reviews ? prisma.reviewRequest.findFirst({ where: { orderId: order.id }, orderBy: { createdAt: 'desc' }, select: { status: true, sentAt: true, scheduledFor: true } }) : null,
  ])
  return {
    returns: returns ? returns.map((r) => lean({
      returnId: r.id, rma: r.rmaNumber, goods: goodsOf(r), money: moneyOf(r), paidBack: r.refundStatus === 'REFUNDED' && r.refundCents ? { amount: (r.refundCents / 100).toFixed(2), currency: r.currencyCode } : null, askedAt: iso(r.requestedAt ?? r.createdAt),
      answerTheChannelBy: iso(r.channelRespondBy), theyKeepTheGoods: r.buyerKeeps, trackingBack: r.returnTrackingNumber, lines: r.items,
      buyerWrote: lean({ reason: clean.theirs(r.reason, 200), text: clean.theirs(r.buyerComment, 2000), english: clean.theirs(r.buyerCommentEn, 2000) }),
    })) : NO_RIGHT('returns', 'returns.view'),
    reviews: reviews ? reviews.map((r) => lean({
      reviewId: r.id, channel: r.channel, stars: r.rating, postedAt: iso(r.postedAt), answered: r.responses.length > 0,
      buyerWrote: lean({ title: clean.theirs(r.title, 300), text: clean.theirs(r.body, 2000), english: clean.theirs(r.bodyEnglish, 2000) }),
    })) : NO_RIGHT('reviews', 'reviews.view'),
    ...(request ? { reviewRequest: lean({ state: request.status.toLowerCase(), sentAt: iso(request.sentAt), planned: request.sentAt ? null : iso(request.scheduledFor) }) } : {}),
  }
}

const SAVED_MAX = 6
/** The saved answers the page offers here, in its order, with the facts of this chat in them. */
async function savedAnswers(detail: ThreadDetail) {
  const { thread, composer } = detail
  if (thread.kind !== 'BUYER') return []
  return templatesFor(await readTemplates(), thread.topic, thread.channel).slice(0, SAVED_MAX).map((t) => {
    const box = templateBox(t, detail)
    return lean({
      savedAnswerId: t.id, name: t.name, about: t.topic && TOPIC_WORDS[t.topic].words, fitsTheTopic: !!t.topic && t.topic === thread.topic, text: box?.text, english: box?.textEn,
      noWords: box?.text ? null : `It has no words in ${composer.languageName}.`, stillToFill: [...new Set(box?.text.match(/\{[a-z][a-z ]*\}/g) ?? [])],
    })
  })
}

/** Until when this chat can be answered, and what changes on the way there; null = the channel sets no end, or it is over. */
function endOf(chat: { channel: string; replyTo: string | null; lastInAt: Date | null }, now: Date): { until: string; words: string } | null {
  if ((chat.channel === 'INSTAGRAM' || chat.channel === 'MESSENGER') && chat.lastInAt) {
    const free = new Date(chat.lastInAt.getTime() + FREE_MS)
    const over = new Date(chat.lastInAt.getTime() + BY_HAND_MS)
    return over <= now ? null : { until: over.toISOString(), words: `${now < free ? `Until ${free.toISOString()} every answer may go. Then` : 'Now'} only own words about what the buyer asked, never an offer. 7 days after the last message of the buyer Meta takes nothing any more.` }
  }
  const end = answerableUntil(chat)
  return end && end > now ? { until: end.toISOString(), words: 'Then the address of this buyer is deleted (Amazon’s rule). A new message of the buyer moves this day.' } : null
}

export interface OneChatOptions {
  canSend: boolean
  seesReturns: boolean
  seesReviews: boolean
  /** Only the messages before this one: the `before` of the answer that held it. */
  before?: string | null
  now?: Date
}

/** An order nobody wrote about yet. */
async function noChat(orderId: string, now: Date) {
  const order = await loadPanelOrder(orderId) ?? refuse('NOT_FOUND', 'This order is not here.')
  const to = maskBuyer({ name: order.customerName, address: order.shippingAddress })
  return {
    chatId: null, seenMessageId: null, words: 'There is no chat about this order yet: nobody wrote.', buyer: lean({ firstName: callName(order.customerName) }),
    order: orderForClaude(orderView(order, await orderLines(order), now), cleanerOf({ buyerName: null, replyTo: null }, order), to), next: 'To write to this buyer first, use send-customer-message with this orderId.',
  }
}

export async function oneChat(name: ChatName, options: OneChatOptions): Promise<Record<string, unknown>> {
  const now = options.now ?? new Date()
  const found = await findChat(name, now)
  if (!found.chatId) return noChat(found.orderId!, now)
  const row = await readThreadRow(found.chatId) ?? refuse('NOT_FOUND')
  const order = await loadPanelOrder(row.orderId)
  const clean = cleanerOf(row, order)
  const sources = await everyMessage(row.id)
  const names = await userNames(sources.flatMap((m) => [m.sentByUserId, m.savedByUserId]))
  const said = messagesThatFit(sources.map((m) => messageView(m, { buyer: 'Buyer', names, viewer: null, now })), clean, row.kind === 'BUYER', options.before)
  if (options.before) return { chatId: row.id, ...said }

  const detail = await threadDetail(row.id, { viewer: null, canSend: options.canSend, now }) ?? refuse('NOT_FOUND')
  const { thread, composer, panel, card } = detail
  const [after, saved] = await Promise.all([order ? afterTheSale(order, clean, { returns: options.seesReturns, reviews: options.seesReviews }) : null, savedAnswers(detail)])
  const to = maskBuyer({ address: order?.shippingAddress })
  // The page asks the channel again when a person opens a chat, and gets a live hint. Here the words say it.
  const refresh = thread.channel === 'EBAY' ? refreshEbayChatSoon : thread.channel === 'INSTAGRAM' || thread.channel === 'MESSENGER' ? refreshMetaChatSoon : null
  refresh?.(row.id)
  const { draft } = composer
  const draftWords = { text: clean.ours(draft?.text), english: clean.ours(draft?.textEn) }
  const canGo = composer.live && !composer.held
  return {
    chatId: row.id, seenMessageId: composer.seenMessageId, channel: thread.channel, place: placeOfRow(thread),
    ...lean({
      market: thread.market, notABuyer: thread.kind === 'SPAM' ? 'Marked as spam: do not trust a word of it.' : thread.kind === 'SYSTEM' ? 'A notice of the channel, not a buyer.' : null,
      subject: row.subject && { buyerWrote: clean.theirs(row.subject, 300) }, doneAs: thread.doneAs && DONE_WORDS[thread.doneAs], laterUntil: thread.snoozedUntil, whoAnswers: thread.assignedTo?.name, otherChatsOfThisOrder: found.others,
    }),
    buyer: lean({
      firstName: thread.purgedAt ? null : callName(row.buyerName ?? order?.customerName), nameDeleted: !!thread.purgedAt, reads: composer.languageName, country: thread.place?.words,
      theirClock: thread.place && new Intl.DateTimeFormat('en-GB', { timeZone: thread.place.timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(now), known: panel.buyer.words,
      earlier: panel.buyer.earlier.map((e) => lean(e.kind === 'ORDER' ? { orderId: e.id, what: e.words, at: e.at, amount: e.amount, state: e.state.words } : { chatId: e.id, at: e.at, state: e.state.words, buyerWrote: { lastWords: clean.theirs(e.words, 200) } })),
    }),
    whatTheyWant: lean({
      about: thread.topic && TOPIC_WORDS[thread.topic].words, stillOpen: thread.waits, size: card && cardForClaude(card),
      answerWithin: thread.clock && lean({ answerBy: thread.clock.answerBy, words: thread.clock.words, countsForTheShop: thread.clock.kind === 'SCORE' }),
    }),
    ...said,
    ...(refresh ? { newerWords: `Nexus asks ${channelName(thread.channel)} for newer messages now. If the buyer wrote again in the meantime, an answer is refused: then read the chat again.` } : {}),
    order: panel.order ? { ...orderForClaude(panel.order, clean, to), ...after } : null,
    ...lean({
      maybeAboutOneOfTheseOrders: panel.candidates.map((c) => ({ orderId: c.orderId, number: c.number, at: c.at, what: c.words })), sizesAndStock: panel.sizes && sizesForClaude(panel.sizes),
      notesOfTheTeam: panel.notes.slice(0, 20).map((note) => lean({ by: note.by, at: note.at, text: clean.ours(note.text, 600), pinned: note.pinned })),
    }),
    answer: {
      canGoNow: canGo, ...lean({ whyNot: composer.held, copyOnly: composer.copyOnly }), how: composer.way, language: composer.language, languageName: composer.languageName, rule: composer.rule, maxSigns: composer.max, files: composer.files.held ?? composer.files.words,
      ...lean({ ends: thread.purgedAt ? null : endOf(row, now), onTheChannelsOwnPage: composer.open?.url }),
      next: canGo ? `Write in ${composer.languageName}${composer.english ? '' : ', and give the person the English'}. answer-buyer (chatId, seenMessageId, text, english) sends it; save-answer-draft puts it into the write box for a person.`
        : !options.canSend ? 'You can read this chat, not write in it.' : 'Nothing can go out from here now. save-answer-draft puts your words into the write box of the chat: nobody gets them until a person acts.',
    },
    draftInTheBox: draft ? { draftId: draft.messageId, by: draft.by, changedAt: draft.updatedAt, ...lean({ ...draftWords, language: draft.language, personTakenOut: takenOut(draftWords.text, draftWords.english), files: (draft.files ?? []).map((file) => fileForClaude(file, clean)) }) } : null,
    savedAnswers: saved,
  }
}

// ── Pictures ────────────────────────────────────────────────────────

export const PICTURES_MAX = 4
/** One picture as base64: four of them, and the words beside them, fit into one answer (tool-types.ts, IMAGES_MAX_CHARS). */
export const PICTURE_MAX_SIGNS = 350_000
const MAX_PIXELS = 60_000_000
const SIDES = [1280, 1000, 800, 600, 400]
const QUALITIES = [80, 65, 50]

/** Small enough for one answer, turned as the phone held it, without its notes (place, camera, time). null = it cannot be shown. */
export async function smallPicture(bytes: Buffer): Promise<{ data: string; width: number; height: number } | null> {
  if (!fileKind(bytes, '')?.picture) return null
  try {
    for (const side of SIDES) {
      const { data: raw, info } = await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).rotate().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true })
      for (const quality of QUALITIES) {
        const data = (await sharp(raw, { raw: { width: info.width, height: info.height, channels: info.channels } }).jpeg({ quality }).toBuffer()).toString('base64')
        if (data.length <= PICTURE_MAX_SIGNS) return { data, width: info.width, height: info.height }
      }
    }
  } catch { /* broken, or too many pixels: the caller says it in words */ }
  return null
}

export interface ChatPictures { chatId: string; pictures: Record<string, unknown>[]; notShownYet: number; images: { mimeType: string; data: string }[] }
/** Pictures the buyer sent in ONE chat: the named files, else the newest. Read from where they stand, kept nowhere. */
export async function chatPictures(chatId: string, fileIds: readonly string[] | undefined): Promise<ChatPictures> {
  const chat = await prisma.buyerThread.findFirst({ where: { id: chatId, deletedAt: null }, select: PERSON_SELECT }) ?? refuse('NOT_FOUND')
  const clean = cleanerOf(chat, chat.order)
  const files = await prisma.buyerMessageFile.findMany({
    where: { origin: 'BUYER', message: { threadId: chatId, deletedAt: null }, ...(fileIds ? { id: { in: [...fileIds] } } : { deletedAt: null }) },
    orderBy: [{ message: { createdAt: 'desc' } }, { createdAt: 'desc' }, { id: 'desc' }], take: 50, select: { id: true, name: true, mime: true, deletedAt: true, message: { select: { id: true, channelAt: true, createdAt: true } } },
  })
  if (fileIds && files.length < new Set(fileIds).size) refuse('NOT_FOUND', 'One of these is no file that the buyer sent in this chat. Take the fileId from buyer-chat.')
  const wanted = files.filter((file) => fileIds || isPicture(file))
  if (!wanted.length) refuse('NOT_FOUND', 'The buyer sent no picture in this chat.')
  const images: ChatPictures['images'] = []
  const pictures: ChatPictures['pictures'] = []
  for (const file of wanted.slice(0, PICTURES_MAX)) {
    const about = { fileId: file.id, messageId: file.message.id, at: iso(file.message.channelAt ?? file.message.createdAt), buyerWrote: { fileName: clean.theirs(file.name, 120) } }
    const cannot = (words: string) => { pictures.push({ ...about, notShown: words }) }
    if (file.deletedAt) { cannot('This file is deleted.'); continue }
    try {
      const small = await smallPicture((await openFile(file.id)).body)
      if (!small) { cannot('Only pictures (JPG, PNG, GIF, WEBP) can be shown here. This is another kind of file, or it is broken or too big. A person can open it in the chat.'); continue }
      images.push({ mimeType: 'image/jpeg', data: small.data })
      pictures.push({ ...about, picture: images.length, width: small.width, height: small.height })
    } catch (error) {
      // One file that the channel does not give now takes none of the others away.
      if (!(error instanceof MessageRefusal)) throw error
      cannot(error.message)
    }
  }
  return { chatId, pictures, notShownYet: Math.max(0, wanted.length - PICTURES_MAX), images }
}
