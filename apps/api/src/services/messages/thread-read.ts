/**
 * Messages — what the page reads: the list with the counts of every place, the numbers of the week, and one chat with its
 * messages, the write box, the order beside it and the text for "Copy chat for AI".
 *
 * The list is keyset paged (50 rows): most urgent first = what did not go out, then a red clock that counts for the shop's
 * score, then the time left. The page's cursor keeps the moment of its first page, so a clock that turns red in between
 * moves no row. Search is a plain ILIKE over name, order number, SKU, product and words: a buyer's words go into no search
 * engine. Raw SQL here is confined to the business by row-level security, like every query.
 */
import { Prisma } from '@prisma/client'
import { clockWords } from '@nexus/shared/message-clock'
import { copyContext } from '@nexus/shared/copy-for-ai'
import { languageName } from '@nexus/shared/message-language'
import { namesOf, personOfAddress } from '@nexus/shared/message-privacy'
import {
  ACTION_WORDS, MESSAGE_TOPICS, NAME_DELETED, READ_BY_BUYER, RULE_KIND_WORDS, STATUS_WORDS, THREAD_VIEWS, TOPIC_WORDS,
  type ComposerDraft, type ComposerState, type MessageAction, type MessageRoute, type MessageStatus, type MessageTopic, type MessageView, type RuleKind, type ThreadCounts, type ThreadDetail, type ThreadHead, type ThreadList, type ThreadRow, type ThreadSort, type ThreadView, type WeekNumbers,
} from '@nexus/shared/messages'
import { SIZE_STEP_IDS } from '@nexus/shared/size-steps'
import prisma from '../../db.js'
import { shipToCountryOf } from '../orders/ship-to.js'
import { businessPlace } from '../numbers/period.js'
import { userNames } from '../pim/publication-history/users.js'
import { isEmailSuppressed } from '../reviews/email-suppression.service.js'
import { sizeOfVariant } from '../reviews/review-fit.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'
import { aiProblem } from './ai-state.js'
import { composerOf } from './message-route.js'
import { readSwitches } from './message-ways.js'
import { sizeCard, storedSize } from './size-card.js'
import { amazonShips, loadPanelOrder, orderPanel, orderStatusWords, type PanelOrder } from './order-panel.js'
import { colourOfVariant } from './size-stock.js'
import { readSettings } from './settings-store.js'
import { COPIED, messageTime, NOTICE } from './thread-facts.js'
import { marketOf, placeOf, shownName } from './thread-rules.js'
import { adoptOldMessages, usableEmail } from './thread-store.js'

export const LIST_LIMIT = 50
export const DETAIL_LIMIT = 200
/** The mail list's channel for messages of the Messages area and "Contact buyer". */
export const SUPPRESSION_CHANNEL = 'agent-customer-message'

export interface ThreadQuery {
  view: ThreadView
  channel?: string | null
  market?: string | null
  /** A user id, or "none" for chats nobody has. */
  owner?: string | null
  q?: string | null
  sort: ThreadSort
  cursor?: string | null
  topic?: MessageTopic | null
  /** Only chats somebody put off to a later day (they stand in "Waiting" until then). */
  later?: boolean
  /** Rows of one page, at most LIST_LIMIT (the page's own number). */
  limit?: number
}

