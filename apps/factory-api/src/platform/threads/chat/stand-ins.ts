import { createHash } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { orderLifeOf } from '@nexus/factory-domain/sales/order-life'
import { excerptOf } from '@nexus/factory-domain/threads/rules'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { systemCallerOf } from '../../files/files'
import { kindsOfSession, partnerCallerOf, partnerReaderOf, type PartnerCaller } from '../../search/partner/session'
import type { PartnerReader } from '../../search/partner/view'
import { partnerViewOf, viewFits } from '../../search/partner/views'
import type { AttachmentView } from '../contract'
import { orderWallFilter, orderWallHolds } from '../order-wall'
import { openPartnerRecord, POST_ACTION } from '../partner/service'
import { unreadCounts } from '../reads'
import { mayOnThread, wallScopesOf, type WallScope } from '../records'
import { officeRecord } from '../threads'
import { CHAT_RECORD_TYPES, FACE_TONES, isChatRecordType, type ChatKeyView, type ChatPictureView, type ChatRecordType, type ChatTitleView, type ConversationRowView, type FaceTone, type FaceView } from './s3-contract'

/**
 * owr-s1-3 STAND-INS for server A's helpers (owr-s1-1 / owr-s1-2), built at the same time (the S1 lead's word: "if you need A's
 * helper before it lands, write the smallest local call and say so in your notes"). Every function here names the helper of A it
 * stands for. After owr-s1-1 and owr-s1-2 land, the lead (or a follow-up) points owr-s1-3's files at A's helpers and deletes this
 * file — nothing here is meant to stay. Each stand-in keeps every wall and fails CLOSED where A's part is missing:
 *
 *   - a group (ChatGroup) is read only through A's group wall inside `mayOnThread`, fed by A's resolver: until it exists a group's
 *     scope carries no `group` facts, and every stand-in here then reads NO group at all (`groupFactsOn`); the portal has no group
 *     partner view until A adds it, so it reads none either;
 *   - the face rule (S1-contract § 1 Face): office names · on the portal an office person not given to the brand (no open
 *     PartyOfficePerson row) is "The factory" (no id) · a SYSTEM, worker or nameless author is "The factory" · never a floor person.
 *     Role words are left out here (null): A's `facesOf` fills them.
 *
 * Out of reach is 404 "Chat not found." (S1-contract § 0), never 403.
 */

type Reader = FactoryClient | CommandTx

/** A chat key as the routes take it. */
export interface ChatKey {
  readonly type: ChatRecordType
  readonly id: string
}

/** A chat's thread, as the office reads its row (the portal reads the same columns but lastMessageAt). */
export interface ChatThread {
  readonly id: string
  readonly recordType: ChatRecordType
  readonly recordId: string
  readonly companyId: string | null
  readonly siteId: string | null
  readonly partyId: string | null
}

/** Who reads a chat route: an office person, or a portal person (with the tenant reads it may need AFTER its own checks). */
export type ChatReader =
  | { readonly door: 'office'; readonly caller: CommandCaller; readonly context: OfficeContext; readonly actor: Actor; readonly userId: string }
  | { readonly door: 'portal'; readonly request: FastifyRequest; readonly caller: PartnerCaller; readonly reader: PartnerReader; readonly actor: Actor; readonly userId: string; readonly partyId: string }

/** The reader of a chat route (office or portal); anyone else is refused. */
export function chatReaderOf(request: FastifyRequest | CommandCaller): ChatReader {
  const context = request.factoryContext
  if (context?.audience === 'office') return { door: 'office', caller: request as CommandCaller, context, actor: actorOf(context), userId: context.actorId }
  if (context?.audience === 'partner') {
    const fastify = request as unknown as FastifyRequest
    const caller = partnerCallerOf(fastify)
    return { door: 'portal', request: fastify, caller, reader: partnerReaderOf(fastify, caller), actor: caller.actor, userId: context.actorId, partyId: context.partyId }
  }
  throw new ForbiddenError()
}

/** The reader's own scope (office: its office client; portal: the partner scope, its party's rows). */
export function asReader<T>(reader: ChatReader, work: (client: FactoryClient) => Promise<T>): Promise<T> {
  return reader.door === 'office' ? reader.caller.withClient(work) : reader.request.withClient(work)
}

/** A read in the tenant's scope, AFTER the reader's own checks (office: its own client; portal: the tenant's system). */
export function inTenant<T>(reader: ChatReader, work: (client: FactoryClient) => Promise<T>): Promise<T> {
  return reader.door === 'office' ? reader.caller.withClient(work) : systemCallerOf(reader.request)(reader.caller.context.tenantId).withClient(work)
}

/** 404 "Chat not found." (S1-contract § 0): unknown, another customer's, a group outside D2 (a), an order behind the order wall. */
export const chatNotFound = (): NotFoundError => new NotFoundError('Chat not found.')

/** A '<recordType>:<recordId>' or a route's (type, id) as a chat key; anything else is not found. */
export function chatKeyOf(type: string, id: string): ChatKey {
  if (!isChatRecordType(type) || !isUuid(id)) throw chatNotFound()
  return { type, id }
}
export function parseChatKey(value: string): ChatKey {
  const at = value.indexOf(':')
  if (at <= 0) throw chatNotFound()
  return chatKeyOf(value.slice(0, at), value.slice(at + 1))
}
const keyText = (key: { readonly type: string; readonly id: string }): string => `${key.type}:${key.id}`

