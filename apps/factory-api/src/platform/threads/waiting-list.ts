import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { daysFrom, plusDays } from '@nexus/factory-domain/calendars/dates'
import { workingMinutesBetween } from '@nexus/factory-domain/calendars/working-time'
import { inWords, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, grantsFor, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { EITHER_SIDE_TYPES, onSide, sideGateOf, typesOfSide, viewGateOf, type WaitingSide } from '@nexus/factory-domain/threads/view-gates'
import { amberOf, waitingOf } from '@nexus/factory-domain/threads/waiting'
import type { CommandCaller, CommandTx } from '../../core/command'
import { actorOf, type RequestContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { ownerKey, workingCalendarsFor } from '../calendars/service'
import { bareYesSql } from './bare-yes'
import { recordLabelOf } from './labels'
import { mayOnThread, readsCustomerWords, wallScopesOf } from './records'
// owb- po2.4 (R20): the designer wall on an order's conversation.
import { ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import { REQUEST_RECORD } from '../../modules/sales/orders/on-the-order'
import { ORDER_THREAD_TYPES, orderWallFilter } from './order-wall'
import { contextOf } from './threads'
import { deletionsOf } from './chat/deleted' // owr-s1-2 (R18)
// Session 5 (Owner round 2026-12-17): a floor bridge's brand messages wait on the CUSTOMER side (N23's open point); the floor's QUESTIONs wait (N24).
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall'
import { workerGatesFor } from '../../modules/people/privacy/worker-gate'

/**
 * Conversations waiting on us across records (B-TH-047; threads plan TH-3, N10, N25, X-G06; design O-SAL-INQ-LIST.list-F05/F11/F14
 * "Customer replies", X-PUR-ORD-LIST.grid-F01 "Supplier replies"; wall W27, W30):
 *
 *   GET /threads/waiting?side=CUSTOMER|SUPPLIER|ADVISER   the open conversations whose newest SHARED message came from the customer or the
 *                                                 supplier (the one waiting rule, factory-domain threads/waiting: an office note
 *                                                 never flips it; our reply takes the row off), oldest first, paged.
 *
 * ONE grouped read of the candidates: each open thread of the side's record types that has a party, with its newest shared
 * message (a lateral top-1 on the messages' (threadId, at) index), kept when that message is INBOUND — at most READ_MAX of them
 * (beyond: `complete` false, never a wrong "all"). Then each row is checked as its own record page checks it: threads.read over
 * the record's scope (mayOnThread, with B-TH-005's people gates and B-PR-08a's wall party) AND the record type's own view
 * permission over the same scope (factory-domain threads/view-gates: one per type; a type without one is listed to nobody). So a
 * person limited to customer A lists none of customer B's conversations (W27, W30), and the production manager, who reads threads
 * but no quotes, is never listed a quote's conversation. A party's own thread, a product change request, an approval request …
 * are on the side of the party's roles. Incoming's own kinds (requests, catalogue orders, change requests) wait as Incoming's rows; a
 * catalogue order leaves Incoming when it is answered (a quote, an order, a no) or taken back: from then on it waits here.
 *
 * Each row names its record (its label, as a chip shows it), the customer or supplier, the message that waits (who wrote it, when,
 * its first words) and how long it waits (working minutes on the record's company calendar; amber over the rule's days). Office
 * only; reads only. Sales › Incoming counts the customer side (`counts.CUSTOMER_REPLIES`); Purchasing › Orders lists and counts
 * the supplier side of its orders (`supplierReplies`).
 *
 * Session 5 (Owner round 2026-12-17; N23's open point): a chat the office opened with a brand AND the floor (a "floor bridge": a chat
 * group with a ChatFloorBridge row) waits on the CUSTOMER side when the brand wrote last — a group of any other kind still never waits
 * (its people talk among themselves). Its wall is the group wall (mayOnThread: its people, the customer's buyer, sales, the owner); its
 * view gate threads.read. A floor person's answer in it is the factory's answer (it takes the row off, as the office's does).
 *
 *   GET /threads/floor-questions                  session 5 N24 — the floor's QUESTIONs (a floor post marked QUESTION: Message.floorKind)
 *                                                 that no office person answered yet: no message of an office person (author USER) after
 *                                                 it in the SAME chat — "Floor · everybody", a team's room, a basket's chat (its work
 *                                                 order's notes for the floor about that basket or about none), a chat with the brand (its
 *                                                 shared messages) — oldest first. Each row checked as its conversation is read
 *                                                 (mayOnThread with the wall party or the group wall, and the record type's view gate);
 *                                                 the asker's name as the office reads a floor worker's (the site's PERFORMANCE gate).
 */

/** The most candidate conversations one read keeps (the queue of what waits; beyond it the list says it is partial). */
export const WAITING_READ_MAX = 1000
/** The most rows one page brings. */
export const WAITING_PAGE_MAX = 100
/** A row's first words of the message that waits. */
const EXCERPT_MAX = 160
/** The longest a waiting time reaches back (a year), as the thread head's pill. */
const REACH_DAYS = 366

type Reader = FactoryClient | CommandTx

export interface WaitingQuery {
  readonly side: WaitingSide
  /** One record type of the side only (e.g. PurchaseOrder for Purchasing › Orders). */
  readonly recordType?: string | undefined
  readonly companyId?: string | undefined
  readonly partyId?: string | undefined
  /** B-CL-004 (customers list): only these customers' conversations (a page of the list's rows); the wall per row stays below. */
  readonly partyIds?: readonly string[] | undefined
  readonly limit?: number | undefined
  readonly cursor?: string | undefined
}

/** A candidate as the grouped read returns it. */
export interface WaitingCandidate {
  readonly threadId: string
  readonly recordType: string
  readonly recordId: string
  readonly companyId: string | null
  readonly siteId: string | null
  readonly partyId: string
  readonly messageId: string
  readonly at: Date
}

// ---- the cursor: the last row's (at, threadId) ---------------------------------------------------------------------------

const encodeCursor = (row: WaitingCandidate): string => Buffer.from(JSON.stringify([row.at.toISOString(), row.threadId]), 'utf8').toString('base64url')

function decodeCursor(value: string | undefined): { at: Date; threadId: string } | null {
  if (value === undefined || value === '') return null
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown
    if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && !Number.isNaN(Date.parse(parsed[0])) && typeof parsed[1] === 'string' && isUuid(parsed[1])) return { at: new Date(parsed[0]), threadId: parsed[1] }
  } catch {
    // falls through to the refusal
  }
  throw new ValidationError('The cursor is not valid.', [{ path: 'querystring/cursor', ...inWords('Send back next as it came.', 'Ricarica l’elenco dall’inizio.') }], 'La pagina dell’elenco non va bene: ricarica l’elenco.')
}

const after = (row: WaitingCandidate, cursor: { at: Date; threadId: string } | null): boolean => !cursor || row.at > cursor.at || (row.at.getTime() === cursor.at.getTime() && row.threadId > cursor.threadId)

// ---- the read ------------------------------------------------------------------------------------------------------------

/** The side's record types this reader may list at all: it holds threads.read and the type's own view permission somewhere. */
function typesFor(actor: Actor, query: Pick<WaitingQuery, 'side' | 'recordType'>): string[] {
  if (grantsFor(actor, THREADS_READ).length === 0) return []
  // owb- po2.4 (R20): an order's conversation is also listed to a reader with orders.view.own (the rows it is on: the wall below).
  const viewable = (type: string) => grantsFor(actor, sideGateOf(type, query.side)!).length > 0 || (ORDER_THREAD_TYPES.has(type) && grantsFor(actor, ORDERS_VIEW_OWN).length > 0)
  // Session 5 (N23's open point): + a floor bridge's chat group on the CUSTOMER side (the statement keeps a bridge's group only).
  // And a sent order that Incoming holds no more (the statement leaves out the ones it holds).
  const types = [...typesOfSide(query.side), ...(query.side === 'CUSTOMER' ? CUSTOMER_TOO : [])]
  return types.filter((type) => (query.recordType === undefined || query.recordType === type) && viewable(type))
}

/** Types that wait on the CUSTOMER side only in some states, which the statement asks: a floor bridge's group (session 5), a sent order that was answered. */
const CUSTOMER_TOO: readonly string[] = [CHAT_GROUP_RECORD, REQUEST_RECORD]
const waitsOnSide = (recordType: string, side: WaitingSide, partyRoles: readonly string[]): boolean => (CUSTOMER_TOO.includes(recordType) ? side === 'CUSTOMER' : onSide(recordType, side, partyRoles))

/**
 * The conversations of the side that wait on us and that this office reader may open (see the module's head), oldest first.
 * `complete`: every candidate was read (false: more than WAITING_READ_MAX wait, the list and its count are partial).
 */
export async function waitingRowsOf(client: Reader, context: RequestContext, query: Omit<WaitingQuery, 'limit' | 'cursor'>): Promise<{ rows: WaitingCandidate[]; complete: boolean }> {
  if (context.audience !== 'office') return { rows: [], complete: true }
  const actor = actorOf(context)
  const types = typesFor(actor, query)
  if (types.length === 0) return { rows: [], complete: true }
  const companyId = query.companyId ?? null
  const partyId = query.partyId ?? null
  const partyIds = query.partyIds ? [...query.partyIds] : null // B-CL-004
  // The newest shared message of each open thread with a party (INTERNAL_NOTE never counts), kept when the customer or supplier
  // wrote it; one statement, a lateral top-1 per thread on the messages' (tenantId, threadId, at) index.
  const found = await (client as Prisma.TransactionClient).$queryRawUnsafe<{ threadId: string; recordType: string; recordId: string; companyId: string | null; siteId: string | null; partyId: string; messageId: string; at: Date }[]>(
    `SELECT t."id"::text AS "threadId", t."recordType", t."recordId"::text AS "recordId", t."companyId"::text AS "companyId",
           t."siteId"::text AS "siteId", t."partyId"::text AS "partyId", last."id"::text AS "messageId", last."at"
      FROM "Thread" t
      CROSS JOIN LATERAL (
        SELECT m."id", m."at", m."direction"
          FROM "Message" m
         WHERE m."tenantId" = t."tenantId" AND m."threadId" = t."id" AND m."direction" IN ('INBOUND', 'OUTBOUND')
           AND m."eventKey" IS NULL -- owb- po2.3: a quiet line is no reply of ours (it never takes a row off)
           AND NOT ${bareYesSql('m', 't')} -- and a yes with nothing beside it asks nothing (./bare-yes.ts)
         ORDER BY m."at" DESC, m."id" DESC
         LIMIT 1
      ) last
     WHERE t."recordType" = ANY($1::text[])
       AND t."partyId" IS NOT NULL
       AND t."status" = 'OPEN'
       AND t."doneAt" IS NULL -- B-TH-093: a conversation marked done waits on nobody
       AND t."lastMessageAt" IS NOT NULL
       AND last."direction" = 'INBOUND'
       -- Session 5 (N23's open point): a chat group waits only when it is a floor bridge (the brand wrote last in a chat with the floor).
       AND (t."recordType" <> 'ChatGroup' OR EXISTS (SELECT 1 FROM "ChatFloorBridge" b WHERE b."tenantId" = t."tenantId" AND b."groupId" = t."recordId"))
       -- A sent order: once it is answered or taken back. While it is SENT it is Incoming's row (it would count twice); a draft never sent is nobody's here.
       AND (t."recordType" <> 'PortalOrderRequest' OR EXISTS (SELECT 1 FROM "PortalOrderRequest" r WHERE r."tenantId" = t."tenantId" AND r."id" = t."recordId"
             AND (r."status"::text IN ('ACCEPTED', 'REFUSED') OR r."status"::text = 'WITHDRAWN' AND r."sentAt" IS NOT NULL)))
       AND ($2::uuid IS NULL OR t."companyId" = $2::uuid)
       AND ($3::uuid IS NULL OR t."partyId" = $3::uuid)
       AND ($4::uuid[] IS NULL OR t."partyId" = ANY($4::uuid[])) -- B-CL-004
     ORDER BY last."at" ASC, t."id" ASC
     LIMIT ${WAITING_READ_MAX + 1}`,
    types,
    companyId,
    partyId,
    partyIds,
  )
  const complete = found.length <= WAITING_READ_MAX
  const candidates = found.slice(0, WAITING_READ_MAX)
  if (candidates.length === 0) return { rows: [], complete }
  // Either-side records go by their party's roles (one read of the parties they name).
  const either = [...new Set(candidates.filter((row) => (EITHER_SIDE_TYPES as readonly string[]).includes(row.recordType)).map((row) => row.partyId))]
  const roles = new Map(either.length === 0 ? [] : (await client.party.findMany({ where: { id: { in: either } }, select: { id: true, roles: true } })).map((party) => [party.id, party.roles as string[]]))
  const scopeOf = await wallScopesOf(client, candidates)
  // owb- po2.4 (R20): an order's conversation by the designer wall (orders.view, or orders.view.own on an order the reader is on) —
  // checked here, before the page is cut.
  const wall = await orderWallFilter(client, context)
  const rows = candidates.filter((row) => {
    if (!waitsOnSide(row.recordType, query.side, roles.get(row.partyId) ?? [])) return false // session 5: + a floor bridge
    const scope = scopeOf(row)
    const gate = sideGateOf(row.recordType, query.side)
    // The designer's wall: what waits is the customer's words: a designer who does not read them has nothing that waits.
    if (gate === null || !mayOnThread(actor, THREADS_READ, row.recordType, scope) || !readsCustomerWords(actor, row.recordType, scope)) return false
    return ORDER_THREAD_TYPES.has(row.recordType) ? wall({ type: row.recordType, id: row.recordId }, scope) : can(actor, gate, scope)
  })
  return { rows, complete }
}

/** Working minutes since each row's message on its company's calendar (clock minutes without one), one calendar read per page. */
async function minutesOf(client: Reader, rows: readonly WaitingCandidate[], now: Date): Promise<Map<string, { minutes: number; calendar: boolean }>> {
  const out = new Map<string, { minutes: number; calendar: boolean }>()
  const clock = (since: Date) => Math.max(0, Math.round((now.getTime() - since.getTime()) / 60_000))
  const companies = [...new Set(rows.flatMap((row) => (row.companyId ? [row.companyId] : [])))]
  if (rows.length === 0) return out
  const today = businessDate(now)
  const oldest = businessDate(rows.reduce((min, row) => (row.at < min ? row.at : min), rows[0]!.at))
  // As the thread head's pill (owner.ts): at most a year back, two days of margin before the oldest.
  const from = daysFrom(oldest, today) > REACH_DAYS ? plusDays(today, -REACH_DAYS) : plusDays(oldest, -2)
  const calendars = companies.length === 0 ? null : await workingCalendarsFor(client as Prisma.TransactionClient, companies.map((id) => ({ scope: 'COMPANY' as const, id })), { from, to: plusDays(today, 1) })
  const reach = new Date(`${plusDays(from, 1)}T00:00:00.000Z`)
  for (const row of rows) {
    const calendar = row.companyId && calendars ? calendars.get(ownerKey({ scope: 'COMPANY', id: row.companyId }))?.calendar : undefined
    out.set(row.threadId, calendar ? { minutes: Math.max(0, Math.round(workingMinutesBetween(calendar, row.at < reach ? reach : row.at, now))), calendar: true } : { minutes: clock(row.at), calendar: false })
  }
  return out
}

const excerptOf = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > EXCERPT_MAX ? `${flat.slice(0, EXCERPT_MAX - 1)}…` : flat
}
const partyName = (party: { readonly legalName: string; readonly tradeName: string | null }): string => party.tradeName ?? party.legalName

