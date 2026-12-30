import { waitingRowsOf } from '../waiting-list'
import { listedRequests, listedRequestWhere, offeredRequestIds } from './listed-requests'
import { firstDayOf, NOTHING_READ, placesOf, waitingFrom } from '../first-day'
import { ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/permissions'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { ACCOUNT_RIGHTS, accountKindOf } from '@nexus/factory-domain/threads/chat/account'
import type { FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { FILES_READ, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { anyOf, can, grantsFor, holds, scopeWhere, type Actor, type Permission, type ScopeColumns, type WhereClause } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { mayOpenPriced, opensMoneyPaper, seesPrices } from '@nexus/factory-domain/files/priced'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { orderLifeOf, type LifeNoteKind, type OrderLife } from '@nexus/factory-domain/sales/order-life'
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import type { RequestStatus } from '@nexus/factory-domain/sales/portal-ordering/rules'
import {
  CHAT_PAGE_MAX,
  CHAT_RECORD_TYPES,
  CHAT_SCAN_MAX,
  COUNT_DAYS,
  COUNT_THREAD_MAX,
  isChatRecordType,
  kindOfChat,
  lastLineKindOf,
  partyNameOf,
  tabShows,
  type ChatKind,
  type ChatRecordType,
  type ChatTab,
  type GroupIcon,
  type GroupTone,
  type LastLineKind,
} from '@nexus/factory-domain/threads/chat/conversations'
import { lettersOf } from '@nexus/factory-domain/threads/chat/faces'
import { THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN } from '@nexus/factory-domain/threads/chat/permissions'
import { excerptOf } from '@nexus/factory-domain/threads/rules'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext, type RequestContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { seenOrdersWhere, seenRequestsWhere } from '../../../modules/sales/orders/access'
import { ourEmptyDrafts } from '../../../modules/sales/portal-ordering/empty-drafts'
import { offersFor } from '../../../modules/sales/portal-ordering/offers'
import { DRAFT_REQUEST } from '../../../modules/sales/portal-orders/listed'
import { typedFor } from '../../../modules/brand-privacy/mask'
import { ownOrdersOf } from '../../../modules/sales/orders/on-the-order'
import { handStepOf, standingStepsOf } from '../../../modules/sales/orders/step-read' // N16: the step shown
import { orderWallFilter, orderWallOf } from '../order-wall' // owr-f1-cap: orderWallOf
import { groupFactsOf, mayOnThread, THREAD_GATES, wallScopesOf } from '../records' // owr-f1-cap: THREAD_GATES
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions' // owr-f1-cap
import { contextOf } from '../threads'
// ---- owr-s1-1 step 3: the portal's list — each record through its partner view, the person's tenant reads after the partner read.
import type { PartnerKind } from '@nexus/factory-domain/auth/partners/kinds'
import { PORTAL_ORDER_DRAFTS_EDIT } from '@nexus/factory-domain/sales/portal-ordering/permissions'
import { PORTAL_CHAT_GROUPS_MANAGE } from '@nexus/factory-domain/threads/chat/permissions'
import { plainFloorNames, walledForOutside } from '../../files/content-wall'
import { shownNamesFor } from '../../files/shown-names'
import { kindsOfSession, partnerCallerOf, partnerReaderOf, type PartnerCaller } from '../../search/partner/session'
import type { PartnerReader } from '../../search/partner/view'
import { partnerViewOf, viewFits } from '../../search/partner/views'
import { minePosts } from '../partner/service'
import { facesOf, shownFactoryAuthors, type FaceBook } from './faces'
import { feedEventOf, isQuietLineKey, portalQuietArgs, quietActorOf, quietWhomOf, type QuietLineKey } from '@nexus/factory-domain/threads/quiet-lines' // owr-s1-c4b
import { LINE_QUIET_KEYS, PERSON_QUIET_KEYS, quietLineIdOf, quietLineWordsOf, type QuietLineWords } from '../threads' // owr-s1-c4b
import { deletionsOf, notHiddenFor, noTakenOutMail } from './deleted' // owr-s1-2 (R18); session 6 (N22): notHiddenFor
import { quietFileOf } from '@nexus/factory-domain/threads/quiet-lines' // session 6 (N22)
import { quietLinesHeld, readableLinesOn } from '../file-sight' // session 6 (N22)
import { CUSTOMER_WORDS_LINES, designsSomewhere } from '@nexus/factory-domain/threads/designer/contact' // the designer's wall
import { heldThreadIds, isOfficeWords, officeWordsWhere, passedOnSql } from '../designer-wall'
import { inOwnLanguage, writtenFor } from '../reader-words'
// ---- end owr-s1-1 step 3

/**
 * The chat list (owr- S1 THE CHAT, owr-s1-1 steps 2–3; LF2 plan/S1-contract.md § 2; design chat.js:27-34 — "an exact replica"):
 * EVERY chat its reader may read, in one list, with the top-bar count.
 *
 *   GET /chat/conversations         office: every SalesOrder and every PortalOrderRequest that is SENT with no order yet, behind the
 *                                   order wall (#2209); the General (the customer's own Party thread) of every CUSTOMER/BRAND party
 *                                   it reaches (parties.view); every group of the group wall (D2 a), never a deleted one; never a
 *                                   draft (a draft has no office chat)
 *   GET /chat/count                 office: unread messages and unread mentions over the reader's chats with a message in the last
 *                                   COUNT_DAYS days, at most COUNT_THREAD_MAX threads (`capped`: the reader's OWN readable chats are
 *                                   more — owr-f1-cap, countableChatThreads: the walls before the cap)
 *
 * The order (one opaque cursor carries the part it is in): (1) chats WITH a message, newest last message first — ONE statement with
 * a lateral top-1 message per thread (never a quiet line, never a message hidden for the reader), the walls IN MEMORY before the
 * page is cut (mayOnThread with the group wall, the record type's gate, the order wall), at most CHAT_SCAN_MAX threads; (2) chats
 * with NO message — orders, sent requests and groups by their own creation, newest first, each source filtered IN SQL by its wall;
 * (3) General rows with no message, by the customer's name. The tabs: ALL · UNREAD (unread > 0: part one only) · ORDERS · GROUPS
 * · FLOOR (the office: the chats it opened with the floor)
 * (General + groups). A list read writes nothing (no read mark).
 *
 * Each row: the chat's key and thread, its kind, title FACTS (the web draws the words), picture, an order's life word, a group's
 * member count, its last line (who — the face rule —, what kind, the first words; a file by name only where the reader may open
 * it), the reader's unread count (never quiet lines, own messages, messages hidden for the reader) and whether an unread message
 * names the reader (the @ badge). An office row also names its company and customer; a portal row never does. No amount anywhere.
 * Server B's search, profiles and "chats with this person" import `readableChatThreads` and `conversationRowsOf`.
 * The designer's wall (../designer-wall): a factory designer's list holds no General (mayOnThread), and an order's or a group's place,
 * last line and unread count are read from the messages a designer reads (the office's words), never from the customer's.
 */

type Reader = FactoryClient | CommandTx

/** One chat thread the reader may read, with its newest message the reader sees. */
export interface ChatThread {
  readonly threadId: string
  readonly recordType: ChatRecordType
  readonly recordId: string
  readonly companyId: string | null
  readonly siteId: string | null
  readonly partyId: string | null
  readonly lastMessageId: string
  readonly lastAt: Date
}

/** A chat a row is made for: its record, and its thread and last message when it has them. */
export interface ChatRef {
  readonly recordType: ChatRecordType
  readonly recordId: string
  readonly threadId: string | null
  readonly lastMessageId: string | null
}

export interface ChatCounts {
  readonly newCount: number
  readonly mentions: number
}

/** Who reads the rows (the office person, or the portal person and their customer) and how the portal's tenant facts are read. */
export interface ChatRowReader {
  readonly door: 'OFFICE' | 'PORTAL'
  readonly userId: string
  /** The portal reader's own customer; null for the office. */
  readonly partyId: string | null
  readonly actor: Actor
  /** The portal: the factory's company name (General's title, its picture's letters). */
  readonly companyName: string | null
  /** The portal: which of these factory messages' writers it may read by name (the face rule); the office: unused. */
  shownFactory(messageIds: readonly string[]): Promise<ReadonlySet<string>>
  /** The portal: which of these messages the reader posted (their posts' audit rows); the office reads the author id. */
  mine(rows: readonly { readonly id: string; readonly authorKind: string; readonly channel: string }[]): Promise<ReadonlySet<string>>
  /** The portal: what our files among these are called outside (files/shown-names.ts); the office reads the uploaded names. */
  shownNames(fileIds: readonly string[]): Promise<ReadonlyMap<string, { readonly shown: string }>>
  /** The portal: the files of these ids whose content is another customer's (fix-wall-1): never named, never counted. */
  walled(fileIds: readonly string[]): Promise<ReadonlySet<string>>
  /** owr-s1-c4b, the portal: the people of the page's quiet lines by THE face rule (a hidden face: no name), read in the tenant's scope. */
  quietPeople(userIds: readonly string[]): Promise<ReadonlyMap<string, QuietPerson>>
  /** Session 6 (N22), the portal: which of these messages are a quiet line about a file this person may not open (../file-sight), read in the tenant's scope. */
  quietHeld(rows: readonly Pick<LastRow, 'id' | 'eventKey' | 'eventArgs'>[]): Promise<ReadonlySet<string>>
  /** Session 6 (N22), the portal: the messages of a conversation this person reads as far as those lines go (a part of a `where`). */
  readableLines(threadId: string): Promise<Prisma.MessageWhereInput>
  /** owr-s1-c4b, the portal: the words of the lines its quiet lines name, by order (the office's own reader, in the tenant's scope). */
  quietLines(orders: readonly QuietLineAsk[]): Promise<ReadonlyMap<string, QuietLineWords>>
}

/** owr-s1-c4b: an order's quiet lines whose line words the list asks for. */
export type QuietLineAsk = { readonly orderId: string; readonly rows: readonly Pick<LastRow, 'eventKey' | 'eventArgs'>[] }

/** owr-s1-c4b: the line words of these orders' quiet lines (one read per order; a line of another order or one gone: none). */
async function quietLinesOf(client: Reader, orders: readonly QuietLineAsk[]): Promise<Map<string, QuietLineWords>> {
  const out = new Map<string, QuietLineWords>()
  for (const ask of orders) for (const [lineId, words] of await quietLineWordsOf(client as FactoryClient, { recordType: 'SalesOrder', recordId: ask.orderId }, ask.rows)) out.set(lineId, words)
  return out
}

/** owr-s1-c4b: the office reads every name (its own scope); "you" is the reader. */
async function officeQuietPeople(client: Reader, userId: string, ids: readonly string[]): Promise<Map<string, QuietPerson>> {
  if (ids.length === 0) return new Map()
  const users = await client.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, displayName: true } })
  return new Map(users.map((user) => [user.id, { name: user.displayName, you: user.id === userId, hidden: false }] as const))
}