/** Stand-in check: A's group facts ride on the scope (owr-s1-1 `WallScope.group`); without them no group is read (fail closed). */
export function groupFactsOn(scope: WallScope): boolean {
  const group = (scope as { readonly group?: unknown }).group
  return typeof group === 'object' && group !== null
}

/** A deleted group's writes: 409 refusal/GROUP_DELETED (server A's words, owr-s1-1 `words.ts`). */
export const groupDeletedRefusal = (): DomainError => new DomainError('conflict', 'This group was deleted.', [{ path: 'refusal/GROUP_DELETED', message: 'This group was deleted.' }])

export interface OpenedChat {
  readonly key: ChatKey
  readonly threadId: string | null
  readonly scope: WallScope
  readonly companyId: string | null
  readonly partyId: string | null
  /** A group's row (its maker and whether it was deleted); null for other chats. */
  readonly group: { readonly createdById: string; readonly deletedAt: Date | null } | null
}

/**
 * STAND-IN for the one chat's walls server A gives every /chat/threads route (owr-s1-1): the office — threads.read over the record
 * with its wall party and A's group wall (mayOnThread), the order wall (#2209), General's own view (parties.view, a customer or
 * brand), no draft request (a draft has no office chat); the portal — the record's partner view (openPartnerRecord). A deleted
 * group is read by its D2 readers; `write` refuses it (409 GROUP_DELETED).
 */
export async function openChat(reader: ChatReader, key: ChatKey, mode: 'read' | 'write' = 'read'): Promise<OpenedChat> {
  const opened = reader.door === 'office' ? await openOfficeChat(reader, key) : await openPortalChat(reader, key)
  if (mode === 'write' && opened.group?.deletedAt) throw groupDeletedRefusal()
  return opened
}

async function openOfficeChat(reader: Extract<ChatReader, { door: 'office' }>, key: ChatKey): Promise<OpenedChat> {
  return reader.caller.withClient(async (client) => {
    let found: Awaited<ReturnType<typeof officeRecord>>
    try {
      found = await officeRecord(client, key)
    } catch (error) {
      if (error instanceof NotFoundError) throw chatNotFound()
      throw error
    }
    if (!mayOnThread(reader.actor, THREADS_READ, key.type, found.scope)) throw chatNotFound()
    if (key.type === 'ChatGroup' && !groupFactsOn(found.scope)) throw chatNotFound()
    if (!(await orderWallHolds(client, reader.context, key, found.scope))) throw chatNotFound()
    let group: OpenedChat['group'] = null
    if (key.type === 'Party') {
      const party = await client.party.findUnique({ where: { id: key.id }, select: { companyId: true, roles: true } })
      if (!party || !(party.roles as string[]).some((role) => role === 'CUSTOMER' || role === 'BRAND')) throw chatNotFound()
      if (!can(reader.actor, PARTIES_VIEW, { companyId: party.companyId, partyId: key.id })) throw chatNotFound()
    } else if (key.type === 'PortalOrderRequest') {
      const request = await client.portalOrderRequest.findUnique({ where: { id: key.id }, select: { status: true } })
      if (!request || request.status === 'DRAFT') throw chatNotFound()
    } else if (key.type === 'ChatGroup') {
      group = await client.chatGroup.findUnique({ where: { id: key.id }, select: { createdById: true, deletedAt: true } })
      if (!group) throw chatNotFound()
    }
    return { key, threadId: found.thread?.id ?? null, scope: found.scope, companyId: found.scope.companyId ?? null, partyId: found.scope.partyId ?? null, group }
  })
}

async function openPortalChat(reader: Extract<ChatReader, { door: 'portal' }>, key: ChatKey): Promise<OpenedChat> {
  return reader.request.withClient(async (client) => {
    let opened: Awaited<ReturnType<typeof openPartnerRecord>>
    try {
      opened = await openPartnerRecord(client, reader.caller, key, reader.reader)
    } catch (error) {
      if (error instanceof NotFoundError) throw chatNotFound()
      throw error
    }
    const thread = await client.thread.findFirst({ where: { recordType: key.type, recordId: key.id }, select: { id: true, partyId: true } })
    // A thread of another party never reads as this party's (row-level security keeps it out; said again here).
    if (thread && thread.partyId !== reader.partyId) throw chatNotFound()
    const group = key.type === 'ChatGroup' ? await client.chatGroup.findUnique({ where: { id: key.id }, select: { createdById: true, deletedAt: true } }) : null
    if (key.type === 'ChatGroup' && !group) throw chatNotFound()
    return { key, threadId: thread?.id ?? null, scope: { companyId: opened.scope.companyId ?? null, siteId: null, partyId: reader.partyId }, companyId: opened.scope.companyId ?? null, partyId: reader.partyId, group }
  })
}

// ---- the reader's chats (STAND-IN for server A's `readableChatThreads(client, context, { max })`, owr-s1-1) -------------------------
/** How many candidate threads one read looks at before the walls (the walls run in memory, before the cut). */
const SCOPE_CANDIDATES_MAX = 5000