/** GET /threads/waiting: a page of the conversations of the side that wait on us (see the module's head). */
export async function listWaiting(caller: CommandCaller, query: WaitingQuery) {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const limit = Math.min(query.limit ?? 50, WAITING_PAGE_MAX)
  const cursor = decodeCursor(query.cursor)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const { rows: all, complete } = await waitingRowsOf(client, context, query)
    const rest = all.filter((row) => after(row, cursor))
    const page = rest.slice(0, limit)
    const [parties, messages, minutes, labels] = await Promise.all([
      client.party.findMany({ where: { id: { in: [...new Set(page.map((row) => row.partyId))] } }, select: { id: true, code: true, legalName: true, tradeName: true } }),
      client.message.findMany({ where: { id: { in: page.map((row) => row.messageId) } }, select: { id: true, channel: true, authorName: true, bodyText: true } }),
      minutesOf(client, page, now),
      Promise.all(page.map((row) => recordLabelOf(client, row.recordType, row.recordId))),
    ])
    const partyOf = new Map(parties.map((party) => [party.id, party]))
    const messageOf = new Map(messages.map((message) => [message.id, message]))
    // owr-s1-2 (R18, D1 a): a waiting message deleted for everyone shows no words.
    const gone = (await deletionsOf(client, { userId: null }, page.map((row) => row.messageId))).erased
    return {
      rows: page.map((row, index) => {
        const party = partyOf.get(row.partyId)
        const message = messageOf.get(row.messageId)
        const waiting = waitingOf({ lastShared: { direction: 'INBOUND', at: row.at }, hasParty: true })!
        const spent = minutes.get(row.threadId) ?? { minutes: 0, calendar: false }
        return {
          recordType: row.recordType,
          recordId: row.recordId,
          label: labels[index] ?? `${row.recordType} ${row.recordId.slice(-6)}`,
          companyId: row.companyId,
          party: party ? { id: party.id, code: party.code, name: partyName(party) } : { id: row.partyId, code: '', name: '' },
          lastMessage: { id: row.messageId, at: toUtcIso(row.at), channel: message?.channel ?? 'EMAIL', authorName: message?.authorName ?? null, excerpt: gone.has(row.messageId) ? '' : excerptOf(message?.bodyText ?? '') },
          waiting: { since: toUtcIso(waiting.since), workingMinutes: spent.minutes, calendar: spent.calendar, amber: amberOf(waiting, spent.minutes), thresholdDays: waiting.thresholdDays },
        }
      }),
      count: all.length,
      complete,
      next: rest.length > limit && page.length > 0 ? encodeCursor(page[page.length - 1]!) : null,
    }
  })
}

