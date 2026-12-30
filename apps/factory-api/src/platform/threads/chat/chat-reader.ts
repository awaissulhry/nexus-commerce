import { ACCOUNT_RIGHTS, accountKindOf } from '@nexus/factory-domain/threads/chat/account'
import { createHash } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { isChatRecordType, type ChatRecordType } from '@nexus/factory-domain/threads/chat/conversations'
import { hiddenFace, lettersOf, toneOf, type Face, type FaceReader } from '@nexus/factory-domain/threads/chat/faces'
import { CHAT_WORDS } from '@nexus/factory-domain/threads/chat/words'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { kindsOfSession, partnerCallerOf, partnerReaderOf, type PartnerCaller } from '../../search/partner/session'
import type { PartnerReader } from '../../search/partner/view'
import { orderWallHolds } from '../order-wall'
import { openPartnerRecord, POST_ACTION } from '../partner/service'
import { mayOnThread, type WallScope } from '../records'
import { officeRecord } from '../threads'
import { conversationRowsOf, officeRowReader, portalChatThreads, portalRowReader, readableChatThreads, unreadOf, type ChatRef, type ChatThread, type ConversationRow } from './conversations'
import { facesOf, type FaceBook } from './faces'
import { floorMemberFacesOf } from './faces' // session 5 N23: a floor person of a chat with the floor, by their shown name

/**
 * owr-s1-3 (S1 the chat, server B): how owr-s1-3's routes (search, voice, small previews, profiles, mentions) read a chat, on server A's
 * helpers (owr-s1-1): the chat list's scope (`readableChatThreads`, `portalChatThreads`), its rows (`conversationRowsOf` with `unreadOf`),
 * THE face rule (`facesOf`), the group wall inside `mayOnThread` (fed by A's ChatGroup resolver and `wallScopesOf`). What is owr-s1-3's
 * own here: the reader of a route (office or portal), the ONE chat's walls of a /chat/threads/:type/:id route (A's people read holds the
 * same walls inline; no helper of A's opens a chat alone), and the face of a message's author (a portal post's author is its audit row).
 *
 *   openChat   office — threads.read over the record with its wall party and the group wall (mayOnThread), the order wall (#2209),
 *              General only of a CUSTOMER/BRAND party the reader may view (parties.view), never a draft request (a draft has no
 *              office chat); portal — the record's partner view (openPartnerRecord; a group's view keeps the group wall). Out of
 *              reach = 404 "Chat not found." (never 403). A deleted group is out of reach for everyone (owr-s1-l48: the group wall).
 */

/** A chat key as the routes take it. */
export interface ChatKey {
  readonly type: ChatRecordType
  readonly id: string
}

/** Who reads a chat route: an office person, or a portal person (with the person's tenant reads AFTER its own checks). */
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

/** A read in the tenant's scope AFTER the reader's own checks (office: its own client; portal: the person's tenant read, as A's reads). */
export function inTenant<T>(reader: ChatReader, work: (client: FactoryClient) => Promise<T>): Promise<T> {
  return reader.door === 'office' ? reader.caller.withClient(work) : reader.reader.inTenant(work)
}

/** The language of the reader's refusals: the office's are English (as every office refusal), the portal's the person's. */
export const localeOf = (reader: ChatReader): string | null => (reader.door === 'portal' ? reader.caller.session.person.locale : 'en')

/** 404 "Chat not found." (S1-contract § 0). */
export const chatNotFound = (): NotFoundError => new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)


/** A route's (type, id) or a '<recordType>:<recordId>' as a chat key; anything else is not found. */
export function chatKeyOf(type: string, id: string): ChatKey {
  if (!isChatRecordType(type) || !isUuid(id)) throw chatNotFound()
  return { type, id }
}
export function parseChatKey(value: string): ChatKey {
  const at = value.indexOf(':')
  if (at <= 0) throw chatNotFound()
  return chatKeyOf(value.slice(0, at), value.slice(at + 1))
}

export interface OpenedChat {
  readonly key: ChatKey
  readonly threadId: string | null
  readonly scope: WallScope
  readonly companyId: string | null
  readonly partyId: string | null
  /** A group's row (its maker, its deleted mark, its version); null for other chats. */
  readonly group: { readonly createdById: string; readonly deletedAt: Date | null; readonly version: number } | null
}