/**
 * The reader's own chats WITH a message, newest first, at most `max` (S1-contract § 4: the 500 newest; `capped` when more), every
 * wall checked before the cut: office — orders behind the order wall, a SENT request with no order yet (never a draft), General of
 * a customer or brand it reaches (parties.view), a group through A's group wall, never a deleted group; portal — each record through
 * its partner view (General: its own party), never a deleted group, never a request that became an order.
 */
export async function chatScopeOf(reader: ChatReader, options: { readonly max: number }): Promise<{ threads: ChatThread[]; capped: boolean }> {
  return reader.door === 'office' ? officeScope(reader, options.max) : portalScope(reader, options.max)
}

async function officeScope(reader: Extract<ChatReader, { door: 'office' }>, max: number): Promise<{ threads: ChatThread[]; capped: boolean }> {
  return reader.caller.withClient(async (client) => {
    const found = await (client as unknown as Prisma.TransactionClient).$queryRaw<{ id: string; recordType: string; recordId: string; companyId: string | null; siteId: string | null; partyId: string | null }[]>`
      SELECT t."id"::text AS id, t."recordType", t."recordId"::text AS "recordId", t."companyId"::text AS "companyId",
             t."siteId"::text AS "siteId", t."partyId"::text AS "partyId"
        FROM "Thread" t
       WHERE t."recordType" = ANY(${[...CHAT_RECORD_TYPES]}::text[])
         AND t."lastMessageAt" IS NOT NULL
       ORDER BY t."lastMessageAt" DESC, t."id" DESC
       LIMIT ${SCOPE_CANDIDATES_MAX + 1}`
    const candidates = found.slice(0, SCOPE_CANDIDATES_MAX) as ChatThread[]
    const more = found.length > SCOPE_CANDIDATES_MAX
    if (candidates.length === 0) return { threads: [], capped: false }
    const scopeOf = await wallScopesOf(client, candidates)
    const wall = await orderWallFilter(client, reader.context)
    const idsOf = (type: ChatRecordType) => candidates.filter((thread) => thread.recordType === type).map((thread) => thread.recordId)
    const requests = new Map((idsOf('PortalOrderRequest').length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: idsOf('PortalOrderRequest') } }, select: { id: true, status: true, salesOrderId: true } }) : []).map((row) => [row.id, row]))
    const parties = new Map((idsOf('Party').length > 0 ? await client.party.findMany({ where: { id: { in: idsOf('Party') } }, select: { id: true, companyId: true, roles: true } }) : []).map((row) => [row.id, row]))
    const groups = new Map((idsOf('ChatGroup').length > 0 ? await client.chatGroup.findMany({ where: { id: { in: idsOf('ChatGroup') } }, select: { id: true, deletedAt: true } }) : []).map((row) => [row.id, row]))
    const readable = candidates.filter((thread) => {
      const scope = scopeOf(thread)
      if (!mayOnThread(reader.actor, THREADS_READ, thread.recordType, scope)) return false
      switch (thread.recordType) {
        case 'SalesOrder':
          return wall({ type: thread.recordType, id: thread.recordId }, scope)
        case 'PortalOrderRequest': {
          const request = requests.get(thread.recordId)
          return request !== undefined && request.status === 'SENT' && request.salesOrderId === null && wall({ type: thread.recordType, id: thread.recordId }, scope)
        }
        case 'Party': {
          const party = parties.get(thread.recordId)
          return party !== undefined && (party.roles as string[]).some((role) => role === 'CUSTOMER' || role === 'BRAND') && can(reader.actor, PARTIES_VIEW, { companyId: party.companyId, partyId: party.id })
        }
        case 'ChatGroup': {
          const group = groups.get(thread.recordId)
          return group !== undefined && group.deletedAt === null && groupFactsOn(scope)
        }
        default:
          return false
      }
    })
    return { threads: readable.slice(0, max), capped: readable.length > max || more }
  })
}