/** owr-s1-c4b: the portal's people by THE face rule (no face — a floor person, another customer's — is hidden: never named). */
function portalQuietPeople(book: FaceBook, ids: readonly string[]): Map<string, QuietPerson> {
  return new Map(ids.map((userId) => {
    const face = book.of(userId)
    return [userId, face && !face.hidden && face.name ? { name: face.name, you: face.you, hidden: false } : { name: null, you: false, hidden: true }] as const
  }))
}

export type ChatTitle = { ref: string | null; customerSeq: number | null; subject: string | null; groupName: string | null; customerName: string | null; companyName: string | null }
export type ChatPicture =
  | { kind: 'ORDER'; recordType: 'SalesOrder' | 'PortalOrderRequest'; recordId: string; fileId: string | null }
  | { kind: 'GROUP'; tone: GroupTone; icon: GroupIcon; photoFileId: string | null }
  | { kind: 'GENERAL'; letters: string }
/** owr-s1-c4b: a quiet line's person as the list may name them (the portal: THE face rule — `name` null when hidden; never an id). */
export type QuietPerson = { name: string | null; you: boolean; hidden: boolean }
/**
 * owr-s1-c4b (finish audit CHAT row 5; prototype chat.js:50 previewOf → sysLine): the last line when it is a quiet line — its key, its
 * args (never a person's id), who made it ({ name, you } only when the reader may name them: the office every name, the portal by THE
 * face rule; else null → the side), whom a person line names, the line a line's quiet line names (words + pieces, never a price).
 */
export type LastEvent = { key: QuietLineKey; args: Record<string, string | number>; count: 1; who: { name: string; you: boolean } | null; whom?: QuietPerson | null; line?: QuietLineWords | null }
export type LastLine = { messageId: string; at: string; author: { name: string | null; you: boolean; hidden: boolean }; kind: LastLineKind; excerpt: string | null; fileName: string | null; files?: number; seconds?: number; event?: LastEvent | null }
export type ConversationRow = {
  key: { recordType: ChatRecordType; recordId: string }
  threadId: string | null
  companyId?: string | null
  party?: { id: string; name: string } | null
  kind: ChatKind
  title: ChatTitle
  picture: ChatPicture
  life: { life: OrderLife; note: LifeNoteKind | null } | null
  memberCount: number | null
  last: LastLine | null
  unread: number
  mentioned: boolean
}

export interface ConversationQuery {
  readonly tab?: ChatTab | undefined
  readonly cursor?: string | undefined
  readonly limit?: number | undefined
}

export interface ConversationsAnswer {
  readonly rows: ConversationRow[]
  readonly nextCursor: string | null
  readonly unreadChats: number
}

export interface ChatCountAnswer {
  readonly unread: number
  readonly mentions: number
  readonly capped: boolean
}

const CHAT_TYPES: readonly string[] = CHAT_RECORD_TYPES
const NO_COUNTS: ChatCounts = Object.freeze({ newCount: 0, mentions: 0 })
const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => typeof value === 'string' && isUuid(value)))]
const ORDER_COLUMNS: ScopeColumns = { company: 'companyId', party: 'partyId' }
const GROUP_COLUMNS: ScopeColumns = { company: { field: 'companyId', nullable: true }, party: 'partyId' }
const PARTY_COLUMNS: ScopeColumns = { company: { field: 'companyId', nullable: true }, party: 'id' }

// ---- the cursor: the part it is in and the last row's place there --------------------------------------------------------------

/** Part 1: (last message at, thread id) newest first · part 2: (created at, record id) newest first · part 3: (name, party id). */
export type ChatCursor = { readonly part: 1 | 2; readonly at: Date; readonly id: string } | { readonly part: 3; readonly name: string; readonly id: string }

export const encodeChatCursor = (cursor: ChatCursor): string =>
  Buffer.from(JSON.stringify(cursor.part === 3 ? [3, cursor.name, cursor.id] : [cursor.part, cursor.at.toISOString(), cursor.id]), 'utf8').toString('base64url')

/** A cursor the screen sent back, or a 400 (null: the first page). */
export function decodeChatCursor(value: string | undefined): ChatCursor | null {
  if (value === undefined || value === '') return null
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown
    if (Array.isArray(parsed) && parsed.length === 3 && typeof parsed[1] === 'string' && typeof parsed[2] === 'string' && isUuid(parsed[2])) {
      if ((parsed[0] === 1 || parsed[0] === 2) && !Number.isNaN(Date.parse(parsed[1]))) return { part: parsed[0], at: new Date(parsed[1]), id: parsed[2] }
      if (parsed[0] === 3) return { part: 3, name: parsed[1], id: parsed[2] }
    }
  } catch {
    // falls through to the refusal
  }
  throw new ValidationError('The cursor is not valid.', [{ path: 'querystring/cursor', ...inWords('Send back nextCursor as it came.', 'Ricarica la pagina.') }], 'La lista è cambiata nel frattempo: ricarica la pagina.')
}

const afterByTime = (row: { readonly at: Date; readonly id: string }, cursor: { readonly at: Date; readonly id: string }): boolean => row.at < cursor.at || (row.at.getTime() === cursor.at.getTime() && row.id < cursor.id)
const byName = (a: { readonly name: string; readonly id: string }, b: { readonly name: string; readonly id: string }): number => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const createdAfter = (cursor: { readonly at: Date; readonly id: string } | null) => (cursor ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] } : {})

// ---- part 1: the chats with a message ------------------------------------------------------------------------------------------

type CandidateRow = { threadId: string; recordType: string; recordId: string; companyId: string | null; siteId: string | null; partyId: string | null; messageId: string; at: Date }

/** The office's chat threads with a message, newest first (ONE statement; at most `max` + 1 read, so the caller knows "more"). */
async function officeCandidates(client: Reader, userId: string, max: number, since: Date | null): Promise<CandidateRow[]> {
  return (client as Prisma.TransactionClient).$queryRaw<CandidateRow[]>`
    SELECT t."id"::text AS "threadId", t."recordType", t."recordId"::text AS "recordId", t."companyId"::text AS "companyId",
           t."siteId"::text AS "siteId", t."partyId"::text AS "partyId", last."id"::text AS "messageId", last."at"
      FROM "Thread" t
      CROSS JOIN LATERAL (
        SELECT m."id", m."at"
          FROM "Message" m
         WHERE m."tenantId" = t."tenantId" AND m."threadId" = t."id"
           -- owr-s1-c4b (finish audit CHAT row 5; prototype chat.js:50 previewOf): a quiet line may be a chat's last line (never unread)
           AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."tenantId" = m."tenantId" AND h."messageId" = m."id" AND h."userId" = ${userId}::uuid)
         ORDER BY m."at" DESC, m."id" DESC
         LIMIT 1
      ) last
     WHERE t."recordType" = ANY(${[...CHAT_TYPES]}::text[])
       AND t."lastMessageAt" IS NOT NULL
       AND (${since}::timestamptz IS NULL OR last."at" >= ${since}::timestamptz)
     ORDER BY last."at" DESC, t."id" DESC
     LIMIT ${max + 1}`
}

const toThread = (row: CandidateRow): ChatThread | null =>
  isChatRecordType(row.recordType) ? { threadId: row.threadId, recordType: row.recordType, recordId: row.recordId, companyId: row.companyId, siteId: row.siteId, partyId: row.partyId, lastMessageId: row.messageId, lastAt: row.at } : null

/** The right an organisation's own conversation is listed with (threads/chat/account), by its id; an organisation of no such kind has none. */
const accountRightOf = (roles: readonly string[], id: string): [string, Permission][] => {
  const kind = accountKindOf(roles)
  return kind ? [[id, ACCOUNT_RIGHTS[kind]]] : []
}

/**
 * The sent orders that ended (refused, taken back, made an order, their quote over) and on which the customer wrote last: their chat stays in OUR lists
 * until somebody answers or marks it done, exactly as in Sales › Customer replies (../waiting-list.ts, its walls too).
 */
const askedAfterwards = async (client: Reader, context: OfficeContext): Promise<string[]> =>
  (await waitingRowsOf(client, context, { side: 'CUSTOMER', recordType: 'PortalOrderRequest' })).rows.map((row) => row.recordId)
/** The same for one read of a list, asked once at the most. */
const askedOnce = (client: Reader, context: OfficeContext): (() => Promise<string[]>) => {
  let ids: Promise<string[]> | undefined
  return () => (ids ??= askedAfterwards(client, context))
}

/**
 * The office's walls over chat threads, IN MEMORY before any page is cut: threads.read and the record type's gate (mayOnThread, with
 * the group wall for a group), the order wall for an order and a request (orders.view, or orders.view.own on an order the reader is
 * on), a request only while it is SENT with no order yet, or answered with an offer that stands (./listed-requests), or while the customer waits for us on it (askedAfterwards); a draft has no office chat, a General of a CUSTOMER or BRAND party
 * the reader may view (parties.view), an adviser's of who sees the accounting, a supplier's or workshop's of who sees the purchases, a group never once deleted.
 */
