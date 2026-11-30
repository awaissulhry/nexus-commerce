import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN, PORTAL_CHAT_GROUPS_MANAGE, PORTAL_ORDER_PEOPLE_MANAGE } from '@nexus/factory-domain/threads/chat/permissions'
import { NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { decodeCursor, encodeCursor } from '@nexus/factory-domain/threads/timeline'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { basketFacts, ofSalesOrder } from '../../../modules/production/baskets/board-store'
import { walledForOutside } from '../../files/content-wall'
import type { AttachmentView } from '../contract'
import { partnerVisibleAttachments } from '../partner/service'
import { visibleAttachments } from '../threads'
import type { ConversationRowView, FaceView, MediaKind } from './s3-contract'
import { fileKindWord } from './search'
import {
  asReader,
  chatFactsOf,
  chatKeyOf,
  chatReaderOf,
  chatRowsOf,
  chatScopeOf,
  chatsOfPerson,
  facesOf,
  HIDDEN_FACE_KEY,
  hiddenFace,
  inTenant,
  messageFacesOf,
  openChat,
  type ChatReader,
  type OpenedChat,
} from './stand-ins'

/**
 * owr-s1-3 s3.4 — the chat's and a person's profile (LF2 plan.md § 1 group 2; S1-contract § 4; the prototype's chat info and person
 * card, chat.js:160-180):
 *
 *   GET /chat/threads/:recordType/:recordId/info  · portal twin   the chat's title facts, picture, life, people count, its photos /
 *        files / voice counts, who made a group, the order's problem flag (office), and what the reader may do (rename, picture,
 *        delete, add people, open the order)
 *   GET /chat/threads/:recordType/:recordId/media?kind=PHOTO|FILE|VOICE · portal twin   its files of that kind, newest first
 *   GET /chat/people/:personKey · portal twin   a person's face and the chats the reader shares with them (≤ 50, walled)
 *
 * Every read opens the chat as its thread page does (./stand-ins openChat: the order wall, the group wall, the brand wall — 404 "Chat
 * not found." when out of reach). The counts and the media list are ONE pipeline: the files attached to the messages the reader sees
 * (never a message deleted for everyone or hidden for the reader, the portal's shared messages only), through the reader's own file
 * walls (a priced file stays locked, a walled one is left out) — so the counts always match the lists. No `amount`, no read mark.
 * `problem` (office, an order only): some basket of the order has its problem flag on (an open PROBLEM call — the office Baskets
 * board's own reader, board-store basketFacts, imported); null without the board's right over the order (workorders.view), for every
 * other chat and always on the portal. `may` (server A's rules, owr-s1-2; the R25 rows): rename + picture — a group, the owner any
 * (threads.groups.manage), its maker its own (sales: threads.groups.manageOwn; the buyer: portal.chatGroups.manage); delete — the
 * owner any group, the buyer its own before the factory wrote, never sales; add people — an order or a group (never General): the
 * office with threads.groups.manageOwn or .manage, the portal with portal.orderPeople.manage (an order) or portal.chatGroups.manage
 * (a group); open the order — an order's chat. A deleted group: read by id, nothing may change it.
 */

/** The most messages with files one profile reads (a chat's media pages; the counts are of these). */
export const MEDIA_SCAN_MAX = 2000

interface MediaItem {
  readonly messageId: string
  readonly at: Date
  readonly authorKind: string
  readonly authorName: string | null
  readonly channel: string
  readonly file: AttachmentView
}

/** Every file of the chat the reader may see, newest message first (see the file's head). */
async function chatFiles(reader: ChatReader, threadId: string | null): Promise<{ items: MediaItem[]; rows: { id: string; authorKind: string; authorName: string | null; channel: string }[] }> {
  if (threadId === null) return { items: [], rows: [] }
  const portal = reader.door === 'portal'
  const { rows, seen } = await asReader(reader, async (client) => {
    const found = await (client as unknown as Prisma.TransactionClient).$queryRaw<{ id: string; at: Date; authorKind: string; authorName: string | null; channel: string; attachmentFileIds: string[] }[]>`
      SELECT m."id"::text AS id, m."at", m."authorKind"::text AS "authorKind", m."authorName", m."channel"::text AS channel,
             m."attachmentFileIds"::text[] AS "attachmentFileIds"
        FROM "Message" m
       WHERE m."threadId" = ${threadId}::uuid
         AND cardinality(m."attachmentFileIds") > 0
         AND (${portal}::boolean = false OR m."audience" = 'PARTNER')
         AND NOT EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."messageId" = m."id")
         AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."messageId" = m."id" AND h."userId" = ${reader.userId}::uuid)
       ORDER BY m."at" DESC, m."id" DESC
       LIMIT ${MEDIA_SCAN_MAX}`
    const fileIds = found.flatMap((row) => row.attachmentFileIds)
    const files = reader.door === 'office' ? await visibleAttachments(client, reader.context, fileIds) : await partnerVisibleAttachments(client as FactoryClient, reader.caller, fileIds)
    return { rows: found, seen: files }
  })
  if (reader.door === 'portal' && seen.size > 0) for (const id of await walledForOutside(reader.request as unknown as CommandCaller, [...seen.keys()])) seen.delete(id)
  const items: MediaItem[] = []
  const counted = new Set<string>()
  for (const row of rows) {
    for (const fileId of row.attachmentFileIds) {
      const file = seen.get(fileId)
      // A file once (the newest message that carries it); a file not yet available never counts.
      if (!file || counted.has(fileId) || file.status !== 'AVAILABLE') continue
      counted.add(fileId)
      items.push({ messageId: row.id, at: row.at, authorKind: row.authorKind, authorName: row.authorName, channel: row.channel, file })
    }
  }
  return { items, rows }
}

const kindOfMedia = (kind: MediaKind): 'PHOTO' | 'FILE' | 'VOICE' => kind

/** Whether the factory wrote in a group (any message not the customer's own: an office message, or a quiet line of the factory's act). */
async function factoryWrote(reader: ChatReader, threadId: string | null): Promise<boolean> {
  if (threadId === null) return false
  return inTenant(reader, async (client) => {
    const found = await (client as unknown as Prisma.TransactionClient).$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM "Message" m
       WHERE m."threadId" = ${threadId}::uuid AND m."direction" <> 'INBOUND'
         AND (m."eventKey" IS NULL OR m."eventArgs"->>'by' = 'FACTORY')
       LIMIT 1`
    return found.length > 0
  })
}

/** What the reader may do on this chat (STAND-IN for server A's rules: owr-s1-2 fd/threads/chat/rules.ts). */
async function mayOf(reader: ChatReader, opened: OpenedChat, kind: 'ORDER' | 'GENERAL' | 'GROUP') {
  const at = { companyId: opened.companyId, partyId: opened.partyId }
  const group = opened.group
  const live = group !== null && group.deletedAt === null
  const maker = group !== null && group.createdById === reader.userId
  if (reader.door === 'office') {
    const owner = can(reader.actor, THREADS_GROUPS_MANAGE, at)
    const own = can(reader.actor, THREADS_GROUPS_MANAGE_OWN, at)
    const rename = kind === 'GROUP' && live && (owner || (own && maker))
    return { rename, picture: rename, delete: kind === 'GROUP' && live && owner, addPeople: kind !== 'GENERAL' && (kind === 'ORDER' || live) && (owner || own), openOrder: kind === 'ORDER' }
  }
  const buyer = can(reader.actor, PORTAL_CHAT_GROUPS_MANAGE, at)
  const rename = kind === 'GROUP' && live && buyer && maker
  const remove = rename && !(await factoryWrote(reader, opened.threadId))
  const addPeople = kind === 'ORDER' ? can(reader.actor, PORTAL_ORDER_PEOPLE_MANAGE, at) : kind === 'GROUP' ? live && buyer : false
  return { rename, picture: rename, delete: remove, addPeople, openOrder: kind === 'ORDER' }
}

/** Office, an order: some basket of it has its problem flag on; null for everything else (see the file's head). */
async function problemOf(reader: ChatReader, opened: OpenedChat): Promise<boolean | null> {
  if (reader.door !== 'office' || opened.key.type !== 'SalesOrder') return null
  if (!can(reader.actor, WORKORDERS_VIEW, { companyId: opened.companyId, partyId: opened.partyId })) return null
  const { facts } = await reader.caller.withClient((client) => basketFacts(client, ofSalesOrder(opened.key.id), serverClock.now()))
  return facts.some((fact) => fact.problem !== null)
}

/** GET /chat/threads/:recordType/:recordId/info · portal twin. */
export async function chatInfo(request: CommandCaller, record: { readonly type: string; readonly id: string }) {
  const reader = chatReaderOf(request)
  const opened = await openChat(reader, chatKeyOf(record.type, record.id))
  const facts = (await chatFactsOf(reader, [opened.key])).get(`${opened.key.type}:${opened.key.id}`)
  if (!facts) throw new NotFoundError('Chat not found.')
  const { items } = await chatFiles(reader, opened.threadId)
  const counts = { photos: 0, files: 0, voice: 0 }
  for (const item of items) {
    const word = fileKindWord(item.file.kind)
    if (word === 'PHOTO') counts.photos += 1
    else if (word === 'VOICE') counts.voice += 1
    else counts.files += 1
  }
  const madeBy = facts.madeById ? ((await facesOf(reader, [facts.madeById])).get(facts.madeById) ?? hiddenFace(reader.door === 'portal' ? reader.caller.session.company.name : null)) : null
  return {
    kind: facts.kind,
    title: facts.title,
    picture: facts.picture,
    life: facts.life,
    memberCount: facts.memberCount,
    counts,
    madeBy,
    problem: await problemOf(reader, opened),
    may: await mayOf(reader, opened, facts.kind),
  }
}

/** GET /chat/threads/:recordType/:recordId/media?kind=&cursor=&limit= · portal twin. */
export async function chatMedia(request: CommandCaller, record: { readonly type: string; readonly id: string }, query: { readonly kind: MediaKind; readonly cursor?: string | undefined; readonly limit: number }) {
  const reader = chatReaderOf(request)
  const opened = await openChat(reader, chatKeyOf(record.type, record.id))
  const cursor = query.cursor ? decodeCursor(query.cursor) : null
  if (query.cursor && !cursor) throw new ValidationError('The cursor is not valid.', [{ path: 'querystring/cursor', message: 'Send back nextCursor as it came.' }])
  const { items } = await chatFiles(reader, opened.threadId)
  const want = kindOfMedia(query.kind)
  // The cursor is (time, file id) of the last item: a message with several files pages through them one by one.
  const ofKind = items.filter((item) => fileKindWord(item.file.kind) === want)
  const after = cursor ? ofKind.filter((item) => item.at < cursor.at || (item.at.getTime() === cursor.at.getTime() && item.file.id < cursor.id)) : ofKind
  const sorted = [...after].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.file.id < b.file.id ? 1 : -1))
  const page = sorted.slice(0, query.limit)
  const faces = await messageFacesOf(reader, page.map((item) => ({ id: item.messageId, authorKind: item.authorKind, authorName: item.authorName, channel: item.channel })))
  const last = page.at(-1)
  return {
    items: page.map((item) => ({ messageId: item.messageId, at: toUtcIso(item.at), author: faces.get(item.messageId) ?? hiddenFace(null), file: item.file })),
    nextCursor: sorted.length > query.limit && last ? encodeCursor({ at: last.at, id: last.file.id }) : null,
  }
}

/** The most chats a person's card lists. */
export const PERSON_CHATS_MAX = 50

/** GET /chat/people/:personKey · portal twin (see the file's head). */
export async function personProfile(request: CommandCaller, personKey: string): Promise<{ face: FaceView; chats: ConversationRowView[]; mayFindMessages: boolean }> {
  const reader = chatReaderOf(request)
  const company = reader.door === 'portal' ? reader.caller.session.company.name : null
  if (personKey === HIDDEN_FACE_KEY) return { face: hiddenFace(company), chats: [], mayFindMessages: false }
  const userId = personKey.startsWith('u:') ? personKey.slice(2) : ''
  if (!isUuid(userId)) throw new NotFoundError('Chat not found.')
  const face = (await facesOf(reader, [userId])).get(userId)
  // Someone of another customer (no face at all), or an office person the portal may not name (a hidden face): never met.
  if (!face || face.hidden) throw new NotFoundError('Chat not found.')
  // The chats the reader may read (the list's scope) that this person is in by name.
  const theirs = await inTenant(reader, (client) => chatsOfPerson(client, userId))
  const scope = await chatScopeOf(reader, { max: 500 })
  const shared = scope.threads.filter((thread) => theirs.has(`${thread.recordType}:${thread.recordId}`)).slice(0, PERSON_CHATS_MAX)
  // Met: a chat shared, a colleague (the office: another office person), the pool or the own party (the portal: the face names them).
  const colleague = reader.door === 'office' ? face.side === 'FACTORY' : true
  if (shared.length === 0 && !colleague) throw new NotFoundError('Chat not found.')
  const chats = await chatRowsOf(reader, shared, (fileIds) =>
    asReader(reader, (client) => (reader.door === 'office' ? visibleAttachments(client, reader.context, fileIds) : partnerVisibleAttachments(client, reader.caller, fileIds))).then(async (seen) => {
      if (reader.door === 'portal' && seen.size > 0) for (const id of await walledForOutside(reader.request as unknown as CommandCaller, [...seen.keys()])) seen.delete(id)
      return seen
    }),
  )
  return { face, chats, mayFindMessages: true }
}