async function portalScope(reader: Extract<ChatReader, { door: 'portal' }>, max: number): Promise<{ threads: ChatThread[]; capped: boolean }> {
  return reader.request.withClient(async (client) => {
    // The party's threads by their newest shared message that is no quiet line (row-level security: its own party's only).
    const newest = await (client as unknown as Prisma.TransactionClient).$queryRaw<{ threadId: string; at: Date }[]>`
      SELECT m."threadId"::text AS "threadId", max(m."at") AS at
        FROM "Message" m
       WHERE m."audience" = 'PARTNER' AND m."eventKey" IS NULL
       GROUP BY m."threadId"
       ORDER BY max(m."at") DESC
       LIMIT ${SCOPE_CANDIDATES_MAX + 1}`
    const more = newest.length > SCOPE_CANDIDATES_MAX
    const order = new Map(newest.slice(0, SCOPE_CANDIDATES_MAX).map((row, index) => [row.threadId, index]))
    if (order.size === 0) return { threads: [], capped: false }
    const rows = await client.thread.findMany({ where: { id: { in: [...order.keys()] }, recordType: { in: [...CHAT_RECORD_TYPES] } }, select: { id: true, recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } })
    const threads = (rows as ChatThread[]).filter((thread) => thread.partyId === reader.partyId).sort((a, b) => order.get(a.id)! - order.get(b.id)!)
    const kinds = await kindsOfSession(client, reader.caller)
    const opens = new Set<string>()
    for (const type of new Set(threads.map((thread) => thread.recordType))) {
      const view = partnerViewOf(type)
      if (!view || !viewFits(view, kinds)) continue
      const ids = threads.filter((thread) => thread.recordType === type).map((thread) => thread.recordId)
      for (const record of await view.read(client, ids, reader.reader)) {
        if (can(reader.actor, THREADS_READ, { companyId: record.companyId, partyId: reader.partyId })) opens.add(`${type}:${record.id}`)
      }
    }
    const idsOf = (type: ChatRecordType) => threads.filter((thread) => thread.recordType === type).map((thread) => thread.recordId)
    const deleted = new Set((idsOf('ChatGroup').length > 0 ? await client.chatGroup.findMany({ where: { id: { in: idsOf('ChatGroup') }, deletedAt: { not: null } }, select: { id: true } }) : []).map((row) => row.id))
    const madeOrders = new Set((idsOf('PortalOrderRequest').length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: idsOf('PortalOrderRequest') }, salesOrderId: { not: null } }, select: { id: true } }) : []).map((row) => row.id))
    const readable = threads.filter((thread) => opens.has(keyText({ type: thread.recordType, id: thread.recordId })) && !deleted.has(thread.recordId) && !madeOrders.has(thread.recordId))
    return { threads: readable.slice(0, max), capped: readable.length > max || more }
  })
}

// ---- the faces (STAND-IN for server A's `facesOf(client, reader, userIds)`, owr-s1-1 fd/threads/chat/faces.ts + th/chat/faces.ts) --
/** The one key of every hidden face in one answer: hidden faces collapse to one "The factory" (S1-contract § 4 `from`). */
export const HIDDEN_FACE_KEY = 'factory:0'

const hashOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
/** A stable tone per person (never slate: that is the hidden face's). */
export const toneOf = (seed: string): FaceTone => FACE_TONES[parseInt(hashOf(seed).slice(0, 8), 16) % 8]!
/** One or two initials of a name. */
export function lettersOf(name: string | null): string {
  const words = (name ?? '').trim().split(/\s+/).filter((word) => word.length > 0)
  const letters = words.slice(0, 2).map((word) => word[0]!.toUpperCase()).join('')
  return letters.length > 0 ? letters : 'F'
}

/** "The factory": no id, no name (S1-contract § 1: the web draws the words). */
export function hiddenFace(company: string | null): FaceView {
  return { key: HIDDEN_FACE_KEY, userId: null, name: null, side: 'FACTORY', role: null, company, letters: 'F', tone: 'slate', hidden: true, you: false }
}

/** A customer's sender with no account of ours (a mail): named as the mail named them, no id; the key from the name. */
export function senderFace(name: string | null, company: string | null): FaceView {
  const key = `c:${hashOf((name ?? '').toLowerCase()).slice(0, 16)}`
  return { key, userId: null, name, side: 'CUSTOMER', role: null, company, letters: lettersOf(name), tone: toneOf(key), hidden: false, you: false }
}

/** The key a sender face gets for a name (search's `from` filter reads the same in SQL). */
export const senderKeyHash = (key: string): string | null => (/^c:[0-9a-f]{16}$/.test(key) ? key.slice(2) : null)

/** The factory's company name as the portal reader sees it (the face's `company` on the portal). */
const factoryName = (reader: ChatReader): string | null => (reader.door === 'portal' ? reader.caller.session.company.name : null)

/**
 * The faces of these people for the reader (tenant reads AFTER the reader's checks): office — every name, a customer's person with
 * its customer's name; portal — its own party's people by name, an office person only when given to the brand (an open
 * PartyOfficePerson row), else "The factory"; a person of another customer never gets a face (left out: callers draw "The factory").
 */
export async function facesOf(reader: ChatReader, userIds: readonly string[]): Promise<Map<string, FaceView>> {
  const ids = [...new Set(userIds.filter((id) => isUuid(id)))]
  const out = new Map<string, FaceView>()
  if (ids.length === 0) return out
  return inTenant(reader, async (client) => {
    const users = await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, audience: true, partyId: true } })
    const partyIds = [...new Set(users.flatMap((user) => (user.partyId ? [user.partyId] : [])))]
    const parties = new Map(reader.door === 'office' && partyIds.length > 0 ? (await client.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, legalName: true, tradeName: true } })).map((party) => [party.id, party.tradeName?.trim() || party.legalName] as const) : [])
    const pooled = reader.door === 'portal' ? new Set((await client.partyOfficePerson.findMany({ where: { partyId: reader.partyId, endedAt: null, userId: { in: ids } }, select: { userId: true } })).map((row) => row.userId)) : null
    for (const user of users) {
      const named = (side: 'FACTORY' | 'CUSTOMER', company: string | null): FaceView => ({ key: `u:${user.id}`, userId: user.id, name: user.displayName, side, role: null, company, letters: lettersOf(user.displayName), tone: toneOf(user.id), hidden: false, you: user.id === reader.userId })
      if (user.audience === 'OFFICE') {
        if (pooled !== null && !pooled.has(user.id)) out.set(user.id, hiddenFace(factoryName(reader)))
        else out.set(user.id, named('FACTORY', factoryName(reader)))
      } else if (reader.door === 'office') {
        out.set(user.id, named('CUSTOMER', user.partyId ? (parties.get(user.partyId) ?? null) : null))
      } else if (user.partyId === reader.partyId) {
        out.set(user.id, named('CUSTOMER', null))
      }
    }
    return out
  })
}