const live = Prisma.sql`t."deletedAt" IS NULL`
const buyer = Prisma.sql`t."deletedAt" IS NULL AND t.kind = 'BUYER'`
const awake = (now: Date) => Prisma.sql`(t."snoozedUntil" IS NULL OR t."snoozedUntil" <= ${now}::timestamp)`
const viewSql = (view: ThreadView, now: Date): Prisma.Sql => {
  switch (view) {
    case 'answer': return Prisma.sql`${buyer} AND t.state = 'TO_ANSWER' AND ${awake(now)}`
    // A chat that holds only a draft waits for us, not for the buyer: it stands in Drafts.
    case 'waiting': return Prisma.sql`${buyer} AND ((t.state = 'WAITING' AND (t."lastOutAt" IS NOT NULL OR t."lastInAt" IS NOT NULL)) OR (t.state = 'TO_ANSWER' AND NOT ${awake(now)}))`
    case 'drafts': return Prisma.sql`${buyer} AND t."hasDraft"`
    case 'done': return Prisma.sql`${buyer} AND t.state = 'DONE'`
    case 'all': return buyer
    case 'notices': return Prisma.sql`${live} AND t.kind IN ('SYSTEM', 'SPAM')`
    case 'deleted': return Prisma.sql`t."deletedAt" IS NOT NULL`
  }
}
// The chats with a draft are read ONCE (IN over one list). As an EXISTS per chat the drafts were read again for every chat: with
// 110,000 chats the counts never came, and with them the menu.
const SOURCE = Prisma.sql`(SELECT th.*, th.id IN (SELECT m."threadId" FROM "BuyerMessage" m WHERE m.status = 'DRAFT' AND m."deletedAt" IS NULL AND m."threadId" IS NOT NULL) AS "hasDraft" FROM "BuyerThread" th) t`

type Filter = Pick<ThreadQuery, 'channel' | 'market' | 'owner' | 'topic'>
const laterSql = (now: Date) => Prisma.sql`${buyer} AND t.state = 'TO_ANSWER' AND NOT ${awake(now)}`
function filterSql(query: Filter): Prisma.Sql {
  const parts = [Prisma.sql`TRUE`]
  if (query.topic) parts.push(Prisma.sql`t.topic = ${query.topic}`)
  const channels = (query.channel ?? '').split(',').map((name) => name.trim().toUpperCase()).filter(Boolean)
  if (channels.length) parts.push(Prisma.sql`t.channel IN (${Prisma.join(channels)})`)
  const market = marketOf(query.market)
  // "GB" and "UK" are one market. eBay names no country in the marketplace ("EBAY-GLOBAL"): the parcel's country says it.
  if (market) {
    const names = market === 'UK' ? ['UK', 'GB'] : [market]
    parts.push(Prisma.sql`(upper(t.marketplace) IN (${Prisma.join(names)}) OR upper(t.marketplace) IN (${Prisma.join(names.map((name) => `${'EBAY'}_${name}`))}) OR (t.channel = 'EBAY' AND (t.marketplace IS NULL OR upper(t.marketplace) !~ '(^|[^A-Z])[A-Z]{2}($|[^A-Z])') AND EXISTS (
      SELECT 1 FROM "Order" o WHERE o.id = t."orderId" AND upper(COALESCE(o."shippingAddressOverride"->>'countryCode', o."shippingAddress"->>'countryCode', o."shippingAddress"->>'CountryCode', o."shippingAddress"->>'country_code', '')) IN (${Prisma.join(names)}))))`)
  }
  if (query.owner === 'none') parts.push(Prisma.sql`t."assignedToUserId" IS NULL`)
  else if (query.owner) parts.push(Prisma.sql`t."assignedToUserId" = ${query.owner}`)
  return Prisma.join(parts, ' AND ')
}
function searchSql(q: string | null | undefined): Prisma.Sql {
  const text = (q ?? '').trim().slice(0, 100)
  if (!text) return Prisma.sql`TRUE`
  const like = `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`
  return Prisma.sql`(t."buyerName" ILIKE ${like} OR t.subject ILIKE ${like}
    OR EXISTS (SELECT 1 FROM "BuyerMessage" m WHERE m."threadId" = t.id AND m."deletedAt" IS NULL AND (m.body ILIKE ${like} OR m."bodyEn" ILIKE ${like}))
    OR EXISTS (SELECT 1 FROM "Order" o WHERE o.id = t."orderId" AND (o."channelOrderId" ILIKE ${like} OR o."shopifyMetadata"->>'name' ILIKE ${like} OR o."customerName" ILIKE ${like}))
    OR EXISTS (SELECT 1 FROM "OrderItem" i LEFT JOIN "Product" p ON p.id = i."productId" WHERE i."orderId" = t."orderId" AND (i.sku ILIKE ${like} OR p.name ILIKE ${like})))`
}

