import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN, PORTAL_CHAT_GROUPS_MANAGE, PORTAL_ORDER_PEOPLE_MANAGE } from '@nexus/factory-domain/threads/chat/permissions'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { fileKindWordOf, type ChatKind } from '@nexus/factory-domain/threads/chat/conversations'
import type { Face } from '@nexus/factory-domain/threads/chat/faces'
import { CHAT_WORDS } from '@nexus/factory-domain/threads/chat/words'
import { decodeCursor, encodeCursor } from '@nexus/factory-domain/threads/timeline'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { NOT_A_REPAIR } from '../../../modules/production/work-orders/repair-basket'
import { basketFacts, ofSalesOrder } from '../../../modules/production/baskets/board-store'
import { walledForOutside } from '../../files/content-wall'
import type { AttachmentView } from '../contract'
import { partnerVisibleAttachments } from '../partner/service'
import { heldThreadIds } from '../designer-wall' // the designer's wall
import { visibleAttachments } from '../threads'
import type { MediaKind } from './contract'
import type { ChatRef, ConversationRow } from './conversations'
import { alsoReadsOf } from './also-reads'
import { asReader, chatKeyOf, chatReaderOf, chatRowsOf, chatThreadsOf, facesFor, factoryFace, inTenant, isHiddenKey, messageFacesOf, openChat, refOf, type ChatReader, type OpenedChat } from './chat-reader'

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
 * `alsoReads` (./also-reads.ts): who else reads the chat beside its people, by what they do. Every read opens the chat as its thread page does (./chat-reader openChat: the order wall, the group wall, the brand wall — 404 "Chat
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

/** The designer's wall (../designer-wall): of this chat the reader reads the office's words alone. */
const officeWordsOnly = async (reader: ChatReader, client: FactoryClient, threadId: string): Promise<boolean> => reader.door === 'office' && (await heldThreadIds(client, reader.actor, [threadId])).length > 0

/** Every file of the chat the reader may see, newest message first (see the file's head). */
async function chatFiles(reader: ChatReader, threadId: string | null): Promise<{ items: MediaItem[]; rows: { id: string; authorKind: string; authorName: string | null; channel: string }[] }> {
  if (threadId === null) return { items: [], rows: [] }
  const portal = reader.door === 'portal'
  const { rows, seen } = await asReader(reader, async (client) => {
    const held = await officeWordsOnly(reader, client, threadId)
    const found = await (client as unknown as Prisma.TransactionClient).$queryRaw<{ id: string; at: Date; authorKind: string; authorName: string | null; channel: string; attachmentFileIds: string[] }[]>`
      SELECT m."id"::text AS id, m."at", m."authorKind"::text AS "authorKind", m."authorName", m."channel"::text AS channel,
             m."attachmentFileIds"::text[] AS "attachmentFileIds"
        FROM "Message" m
       WHERE m."threadId" = ${threadId}::uuid
         AND cardinality(m."attachmentFileIds") > 0
         AND (${portal}::boolean = false OR m."audience" = 'PARTNER')
         AND (${held}::boolean = false OR m."audience" = 'OFFICE') -- the designer's wall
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

/**
 * owr-s1-9: how many messages of the chat the reader may read (the prototype's `threadAll(…).filter((m) => m.kind !== 'sys').length`):
 * read AS the reader (the portal's row-level security: its own party's shared messages), never a quiet line (eventKey) or a SYSTEM line,
 * never one the reader deleted for themselves; a message deleted for everyone still counts (the chat shows "This message was deleted").
 * A chat with no thread yet: 0.
 */
async function messageCountOf(reader: ChatReader, threadId: string | null): Promise<number> {
  if (threadId === null) return 0
  const portal = reader.door === 'portal'
  const rows = await asReader(reader, async (client) => {
    const held = await officeWordsOnly(reader, client, threadId)
    return (client as unknown as Prisma.TransactionClient).$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n
        FROM "Message" m
       WHERE m."threadId" = ${threadId}::uuid
         AND m."eventKey" IS NULL
         AND m."authorKind" <> 'SYSTEM'
         AND (${portal}::boolean = false OR m."audience" = 'PARTNER')
         AND (${held}::boolean = false OR m."audience" = 'OFFICE') -- the designer's wall
         AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."messageId" = m."id" AND h."userId" = ${reader.userId}::uuid)
         -- a mail of theirs that the office took out again is not on their page at all (./deleted.ts noTakenOutMail)
         AND NOT (${portal}::boolean AND m."direction" = 'INBOUND' AND m."channel" = 'EMAIL' AND EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."tenantId" = m."tenantId" AND e."messageId" = m."id"))`
  })
  return rows[0]?.n ?? 0
}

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

/**
 * What the reader may do on this chat (the R25 rows; the same rights as server A's people read — owr-s1-1 people.ts officeMayAdd — and,
 * once owr-s1-2 lands, its fd/threads/chat/rules.ts mayRenameGroup / mayDeleteGroup: point here at them then).
 */
async function mayOf(reader: ChatReader, opened: OpenedChat, kind: ChatKind) {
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
  const { facts } = await reader.caller.withClient((client) => basketFacts(client, { AND: [ofSalesOrder(opened.key.id), NOT_A_REPAIR] }, serverClock.now()))
  return facts.some((fact) => fact.problem !== null)
}

/** GET /chat/threads/:recordType/:recordId/info · portal twin. */
export async function chatInfo(request: CommandCaller, record: { readonly type: string; readonly id: string }) {
  const reader = chatReaderOf(request)
  const opened = await openChat(reader, chatKeyOf(record.type, record.id))
  // The chat as the chat list draws it (server A's row: title facts, picture, life, people count, the office's customer).
  const [row] = await chatRowsOf(reader, [{ recordType: opened.key.type, recordId: opened.key.id, threadId: opened.threadId, lastMessageId: null }])
  if (!row) throw new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
  const { items } = await chatFiles(reader, opened.threadId)
  const counts = { photos: 0, files: 0, voice: 0 }
  for (const item of items) {
    const word = fileKindWordOf(item.file.kind)
    if (word === 'PHOTO') counts.photos += 1
    else if (word === 'VOICE') counts.voice += 1
    else counts.files += 1
  }
  const madeById = opened.group?.createdById ?? null
  const madeBy = madeById ? ((await facesFor(reader, [madeById])).of(madeById) ?? factoryFace(reader)) : null
  return {
    kind: row.kind,
    title: row.title,
    picture: row.picture,
    life: row.life,
    memberCount: row.memberCount,
    // S1-contract § info (2026-11-30): a group's version (PATCH …/groups/:groupId's guard); the office's customer (never on the portal).
    version: opened.group?.version ?? null,
    party: reader.door === 'office' ? (row.party ?? null) : null,
    counts,
    messageCount: await messageCountOf(reader, opened.threadId), // owr-s1-9
    madeBy,
    problem: await problemOf(reader, opened),
    alsoReads: await alsoReadsOf(reader, opened),
    may: await mayOf(reader, opened, row.kind),
  }
}

/** GET /chat/threads/:recordType/:recordId/media?kind=&cursor=&limit= · portal twin. */
export async function chatMedia(request: CommandCaller, record: { readonly type: string; readonly id: string }, query: { readonly kind: MediaKind; readonly cursor?: string | undefined; readonly limit: number }) {
  const reader = chatReaderOf(request)
  const opened = await openChat(reader, chatKeyOf(record.type, record.id))
  const cursor = query.cursor ? decodeCursor(query.cursor) : null
  if (query.cursor && !cursor) throw new ValidationError('The cursor is not valid.', [{ path: 'querystring/cursor', ...inWords('Send back nextCursor as it came.', 'Ricarica la pagina.') }], 'La lista è cambiata nel frattempo: ricarica la pagina.')
  const { items } = await chatFiles(reader, opened.threadId)
  // The cursor is (time, file id) of the last item: a message with several files pages through them one by one.
  const ofKind = items.filter((item) => fileKindWordOf(item.file.kind) === query.kind)
  const after = cursor ? ofKind.filter((item) => item.at < cursor.at || (item.at.getTime() === cursor.at.getTime() && item.file.id < cursor.id)) : ofKind
  const sorted = [...after].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.file.id < b.file.id ? 1 : -1))
  const page = sorted.slice(0, query.limit)
  const faces = await messageFacesOf(reader, page.map((item) => ({ id: item.messageId, authorKind: item.authorKind, authorName: item.authorName, channel: item.channel })))
  const last = page.at(-1)
  return {
    items: page.map((item) => ({ messageId: item.messageId, at: toUtcIso(item.at), author: faces.get(item.messageId) ?? factoryFace(reader), file: item.file })),
    nextCursor: sorted.length > query.limit && last ? encodeCursor({ at: last.at, id: last.file.id }) : null,
  }
}