/** A message as the face reads it (office rows carry authorId; a portal read never selects it). */
export interface AuthoredRow {
  readonly id: string
  readonly authorKind: string
  readonly authorName: string | null
  readonly channel: string
  readonly authorId?: string | null
}

/**
 * Each message's author as a face: an office person by its id (the portal's: read in the tenant's scope), a portal post by who
 * posted it (its audit row: a portal post carries no author id), a mail sender by the mail's name, and "The factory" for a SYSTEM
 * line, a floor worker or anyone the reader may not name.
 */
export async function messageFacesOf(reader: ChatReader, rows: readonly AuthoredRow[]): Promise<Map<string, FaceView>> {
  const out = new Map<string, FaceView>()
  if (rows.length === 0) return out
  const users = rows.filter((row) => row.authorKind === 'USER')
  const posts = rows.filter((row) => row.authorKind === 'PARTY' && row.channel === 'PORTAL')
  const { authorOf, posterOf } = await inTenant(reader, async (client) => {
    const unknown = users.filter((row) => row.authorId === undefined).map((row) => row.id)
    const read = unknown.length > 0 ? await client.message.findMany({ where: { id: { in: unknown } }, select: { id: true, authorId: true } }) : []
    const authorOf = new Map<string, string | null>([...users.filter((row) => row.authorId !== undefined).map((row) => [row.id, row.authorId ?? null] as const), ...read.map((row) => [row.id, row.authorId] as const)])
    const audits = posts.length > 0 ? await client.auditLog.findMany({ where: { recordType: 'Message', recordId: { in: posts.map((row) => row.id) }, action: POST_ACTION }, select: { recordId: true, actorId: true } }) : []
    return { authorOf, posterOf: new Map(audits.flatMap((row) => (row.actorId ? [[row.recordId, row.actorId] as const] : []))) }
  })
  const faces = await facesOf(reader, [...authorOf.values(), ...posterOf.values()].filter((id): id is string => typeof id === 'string'))
  const company = factoryName(reader)
  for (const row of rows) {
    if (row.authorKind === 'USER') {
      const id = authorOf.get(row.id)
      out.set(row.id, (id ? faces.get(id) : undefined) ?? hiddenFace(company))
    } else if (row.authorKind === 'PARTY') {
      const id = posterOf.get(row.id)
      out.set(row.id, (id ? faces.get(id) : undefined) ?? senderFace(row.authorName, null))
    } else {
      out.set(row.id, hiddenFace(company))
    }
  }
  return out
}

// ---- the people of a chat (STAND-IN for server A's `chatPeople(caller, key)`, owr-s1-1 th/chat/people.ts) ----------------------
/**
 * Who is in a chat (tenant reads, AFTER the reader opened the chat): an order — the office followers of the order and of the request
 * it came from (or the order its request became), and its portal people (OrderPortalPerson, open); a group — its open members;
 * General — the party's active portal people and the office people given to it (the pool). `mentionable`: not the reader, and not a
 * hidden face (on the portal an office person outside the pool is "The factory": never offered, never named).
 */
export async function chatPeopleOf(reader: ChatReader, key: ChatKey, partyId: string | null): Promise<{ people: Set<string>; mentionable: Set<string> }> {
  const people = await inTenant(reader, (client) => peopleOfChat(client, key, partyId))
  const pooled = reader.door === 'portal' ? await inTenant(reader, async (client) => new Set((await client.partyOfficePerson.findMany({ where: { partyId: reader.partyId, endedAt: null }, select: { userId: true } })).map((row) => row.userId))) : null
  const audiences = await inTenant(reader, async (client) => new Map((people.size > 0 ? await client.user.findMany({ where: { id: { in: [...people] } }, select: { id: true, audience: true } }) : []).map((row) => [row.id, row.audience] as const)))
  const mentionable = new Set([...people].filter((id) => id !== reader.userId && (pooled === null || audiences.get(id) !== 'OFFICE' || pooled.has(id))))
  return { people, mentionable }
}