async function officeWalled(client: Reader, context: OfficeContext, threads: readonly ChatThread[], /* owr-f1-cap */ ordersWall?: Awaited<ReturnType<typeof orderWallFilter>>, asked = askedOnce(client, context)): Promise<ChatThread[]> {
  if (threads.length === 0) return []
  const actor = actorOf(context)
  const scopeOf = await wallScopesOf(client, threads)
  const wall = ordersWall ?? (await orderWallFilter(client, context))
  const partyIds = unique(threads.filter((thread) => thread.recordType === 'Party').map((thread) => thread.recordId))
  const rightOf = new Map(partyIds.length === 0 ? [] : (await client.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, roles: true } })).flatMap((party) => accountRightOf(party.roles, party.id)))
  const requestIds = unique(threads.filter((thread) => thread.recordType === 'PortalOrderRequest').map((thread) => thread.recordId))
  const listed = await listedRequests(client, requestIds)
  if (requestIds.some((id) => !listed.has(id))) for (const id of await asked()) listed.add(id)
  return threads.filter((thread) => {
    const scope = scopeOf(thread)
    if (!mayOnThread(actor, THREADS_READ, thread.recordType, scope)) return false
    const record = { type: thread.recordType, id: thread.recordId }
    switch (thread.recordType) {
      case 'SalesOrder':
        return wall(record, scope)
      case 'PortalOrderRequest':
        return listed.has(thread.recordId) && wall(record, scope)
      case 'Party':
        return rightOf.has(thread.recordId) && can(actor, rightOf.get(thread.recordId)!, scope)
      case 'ChatGroup':
        return scope.group !== null && scope.group !== undefined && !scope.group.deleted
    }
  })
}

/**
 * The chat threads with a message the reader may read, newest first — the ONE scope of the chat list, the top-bar count and server
 * B's search, profiles and "chats with this person". `since`: only threads whose last message is that recent. `capped`: more threads
 * than `max` had a message (the oldest are left out, never a wrong "all"). The office here; the portal's: portalChatThreads.
 */
export async function readableChatThreads(client: Reader, context: RequestContext, options: { readonly max: number; readonly since?: Date | null }): Promise<{ threads: ChatThread[]; capped: boolean }> {
  if (context.audience !== 'office') return { threads: [], capped: false }
  const asked = askedOnce(client, context)
  // The designer's wall: a designer's newest message is the newest they READ — the walled statement says it (the plain one names the
  // newest of all). Everybody else: as before.
  const found = designsSomewhere(actorOf(context))
    ? await officeReadableCandidates(client, context, await ownOrdersOf(client, context), options.max, options.since ?? null, asked)
    : await officeCandidates(client, context.actorId, options.max, options.since ?? null)
  const capped = found.length > options.max
  const threads = found.slice(0, options.max).flatMap((row) => toThread(row) ?? [])
  return { threads: await officeWalled(client, context, threads, undefined, asked), capped }
}

// ---- owr-f1-cap (OWNER-YES.md, addendum 2026-12-01 16:21 "the chat count at the top": the Owner picked A) ------------------------
/**
 * The top-bar count's scope: the chat threads with a message THE READER MAY READ, newest first, walled BEFORE the cap — "500+"
 * (`capped`) only when the reader's OWN readable chats are more than `max`; a chat the reader may not read never says capped and never
 * pushes the reader's own older chats out. ONE statement: every wall of officeWalled is said in its WHERE (threads.read over the
 * thread's company, site and party; a record type's THREAD_GATES gate; the order wall — orders.view, or orders.view.own on an order or
 * request the reader is on; a request SENT with no order yet; a General of a CUSTOMER or BRAND party with parties.view; a group never
 * deleted, of its people or of sales and the owner), so the database walks only readable chats and stops at `max` + 1. officeWalled
 * then judges those rows once more IN MEMORY, the ONE authority: `capped` is read from what passes it, so nothing of a chat the reader
 * may not read — no row, no number, no flag — reaches the answer even if the two ever drift apart.
 */
export async function countableChatThreads(client: Reader, context: RequestContext, options: { readonly max: number; readonly since: Date | null }): Promise<{ threads: ChatThread[]; capped: boolean }> {
  if (context.audience !== 'office') return { threads: [], capped: false }
  const own = await ownOrdersOf(client, context)
  const asked = askedOnce(client, context)
  const found = await officeReadableCandidates(client, context, own, options.max, options.since, asked)
  const walled = await officeWalled(client, context, found.flatMap((row) => toThread(row) ?? []), orderWallOf(context, own), asked)
  return { threads: walled.slice(0, options.max), capped: walled.length > options.max }
}

/** Bound values as `$n` placeholders (platform/search's way); a list of ids as a text array. */
class SqlValues {
  readonly list: unknown[] = []
  add(value: unknown): string {
    this.list.push(value)
    return `$${this.list.length}`
  }
  ids(values: readonly string[]): string {
    return `string_to_array(${this.add(values.join(','))}::text, ',')`
  }
}

/**
 * can(actor, permission, a row's scope) in SQL over these columns (platform/search visibleSql's way): OR over the grants that hold
 * it of every scope they limit — a null column passes, as can() lets a record without it through. FALSE without such a grant.
 */
function canSql(actor: Actor, permission: Permission, columns: { readonly company?: string; readonly site?: string; readonly party?: string }, values: SqlValues): string {
  if (!holds(actor, permission)) return 'FALSE'
  const each = grantsFor(actor, permission).map((grant) => {
    const parts: string[] = []
    for (const [column, set] of [[columns.company, grant.companies], [columns.site, grant.sites], [columns.party, grant.parties]] as const) {
      if (column === undefined || set === 'all') continue
      parts.push(`(${column} IS NULL OR ${column}::text = ANY(${values.ids(set)}))`)
    }
    return parts.length === 0 ? 'TRUE' : `(${parts.join(' AND ')})`
  })
  return `(${each.join(' OR ')})`
}

/** officeCandidates with every office wall in its WHERE (countableChatThreads): at most `max` + 1 READABLE threads, newest first. */
async function officeReadableCandidates(client: Reader, context: OfficeContext, own: Awaited<ReturnType<typeof ownOrdersOf>>, max: number, since: Date | null, asked: () => Promise<string[]>): Promise<CandidateRow[]> {
  const actor = actorOf(context)
  const offered = [...(await offeredRequestIds(client)), ...(await asked())]
  const values = new SqlValues()
  const thread = { company: 't."companyId"', site: 't."siteId"', party: 't."partyId"' }
  const order = { company: 't."companyId"', party: 't."partyId"' }
  // The order wall (order-wall.ts): over the order's company and customer (both named), orders.view — or orders.view.own on its own.
  const mine = [...(own?.salesOrderIds ?? []), ...(own?.followedRequestIds ?? [])]
  const ownSql = own === null ? 'FALSE' : `(${canSql(actor, ORDERS_VIEW_OWN, order, values)} AND t."recordId"::text = ANY(${values.ids(mine)}))`
  const orderWall = `(t."companyId" IS NOT NULL AND t."partyId" IS NOT NULL AND (${canSql(actor, ORDERS_VIEW, order, values)} OR ${ownSql}))`
  const gate = (type: string) => (Object.hasOwn(THREAD_GATES, type) ? ` AND ${canSql(actor, THREAD_GATES[type]!, thread, values)}` : '')
  // The designer's wall in SQL (factory-domain threads/designer/contact): a designer here holds orders.view.own and not orders.view over
  // the conversation; then the General is closed, and of an order's or a group's the messages are the office's, the quiet lines and their own.
  const noDesigner = designsSomewhere(actor) ? `(${canSql(actor, ORDERS_VIEW, order, values)} OR NOT ${canSql(actor, ORDERS_VIEW_OWN, order, values)})` : 'TRUE'
  // … unless the office lets them write there: that order, or every order of that customer but one that has a step of its own.
  const contacts = actor.contacts ?? []
  const writes = contacts.filter((contact) => contact.step === 'WRITE')
  const recordsOf = (list: typeof contacts): string[] => list.flatMap((contact) => contact.records ?? [])
  const mayWrite = writes.length === 0
    ? 'FALSE'
    : `(t."recordId"::text = ANY(${values.ids(recordsOf(writes))}) OR (t."recordType" IN ('SalesOrder', 'PortalOrderRequest') AND t."partyId"::text = ANY(${values.ids(writes.filter((contact) => contact.records === null).map((contact) => contact.partyId))}) AND NOT (t."recordId"::text = ANY(${values.ids(recordsOf(contacts))}))))`
  const member = `EXISTS (SELECT 1 FROM "ChatGroupMember" gm WHERE gm."groupId" = t."recordId" AND gm."userId" = ${values.add(context.actorId)}::uuid AND gm."endedAt" IS NULL)`
  const walls = `${canSql(actor, THREADS_READ, thread, values)} AND CASE t."recordType"
      WHEN 'SalesOrder' THEN ${orderWall}${gate('SalesOrder')}
      WHEN 'PortalOrderRequest' THEN EXISTS (SELECT 1 FROM "PortalOrderRequest" r WHERE r."id" = t."recordId" AND (r."status"::text = 'SENT' AND r."salesOrderId" IS NULL OR r."id"::text = ANY(${values.ids(offered)}))) AND ${orderWall}${gate('PortalOrderRequest')}
      WHEN 'Party' THEN (SELECT CASE WHEN 'CONSULTANT' = ANY (p."roles"::text[]) THEN ${canSql(actor, ACCOUNTING_VIEW, thread, values)} AND ${noDesigner}
          WHEN p."roles"::text[] && ARRAY['CUSTOMER', 'BRAND'] THEN ${canSql(actor, PARTIES_VIEW, thread, values)} AND ${noDesigner}
          WHEN p."roles"::text[] && ARRAY['SUPPLIER', 'SUBCONTRACTOR'] THEN ${canSql(actor, PURCHASING_VIEW, thread, values)} AND ${noDesigner}
          ELSE FALSE END FROM "Party" p WHERE p."id" = t."recordId")${gate('Party')}
      WHEN 'ChatGroup' THEN EXISTS (SELECT 1 FROM "ChatGroup" g WHERE g."id" = t."recordId" AND g."deletedAt" IS NULL)
        AND (${canSql(actor, THREADS_GROUPS_MANAGE_OWN, thread, values)} OR ${canSql(actor, THREADS_GROUPS_MANAGE, thread, values)} OR ${member})${gate('ChatGroup')}
      ELSE FALSE END`
  const userId = values.add(context.actorId)
  const sinceAt = values.add(since)
  const types = values.ids([...CHAT_TYPES])
  const limit = values.add(max + 1)
  return (client as Prisma.TransactionClient).$queryRawUnsafe<CandidateRow[]>(
    `SELECT t."id"::text AS "threadId", t."recordType", t."recordId"::text AS "recordId", t."companyId"::text AS "companyId",
            t."siteId"::text AS "siteId", t."partyId"::text AS "partyId", last."id"::text AS "messageId", last."at"
       FROM "Thread" t
       CROSS JOIN LATERAL (
         SELECT m."id", m."at"
           FROM "Message" m
          WHERE m."tenantId" = t."tenantId" AND m."threadId" = t."id"
            -- owr-s1-c4b: a quiet line may be a chat's last line (never unread)
            AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."tenantId" = m."tenantId" AND h."messageId" = m."id" AND h."userId" = ${userId}::uuid)
            AND (${noDesigner} OR ${mayWrite} OR ${passedOnSql('m', `${userId}::uuid`)} OR m."audience" = 'OFFICE' OR (m."eventKey" IS NOT NULL AND m."eventKey" NOT IN (${CUSTOMER_WORDS_LINES.map((line) => `'${line}'`).join(', ')})) OR m."authorId" = ${userId}::uuid)
          ORDER BY m."at" DESC, m."id" DESC
          LIMIT 1
       ) last
      WHERE t."recordType" = ANY(${types})
        AND t."lastMessageAt" IS NOT NULL
        AND (${walls})
        AND (${sinceAt}::timestamptz IS NULL OR last."at" >= ${sinceAt}::timestamptz)
      ORDER BY last."at" DESC, t."id" DESC
      LIMIT ${limit}::int`,
    ...values.list,
  )
}
// ---- end owr-f1-cap