/** The most chats a person's card lists. */
export const PERSON_CHATS_MAX = 50

/** GET /chat/people/:personKey · portal twin (see the file's head). */
export async function personProfile(request: CommandCaller, personKey: string): Promise<{ face: Face; chats: ConversationRow[]; mayFindMessages: boolean }> {
  const reader = chatReaderOf(request)
  if (isHiddenKey(personKey)) return { face: factoryFace(reader), chats: [], mayFindMessages: false }
  const userId = personKey.startsWith('u:') ? personKey.slice(2) : ''
  if (!isUuid(userId)) throw new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
  const face = (await facesFor(reader, [userId])).of(userId)
  // Someone of another customer or a floor person (no face at all), or an office person the portal may not name (hidden): never met.
  if (!face || face.hidden) throw new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
  // The chats the reader may read (server A's chat list scope) that this person is in by name.
  const theirs = await inTenant(reader, (client) => chatsOfPerson(client, userId))
  const scope = await chatThreadsOf(reader, { max: PERSON_SCOPE_MAX })
  const withMessage = scope.threads.filter((thread) => theirs.has(`${thread.recordType}:${thread.recordId}`)).map(refOf)
  // owr-s1-14 (look r19 r21; prototype chat.js:174 `personProfile` over `chatThreads`, whose General is always listed — core.js:486: every
  // person of the customer and the owner's pool are its people): a General the person is in that has no message yet is a chat too, when
  // the reader may open it (the ONE chat's walls, `openChat`: parties.view on the office; the portal its own party's only).
  const listed = new Set(withMessage.map((ref) => `${ref.recordType}:${ref.recordId}`))
  const quiet: ChatRef[] = []
  for (const key of theirs) {
    if (!key.startsWith('Party:') || listed.has(key) || quiet.length >= PERSON_CHATS_MAX) continue
    const partyId = key.slice('Party:'.length)
    if (reader.door === 'portal' && partyId !== reader.partyId) continue
    const opened = await openChat(reader, { type: 'Party', id: partyId }).catch(() => null)
    if (opened) quiet.push({ recordType: 'Party', recordId: partyId, threadId: opened.threadId, lastMessageId: null })
  }
  // The portal's General first (its list's order, chat.js:33); the office's quiet Generals after the chats with a message (newest first).
  const ordered = reader.door === 'portal' ? [...quiet, ...withMessage].sort((a, b) => Number(b.recordType === 'Party') - Number(a.recordType === 'Party')) : [...withMessage, ...quiet]
  const shared = ordered.slice(0, PERSON_CHATS_MAX)
  // Met: a chat shared, a colleague (the office: another office person), the pool or the own party (the portal: the face names them).
  const colleague = reader.door === 'office' ? face.side === 'FACTORY' : true
  if (shared.length === 0 && !colleague) throw new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
  return { face, chats: await chatRowsOf(reader, shared), mayFindMessages: true }
}