/** The people of one chat (see chatPeopleOf), as user ids. */
export async function peopleOfChat(client: Reader, key: ChatKey, partyId: string | null): Promise<Set<string>> {
  const out = new Set<string>()
  if (key.type === 'ChatGroup') {
    for (const row of await client.chatGroupMember.findMany({ where: { groupId: key.id, endedAt: null }, select: { userId: true } })) out.add(row.userId)
    return out
  }
  if (key.type === 'Party') {
    for (const row of await client.user.findMany({ where: { audience: 'PARTNER', partyId: key.id, status: 'ACTIVE' }, select: { id: true } })) out.add(row.id)
    for (const row of await client.partyOfficePerson.findMany({ where: { partyId: key.id, endedAt: null }, select: { userId: true } })) out.add(row.userId)
    return out
  }
  // An order and its request, both ways (the request it came from, the order the request became).
  const refs: { type: string; id: string }[] = [{ type: key.type, id: key.id }]
  if (key.type === 'SalesOrder') for (const row of await client.portalOrderRequest.findMany({ where: { salesOrderId: key.id }, select: { id: true } })) refs.push({ type: 'PortalOrderRequest', id: row.id })
  else {
    const request = await client.portalOrderRequest.findUnique({ where: { id: key.id }, select: { salesOrderId: true } })
    if (request?.salesOrderId) refs.push({ type: 'SalesOrder', id: request.salesOrderId })
  }
  const where = refs.map((ref) => ({ recordType: ref.type, recordId: ref.id }))
  for (const row of await client.recordFollower.findMany({ where: { OR: where, partyId: null }, select: { userId: true } })) out.add(row.userId)
  for (const row of await client.orderPortalPerson.findMany({ where: { OR: where, endedAt: null, ...(partyId ? { partyId } : {}) }, select: { userId: true } })) out.add(row.userId)
  return out
}

/** The chats a person is in by name (the people rule above, the other way round), as `type:id` keys. */
export async function chatsOfPerson(client: Reader, userId: string): Promise<Set<string>> {
  const out = new Set<string>()
  const user = await client.user.findUnique({ where: { id: userId }, select: { audience: true, partyId: true, status: true } })
  if (!user) return out
  for (const row of await client.chatGroupMember.findMany({ where: { userId, endedAt: null }, select: { groupId: true } })) out.add(`ChatGroup:${row.groupId}`)
  if (user.audience === 'PARTNER' && user.partyId) out.add(`Party:${user.partyId}`)
  if (user.audience === 'OFFICE') for (const row of await client.partyOfficePerson.findMany({ where: { userId, endedAt: null }, select: { partyId: true } })) out.add(`Party:${row.partyId}`)
  const orders: { recordType: string; recordId: string }[] = [
    ...(user.audience === 'OFFICE' ? await client.recordFollower.findMany({ where: { userId, partyId: null, recordType: { in: ['SalesOrder', 'PortalOrderRequest'] } }, select: { recordType: true, recordId: true } }) : []),
    ...(await client.orderPortalPerson.findMany({ where: { userId, endedAt: null }, select: { recordType: true, recordId: true } })),
  ]
  for (const row of orders) out.add(`${row.recordType}:${row.recordId}`)
  // An order's people are its request's too (and the other way round).
  const requestIds = orders.filter((row) => row.recordType === 'PortalOrderRequest').map((row) => row.recordId)
  const orderIds = orders.filter((row) => row.recordType === 'SalesOrder').map((row) => row.recordId)
  if (requestIds.length > 0) for (const row of await client.portalOrderRequest.findMany({ where: { id: { in: requestIds }, salesOrderId: { not: null } }, select: { salesOrderId: true } })) out.add(`SalesOrder:${row.salesOrderId}`)
  if (orderIds.length > 0) for (const row of await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: orderIds } }, select: { id: true } })) out.add(`PortalOrderRequest:${row.id}`)
  return out
}

// ---- a chat's title facts, picture, life and rows (STAND-IN for server A's `conversationRowOf(...)`, owr-s1-1) --------------------
export interface ChatFacts {
  readonly key: ChatKeyView
  readonly kind: 'ORDER' | 'GENERAL' | 'GROUP'
  readonly title: ChatTitleView
  readonly picture: ChatPictureView
  readonly life: ConversationRowView['life']
  readonly memberCount: number | null
  readonly companyId: string | null
  readonly party: { readonly id: string; readonly name: string } | null
  /** A group's maker (the profile's "Made by"). */
  readonly madeById: string | null
}

const NO_TITLE: ChatTitleView = Object.freeze({ ref: null, customerSeq: null, subject: null, groupName: null, customerName: null, companyName: null })

/**
 * The facts of these chats as the reader may see them (read in the reader's own scope — the portal's partner scope reads only its
 * own party's orders, requests, party and groups): office — the order's number, the customer's name; portal — "Your order <n>"
 * (customerSeq), the factory's name on General. No price, ever.
 */