// ---- unread: the reader's own marks ---------------------------------------------------------------------------------------------

/**
 * Each thread's messages new to the reader and how many of them name the reader, in ONE grouped read (as reads.ts unreadCounts; plus
 * the messages the reader hid). New = after the reader's own mark (the office without one: since their first day, ../first-day.ts), never a quiet line; the office leaves out its own (author id); a
 * portal person counts only messages shared with its party (row-level security and `audience`), its own posts moved its mark. Names
 * the reader: an office note's mention (MessageMention, the office only) or a chat mention (ChatMention). Two statements, never one
 * with both: the partner role holds no grant on a message's author or on MessageMention.
 */
export async function unreadOf(client: Reader, who: { readonly userId: string; readonly office: false } | { readonly userId: string; readonly office: true; /* the designer's wall: whose rights */ readonly actor: Actor }, threadIds: readonly string[]): Promise<Map<string, ChatCounts>> {
  const ids = unique(threadIds)
  if (ids.length === 0) return new Map()
  const me = who.userId
  const held = who.office ? await heldThreadIds(client, who.actor, ids) : [] // the threads whose shared words this designer does not read
  const since = who.office ? await firstDayOf(client, me) : NOTHING_READ
  const waits = placesOf(who.office ? await waitingFrom(client, me, since, ids) : new Map())
  const rows = who.office
    ? await (client as Prisma.TransactionClient).$queryRaw<{ threadId: string; newCount: number; mentions: number }[]>`
        SELECT m."threadId"::text AS "threadId", count(*)::int AS "newCount",
               (count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "MessageMention" mm WHERE mm."messageId" = m."id" AND mm."userId" = ${me}::uuid)
                                    OR EXISTS (SELECT 1 FROM "ChatMention" cm WHERE cm."messageId" = m."id" AND cm."userId" = ${me}::uuid)))::int AS "mentions"
          FROM "Message" m
          LEFT JOIN "ThreadRead" r ON r."threadId" = m."threadId" AND r."userId" = ${me}::uuid
          LEFT JOIN "Message" seen ON seen."id" = r."lastReadMessageId"
          LEFT JOIN unnest(${waits.threads}::uuid[], ${waits.ids}::uuid[], ${waits.times}::timestamptz[]) AS waits("threadId", "id", "at") ON waits."threadId" = m."threadId"
         WHERE m."threadId" = ANY(${ids}::uuid[])
           AND CASE WHEN seen."id" IS NULL THEN m."at" >= ${since}
                   OR (m."direction" = 'INBOUND' AND (m."at", m."id") > (waits."at", waits."id")) -- somebody outside waits for us
                 WHEN r."readAt" = 'epoch'::timestamptz THEN TRUE ELSE (m."at", m."id") > (seen."at", seen."id") END -- ../first-day.ts
           AND m."authorId" IS DISTINCT FROM ${me}::uuid
           AND m."eventKey" IS NULL -- owb- po2.3: a quiet line is never unread
           AND (m."audience" = 'OFFICE' OR NOT (m."threadId" = ANY(${held}::uuid[]))) -- the designer's wall
           AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."messageId" = m."id" AND h."userId" = ${me}::uuid)
             AND NOT EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."tenantId" = m."tenantId" AND e."messageId" = m."id") -- deleted for everyone: nothing new to read
         GROUP BY m."threadId"`
    : await (client as Prisma.TransactionClient).$queryRaw<{ threadId: string; newCount: number; mentions: number }[]>`
        SELECT m."threadId"::text AS "threadId", count(*)::int AS "newCount",
               (count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "ChatMention" cm WHERE cm."messageId" = m."id" AND cm."userId" = ${me}::uuid)))::int AS "mentions"
          FROM "Message" m
          LEFT JOIN "ThreadRead" r ON r."threadId" = m."threadId" AND r."userId" = ${me}::uuid
          LEFT JOIN "Message" seen ON seen."id" = r."lastReadMessageId"
         WHERE m."threadId" = ANY(${ids}::uuid[])
           AND (seen."id" IS NULL OR (m."at", m."id") > (seen."at", seen."id"))
           AND m."audience" = 'PARTNER'
           AND m."eventKey" IS NULL -- owb- po2.3: a quiet line is never unread
           AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."messageId" = m."id" AND h."userId" = ${me}::uuid)
             AND NOT EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."tenantId" = m."tenantId" AND e."messageId" = m."id") -- deleted for everyone: nothing new to read
         GROUP BY m."threadId"`
  return new Map(rows.map((row) => [row.threadId, { newCount: row.newCount, mentions: row.mentions }] as const))
}

// ---- parts 2 and 3 (office): the chats with no message ------------------------------------------------------------------------

type QuietChat = { readonly recordType: ChatRecordType; readonly id: string; readonly at: Date }

/** The office's chat records whose thread has a message (they belong to part one, or to nobody: the walls). */
async function officeRecordsWithMessage(client: Reader): Promise<Map<string, Set<string>>> {
  const rows = await client.thread.findMany({ where: { recordType: { in: [...CHAT_TYPES] }, lastMessageAt: { not: null } }, select: { recordType: true, recordId: true } })
  const out = new Map<string, Set<string>>(CHAT_TYPES.map((type) => [type, new Set<string>()] as const))
  for (const row of rows) out.get(row.recordType)?.add(row.recordId)
  return out
}

/**
 * The chats part 2 leaves out. The designer's wall: for a designer, the ones part 1 brought — a chat that holds only the customer's words
 * is, to them, a chat with no message yet (never missing: they work on the order).
 */
async function recordsWithMessage(client: Reader, actor: Actor, threads: readonly ChatThread[]): Promise<Map<string, Set<string>>> {
  if (!designsSomewhere(actor)) return officeRecordsWithMessage(client)
  const out = new Map<string, Set<string>>(CHAT_TYPES.map((type) => [type, new Set<string>()] as const))
  for (const thread of threads) out.get(thread.recordType)?.add(thread.recordId)
  return out
}

/**
 * Part 2 for the office: orders (orders.view, or the orders.view.own reader's own), sent requests with no order yet and the groups of
 * the group wall, none with a message, by creation newest first — each filtered IN SQL by its wall, then merged; a group's wall is
 * asked once more in memory (mayOnThread over its facts).
 */