interface Cursor { at: number; sort: ThreadSort; keys: number[]; id: string }
const writeCursor = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString('base64url')
export function readCursor(raw: string | null | undefined, sort: ThreadSort): Cursor | null {
  if (!raw) return null
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString()) as Cursor
    const keys = SORT_KEYS[sort]
    return c.sort === sort && Number.isFinite(c.at) && typeof c.id === 'string' && Array.isArray(c.keys) && c.keys.length === keys && c.keys.every((k) => Number.isFinite(k)) ? c : null
  } catch { return null }
}
const SORT_KEYS: Record<ThreadSort, number> = { urgent: 4, newest: 1, oldest: 1 }
const epoch = (column: Prisma.Sql) => Prisma.sql`EXTRACT(EPOCH FROM ${column})::float8`
function sortSql(sort: ThreadSort, at: Date, redBeforeHours: number): Prisma.Sql[] {
  const last = epoch(Prisma.sql`t."lastAt"`)
  if (sort === 'newest') return [Prisma.sql`(-${last})`]
  if (sort === 'oldest') return [Prisma.sql`${last}`]
  const red = new Date(at.getTime() + redBeforeHours * 3_600_000)
  return [
    Prisma.sql`(CASE WHEN t."hasFailed" THEN 0 ELSE 1 END)::float8`,
    Prisma.sql`(CASE WHEN t."clockKind" = 'SCORE' AND t."answerBy" <= ${red}::timestamp THEN 0 ELSE 1 END)::float8`,
    Prisma.sql`COALESCE(${epoch(Prisma.sql`t."answerBy"`)}, 1e12)`,
    Prisma.sql`(-${last})`,
  ]
}

/** How many chats stand in each place, and how many clocks are red. One read. */
export async function threadCounts(query: Filter = {}, now = new Date()): Promise<ThreadCounts> {
  const red = new Date(now.getTime() + (await readSettings()).redBeforeHours * 3_600_000)
  const columns = Prisma.join(THREAD_VIEWS.map((view) => Prisma.sql`count(*) FILTER (WHERE ${viewSql(view, now)})::int AS ${Prisma.raw(`"${view}"`)}`), ', ')
  const [row] = await prisma.$queryRaw<ThreadCounts[]>`SELECT ${columns}, count(*) FILTER (WHERE ${viewSql('answer', now)} AND ((t."clockKind" = 'SCORE' AND t."answerBy" <= ${red}::timestamp) OR t."hasFailed"))::int AS red FROM ${SOURCE} WHERE ${filterSql(query)}`
  return row
}