export async function chatFactsOf(reader: ChatReader, keys: readonly ChatKey[]): Promise<Map<string, ChatFacts>> {
  const out = new Map<string, ChatFacts>()
  if (keys.length === 0) return out
  const office = reader.door === 'office'
  const idsOf = (type: ChatRecordType) => [...new Set(keys.filter((key) => key.type === type).map((key) => key.id))]
  const read = await asReader(reader, async (client) => {
    const orders = idsOf('SalesOrder').length > 0 ? await client.salesOrder.findMany({ where: { id: { in: idsOf('SalesOrder') } }, select: { id: true, companyId: true, partyId: true, number: true, customerSeq: true, status: true, pictureFileId: true } }) : []
    const fromRequests = orders.length > 0 ? await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: orders.map((order) => order.id) } }, select: { salesOrderId: true, subject: true } }) : []
    const requests = idsOf('PortalOrderRequest').length > 0 ? await client.portalOrderRequest.findMany({ where: { id: { in: idsOf('PortalOrderRequest') } }, select: { id: true, companyId: true, partyId: true, number: true, subject: true, status: true, pictureFileId: true } }) : []
    const groups = idsOf('ChatGroup').length > 0 ? await client.chatGroup.findMany({ where: { id: { in: idsOf('ChatGroup') } }, select: { id: true, companyId: true, partyId: true, name: true, tone: true, icon: true, photoFileId: true, createdById: true } }) : []
    const members = groups.length > 0 ? await client.chatGroupMember.findMany({ where: { groupId: { in: groups.map((group) => group.id) }, endedAt: null }, select: { groupId: true } }) : []
    const partyIds = [...new Set([...orders.map((row) => row.partyId), ...requests.map((row) => row.partyId), ...groups.map((row) => row.partyId), ...idsOf('Party')])]
    const parties = partyIds.length > 0 ? await client.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, companyId: true, legalName: true, tradeName: true } }) : []
    return { orders, fromRequests, requests, groups, members, parties }
  })
  const partyOf = new Map(read.parties.map((party) => [party.id, { id: party.id, name: party.tradeName?.trim() || party.legalName, companyId: party.companyId }] as const))
  const subjectOf = new Map(read.fromRequests.map((row) => [row.salesOrderId!, row.subject] as const))
  const countOf = new Map<string, number>()
  for (const row of read.members) countOf.set(row.groupId, (countOf.get(row.groupId) ?? 0) + 1)
  const company = factoryName(reader)
  for (const order of read.orders) {
    const party = partyOf.get(order.partyId) ?? null
    const life = orderLifeOf({ order: { status: order.status } })
    out.set(`SalesOrder:${order.id}`, {
      key: { recordType: 'SalesOrder', recordId: order.id },
      kind: 'ORDER',
      title: { ...NO_TITLE, ref: office ? order.number : null, customerSeq: order.customerSeq, subject: subjectOf.get(order.id) ?? null, customerName: office ? (party?.name ?? null) : null },
      picture: { kind: 'ORDER', recordType: 'SalesOrder', recordId: order.id, fileId: order.pictureFileId },
      life: { life: life.life, note: life.note?.kind ?? null },
      memberCount: null,
      companyId: order.companyId,
      party: party ? { id: party.id, name: party.name } : null,
      madeById: null,
    })
  }
  for (const request of read.requests) {
    const party = partyOf.get(request.partyId) ?? null
    const life = orderLifeOf({ request: { status: request.status } })
    out.set(`PortalOrderRequest:${request.id}`, {
      key: { recordType: 'PortalOrderRequest', recordId: request.id },
      kind: 'ORDER',
      title: { ...NO_TITLE, ref: office ? request.number : null, subject: request.subject, customerName: office ? (party?.name ?? null) : null },
      picture: { kind: 'ORDER', recordType: 'PortalOrderRequest', recordId: request.id, fileId: request.pictureFileId },
      life: { life: life.life, note: life.note?.kind ?? null },
      memberCount: null,
      companyId: request.companyId,
      party: party ? { id: party.id, name: party.name } : null,
      madeById: null,
    })
  }
  for (const id of idsOf('Party')) {
    const party = partyOf.get(id)
    if (!party) continue
    out.set(`Party:${id}`, {
      key: { recordType: 'Party', recordId: id },
      kind: 'GENERAL',
      title: { ...NO_TITLE, customerName: office ? party.name : null, companyName: office ? null : company },
      picture: { kind: 'GENERAL', letters: lettersOf(office ? party.name : company) },
      life: null,
      memberCount: null,
      companyId: party.companyId,
      party: { id: party.id, name: party.name },
      madeById: null,
    })
  }
  for (const group of read.groups) {
    const party = partyOf.get(group.partyId) ?? null
    out.set(`ChatGroup:${group.id}`, {
      key: { recordType: 'ChatGroup', recordId: group.id },
      kind: 'GROUP',
      title: { ...NO_TITLE, groupName: group.name, customerName: office ? (party?.name ?? null) : null },
      picture: { kind: 'GROUP', tone: group.tone as Extract<ChatPictureView, { kind: 'GROUP' }>['tone'], icon: group.icon as Extract<ChatPictureView, { kind: 'GROUP' }>['icon'], photoFileId: group.photoFileId },
      life: null,
      memberCount: countOf.get(group.id) ?? 0,
      companyId: group.companyId,
      party: party ? { id: party.id, name: party.name } : null,
      madeById: group.createdById,
    })
  }
  return out
}

/**
 * The conversation rows of these chats (S1-contract § 1 ConversationRow) for the reader: the facts above, the newest line it may
 * read (never a quiet line; a message deleted for everyone is DELETED with no words; one hidden for the reader is skipped), its
 * unread count (POST /threads/unread's rule) and whether an unread message names it (the @ badge).
 */