async function officeQuietChats(client: Reader, context: OfficeContext, tab: ChatTab, after: { at: Date; id: string } | null, take: number, withMessage: Map<string, Set<string>>, /* the filter "Floor" */ only: ReadonlySet<string> | null = null): Promise<QuietChat[]> {
  if (tab === 'UNREAD' || take <= 0) return []
  const actor = actorOf(context)
  const threadsRead = scopeWhere(actor, THREADS_READ, ORDER_COLUMNS)
  const out: QuietChat[] = []
  if (tab === 'ALL' || tab === 'ORDERS') {
    const own = await ownOrdersOf(client, context)
    const orders = await client.salesOrder.findMany({
      where: { AND: [seenOrdersWhere(context, own), threadsRead as Prisma.SalesOrderWhereInput, { id: { notIn: [...(withMessage.get('SalesOrder') ?? [])] } }, createdAfter(after)] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: { id: true, createdAt: true },
    })
    for (const order of orders) out.push({ recordType: 'SalesOrder', id: order.id, at: order.createdAt })
    const requests = await client.portalOrderRequest.findMany({
      where: { AND: [seenRequestsWhere(context, own), threadsRead as Prisma.PortalOrderRequestWhereInput, listedRequestWhere(await offeredRequestIds(client)), { id: { notIn: [...(withMessage.get('PortalOrderRequest') ?? [])] } }, createdAfter(after)] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: { id: true, createdAt: true },
    })
    for (const request of requests) out.push({ recordType: 'PortalOrderRequest', id: request.id, at: request.createdAt })
  }
  if (tab === 'ALL' || tab === 'GROUPS' || tab === 'FLOOR') {
    // D2 (a) IN SQL: a member, or sales / the owner over the group's customer; threads.read over it; never a deleted group.
    const groupWall: WhereClause = anyOf([{ members: { some: { userId: context.actorId, endedAt: null } } }, scopeWhere(actor, THREADS_GROUPS_MANAGE_OWN, GROUP_COLUMNS), scopeWhere(actor, THREADS_GROUPS_MANAGE, GROUP_COLUMNS)])
    const groups = await client.chatGroup.findMany({
      where: { AND: [{ deletedAt: null }, scopeWhere(actor, THREADS_READ, GROUP_COLUMNS) as Prisma.ChatGroupWhereInput, groupWall as Prisma.ChatGroupWhereInput, { id: { notIn: [...(withMessage.get('ChatGroup') ?? [])], ...(only ? { in: [...only] } : {}) } }, createdAfter(after)] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: { id: true, createdAt: true },
    })
    const facts = await groupFactsOf(client, groups.map((group) => group.id))
    for (const group of groups) {
      const scope = facts.get(group.id)
      if (scope && mayOnThread(actor, THREADS_READ, 'ChatGroup', scope)) out.push({ recordType: 'ChatGroup', id: group.id, at: group.createdAt })
    }
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)).slice(0, take)
}

/** The most General rows with no message one read sorts by name (a tenant's customers). */
const GENERAL_MAX = 2000

/** Part 3 for the office: the General of every ACTIVE customer or brand it may view with no message yet, by the customer's name. */
async function officeQuietGenerals(client: Reader, actor: Actor, withMessage: Map<string, Set<string>>): Promise<{ id: string; name: string }[]> {
  // The designer's wall: only the customers over which the reader is no designer (mayOnThread closes the General for one).
  const open = designsSomewhere(actor) ? (scopeWhere(actor, ORDERS_VIEW, PARTY_COLUMNS) as Prisma.PartyWhereInput) : {}
  const parties = await client.party.findMany({
    where: {
      AND: [
        open,
        scopeWhere(actor, PARTIES_VIEW, PARTY_COLUMNS) as Prisma.PartyWhereInput,
        scopeWhere(actor, THREADS_READ, PARTY_COLUMNS) as Prisma.PartyWhereInput,
        { roles: { hasSome: ['CUSTOMER', 'BRAND'] }, status: 'ACTIVE', NOT: { roles: { has: 'CONSULTANT' } } },
        { id: { notIn: [...(withMessage.get('Party') ?? [])] } },
      ],
    },
    take: GENERAL_MAX,
    select: { id: true, legalName: true, tradeName: true },
  })
  return parties.map((party) => ({ id: party.id, name: partyNameOf(party) })).sort(byName)
}

// ---- the rows ------------------------------------------------------------------------------------------------------------------

const LAST_COMMON = { id: true, threadId: true, direction: true, channel: true, authorKind: true, authorName: true, bodyText: true, attachmentFileIds: true, at: true, /* owr-s1-c4b */ eventKey: true, eventArgs: true, /* the designer's wall */ audience: true } as const satisfies Prisma.MessageSelect
/** THE TRAP: the office's read alone names the author id (the partner role has no grant on it: a portal read would fail). */
const LAST_OFFICE = { ...LAST_COMMON, authorId: true } as const satisfies Prisma.MessageSelect
type LastRow = Prisma.MessageGetPayload<{ select: typeof LAST_COMMON }> & { authorId?: string | null }

/**
 * Session 6 (N22): each chat's last line as its reader reads it, by the id of the chat's newest message. A quiet line about a file the
 * reader may not open gives its place to the newest message of that chat the reader does read; a chat without one has no entry.
 * The designer's wall: so does a customer's word, where the reader is a designer who does not read them.
 */
async function withoutHeldLines(client: Reader, reader: ChatRowReader, newest: readonly LastRow[]): Promise<Map<string, LastRow>> {
  const office = reader.door === 'OFFICE'
  const lines = newest.filter((row) => quietFileOf(row) !== null)
  const held = lines.length === 0 ? new Set<string>() : office ? await quietLinesHeld(client, { actor: reader.actor, office: true }, lines) : await reader.quietHeld(lines)
  const walled = new Set(office ? await heldThreadIds(client, reader.actor, newest.map((row) => row.threadId)) : [])
  const out = new Map<string, LastRow>()
  for (const row of newest) {
    const words = walled.has(row.threadId)
    if (!held.has(row.id) && (!words || isOfficeWords(row, reader.userId))) {
      out.set(row.id, row)
      continue
    }
    const linesWhere = office ? await readableLinesOn(client, { actor: reader.actor, office: true }, row.threadId) : await reader.readableLines(row.threadId)
    const before = (await client.message.findFirst({
      where: { AND: [{ threadId: row.threadId, ...(office ? {} : { audience: 'PARTNER' as const }) }, notHiddenFor(reader.userId), office ? {} : noTakenOutMail, linesWhere, words ? officeWordsWhere(reader.userId) : {}] },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      select: office ? LAST_OFFICE : LAST_COMMON,
    })) as LastRow | null
    if (before) out.set(row.id, before)
  }
  return out
}

const lifeOf = (answer: ReturnType<typeof orderLifeOf>): ConversationRow['life'] => ({ life: answer.life, note: answer.note?.kind ?? null })

/**
 * The rows of these chats for this reader, in the order given (a chat whose record is gone for the reader is left out). Each row's
 * facts in a few reads per record type; `counts` the reader's unread and mentions by thread id (a chat with no thread: 0).
 */
export async function conversationRowsOf(client: Reader, reader: ChatRowReader, refs: readonly ChatRef[], counts: ReadonlyMap<string, ChatCounts> = new Map()): Promise<ConversationRow[]> {
  if (refs.length === 0) return []
  const office = reader.door === 'OFFICE'
  const idsOf = (type: ChatRecordType) => unique(refs.filter((ref) => ref.recordType === type).map((ref) => ref.recordId))
  const orderIds = idsOf('SalesOrder')
  const requestIds = idsOf('PortalOrderRequest')
  const generalIds = idsOf('Party')
  const groupIds = idsOf('ChatGroup')
  // One after another: a scoped client is one transaction (no Promise.all on it).
  const orders = orderIds.length === 0 ? [] : await client.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, companyId: true, partyId: true, number: true, customerSeq: true, status: true, pictureFileId: true } })
  const madeFrom = orderIds.length === 0 ? [] : await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: orderIds } }, select: { salesOrderId: true, subject: true } })
  // N16 (owner round 2026-12-17): the step set by hand, the chip's step while it stands (a portal reader: only the ones shown to it).
  const standing = await standingStepsOf(client, orderIds, { customer: !office })
  const requests = requestIds.length === 0 ? [] : await client.portalOrderRequest.findMany({ where: { id: { in: requestIds } }, select: { id: true, companyId: true, partyId: true, number: true, status: true, quoteId: true, subject: true, pictureFileId: true } })
  const groups = groupIds.length === 0 ? [] : await client.chatGroup.findMany({ where: { id: { in: groupIds } }, select: { id: true, companyId: true, partyId: true, name: true, tone: true, icon: true, photoFileId: true } })
  const members = groupIds.length === 0 ? [] : await client.chatGroupMember.findMany({ where: { groupId: { in: groupIds }, endedAt: null }, select: { groupId: true } })
  const partyIds = unique([...generalIds, ...orders.map((row) => row.partyId), ...requests.map((row) => row.partyId), ...groups.map((row) => row.partyId)])
  const parties = new Map((partyIds.length === 0 ? [] : await client.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, companyId: true, legalName: true, tradeName: true } })).map((party) => [party.id, party] as const))
  // The last lines: the messages, which were deleted for everyone, their first files.
  const lastIds = unique(refs.map((ref) => ref.lastMessageId))
  const newestRows = (lastIds.length === 0 ? [] : await client.message.findMany({ where: { id: { in: lastIds } }, select: office ? LAST_OFFICE : LAST_COMMON })) as LastRow[]
  // Session 6 (N22): a quiet line about a file the reader may not open is not their last line: the newest message before it they read is
  // (none: no last line). The chat keeps its place in the list.
  const lastOf = await withoutHeldLines(client, reader, newestRows)
  const lastRows = [...lastOf.values()]
  if (office) {
    // The app's lines in the reader's language; for a designer the customer's people are the customer (../reader-words.ts).
    const held = new Set(await heldThreadIds(client, reader.actor, lastRows.filter((row) => row.authorKind === 'PARTY').map((row) => row.threadId)))
    const partyOfRecord = new Map([...orders, ...requests, ...groups].map((row) => [row.id, row.partyId] as const))
    const nameOf = new Map(refs.flatMap((ref) => { const party = ref.threadId && held.has(ref.threadId) ? parties.get(partyOfRecord.get(ref.recordId) ?? ref.recordId) : undefined; return party && ref.threadId ? [[ref.threadId, partyNameOf(party)] as const] : [] }))
    const told = new Map((await inOwnLanguage(client, reader.userId, lastRows)).map((row) => [row.id, writtenFor(row, nameOf.get(row.threadId) ?? null)] as const))
    for (const [id, row] of lastOf) lastOf.set(id, told.get(row.id) ?? row)
  }
  const erased = (await deletionsOf(client, { userId: null }, lastRows.map((row) => row.id))).erased // owr-s1-2: THE one read of the deletions
  const lastFileIds = unique(lastRows.flatMap((row) => row.attachmentFileIds))
  const keptRows = lastFileIds.length === 0 ? [] : await client.storedFile.findMany({ where: { id: { in: lastFileIds } }, select: { id: true, companyId: true, recordType: true, recordId: true, kind: true, contentType: true, originalName: true, priced: true, status: true, visibility: true, durationSeconds: true } })
  // Session 5 N23 (the brand wall): the portal reads a floor person's file of a chat with the brand by its plain name.
  // What the office sent: by its shown name (a last line carries no file's id, so no gate finds it later).
  const shownNames = office ? new Map<string, { readonly shown: string }>() : await reader.shownNames(lastFileIds)
  const fileRows = office ? keptRows : (await plainFloorNames(client, keptRows)).map((file) => ({ ...file, originalName: shownNames.get(file.id)?.shown ?? file.originalName }))
  const walled = office ? new Set<string>() : await reader.walled(lastFileIds)
  const sees = seesPrices(reader.actor)
  const files = new Map(
    fileRows
      .filter((file) => (office ? can(reader.actor, FILES_READ, { companyId: file.companyId }) : file.status === 'AVAILABLE' && (file.visibility as string[]).includes('PARTNER') && !walled.has(file.id)))
      .map((file) => [file.id, { kind: file.kind as string, name: mayOpenPriced(file, sees) && opensMoneyPaper(reader.actor, file) ? file.originalName : null, seconds: file.durationSeconds }] as const),
  )
  // The face rule of the last line's writer: the office reads every name; the portal its own people's and the pool's only.
  const factoryRows = lastRows.filter((row) => row.direction !== 'INBOUND')
  const shown = office ? new Set<string>() : await reader.shownFactory(factoryRows.map((row) => row.id))
  const mine = office ? new Set<string>() : await reader.mine(lastRows)

  // owr-s1-c4b: the quiet lines among the last lines — who made them, whom they name, the lines they name (the portal by THE face rule).
  const quietRows = lastRows.filter((row) => isQuietLineKey(row.eventKey))
  const quietIds = unique(quietRows.flatMap((row) => [quietActorOf(row), quietWhomOf(row)]))
  const quietPeople = quietRows.length === 0 ? new Map<string, QuietPerson>() : office ? await officeQuietPeople(client, reader.userId, quietIds) : await reader.quietPeople(quietIds)
  const orderOfThread = new Map(refs.filter((ref) => ref.recordType === 'SalesOrder' && ref.threadId).map((ref) => [ref.threadId!, ref.recordId] as const))
  const lineAsks: QuietLineAsk[] = [...new Set(quietRows.filter((row) => LINE_QUIET_KEYS.has(row.eventKey!) && orderOfThread.has(row.threadId)).map((row) => orderOfThread.get(row.threadId)!))].map((orderId) => ({
    orderId,
    rows: quietRows.filter((row) => orderOfThread.get(row.threadId) === orderId),
  }))
  const quietLineWords = lineAsks.length === 0 ? new Map<string, QuietLineWords>() : office ? await quietLinesOf(client, lineAsks) : await reader.quietLines(lineAsks)
  const eventOf = (row: LastRow): LastEvent | null => {
    const event = feedEventOf(row, new Map())
    if (!event) return null
    const actorId = quietActorOf(row)
    const whoFace = actorId ? quietPeople.get(actorId) : undefined
    const whomId = quietWhomOf(row)
    const lineId = quietLineIdOf(row)
    return {
      key: event.key,
      args: portalQuietArgs(event.args, event.key), // never a person's id (the actor is dropped by feedEventOf, whom here)
      count: 1,
      who: whoFace && !whoFace.hidden && whoFace.name ? { name: whoFace.name, you: whoFace.you } : null,
      ...(PERSON_QUIET_KEYS.has(event.key) ? { whom: whomId ? (quietPeople.get(whomId) ?? { name: null, you: false, hidden: true }) : null } : {}),
      ...(LINE_QUIET_KEYS.has(event.key) ? { line: lineId ? (quietLineWords.get(lineId) ?? null) : null } : {}),
    }
  }

  const lastLineOf = (ref: ChatRef): LastLine | null => {
    const row = ref.lastMessageId ? lastOf.get(ref.lastMessageId) : undefined
    if (!row) return null
    const deleted = erased.has(row.id)
    const seen = deleted ? [] : row.attachmentFileIds.flatMap((fileId) => files.get(fileId) ?? [])
    const file = seen[0]
    // "3 photos" · "0:21": how many photos the message brought, and a voice message's length, of the files this reader may open.
    const photos = file?.kind === 'PHOTO' ? seen.filter((one) => one.kind === 'PHOTO').length : 0
    const factory = row.direction !== 'INBOUND'
    const author = office
      ? { name: row.authorName, you: row.authorId === reader.userId, hidden: false }
      : factory
        ? shown.has(row.id) ? { name: row.authorName, you: false, hidden: false } : { name: null, you: false, hidden: true }
        : { name: row.authorName, you: mine.has(row.id), hidden: false }
    const excerpt = deleted ? null : excerptOf(row.bodyText) || null
    return { messageId: row.id, at: toUtcIso(row.at), author, kind: lastLineKindOf({ deleted, fileKind: file?.kind ?? null, authorKind: row.authorKind }), excerpt, fileName: file?.name ?? null, ...(photos > 1 ? { files: photos } : {}), ...(file?.kind === 'AUDIO' && file.seconds !== null ? { seconds: file.seconds } : {}), event: deleted ? null : eventOf(row) }
  }
  const officeKeys = (companyId: string | null, partyId: string | null) => {
    if (!office) return {}
    const party = partyId ? parties.get(partyId) : undefined
    return { companyId, party: party ? { id: party.id, name: partyNameOf(party) } : null }
  }
  const counted = (ref: ChatRef) => (ref.threadId ? (counts.get(ref.threadId) ?? NO_COUNTS) : NO_COUNTS)
  const common = (ref: ChatRef) => {
    const count = counted(ref)
    return { key: { recordType: ref.recordType, recordId: ref.recordId }, threadId: ref.threadId, kind: kindOfChat(ref.recordType), last: lastLineOf(ref), unread: count.newCount, mentioned: count.mentions > 0 }
  }
  const nameOf = (partyId: string | null): string | null => {
    const party = partyId ? parties.get(partyId) : undefined
    return party ? partyNameOf(party) : null
  }

  const rows: ConversationRow[] = []
  for (const ref of refs) {
    switch (ref.recordType) {
      case 'SalesOrder': {
        const order = orders.find((row) => row.id === ref.recordId)
        if (!order) continue
        rows.push({
          ...common(ref),
          ...officeKeys(order.companyId, order.partyId),
          title: { ref: office ? order.number : null, customerSeq: order.customerSeq, subject: typedFor(reader.actor, order, madeFrom.find((row) => row.salesOrderId === order.id)?.subject ?? null), groupName: null, customerName: office ? nameOf(order.partyId) : null, companyName: null },
          picture: { kind: 'ORDER', recordType: 'SalesOrder', recordId: order.id, fileId: order.pictureFileId },
          life: lifeOf(orderLifeOf({ order: { status: order.status as SalesOrderStatus, handStep: handStepOf(order.status as SalesOrderStatus, standing.get(order.id)) } })), // N16
          memberCount: null,
        })
        break
      }
      case 'PortalOrderRequest': {
        const request = requests.find((row) => row.id === ref.recordId)
        if (!request) continue
        rows.push({
          ...common(ref),
          ...officeKeys(request.companyId, request.partyId),
          // D7: a draft or a sent order has no number for the customer; the office names its request number.
          title: { ref: office ? request.number : null, customerSeq: null, subject: typedFor(reader.actor, request, request.subject), groupName: null, customerName: office ? nameOf(request.partyId) : null, companyName: null },
          picture: { kind: 'ORDER', recordType: 'PortalOrderRequest', recordId: request.id, fileId: request.pictureFileId },
          life: lifeOf(orderLifeOf({ request: { status: request.status as RequestStatus, acceptedAs: request.quoteId ? 'QUOTE' : null } })),
          memberCount: null,
        })
        break
      }
      case 'Party': {
        const party = parties.get(ref.recordId)
        if (!party) continue
        const name = partyNameOf(party)
        rows.push({
          ...common(ref),
          ...officeKeys(party.companyId, party.id),
          title: { ref: null, customerSeq: null, subject: null, groupName: null, customerName: office ? name : null, companyName: office ? null : reader.companyName },
          picture: { kind: 'GENERAL', letters: lettersOf(office ? name : reader.companyName) },
          life: null,
          memberCount: null,
        })
        break
      }
      case 'ChatGroup': {
        const group = groups.find((row) => row.id === ref.recordId)
        if (!group) continue
        rows.push({
          ...common(ref),
          ...officeKeys(group.companyId, group.partyId),
          title: { ref: null, customerSeq: null, subject: null, groupName: group.name, customerName: office ? nameOf(group.partyId) : null, companyName: null },
          picture: { kind: 'GROUP', tone: group.tone as GroupTone, icon: group.icon as GroupIcon, photoFileId: group.photoFileId },
          life: null,
          memberCount: members.filter((member) => member.groupId === group.id).length,
        })
        break
      }
    }
  }
  return rows
}