/** The ONE chat's walls of an owr-s1-3 route (see the file's head). */
export async function openChat(reader: ChatReader, key: ChatKey): Promise<OpenedChat> {
  return reader.door === 'office' ? openOfficeChat(reader, key) : openPortalChat(reader, key)
}

const GROUP_ROW = { createdById: true, deletedAt: true, version: true } as const

async function openOfficeChat(reader: Extract<ChatReader, { door: 'office' }>, key: ChatKey): Promise<OpenedChat> {
  return reader.caller.withClient(async (client) => {
    let found: Awaited<ReturnType<typeof officeRecord>>
    try {
      found = await officeRecord(client, key)
    } catch (error) {
      if (error instanceof NotFoundError) throw chatNotFound()
      throw error
    }
    // The group wall rides on mayOnThread (A's ChatGroup resolver and wallScopesOf give the scope its group's facts).
    if (!mayOnThread(reader.actor, THREADS_READ, key.type, found.scope)) throw chatNotFound()
    if (!(await orderWallHolds(client, reader.context, key, found.scope))) throw chatNotFound()
    let group: OpenedChat['group'] = null
    if (key.type === 'Party') {
      const party = await client.party.findFirst({ where: { id: key.id }, select: { companyId: true, roles: true } })
      const kind = party ? accountKindOf(party.roles) : null
      if (!party || !kind || !can(reader.actor, ACCOUNT_RIGHTS[kind], { companyId: party.companyId, partyId: key.id })) throw chatNotFound()
    } else if (key.type === 'PortalOrderRequest') {
      const request = await client.portalOrderRequest.findUnique({ where: { id: key.id }, select: { status: true } })
      if (!request || request.status === 'DRAFT') throw chatNotFound()
    } else if (key.type === 'ChatGroup') {
      group = await client.chatGroup.findUnique({ where: { id: key.id }, select: GROUP_ROW })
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
    const group = key.type === 'ChatGroup' ? await client.chatGroup.findUnique({ where: { id: key.id }, select: GROUP_ROW }) : null
    if (key.type === 'ChatGroup' && !group) throw chatNotFound()
    const companyId = opened.scope.companyId ?? null
    return { key, threadId: thread?.id ?? null, scope: { companyId, siteId: null, partyId: reader.partyId }, companyId, partyId: reader.partyId, group }
  })
}

// ---- server A's scope and rows, for either door ----------------------------------------------------------------------------------

/** The reader's chats with a message, newest first, at most `max` (server A's readableChatThreads / portalChatThreads). */
export async function chatThreadsOf(reader: ChatReader, options: { readonly max: number }): Promise<{ threads: ChatThread[]; capped: boolean }> {
  if (reader.door === 'office') return reader.caller.withClient((client) => readableChatThreads(client, reader.context, options))
  return reader.request.withClient(async (client) => portalChatThreads(client, reader.caller, reader.reader, await kindsOfSession(client, reader.caller), options))
}

/** The conversation rows of these chats for the reader, with its unread counts and @ badges (server A's conversationRowsOf + unreadOf). */
export async function chatRowsOf(reader: ChatReader, refs: readonly ChatRef[]): Promise<ConversationRow[]> {
  if (refs.length === 0) return []
  const rowReader = reader.door === 'office' ? officeRowReader(reader.context) : portalRowReader(reader.request, reader.caller, reader.reader)
  return asReader(reader, async (client) => {
    const counts = await unreadOf(client, reader.door === 'office' ? { userId: reader.userId, office: true, actor: reader.actor } : { userId: reader.userId, office: false }, refs.flatMap((ref) => (ref.threadId ? [ref.threadId] : [])))
    return conversationRowsOf(client, rowReader, refs, counts)
  })
}

/** A chat thread as a row's ref. */
export const refOf = (thread: ChatThread): ChatRef => ({ recordType: thread.recordType, recordId: thread.recordId, threadId: thread.threadId, lastMessageId: thread.lastMessageId })

// ---- faces (THE one face rule: server A's facesOf) -------------------------------------------------------------------------------

/** The face rule's reader for this route's reader. */
export function faceReaderOf(reader: ChatReader): FaceReader {
  return reader.door === 'office'
    ? { door: 'OFFICE', userId: reader.userId, partyId: null, companyName: null }
    : { door: 'PORTAL', userId: reader.userId, partyId: reader.partyId, companyName: reader.caller.session.company.name }
}

/** The faces of these people for the reader (server A's facesOf, in the tenant's scope after the reader's checks). */
export function facesFor(reader: ChatReader, userIds: readonly (string | null | undefined)[]): Promise<FaceBook> {
  return inTenant(reader, (client) => facesOf(client, faceReaderOf(reader), userIds, serverClock.now()))
}

/** A hidden face's key: every `factory:<n>` (numbered per answer by A's facesOf). */
export const isHiddenKey = (key: string): boolean => /^factory:\d+$/.test(key)

/** "The factory" for the reader (no id, no name). */
export const factoryFace = (reader: ChatReader): Face => hiddenFace(1, faceReaderOf(reader))

const hashOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

/** A customer's sender with no account of ours (a mail): named as the mail named them, no id; the key from the name (`c:<16 hex>`). */
export function senderFace(name: string | null): Face {
  const key = `c:${hashOf((name ?? '').toLowerCase()).slice(0, 16)}`
  return { key, userId: null, name, side: 'CUSTOMER', role: null, company: null, letters: lettersOf(name), tone: toneOf(key), hidden: false, you: false }
}

/** The hash a sender face's key carries (search's `from` filter reads the same in SQL); null: no sender key. */
export const senderKeyHash = (key: string): string | null => (/^c:[0-9a-f]{16}$/.test(key) ? key.slice(2) : null)

/** A message as its author's face reads it (office rows carry authorId; a portal read never selects it). */
export interface AuthoredRow {
  readonly id: string
  readonly authorKind: string
  readonly authorName: string | null
  readonly channel: string
  readonly authorId?: string | null
}

/**
 * Each message's author as a face: an office person by its id (the portal's: read in the tenant's scope), a portal post by who posted it
 * (its audit row: a portal post carries no author id), a mail sender by the mail's name, and "The factory" for a SYSTEM line, a floor
 * worker or anyone the reader may not name (A's facesOf: a factory person not given to the brand, never a floor person). Session 5 N23:
 * a floor person's post in a chat the office opened with the floor (a bridge) is their face by the shown name (faces.floorMemberFacesOf;
 * the portal: its own customer's chats only).
 */
export async function messageFacesOf(reader: ChatReader, rows: readonly AuthoredRow[]): Promise<Map<string, Face>> {
  const out = new Map<string, Face>()
  if (rows.length === 0) return out
  const users = rows.filter((row) => row.authorKind === 'USER')
  const posts = rows.filter((row) => row.authorKind === 'PARTY' && row.channel === 'PORTAL')
  const workers = rows.filter((row) => row.authorKind === 'WORKER').map((row) => row.id)
  const { authorOf, posterOf, floor } = await inTenant(reader, async (client) => {
    const unknown = users.filter((row) => row.authorId === undefined).map((row) => row.id)
    const read = unknown.length > 0 ? await client.message.findMany({ where: { id: { in: unknown } }, select: { id: true, authorId: true } }) : []
    const authorOf = new Map<string, string | null>([...users.filter((row) => row.authorId !== undefined).map((row) => [row.id, row.authorId ?? null] as const), ...read.map((row) => [row.id, row.authorId] as const)])
    const audits = posts.length > 0 ? await client.auditLog.findMany({ where: { recordType: 'Message', recordId: { in: posts.map((row) => row.id) }, action: POST_ACTION }, select: { recordId: true, actorId: true } }) : []
    const floor = workers.length > 0 ? await floorMemberFacesOf(client, workers, reader.door === 'portal' ? reader.partyId : null) : new Map<string, Face>()
    return { authorOf, posterOf: new Map(audits.map((row) => [row.recordId, row.actorId] as const)), floor }
  })
  const book = await facesFor(reader, [...authorOf.values(), ...posterOf.values()])
  for (const row of rows) {
    if (row.authorKind === 'USER') {
      const id = authorOf.get(row.id)
      out.set(row.id, (id ? book.of(id) : null) ?? book.hidden('nameless'))
    } else if (row.authorKind === 'PARTY') {
      const id = posterOf.get(row.id)
      out.set(row.id, (id ? book.of(id) : null) ?? senderFace(row.authorName))
    } else {
      out.set(row.id, floor.get(row.id) ?? book.hidden('system'))
    }
  }
  return out
}