/** How many chats are put off to a later day. They are a part of "Waiting". */
export async function laterCount(query: Filter = {}, now = new Date()): Promise<number> {
  const [row] = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "BuyerThread" t WHERE ${laterSql(now)} AND ${filterSql(query)}`
  return row?.n ?? 0
}

/** Our answers of the last 7 days, and the middle time from the buyer's first waiting message to the answer. */
export async function weekNumbers(now = new Date()): Promise<WeekNumbers> {
  const from = new Date(now.getTime() - 7 * 86_400_000)
  const [row] = await prisma.$queryRaw<{ answered: number; middle: number | null }[]>`
    SELECT count(*)::int AS answered, percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (a.at - a.since)) / 60)::float8 AS middle
    FROM (
      SELECT m."sentAt" AS at, (
        SELECT min(COALESCE(i."channelAt", i."createdAt")) FROM "BuyerMessage" i
        WHERE i."threadId" = m."threadId" AND i.direction = 'IN' AND i.via <> ${NOTICE} AND COALESCE(i."channelAt", i."createdAt") <= m."sentAt"
          AND COALESCE(i."channelAt", i."createdAt") > COALESCE((SELECT max(p."sentAt") FROM "BuyerMessage" p WHERE p."threadId" = m."threadId" AND p.direction = 'OUT' AND p.status = 'SENT' AND p.via <> 'rule' AND p."sentAt" < m."sentAt"), '-infinity'::timestamp)
      ) AS since
      FROM "BuyerMessage" m WHERE m.direction = 'OUT' AND m.status = 'SENT' AND m.via <> 'rule' AND m."sentAt" >= ${from}::timestamp AND m."threadId" IS NOT NULL
    ) a WHERE a.since IS NOT NULL`
  return { answered: row?.answered ?? 0, middleMinutes: row?.middle == null ? null : Math.round(row.middle) }
}

const ROW_SELECT = {
  id: true, channel: true, marketplace: true, kind: true, state: true, buyerName: true, purgedAt: true, subject: true, lastWords: true, lastWordsEn: true, language: true, lastAt: true, lastInAt: true, lastOutAt: true, unread: true, hasFailed: true,
  snoozedUntil: true, assignedToUserId: true, topic: true, answerBy: true, clockKind: true, doneAs: true, deletedAt: true, version: true, sizeAnswer: true, orderBasis: true, productId: true,
  replyTo: true, externalThreadId: true, externalListingId: true, buyerKey: true, customerId: true, orderId: true, connectionId: true, sourceId: true,
  product: { select: { name: true } },
  order: { select: { id: true, channelOrderId: true, marketplace: true, customerName: true, shippingAddress: true, shippingAddressOverride: true, items: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }], take: 1, select: { productId: true, sku: true, product: { select: { name: true, parent: { select: { name: true } } } } } } } },
  messages: { where: { status: 'DRAFT', deletedAt: null }, take: 1, select: { id: true } },
} satisfies Prisma.BuyerThreadSelect
type RowSource = Prisma.BuyerThreadGetPayload<{ select: typeof ROW_SELECT }>

const iso = (at: Date | null | undefined): string | null => at?.toISOString() ?? null
const topicView = (topic: string | null): MessageTopic | null => MESSAGE_TOPICS.find((t) => t === topic) ?? null

/** The other size a buyer asks for, while nobody answered: "Wants size L". */
function wantsOf(row: RowSource): string | null {
  const wants = row.state === 'TO_ANSWER' ? storedSize(row.sizeAnswer) : null
  return wants?.kind === 'OTHER' && !wants.gone ? (wants.size ? `Wants size ${wants.size}` : 'Wants another size') : null
}
/** What a person must not close by accident: our message that did not go out, another size, a cancel. null = nothing of it. */
function waitsOf(row: RowSource): string | null {
  if (row.state === 'DONE') return null
  const open = [row.hasFailed && 'Your message did not go out', wantsOf(row), row.state === 'TO_ANSWER' && row.topic === 'CANCEL' && TOPIC_WORDS.CANCEL.words].filter(Boolean)
  return open.length ? open.join('. ') : null
}
function tagOf(row: RowSource): ThreadRow['tag'] {
  if (row.hasFailed) return { words: 'Not sent', tone: 'danger' }
  const wants = wantsOf(row)
  if (wants) return { words: wants, tone: 'info' }
  const topic = topicView(row.topic)
  return topic ? TOPIC_WORDS[topic] : null
}

function rowView(row: RowSource, ctx: { names: Map<string, string | null>; products: Awaited<ReturnType<typeof lineProducts>>; now: Date; redBeforeHours: number }): ThreadRow {
  const item = row.order?.items[0]
  const country = row.order ? shipToCountryOf(row.order) : null
  const market = marketOf(row.marketplace) ?? marketOf(row.order?.marketplace) ?? (row.channel === 'EBAY' ? marketOf(country) : null)
  const open = row.state === 'TO_ANSWER' && !row.deletedAt
  const clock = open && row.answerBy && row.clockKind ? clockWords({ answerBy: row.answerBy, kind: row.clockKind as 'SCORE' }, ctx.now, ctx.redBeforeHours) : null
  return {
    id: row.id, channel: row.channel, marketplace: row.marketplace, market, kind: row.kind as ThreadRow['kind'], state: row.state as ThreadRow['state'],
    buyer: row.purgedAt ? NAME_DELETED : row.buyerName ?? shownName(row.order?.customerName) ?? 'Buyer', words: row.lastWords ?? row.subject ?? '', wordsEn: row.lastWordsEn,
    lastFrom: row.lastInAt && (!row.lastOutAt || row.lastInAt > row.lastOutAt) && !row.hasFailed ? 'BUYER' : 'US', language: row.language, lastAt: row.lastAt.toISOString(), unread: row.unread, hasFailed: row.hasFailed, hasDraft: row.messages.length > 0,
    snoozedUntil: row.snoozedUntil && row.snoozedUntil > ctx.now ? row.snoozedUntil.toISOString() : null,
    assignedTo: row.assignedToUserId ? { id: row.assignedToUserId, name: ctx.names.get(row.assignedToUserId) ?? 'Somebody' } : null, topic: topicView(row.topic), tag: tagOf(row), waits: waitsOf(row),
    clock: clock ? { answerBy: clock.answerBy.toISOString(), kind: clock.kind, tone: clock.tone, words: clock.words } : null, order: row.order ? { id: row.order.id, number: row.order.channelOrderId } : null,
    image: productOf(ctx.products, item?.productId ?? row.productId).thumbnailUrl, productName: item?.product?.parent?.name ?? item?.product?.name ?? row.product?.name ?? null,
    doneAs: row.doneAs as ThreadRow['doneAs'], deleted: !!row.deletedAt, version: row.version,
  }
}

async function rowContext(rows: RowSource[], now: Date) {
  const [names, products, settings] = await Promise.all([userNames(rows.map((r) => r.assignedToUserId)), lineProducts(rows.map((r) => r.order?.items[0]?.productId ?? r.productId)), readSettings()])
  return { names, products, now, redBeforeHours: settings.redBeforeHours }
}

/** These chats as rows of the list (a chat of another business is not among them). */
export async function threadRows(ids: readonly string[], now = new Date()): Promise<ThreadRow[]> {
  const found = await prisma.buyerThread.findMany({ where: { id: { in: [...ids] } }, select: ROW_SELECT })
  const ctx = await rowContext(found, now)
  const byId = new Map(found.map((row) => [row.id, rowView(row, ctx)]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

export async function listThreads(query: ThreadQuery, now = new Date()): Promise<ThreadList> {
  // Messages written before this area (drafts of "Contact buyer" nobody could see) get their chat on the first look.
  if (await prisma.buyerMessage.findFirst({ where: { threadId: null, orderId: { not: null } }, select: { id: true } })) await adoptOldMessages()
  const cursor = readCursor(query.cursor, query.sort)
  const at = cursor ? new Date(cursor.at) : now
  const { redBeforeHours } = await readSettings()
  const keys = sortSql(query.sort, at, redBeforeHours)
  const tuple = Prisma.sql`(${Prisma.join(keys, ', ')}, t.id)`
  const size = Math.min(LIST_LIMIT, Math.max(1, query.limit ?? LIST_LIMIT))
  const after = cursor ? Prisma.sql`${tuple} > (${Prisma.join(cursor.keys.map((k) => Prisma.sql`${k}::float8`), ', ')}, ${cursor.id})` : Prisma.sql`TRUE`
  const [page, counts, week] = await Promise.all([
    prisma.$queryRaw<{ id: string; keys: number[] }[]>`
      SELECT t.id, ARRAY[${Prisma.join(keys, ', ')}]::float8[] AS keys FROM ${SOURCE}
      WHERE ${viewSql(query.view, now)} AND ${query.later ? laterSql(now) : Prisma.sql`TRUE`} AND ${filterSql(query)} AND ${searchSql(query.q)} AND ${after}
      ORDER BY ${Prisma.join([...keys, Prisma.sql`t.id`], ', ')} LIMIT ${size + 1}`,
    threadCounts(query, now), weekNumbers(now),
  ])
  const shown = page.slice(0, size)
  const found = await prisma.buyerThread.findMany({ where: { id: { in: shown.map((r) => r.id) } }, select: ROW_SELECT })
  const byId = new Map(found.map((row) => [row.id, row]))
  const rows = shown.flatMap((r) => byId.get(r.id) ?? [])
  const ctx = await rowContext(rows, now)
  const last = shown.at(-1)
  return { rows: rows.map((row) => rowView(row, ctx)), next: page.length > size && last ? writeCursor({ at: at.getTime(), sort: query.sort, keys: last.keys.map(Number), id: last.id }) : null, counts, week, readAt: now.toISOString() }
}

// ── One chat ────────────────────────────────────────────────────────

const MESSAGE_SELECT = {
  id: true, direction: true, channel: true, route: true, authorName: true, language: true, body: true, bodyEn: true, bodyEnBy: true, status: true, channelAt: true, sendAfter: true, sendingAt: true, sentAt: true, createdAt: true, updatedAt: true,
  error: true, errorCode: true, readByBuyerAt: true, sentByUserId: true, savedByUserId: true, via: true, action: true, actionState: true,
  run: { select: { kind: true, rule: { select: { name: true } } } }, files: { select: { id: true, name: true, mime: true, bytes: true, origin: true, deletedAt: true, sourceRef: true, storageKey: true } },
} satisfies Prisma.BuyerMessageSelect
export type MessageSource = Prisma.BuyerMessageGetPayload<{ select: typeof MESSAGE_SELECT }>
export { COPIED }

const byOf = (m: MessageSource): MessageView['by'] => m.via === 'rule' || m.run ? { kind: 'RULE', name: m.run?.rule?.name ?? RULE_KIND_WORDS[m.run?.kind as RuleKind] ?? 'Automatic' } : ['claude', 'fleet'].includes(m.via) ? { kind: 'CLAUDE', name: 'Claude' } : { kind: 'PERSON', name: null }

const fileView = (f: MessageSource['files'][number]): MessageView['files'][number] => ({ id: f.id, name: f.name, mime: f.mime, bytes: f.bytes, from: f.origin === 'US' ? 'US' : 'BUYER', href: f.deletedAt || !(f.sourceRef || f.storageKey) ? null : `/api/messages/files/${f.id}` })

export function messageView(m: MessageSource, ctx: { buyer: string; names: Map<string, string | null>; viewer: string | null; now: Date }): MessageView {
  const status = m.status as MessageStatus
  const by = byOf(m)
  const incoming = m.direction === 'IN'
  const person = m.sentByUserId ?? m.savedByUserId
  const undo = status === 'QUEUED' && m.sendAfter && m.sendAfter > ctx.now
  const unsure = status === 'UNKNOWN' || status === 'PENDING' || (status === 'DRAFT' && m.errorCode === COPIED)
  const failed = ['FAILED', 'DRY_RUN', 'SUPPRESSED'].includes(status) || unsure
  return {
    id: m.id, side: incoming ? (m.via === NOTICE ? 'channel' : 'buyer') : 'us',
    author: incoming ? (m.via === NOTICE ? 'Channel' : m.authorName ?? ctx.buyer) : by.kind === 'RULE' ? `Automatic: ${by.name}` : by.kind === 'CLAUDE' ? 'Claude' : person && person === ctx.viewer ? 'You' : ctx.names.get(person ?? '') ?? 'The shop',
    at: messageTime(m).toISOString(), status, state: incoming ? null : m.readByBuyerAt && status === 'SENT' ? { words: READ_BY_BUYER, tone: 'success' } : status === 'DRAFT' && m.errorCode === COPIED ? { words: 'Copied. Did you send it?', tone: 'warning' } : STATUS_WORDS[status] ?? { words: status, tone: 'neutral' },
    body: m.body, bodyEn: m.bodyEn, bodyEnBy: m.bodyEnBy as MessageView['bodyEnBy'], language: m.language === 'und' ? null : m.language, route: m.route as MessageRoute, by,
    files: m.files.map(fileView),
    undoUntil: undo ? m.sendAfter!.toISOString() : null,
    failed: failed ? { code: m.errorCode, channelWords: m.error, canSendAgain: status === 'FAILED' || status === 'DRY_RUN', needsYesOrNo: unsure } : null,
    action: m.action ? { kind: m.action, words: ACTION_WORDS[m.action as MessageAction] ?? m.action, done: (m.actionState as { done?: boolean } | null)?.done === true } : null,
    isDraft: status === 'DRAFT',
  }
}

/** One message as the page shows it (the answer of a send, an undo, a draft). */
export async function readMessage(id: string, viewer: string | null, now = new Date()): Promise<MessageView | null> {
  const row = await prisma.buyerMessage.findUnique({ where: { id }, select: { ...MESSAGE_SELECT, thread: { select: { buyerName: true } } } })
  return row && messageView(row, { buyer: row.thread?.buyerName ?? 'Buyer', names: await userNames([row.sentByUserId, row.savedByUserId]), viewer, now })
}

type DraftSource = Pick<MessageSource, 'id' | 'body' | 'bodyEn' | 'language' | 'via' | 'run' | 'updatedAt' | 'errorCode' | 'status' | 'files' | 'action' | 'actionState'>
/** The draft that stands in the write box: the newest one that nobody copied away. */
function draftOf(messages: readonly DraftSource[]): ComposerDraft | null {
  const draft = messages.filter((m) => m.status === 'DRAFT' && m.errorCode !== COPIED).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0]
  return draft ? { messageId: draft.id, text: draft.body, textEn: draft.bodyEn, language: draft.language, by: byOf(draft as MessageSource).kind, updatedAt: draft.updatedAt.toISOString(), files: draft.files.map(fileView), step: SIZE_STEP_IDS.find((id) => id === (draft.actionState as { step?: unknown } | null)?.step) ?? null, action: draft.action as MessageAction | null } : null
}

/** Whether, how and in which language an answer can go out of this chat now. */
export async function composerFor(row: RowSource, order: PanelOrder | null, now: Date): Promise<Omit<ComposerState, 'draft' | 'seenMessageId'>> {
  const connectionId = row.connectionId
  const [source, connection, switches] = await Promise.all([
    row.sourceId ? prisma.messageSource.findUnique({ where: { id: row.sourceId }, select: { sendingAddress: true, address: true, kind: true } }) : null,
    connectionId ? prisma.channelConnection.findUnique({ where: { id: connectionId }, select: { grantedScopes: true, authStatus: true } }) : null,
    readSwitches(),
  ])
  const email = usableEmail(row.replyTo) ?? usableEmail(order?.customerEmail)
  const mail = !['AMAZON', 'EBAY', 'ETSY', 'INSTAGRAM', 'MESSENGER', 'WHATSAPP'].includes(row.channel)
  const optedOut = mail && email ? (await isEmailSuppressed(email, SUPPRESSION_CHANNEL)).suppressed : false
  const composer = composerOf({ thread: row, order: order ? { ...order, activeMcf: order.mcfShipments.length } : null, source, connection, optedOut, now, switches, market: marketOf(row.marketplace) ?? marketOf(order?.marketplace) })
  return { ...composer, keep: [order?.channelOrderId, row.externalListingId, ...(order?.shipments ?? []).map((s) => s.trackingNumber)].filter((number): number is string => !!number) }
}

/** The messages of a chat that were said, in the order of their time: all of them, at most the `max` newest. For a reader that turns no pages. */
export async function everyMessage(threadId: string, max = 1000): Promise<MessageSource[]> {
  const rows = await prisma.buyerMessage.findMany({ where: { threadId, deletedAt: null, OR: [{ status: { not: 'DRAFT' } }, { errorCode: COPIED }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: max, select: MESSAGE_SELECT })
  return rows.sort((a, b) => messageTime(a).getTime() - messageTime(b).getTime() || a.id.localeCompare(b.id))
}

export async function readThreadRow(id: string): Promise<RowSource | null> {
  return prisma.buyerThread.findUnique({ where: { id }, select: ROW_SELECT })
}

export async function threadDetail(id: string, options: { viewer: string | null; before?: string | null; canSend?: boolean; now?: Date }): Promise<ThreadDetail | null> {
  const now = options.now ?? new Date()
  const row = await readThreadRow(id)
  if (!row) return null
  const before = options.before ? await prisma.buyerMessage.findFirst({ where: { id: options.before, threadId: id }, select: { createdAt: true } }) : null
  const [messages, order, { timeZone }] = await Promise.all([
    prisma.buyerMessage.findMany({ where: { threadId: id, deletedAt: null, ...(before ? { createdAt: { lt: before.createdAt } } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: DETAIL_LIMIT + 1, select: MESSAGE_SELECT }),
    loadPanelOrder(row.orderId),
    // The clock of the business: a settings row nobody filled in still says New York (numbers/period.ts).
    businessPlace(),
  ])
  const shown = messages.slice(0, DETAIL_LIMIT).sort((a, b) => messageTime(a).getTime() - messageTime(b).getTime() || a.id.localeCompare(b.id))
  const [ctx, names, panel, composer, draftHeld, translateHeld] = await Promise.all([rowContext([row], now), userNames(shown.flatMap((m) => [m.sentByUserId, m.savedByUserId])), orderPanel(row, order, now), composerFor(row, order, now), aiProblem('message-draft'), aiProblem('message-translate')])
  const head = rowView(row, ctx)
  const place = placeOf(head.market, order ? shipToCountryOf(order) : null)
  const spoken = shown.filter((m) => m.status !== 'DRAFT')
  // By arrival, as the send service asks (send.service.ts, `newestIncoming`), whatever page of the chat this is.
  const newestIn = await prisma.buyerMessage.findFirst({ where: { threadId: id, direction: 'IN', via: { not: NOTICE }, deletedAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } })
  const thread: ThreadHead = {
    ...head, subject: row.subject, languageName: languageName(row.language), place, orderBasis: row.orderBasis as ThreadHead['orderBasis'], purgedAt: iso(row.purgedAt), hasEarlier: messages.length > DETAIL_LIMIT,
  }
  const noRight = options.canSend === false
  const card = await sizeCard({ thread: row, order, sizes: panel.sizes, image: head.image, buyer: head.buyer, language: composer.language, timeZone, now })
  return {
    thread,
    messages: spoken.concat(shown.filter((m) => m.status === 'DRAFT' && m.errorCode === COPIED)).map((m) => messageView(m, { buyer: head.buyer, names, viewer: options.viewer, now })),
    composer: { ...composer, ...(noRight ? { live: false, held: 'You can read. Ask an owner for the right to send.', heldCode: 'NO_RIGHT' as const } : {}), draft: draftOf(messages), seenMessageId: newestIn?.id ?? null, ai: { draft: draftHeld, translate: translateHeld } },
    card,
    panel,
    copy: copyContext({
      channel: row.channel, place: place?.words ?? null, route: composer.route, language: composer.language, timeZone, now, person: personOf(row, order),
      messages: spoken.filter((m) => m.via !== NOTICE && (m.direction === 'IN' || m.status === 'SENT')).map((m) => ({ id: m.id, from: m.direction === 'IN' ? 'BUYER' as const : 'US' as const, at: messageTime(m), text: m.body })),
      order: order ? { number: panel.order?.buyerNumber ?? order.channelOrderId, ships: amazonShips(order) ? 'AMAZON' as const : 'US' as const, shipBy: panel.order?.shipBy ? order.shipByDate : null, state: orderStatusWords(order.status).words.toLowerCase(), lines: order.items.map((item) => ({ name: item.product?.parent?.name ?? item.product?.name ?? item.sku, colour: item.product ? colourOfVariant(item.product) : null, size: item.product ? sizeOfVariant(item.product) : null, quantity: item.quantity })) } : null,
      sizes: panel.sizes,
    }),
  }
}

/** Everything of the person that must not leave with a text (copy-for-ai.ts, the prompts, the 30-day rule). */
export function personOf(thread: { buyerName: string | null; replyTo: string | null }, order: Pick<PanelOrder, 'customerName' | 'shippingAddress' | 'shippingAddressOverride' | 'channelOrderId'> | null) {
  const places = [personOfAddress(order?.shippingAddress), personOfAddress(order?.shippingAddressOverride)]
  return { names: [...namesOf(thread.buyerName), ...namesOf(order?.customerName), ...(thread.replyTo && !thread.replyTo.includes('@') ? namesOf(thread.replyTo) : []), ...places.flatMap((p) => p.names)], address: places.flatMap((p) => p.address), keep: [order?.channelOrderId] }
}