/** The most chats the person card looks through (the search's cap). */
const PERSON_SCOPE_MAX = 500

/**
 * The chats a person is in by name, as `type:id` keys — THE people read's rule (server A's people.ts) the other way round, for a person
 * card: the groups they are an open member of; their own General (a portal person) or the Generals of the customers they are given to
 * (an office person in the pool); the orders and requests they follow (an office person: RecordFollower rows naming no party) or are a
 * portal person of (OrderPortalPerson, open) — an order's people are its request's too, both ways. Read in the tenant's scope after
 * the reader's own checks; the caller keeps only the chats its reader may read.
 */
export async function chatsOfPerson(client: FactoryClient | CommandTx, userId: string): Promise<Set<string>> {
  const out = new Set<string>()
  const user = await client.user.findUnique({ where: { id: userId }, select: { audience: true, partyId: true } })
  if (!user) return out
  for (const row of await client.chatGroupMember.findMany({ where: { userId, endedAt: null }, select: { groupId: true } })) out.add(`ChatGroup:${row.groupId}`)
  if (user.audience === 'PARTNER' && user.partyId) out.add(`Party:${user.partyId}`)
  if (user.audience === 'OFFICE') for (const row of await client.partyOfficePerson.findMany({ where: { userId, endedAt: null }, select: { partyId: true } })) out.add(`Party:${row.partyId}`)
  const orders: { recordType: string; recordId: string }[] = [
    ...(user.audience === 'OFFICE' ? await client.recordFollower.findMany({ where: { userId, partyId: null, recordType: { in: ['SalesOrder', 'PortalOrderRequest'] } }, select: { recordType: true, recordId: true } }) : []),
    ...(await client.orderPortalPerson.findMany({ where: { userId, endedAt: null }, select: { recordType: true, recordId: true } })),
  ]
  for (const row of orders) out.add(`${row.recordType}:${row.recordId}`)
  const requestIds = orders.filter((row) => row.recordType === 'PortalOrderRequest').map((row) => row.recordId)
  const orderIds = orders.filter((row) => row.recordType === 'SalesOrder').map((row) => row.recordId)
  if (requestIds.length > 0) for (const row of await client.portalOrderRequest.findMany({ where: { id: { in: requestIds }, salesOrderId: { not: null } }, select: { salesOrderId: true } })) out.add(`SalesOrder:${row.salesOrderId}`)
  if (orderIds.length > 0) for (const row of await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: orderIds } }, select: { id: true } })) out.add(`PortalOrderRequest:${row.id}`)
  return out
}