export async function chatRowsOf(reader: ChatReader, threads: readonly ChatThread[], visibleFiles: (fileIds: readonly string[]) => Promise<ReadonlyMap<string, AttachmentView>>): Promise<ConversationRowView[]> {
  if (threads.length === 0) return []
  const keys = threads.map((thread) => ({ type: thread.recordType, id: thread.recordId }))
  const facts = await chatFactsOf(reader, keys)
  const ids = threads.map((thread) => thread.id)
  const portal = reader.door === 'portal'
  const lasts = await asReader(reader, (client) =>
    (client as unknown as Prisma.TransactionClient).$queryRaw<{ id: string; threadId: string; at: Date; authorKind: string; authorName: string | null; channel: string; direction: string; bodyText: string; attachmentFileIds: string[]; erased: boolean }[]>`
      SELECT DISTINCT ON (m."threadId") m."id"::text AS id, m."threadId"::text AS "threadId", m."at", m."authorKind"::text AS "authorKind",
             m."authorName", m."channel"::text AS channel, m."direction"::text AS direction, m."bodyText",
             m."attachmentFileIds"::text[] AS "attachmentFileIds",
             EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."messageId" = m."id") AS erased
        FROM "Message" m
       WHERE m."threadId" = ANY(${ids}::uuid[])
         AND m."eventKey" IS NULL
         AND (${portal}::boolean = false OR m."audience" = 'PARTNER')
         AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."messageId" = m."id" AND h."userId" = ${reader.userId}::uuid)
       ORDER BY m."threadId", m."at" DESC, m."id" DESC`,
  )
  const lastOf = new Map(lasts.map((row) => [row.threadId, row] as const))
  const faces = await messageFacesOf(reader, lasts.filter((row) => !row.erased))
  const files = await visibleFiles(lasts.filter((row) => !row.erased).flatMap((row) => row.attachmentFileIds.slice(0, 1)))
  const unread = new Map((await unreadCounts(reader.door === 'office' ? reader.caller : (reader.request as unknown as CommandCaller), keys.slice(0, 200))).counts.map((count) => [`${count.recordType}:${count.recordId}`, count.newCount] as const))
  const mentioned = await mentionedThreads(reader, ids)
  return threads.flatMap((thread) => {
    const key = keyText({ type: thread.recordType, id: thread.recordId })
    const fact = facts.get(key)
    if (!fact) return []
    const last = lastOf.get(thread.id)
    const face = last ? faces.get(last.id) : undefined
    const file = last && !last.erased ? files.get(last.attachmentFileIds[0] ?? '') : undefined
    const kind = !last ? null : last.erased ? 'DELETED' : last.authorKind === 'SYSTEM' ? 'SYSTEM' : file ? (file.kind === 'PHOTO' ? 'PHOTO' : file.kind === 'AUDIO' ? 'VOICE' : 'FILE') : 'TEXT'
    const row: ConversationRowView = {
      key: fact.key,
      threadId: thread.id,
      ...(portal ? {} : { companyId: fact.companyId, party: fact.party ? { id: fact.party.id, name: fact.party.name } : null }),
      kind: fact.kind,
      title: fact.title,
      picture: fact.picture,
      life: fact.life,
      memberCount: fact.memberCount,
      last: last && kind
        ? {
            messageId: last.id,
            at: toUtcIso(last.at),
            author: { name: last.erased ? null : (face?.name ?? null), you: face?.you ?? false, hidden: last.erased ? false : (face?.hidden ?? true) },
            kind,
            excerpt: last.erased ? null : excerptOf(last.bodyText, 120),
            fileName: kind === 'FILE' && file && file.locked === undefined ? file.originalName : null,
          }
        : null,
      unread: unread.get(key) ?? 0,
      mentioned: mentioned.has(thread.id),
    }
    return [row]
  })
}

/** The threads among these where an unread message names the reader (a ChatMention; the office also its notes' MessageMention). */
export async function mentionedThreads(reader: ChatReader, threadIds: readonly string[]): Promise<Set<string>> {
  if (threadIds.length === 0) return new Set()
  const rows = await asReader(reader, (client) =>
    reader.door === 'office'
      ? (client as unknown as Prisma.TransactionClient).$queryRaw<{ threadId: string }[]>`
          SELECT DISTINCT x."threadId"::text AS "threadId"
            FROM (SELECT c."threadId", c."messageId" FROM "ChatMention" c WHERE c."userId" = ${reader.userId}::uuid AND c."threadId" = ANY(${[...threadIds]}::uuid[])
                  UNION ALL
                  SELECT mm."threadId", mm."messageId" FROM "MessageMention" mm WHERE mm."userId" = ${reader.userId}::uuid AND mm."threadId" = ANY(${[...threadIds]}::uuid[])) x
            JOIN "Message" m ON m."id" = x."messageId"
            LEFT JOIN "ThreadRead" r ON r."threadId" = x."threadId" AND r."userId" = ${reader.userId}::uuid
            LEFT JOIN "Message" seen ON seen."id" = r."lastReadMessageId"
           WHERE seen."id" IS NULL OR (m."at", m."id") > (seen."at", seen."id")`
      : (client as unknown as Prisma.TransactionClient).$queryRaw<{ threadId: string }[]>`
          SELECT DISTINCT c."threadId"::text AS "threadId"
            FROM "ChatMention" c
            JOIN "Message" m ON m."id" = c."messageId"
            LEFT JOIN "ThreadRead" r ON r."threadId" = c."threadId" AND r."userId" = ${reader.userId}::uuid
            LEFT JOIN "Message" seen ON seen."id" = r."lastReadMessageId"
           WHERE c."userId" = ${reader.userId}::uuid AND c."threadId" = ANY(${[...threadIds]}::uuid[])
             AND (seen."id" IS NULL OR (m."at", m."id") > (seen."at", seen."id"))`,
  )
  return new Set(rows.map((row) => row.threadId))
}