/** One chat's row for this reader (null: its record is gone for the reader). */
export async function conversationRowOf(client: Reader, reader: ChatRowReader, ref: ChatRef, counts?: ReadonlyMap<string, ChatCounts>): Promise<ConversationRow | null> {
  return (await conversationRowsOf(client, reader, [ref], counts))[0] ?? null
}

/** The office person's row reader (the office reads every name and its own files' rules). */
export function officeRowReader(context: OfficeContext): ChatRowReader {
  return {
    door: 'OFFICE',
    userId: context.actorId,
    partyId: null,
    actor: actorOf(context),
    companyName: null,
    shownFactory: async () => new Set<string>(),
    mine: async () => new Set<string>(),
    walled: async () => new Set<string>(),
    shownNames: async () => new Map<string, { readonly shown: string }>(),
    // owr-s1-c4b: the office's list reads its people and lines in its own scope (conversationRowsOf); these are the portal's.
    quietPeople: async () => new Map(),
    quietLines: async () => new Map(),
    quietHeld: async () => new Set<string>(),
    readableLines: async () => ({}),
  }
}

// ---- the office's routes -------------------------------------------------------------------------------------------------------

type Picked = { readonly ref: ChatRef; readonly cursor: ChatCursor }

function officeOf(caller: CommandCaller): OfficeContext {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** GET /chat/conversations (office): one page of every chat the reader may read (see the module's head). */
export async function officeConversations(caller: CommandCaller, query: ConversationQuery): Promise<ConversationsAnswer> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const tab: ChatTab = query.tab ?? 'ALL'
  const limit = Math.min(Math.max(query.limit ?? CHAT_PAGE_MAX, 1), CHAT_PAGE_MAX)
  const cursor = decodeChatCursor(query.cursor)
  return caller.withClient(async (client) => {
    const { threads } = await readableChatThreads(client, context, { max: CHAT_SCAN_MAX })
    const counts = await unreadOf(client, { userId: context.actorId, office: true, actor }, threads.map((thread) => thread.threadId))
    const unreadChats = threads.filter((thread) => (counts.get(thread.threadId)?.newCount ?? 0) > 0).length
    const picked: Picked[] = []
    // The filter "Floor": the groups the office opened with the floor (the floor's own rooms are their own read, ./floor-rooms.ts).
    const withFloor = tab === 'FLOOR' ? new Set((await client.chatFloorBridge.findMany({ select: { groupId: true } })).map((row) => row.groupId)) : null
    // (1) the chats with a message, newest first.
    if (!cursor || cursor.part === 1) {
      for (const thread of threads) {
        if (picked.length > limit) break
        if (!tabShows(tab, thread.recordType) || (withFloor && !withFloor.has(thread.recordId))) continue
        if (tab === 'UNREAD' && (counts.get(thread.threadId)?.newCount ?? 0) === 0) continue
        if (cursor && !afterByTime({ at: thread.lastAt, id: thread.threadId }, cursor as { at: Date; id: string })) continue
        picked.push({ ref: { recordType: thread.recordType, recordId: thread.recordId, threadId: thread.threadId, lastMessageId: thread.lastMessageId }, cursor: { part: 1, at: thread.lastAt, id: thread.threadId } })
      }
    }
    // (2) the chats with no message, newest creation first; (3) the General rows with no message, by name.
    if (picked.length <= limit && tab !== 'UNREAD' && (!cursor || cursor.part !== 3)) {
      const withMessage = await recordsWithMessage(client, actor, threads)
      const after = cursor?.part === 2 ? { at: cursor.at, id: cursor.id } : null
      for (const chat of await officeQuietChats(client, context, tab, after, limit + 1 - picked.length, withMessage, withFloor)) {
        picked.push({ ref: { recordType: chat.recordType, recordId: chat.id, threadId: null, lastMessageId: null }, cursor: { part: 2, at: chat.at, id: chat.id } })
      }
      if (picked.length <= limit && (tab === 'ALL' || tab === 'GROUPS')) picked.push(...(await generalsAfter(client, actor, withMessage, null, limit + 1 - picked.length)))
    } else if (picked.length <= limit && cursor?.part === 3 && (tab === 'ALL' || tab === 'GROUPS')) {
      picked.push(...(await generalsAfter(client, actor, await recordsWithMessage(client, actor, threads), cursor, limit + 1 - picked.length)))
    }
    const page = picked.slice(0, limit)
    const rows = await conversationRowsOf(client, officeRowReader(context), page.map((pick) => pick.ref), counts)
    return { rows, nextCursor: picked.length > limit && page.length > 0 ? encodeChatCursor(page[page.length - 1]!.cursor) : null, unreadChats }
  })
}

/** Part 3's General rows after the cursor (by name), as picks. */
async function generalsAfter(client: Reader, actor: Actor, withMessage: Map<string, Set<string>>, cursor: { readonly name: string; readonly id: string } | null, take: number): Promise<Picked[]> {
  if (take <= 0) return []
  const generals = (await officeQuietGenerals(client, actor, withMessage)).filter((general) => !cursor || byName(general, cursor) > 0).slice(0, take)
  return generals.map((general) => ({ ref: { recordType: 'Party', recordId: general.id, threadId: null, lastMessageId: null }, cursor: { part: 3, name: general.name, id: general.id } }))
}

/** GET /chat/count (office): unread messages and mentions over the reader's recent chats (see the module's head). */
export async function officeChatCount(caller: CommandCaller): Promise<ChatCountAnswer> {
  const context = officeOf(caller)
  const since = new Date(serverClock.now().getTime() - COUNT_DAYS * 24 * 60 * 60_000)
  return caller.withClient(async (client) => {
    // owr-f1-cap (OWNER-YES.md, the Owner picked A): the reader's walls BEFORE the cap of COUNT_THREAD_MAX.
    const { threads, capped } = await countableChatThreads(client, context, { max: COUNT_THREAD_MAX, since })
    const counts = await unreadOf(client, { userId: context.actorId, office: true, actor: actorOf(context) }, threads.map((thread) => thread.threadId))
    let unread = 0
    let mentions = 0
    for (const count of counts.values()) {
      unread += count.newCount
      mentions += count.mentions
    }
    return { unread, mentions, capped }
  })
}

// ---- owr-s1-1 step 3: the portal's chat list and count ----------------------------------------------------------------------------
/**
 * The portal's chat list (LF2 plan/S1-contract.md § 2 GET /portal/chat/conversations):
 *
 *   General first, always (the customer's own Party thread; `threadId` null and `last` null while it has no message) · then its chats
 *   WITH a message shared with the party, newest first · then the chats with NO such message, newest creation first: every group of
 *   its party it may see (one of its people, or portal.chatGroups.manage) and every order and request of its party it may open —
 *   drafts too for whoever keeps the party's drafts (the request's partner view's rule, mirrored in SQL; the view stays the last
 *   check). Only PARTNER messages count: an office note is never `last`, never unread.
 *
 * Every row is read in the PARTNER scope (the party's row-level security first) and each record passes its partner view for the person
 * (search/partner/views: the group's view keeps the group wall) and threads.read over its company and the party. The faces and "you"
 * are read in the person's tenant scope only after (the face rule: an office writer not given to the customer, a system or nameless
 * writer is "The factory").
 */

type PortalCandidateRow = { threadId: string; recordType: string; recordId: string; companyId: string | null; partyId: string | null; messageId: string; at: Date }

/** The offers of the portal person's own customer (their requests are read behind the customer's own wall first). */
const portalOffers = (caller: PartnerCaller, reader: PartnerReader) => offersFor({ inTenant: (work) => reader.inTenant(work), session: { partyId: caller.context.partyId } })

/** The party's chat threads with a PARTNER message, newest first, in the partner scope (never the thread's last activity: no grant). */
async function portalCandidates(client: FactoryClient, userId: string, partyId: string, max: number, since: Date | null): Promise<PortalCandidateRow[]> {
  return client.$queryRaw<PortalCandidateRow[]>`
    SELECT t."id"::text AS "threadId", t."recordType", t."recordId"::text AS "recordId", t."companyId"::text AS "companyId",
           t."partyId"::text AS "partyId", last."id"::text AS "messageId", last."at"
      FROM "Thread" t
      CROSS JOIN LATERAL (
        SELECT m."id", m."at"
          FROM "Message" m
         WHERE m."threadId" = t."id" AND m."audience" = 'PARTNER'
           -- owr-s1-c4b: a quiet line may be a chat's last line (never unread)
           AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."messageId" = m."id" AND h."userId" = ${userId}::uuid)
           -- a mail of theirs that the office took out again is on none of their pages (./deleted.ts noTakenOutMail): a chat with nothing else is none
           AND NOT (m."direction" = 'INBOUND' AND m."channel" = 'EMAIL' AND EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."messageId" = m."id"))
         ORDER BY m."at" DESC, m."id" DESC
         LIMIT 1
      ) last
     WHERE t."recordType" = ANY(${[...CHAT_TYPES]}::text[])
       AND t."partyId" = ${partyId}::uuid
       AND (${since}::timestamptz IS NULL OR last."at" >= ${since}::timestamptz)
     ORDER BY last."at" DESC, t."id" DESC
     LIMIT ${max + 1}`
}

/** What the portal person opens of these records (each type's partner view, the person's kinds, threads.read): `type:id` → its status. */
async function portalOpened(client: FactoryClient, caller: PartnerCaller, reader: PartnerReader, kinds: readonly PartnerKind[], refs: readonly { readonly recordType: string; readonly recordId: string }[]): Promise<Map<string, string | null>> {
  const opened = new Map<string, string | null>()
  for (const type of new Set(refs.map((ref) => ref.recordType))) {
    const view = partnerViewOf(type)
    if (!view || !viewFits(view, kinds)) continue
    for (const record of await view.read(client, unique(refs.filter((ref) => ref.recordType === type).map((ref) => ref.recordId)), reader)) {
      if (can(caller.actor, THREADS_READ, { companyId: record.companyId, partyId: caller.context.partyId })) opened.set(`${type}:${record.id}`, record.status)
    }
  }
  return opened
}

/**
 * The portal person's chat threads with a PARTNER message, newest first (the walls before any cut): its partner view opens the record,
 * a request only while ./listed-requests lists it (its order is the chat then; a draft as its view opened it), never a deleted group. `capped`:
 * more than `max` had one.
 */
export async function portalChatThreads(client: FactoryClient, caller: PartnerCaller, reader: PartnerReader, kinds: readonly PartnerKind[], options: { readonly max: number; readonly since?: Date | null }): Promise<{ threads: ChatThread[]; capped: boolean }> {
  const found = await portalCandidates(client, caller.context.actorId, caller.context.partyId, options.max, options.since ?? null)
  const capped = found.length > options.max
  const threads = found.slice(0, options.max).flatMap((row) => toThread({ ...row, siteId: null }) ?? [])
  if (threads.length === 0) return { threads, capped }
  const opened = await portalOpened(client, caller, reader, kinds, threads)
  const requestIds = unique(threads.filter((thread) => thread.recordType === 'PortalOrderRequest').map((thread) => thread.recordId))
  const listed = await listedRequests(client, requestIds, { offers: portalOffers(caller, reader), drafts: {} })
  return {
    threads: threads.filter((thread) => {
      const key = `${thread.recordType}:${thread.recordId}`
      if (!opened.has(key)) return false
      if (thread.recordType === 'PortalOrderRequest') return listed.has(thread.recordId)
      return true
    }),
    capped,
  }
}

/** The portal's chat records whose thread has a message shared with the party (row-level security: its own threads only). */
async function portalRecordsWithMessage(client: FactoryClient): Promise<Map<string, Set<string>>> {
  const rows = await client.$queryRaw<{ recordType: string; recordId: string }[]>`
    SELECT DISTINCT t."recordType", t."recordId"::text AS "recordId"
      FROM "Thread" t
     WHERE t."recordType" = ANY(${[...CHAT_TYPES]}::text[])
       AND EXISTS (SELECT 1 FROM "Message" m WHERE m."threadId" = t."id" AND m."audience" = 'PARTNER' AND NOT (m."direction" = 'INBOUND' AND m."channel" = 'EMAIL' AND EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."messageId" = m."id")))` // owr-s1-c4b: a quiet line is a message here too
  const out = new Map<string, Set<string>>(CHAT_TYPES.map((type) => [type, new Set<string>()] as const))
  for (const row of rows) out.get(row.recordType)?.add(row.recordId)
  return out
}

/**
 * Part 2 for the portal: its groups (one of the people, or the buyer's right; never deleted), orders and requests with no order yet
 * (drafts only for a draft keeper, as the request's view says), none with a shared message, newest creation first — filtered IN SQL,
 * then each record through its partner view (the last check).
 */
async function portalQuietChats(client: FactoryClient, caller: PartnerCaller, reader: PartnerReader, kinds: readonly PartnerKind[], tab: ChatTab, after: { at: Date; id: string } | null, take: number, withMessage: Map<string, Set<string>>): Promise<QuietChat[]> {
  if (tab === 'UNREAD' || take <= 0) return []
  const actor = caller.actor
  const out: QuietChat[] = []
  if (tab === 'ALL' || tab === 'ORDERS') {
    const threadsRead = scopeWhere(actor, THREADS_READ, ORDER_COLUMNS)
    const orders = await client.salesOrder.findMany({
      where: { AND: [threadsRead as Prisma.SalesOrderWhereInput, { id: { notIn: [...(withMessage.get('SalesOrder') ?? [])] } }, createdAfter(after)] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: { id: true, createdAt: true },
    })
    for (const order of orders) out.push({ recordType: 'SalesOrder', id: order.id, at: order.createdAt })
    // A draft only for whoever keeps the party's drafts (the request's partner view's rule, here in SQL).
    const drafts = scopeWhere(actor, PORTAL_ORDER_DRAFTS_EDIT, ORDER_COLUMNS) as Prisma.PortalOrderRequestWhereInput
    const listed = listedRequestWhere(await offeredRequestIds(client, portalOffers(caller, reader)), drafts)
    // A draft that we started and that holds nothing yet is not the customer's (as on their Orders page).
    const kept = await client.portalOrderRequest.findMany({ where: { AND: [DRAFT_REQUEST, drafts] }, select: { id: true } })
    const ourEmpty = kept.length === 0 ? new Set<string>() : await reader.inTenant((db) => ourEmptyDrafts(db, caller.context.partyId, kept.map((row) => row.id)))
    const requests = await client.portalOrderRequest.findMany({
      where: { AND: [threadsRead as Prisma.PortalOrderRequestWhereInput, listed, { id: { notIn: [...(withMessage.get('PortalOrderRequest') ?? []), ...ourEmpty] } }, createdAfter(after)] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: { id: true, createdAt: true },
    })
    for (const request of requests) out.push({ recordType: 'PortalOrderRequest', id: request.id, at: request.createdAt })
  }
  if (tab === 'ALL' || tab === 'GROUPS') {
    const groupWall: WhereClause = anyOf([{ members: { some: { userId: caller.context.actorId, endedAt: null } } }, scopeWhere(actor, PORTAL_CHAT_GROUPS_MANAGE, GROUP_COLUMNS)])
    const groups = await client.chatGroup.findMany({
      where: { AND: [{ deletedAt: null }, scopeWhere(actor, THREADS_READ, GROUP_COLUMNS) as Prisma.ChatGroupWhereInput, groupWall as Prisma.ChatGroupWhereInput, { id: { notIn: [...(withMessage.get('ChatGroup') ?? [])] } }, createdAfter(after)] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: { id: true, createdAt: true },
    })
    for (const group of groups) out.push({ recordType: 'ChatGroup', id: group.id, at: group.createdAt })
  }
  const opened = await portalOpened(client, caller, reader, kinds, out.map((chat) => ({ recordType: chat.recordType, recordId: chat.id })))
  return out
    .filter((chat) => opened.has(`${chat.recordType}:${chat.id}`))
    .sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, take)
}

/** The portal person's row reader: the face rule and "you" read in the person's tenant scope after the partner read. */
export function portalRowReader(request: FastifyRequest, caller: PartnerCaller, reader: PartnerReader): ChatRowReader {
  return {
    door: 'PORTAL',
    userId: caller.context.actorId,
    partyId: caller.context.partyId,
    actor: caller.actor,
    companyName: caller.session.company.name,
    shownFactory: (messageIds) => (messageIds.length === 0 ? Promise.resolve(new Set<string>()) : reader.inTenant((db) => shownFactoryAuthors(db, caller.context.partyId, messageIds))),
    mine: (rows) => minePosts(request, caller, rows),
    walled: (fileIds) => (fileIds.length === 0 ? Promise.resolve(new Set<string>()) : walledForOutside(request as unknown as CommandCaller, fileIds)),
    shownNames: (fileIds) => shownNamesFor(request, fileIds),
    // owr-s1-c4b: THE face rule for the quiet lines' people, and their lines' words — in the tenant's scope, after the partner's own read.
    quietPeople: async (userIds) =>
      userIds.length === 0
        ? new Map()
        : portalQuietPeople(await reader.inTenant((db) => facesOf(db, { door: 'PORTAL', userId: caller.context.actorId, partyId: caller.context.partyId, companyName: caller.session.company.name }, userIds, serverClock.now())), userIds),
    quietLines: (orders) => (orders.length === 0 ? Promise.resolve(new Map()) : reader.inTenant((db) => quietLinesOf(db, orders))),
    // Session 6 (N22): whoever sees prices reads them all (no read); else the files are judged in the tenant's scope.
    quietHeld: (rows) => (rows.length === 0 || seesPrices(caller.actor) ? Promise.resolve(new Set<string>()) : reader.inTenant((db) => quietLinesHeld(db, { actor: caller.actor, office: false }, rows))),
    readableLines: (threadId) => reader.inTenant((db) => readableLinesOn(db, { actor: caller.actor, office: false }, threadId)),
  }
}

/** GET /portal/chat/conversations: one page of the portal person's chats (see above). */
export async function portalConversations(request: FastifyRequest, query: ConversationQuery): Promise<ConversationsAnswer> {
  const caller = partnerCallerOf(request)
  const reader = partnerReaderOf(request, caller)
  const tab: ChatTab = query.tab ?? 'ALL'
  const limit = Math.min(Math.max(query.limit ?? CHAT_PAGE_MAX, 1), CHAT_PAGE_MAX)
  const cursor = decodeChatCursor(query.cursor)
  if (cursor?.part === 3) throw new ValidationError('The cursor is not valid.', [{ path: 'querystring/cursor', ...inWords('Send back nextCursor as it came.', 'Ricarica la pagina.') }], 'La lista è cambiata nel frattempo: ricarica la pagina.')
  const partyId = caller.context.partyId
  if (tab === 'FLOOR') return { rows: [], nextCursor: null, unreadChats: 0 } // the office's filter: a customer has no such list
  return request.withClient(async (client) => {
    const kinds = await kindsOfSession(client, caller)
    const { threads } = await portalChatThreads(client, caller, reader, kinds, { max: CHAT_SCAN_MAX })
    // General: the party's own thread (its row-level security: the party's own), shown first on the first page.
    const generalThread = await client.thread.findFirst({ where: { recordType: 'Party', recordId: partyId }, select: { id: true } })
    const generalOpens = (await portalOpened(client, caller, reader, kinds, [{ recordType: 'Party', recordId: partyId }])).has(`Party:${partyId}`)
    const counts = await unreadOf(client, { userId: caller.context.actorId, office: false }, unique([...threads.map((thread) => thread.threadId), generalThread?.id]))
    const others = threads.filter((thread) => thread.recordType !== 'Party')
    const generalLast = threads.find((thread) => thread.recordType === 'Party' && thread.recordId === partyId) ?? null
    const unreadChats = threads.filter((thread) => (counts.get(thread.threadId)?.newCount ?? 0) > 0).length
    const picked: Picked[] = []
    const generalUnread = generalThread ? (counts.get(generalThread.id)?.newCount ?? 0) : 0
    if (!cursor && generalOpens && (tab === 'ALL' || tab === 'GROUPS' || (tab === 'UNREAD' && generalUnread > 0))) {
      picked.push({ ref: { recordType: 'Party', recordId: partyId, threadId: generalThread?.id ?? null, lastMessageId: generalLast?.lastMessageId ?? null }, cursor: { part: 1, at: new Date(8.64e15), id: 'ffffffff-ffff-7fff-bfff-ffffffffffff' } })
    }
    if (!cursor || cursor.part === 1) {
      for (const thread of others) {
        if (picked.length > limit) break
        if (!tabShows(tab, thread.recordType)) continue
        if (tab === 'UNREAD' && (counts.get(thread.threadId)?.newCount ?? 0) === 0) continue
        if (cursor && !afterByTime({ at: thread.lastAt, id: thread.threadId }, cursor as { at: Date; id: string })) continue
        picked.push({ ref: { recordType: thread.recordType, recordId: thread.recordId, threadId: thread.threadId, lastMessageId: thread.lastMessageId }, cursor: { part: 1, at: thread.lastAt, id: thread.threadId } })
      }
    }
    if (picked.length <= limit && tab !== 'UNREAD') {
      const withMessage = await portalRecordsWithMessage(client)
      const after = cursor?.part === 2 ? { at: cursor.at, id: cursor.id } : null
      for (const chat of await portalQuietChats(client, caller, reader, kinds, tab, after, limit + 1 - picked.length, withMessage)) {
        // A thread with only office notes or quiet lines is still a chat with no message for the portal (nothing in it is theirs).
        picked.push({ ref: { recordType: chat.recordType, recordId: chat.id, threadId: null, lastMessageId: null }, cursor: { part: 2, at: chat.at, id: chat.id } })
      }
    }
    const page = picked.slice(0, limit)
    const rows = await conversationRowsOf(client, portalRowReader(request, caller, reader), page.map((pick) => pick.ref), counts)
    return { rows, nextCursor: picked.length > limit && page.length > 0 ? encodeChatCursor(page[page.length - 1]!.cursor) : null, unreadChats }
  })
}

/** GET /portal/chat/count: unread messages and mentions over the portal person's recent chats (the same 500-thread cap). */
export async function portalChatCount(request: FastifyRequest): Promise<ChatCountAnswer> {
  const caller = partnerCallerOf(request)
  const reader = partnerReaderOf(request, caller)
  const since = new Date(serverClock.now().getTime() - COUNT_DAYS * 24 * 60 * 60_000)
  return request.withClient(async (client) => {
    const kinds = await kindsOfSession(client, caller)
    const { threads, capped } = await portalChatThreads(client, caller, reader, kinds, { max: COUNT_THREAD_MAX, since })
    const counts = await unreadOf(client, { userId: caller.context.actorId, office: false }, threads.map((thread) => thread.threadId))
    let unread = 0
    let mentions = 0
    for (const count of counts.values()) {
      unread += count.newCount
      mentions += count.mentions
    }
    return { unread, mentions, capped }
  })
}
// ---- end owr-s1-1 step 3