// ---- session 5 (Owner round 2026-12-17, N24): the floor's questions that wait on the office ---------------------------------------------

/** The most questions one read keeps (beyond: `complete` false). */
export const FLOOR_QUESTIONS_READ_MAX = 500

export interface FloorQuestionQuery {
  readonly companyId?: string | undefined
  readonly siteId?: string | undefined
  readonly limit?: number | undefined
}

/** A question as the grouped read returns it. */
interface FloorQuestionCandidate {
  readonly messageId: string
  readonly threadId: string
  readonly at: Date
  readonly authorKind: string
  readonly authorName: string | null
  readonly bodyText: string
  readonly aboutKind: string | null
  readonly aboutId: string | null
  readonly recordType: string
  readonly recordId: string
  readonly companyId: string | null
  readonly siteId: string | null
  readonly partyId: string | null
}

/**
 * GET /threads/floor-questions (see the module's head): the floor's QUESTIONs no office person answered yet, oldest first, that this office
 * reader may open. ONE statement: each open conversation's QUESTION (a post of the floor: never an office person's own), not deleted for
 * everyone, with no message of an office person after it in the same chat (factory-domain threads/chat/floor-chat openQuestions: the
 * same rule, pure); then each row through its conversation's walls.
 */
export async function listFloorQuestions(caller: CommandCaller, query: FloorQuestionQuery = {}) {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const limit = Math.min(query.limit ?? 50, WAITING_PAGE_MAX)
  if (grantsFor(actor, THREADS_READ).length === 0) return { rows: [], count: 0, complete: true }
  const companyId = query.companyId ?? null
  const siteId = query.siteId ?? null
  return caller.withClient(async (client) => {
    const found = await (client as Prisma.TransactionClient).$queryRaw<FloorQuestionCandidate[]>`
      SELECT m."id"::text AS "messageId", m."threadId"::text AS "threadId", m."at", m."authorKind"::text AS "authorKind", m."authorName",
             m."bodyText", m."aboutKind", m."aboutId"::text AS "aboutId", t."recordType", t."recordId"::text AS "recordId",
             t."companyId"::text AS "companyId", t."siteId"::text AS "siteId", t."partyId"::text AS "partyId"
        FROM "Message" m
        JOIN "Thread" t ON t."tenantId" = m."tenantId" AND t."id" = m."threadId"
       WHERE m."floorKind" = 'QUESTION'
         AND m."authorKind" <> 'USER'
         AND t."status" = 'OPEN'
         AND (${companyId}::uuid IS NULL OR t."companyId" = ${companyId}::uuid)
         AND (${siteId}::uuid IS NULL OR t."siteId" = ${siteId}::uuid)
         AND NOT EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."tenantId" = m."tenantId" AND e."messageId" = m."id")
         AND NOT EXISTS (
           SELECT 1 FROM "Message" a
            WHERE a."tenantId" = m."tenantId" AND a."threadId" = m."threadId" AND a."authorKind" = 'USER'
              AND (a."at" > m."at" OR (a."at" = m."at" AND a."id" > m."id"))
              AND (
                (t."recordType" IN ('FloorRoom', 'TeamRoom') AND a."direction" = 'INTERNAL_NOTE' AND a."channel" = 'APP')
                OR (t."recordType" = 'WorkOrder' AND a."direction" = 'INTERNAL_NOTE' AND a."forFloor"
                    AND (a."aboutKind" IS NULL OR (a."aboutKind" = m."aboutKind" AND a."aboutId" = m."aboutId")))
                OR (t."recordType" = 'ChatGroup' AND a."audience" = 'PARTNER' AND NOT a."held")
              )
         )
       ORDER BY m."at" ASC, m."id" ASC
       LIMIT ${FLOOR_QUESTIONS_READ_MAX + 1}`
    const complete = found.length <= FLOOR_QUESTIONS_READ_MAX
    const candidates = found.slice(0, FLOOR_QUESTIONS_READ_MAX)
    if (candidates.length === 0) return { rows: [], count: 0, complete }
    const scopeOf = await wallScopesOf(client, candidates)
    const rows = candidates.filter((row) => {
      const gate = viewGateOf(row.recordType)
      const scope = scopeOf(row)
      // The designer's wall: a question in a chat with the brand is the customer's conversation too.
      return gate !== null && mayOnThread(actor, THREADS_READ, row.recordType, scope) && readsCustomerWords(actor, row.recordType, scope) && can(actor, gate, scope)
    })
    const page = rows.slice(0, limit)
    const labels = await Promise.all(page.map((row) => recordLabelOf(client, row.recordType, row.recordId)))
    // A basket's chat names its basket (its code), never more.
    const bundleIds = [...new Set(page.flatMap((row) => (row.aboutKind === 'Bundle' && row.aboutId ? [row.aboutId] : [])))]
    const codes = new Map((bundleIds.length === 0 ? [] : await client.bundle.findMany({ where: { id: { in: bundleIds } }, select: { id: true, code: true } })).map((bundle) => [bundle.id, bundle.code]))
    // Who asked, as the office reads a floor worker (B-W2b-F3: the site's PERFORMANCE gate); a station's code as it is.
    const gates = await workerGatesFor(client, page.filter((row) => row.authorKind === 'WORKER').map((row) => row.siteId))
    const now = serverClock.now()
    return {
      rows: page.map((row, index) => {
        const hidden = row.authorKind === 'WORKER' && row.recordType !== CHAT_GROUP_RECORD && !gates.at(row.siteId).open
        return {
          messageId: row.messageId,
          recordType: row.recordType,
          recordId: row.recordId,
          label: labels[index] ?? `${row.recordType} ${row.recordId.slice(-6)}`,
          companyId: row.companyId,
          siteId: row.siteId,
          basketCode: row.aboutKind === 'Bundle' && row.aboutId ? (codes.get(row.aboutId) ?? null) : null,
          authorName: hidden ? null : row.authorName,
          authorHidden: hidden,
          excerpt: excerptOf(row.bodyText),
          at: toUtcIso(row.at),
          minutes: Math.max(0, Math.round((now.getTime() - row.at.getTime()) / 60_000)),
        }
      }),
      count: rows.length,
      complete,
    }
  })
}
// ---- end session 5 N24
