import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { fileKindWordOf } from '@nexus/factory-domain/threads/chat/conversations'
import type { Face } from '@nexus/factory-domain/threads/chat/faces'
import { chatDoorWords } from '@nexus/factory-domain/threads/chat/words'
import { decodeCursor, encodeCursor, type TimelineCursor } from '@nexus/factory-domain/threads/timeline'
import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import type { CommandCaller } from '../../../core/command'
import { walledForOutside } from '../../files/content-wall'
import { shownNamesFor } from '../../files/shown-names'
import type { AttachmentView } from '../contract'
import { partnerVisibleAttachments, POST_ACTION } from '../partner/service'
import { heldThreadIds } from '../designer-wall' // the designer's wall
import { floorThreadsOfOrders } from './floor'
import { knownToCustomerOf } from './known-people'
import { visibleAttachments } from '../threads'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { SearchKind, SearchQuery } from './contract'
import type { ChatRef, ConversationRow } from './conversations'
import { asReader, chatReaderOf, chatRowsOf, chatThreadsOf, inTenant, isHiddenKey, localeOf, messageFacesOf, openChat, parseChatKey, refOf, senderKeyHash, type ChatReader } from './chat-reader'

/**
 * owr-s1-3 s3.1 — search across chats (LF2 plan.md § 1 group 2; S1-contract § 4; the prototype's chatHits / chatResults, chat.js:81-104):
 *
 *   GET /chat/search · GET /portal/chat/search   ?q=&kind=ALL|PHOTO|FILE|VOICE|MENTIONS&from=<Face.key>&chat=<type>:<id>&cursor=&limit=
 *
 * The scope is the reader's OWN chats with a message — the chat list's (server A's `readableChatThreads` / `portalChatThreads`), at
 * most the 500 newest threads (a lead pick: `capped` when the cap cut it) — or the ONE chat `chat` names,
 * after its walls (404 "Chat not found." otherwise). Never another thread: never a work order's (floor notes are not searched), never
 * a floor suggestion.
 *
 * ONE message read in SQL (exact paging, newest first): the scope's threads, no quiet line (eventKey), no SYSTEM line, the portal's
 * shared (PARTNER) messages only, never a message deleted for everyone (for the owner neither: "a deleted message never hits") nor one
 * the reader deleted for themselves; then
 *   q        the words in the text (ILIKE, `%` and `_` escaped), or in the name of an attached file the reader may OPEN — never a
 *            priced file for a reader without the price grain, never a measurement sheet (body data: never found by its name);
 *            each name hit is checked again after the reader's own file walls (a locked or walled file never makes a hit)
 *   kind     a message with a file of that kind (PHOTO · VOICE = AUDIO · FILE = every other kind); MENTIONS = a message naming me
 *            (ChatMention; the office also its notes' MessageMention)
 *   from     a Face.key: `u:<id>` the person's messages (an office author by id, a portal post by its audit row: a portal post
 *            carries no author id), `factory:<n>` the messages of whoever the reader sees as "The factory", `c:<hash>` a mail sender
 *
 * Each hit: the chat (key, title facts, picture), the message's id, time, author (the face rule), its kind, at most 160 characters
 * around the words, and its file through the reader's own file walls (priced → `locked`, no name). No `amount` anywhere. `chats`:
 * the scope's chats whose title facts hold the words (≤ 10; none with `chat`). `from`: the faces who wrote in the scope (hidden faces
 * are one "The factory"). A read: no command, no audit row, no read mark.
 */

/** The most threads the search scans (a lead pick, 2026-11-29). */
export const SEARCH_SCOPE_MAX = 500
/** The most chats the title matches bring. */
export const SEARCH_CHATS_MAX = 10
/** The longest excerpt. */
export const SEARCH_EXCERPT_MAX = 160
/** The most people the "From anybody" list names. */
const FROM_MAX = 100
/** How far before the words an excerpt starts (the prototype's markQ). */
const EXCERPT_LEAD = 22

/** `%` and `_` (and the escape mark itself) taken literally in an ILIKE … ESCAPE '!' (no backslash: nothing to read twice). */
export const escapeLike = (text: string): string => text.replace(/[!%_]/g, (char) => `!${char}`)

/** At most SEARCH_EXCERPT_MAX characters of the text, starting a little before the words (the start of the text without them). */
export function excerptAround(text: string, q: string | null): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const at = q ? flat.toLowerCase().indexOf(q.toLowerCase()) : -1
  const from = at > EXCERPT_LEAD ? at - EXCERPT_LEAD : 0
  const lead = from > 0 ? '…' : ''
  const room = SEARCH_EXCERPT_MAX - lead.length
  const body = flat.slice(from)
  return lead + (body.length > room ? `${body.slice(0, room - 1)}…` : body)
}

const searchEmpty = (reader: ChatReader): ValidationError => {
  const words = chatDoorWords('SEARCH_EMPTY', reader.door, localeOf(reader))
  return new ValidationError(words, [{ path: 'refusal/SEARCH_EMPTY', message: words }])
}

function cursorOf(value: string | undefined): TimelineCursor | null {
  if (value === undefined || value === '') return null
  const cursor = decodeCursor(value)
  if (!cursor) throw new ValidationError('The cursor is not valid.', [{ path: 'querystring/cursor', ...inWords('Send back nextCursor as it came.', 'Ricarica la pagina.') }], 'La lista è cambiata nel frattempo: ricarica la pagina.')
  return cursor
}

interface Candidate {
  readonly id: string
  readonly threadId: string
  readonly at: Date
}

/** What a hit reads of a message (the portal: never the author id). */
interface HitRow {
  readonly id: string
  readonly threadId: string
  readonly authorKind: string
  readonly authorName: string | null
  readonly channel: string
  readonly bodyText: string
  readonly attachmentFileIds: string[]
  readonly at: Date
  readonly authorId?: string | null
}

/** The reader's own file walls (office: the thread read's; portal: the partner's own, then the content wall). */
function fileWallsOf(reader: ChatReader): (client: FactoryClient, fileIds: readonly string[]) => Promise<Map<string, AttachmentView>> {
  if (reader.door === 'office') return (client, fileIds) => visibleAttachments(client, reader.context, fileIds)
  return (client, fileIds) => partnerVisibleAttachments(client, reader.caller, fileIds)
}

/** The portal's walled files left out, the others by the name they have outside: a search never finds an uploaded name (both read as the tenant's system: outside the partner's own transaction). */
async function withoutWalled(reader: ChatReader, files: Map<string, AttachmentView>): Promise<Map<string, AttachmentView>> {
  if (reader.door === 'office' || files.size === 0) return files
  const walled = await walledForOutside(reader.request as unknown as CommandCaller, [...files.keys()])
  for (const id of walled) files.delete(id)
  for (const [id, name] of await shownNamesFor(reader.request, files.keys())) files.set(id, { ...files.get(id)!, originalName: files.get(id)!.locked === undefined ? name.shown : '' })
  return files
}

/** The message ids a `from` key names in the scope (tenant reads: a portal post's author is its audit row). Null: no filter. */
async function fromIdsOf(reader: ChatReader, from: string | undefined, threadIds: readonly string[]): Promise<{ ids: string[] | null; senderHash: string | null; hidden: boolean }> {
  if (from === undefined || from === '') return { ids: null, senderHash: null, hidden: false }
  if (isHiddenKey(from)) return { ids: null, senderHash: null, hidden: true }
  const hash = senderKeyHash(from)
  if (hash) return { ids: null, senderHash: hash, hidden: false }
  const userId = from.startsWith('u:') ? from.slice(2) : ''
  if (!isUuid(userId)) return { ids: [], senderHash: null, hidden: false }
  // The portal names an office person only when given to its brand: anyone else's key finds nothing (never a hidden person's messages).
  if (reader.door === 'portal') {
    const named = await inTenant(reader, async (client) => {
      const user = await client.user.findUnique({ where: { id: userId }, select: { audience: true, partyId: true } })
      if (!user) return false
      if (user.audience === 'PARTNER') return user.partyId === reader.partyId
      return (await knownToCustomerOf(client, reader.partyId, [userId])).has(userId)
    })
    if (!named) return { ids: [], senderHash: null, hidden: false }
  }
  const ids = await inTenant(reader, async (client) => {
    const authored = await client.message.findMany({ where: { threadId: { in: [...threadIds] }, authorId: userId }, select: { id: true }, take: 5000 })
    const posted = await client.auditLog.findMany({ where: { recordType: 'Message', action: POST_ACTION, actorId: userId }, select: { recordId: true }, take: 5000 })
    return [...authored.map((row) => row.id), ...posted.map((row) => row.recordId)]
  })
  return { ids, senderHash: null, hidden: false }
}

/** For the portal's "The factory": the scope's messages of ours whose author the reader may not name (tenant reads). */
async function hiddenAuthoredIds(reader: ChatReader, threadIds: readonly string[]): Promise<string[]> {
  if (reader.door === 'office') return []
  return inTenant(reader, async (client) => {
    const pool = await knownToCustomerOf(client, reader.partyId)
    const ours = await client.message.findMany({ where: { threadId: { in: [...threadIds] }, audience: 'PARTNER', direction: 'OUTBOUND', authorKind: 'USER' }, select: { id: true, authorId: true }, take: 5000 })
    return ours.filter((row) => !row.authorId || !pool.has(row.authorId)).map((row) => row.id)
  })
}

/** GET /chat/search · GET /portal/chat/search (see the file's head). */
export async function searchChats(request: CommandCaller, query: SearchQuery) {
  const reader = chatReaderOf(request)
  const typed = (query.q ?? '').trim()
  const q = typed.length >= 2 ? typed : null
  const kind: SearchKind = query.kind
  const from = query.from?.trim() || undefined
  if (q === null && kind === 'ALL' && from === undefined) throw searchEmpty(reader)
  const cursor = cursorOf(query.cursor)

  // ---- the scope: one chat after its walls, or the reader's chats (the 500 newest: server A's chat list scope).
  let refs: ChatRef[]
  let capped = false
  if (query.chat) {
    const key = parseChatKey(query.chat)
    const opened = await openChat(reader, key)
    // An order's chat with words for the floor alone has no thread of its own yet.
    refs = opened.threadId || key.type === 'SalesOrder' ? [{ recordType: key.type, recordId: key.id, threadId: opened.threadId ?? null, lastMessageId: null }] : []
  } else {
    const scope = await chatThreadsOf(reader, { max: SEARCH_SCOPE_MAX })
    refs = scope.threads.map(refOf)
    capped = scope.capped
  }
  const threadIds = refs.flatMap((ref) => (ref.threadId ? [ref.threadId] : []))
  const refOfThread = new Map(refs.flatMap((ref) => (ref.threadId ? [[ref.threadId, ref] as const] : [])))
  // The words with the floor stand in the order's chat (its work orders' notes for the floor, ./floor.ts), so they are found there too: the office alone.
  const orders = new Map(refs.flatMap((ref) => (ref.recordType === 'SalesOrder' ? [[ref.recordId, ref] as const] : [])))
  const floor = reader.door === 'office' && orders.size > 0 ? await asReader(reader, (client) => floorThreadsOfOrders(client, reader.actor, [...orders.keys()])) : new Map<string, string>()
  for (const [threadId, orderId] of floor) if (!refOfThread.has(threadId)) refOfThread.set(threadId, orders.get(orderId)!)
  const floorIds = [...floor.keys()].filter((threadId) => !threadIds.includes(threadId))
  if (threadIds.length === 0 && floorIds.length === 0) return { chats: [] as ConversationRow[], hits: [], from: [] as Face[], nextCursor: null, capped }

  // ---- the `from` filter as message ids (or a sender's name, or "The factory").
  const fromFilter = await fromIdsOf(reader, from, [...threadIds, ...floorIds])
  const fromIds = fromFilter.hidden ? await hiddenAuthoredIds(reader, threadIds) : fromFilter.ids
  const portal = reader.door === 'portal'
  const pattern = q ? `%${escapeLike(q)}%` : null
  const pricesSeen = seesPrices(reader.actor)
  const fileKind = kind === 'PHOTO' ? 'PHOTO' : kind === 'VOICE' ? 'AUDIO' : kind === 'FILE' ? 'FILE' : null
  const mentions = kind === 'MENTIONS'
  const after = cursor ? { at: cursor.at, id: cursor.id } : null
  const take = query.limit + 1

  // The designer's wall (../designer-wall): the chats of which this reader reads the office's words alone (none but for a designer).
  const held = reader.door === 'office' ? await asReader(reader, (client) => heldThreadIds(client, reader.actor, threadIds)) : []
  // ---- ONE message read (two statements, never one with both: the partner role holds no grant on MessageMention).
  const candidates = await asReader(reader, (client) =>
    portal
      ? (client as unknown as Prisma.TransactionClient).$queryRaw<Candidate[]>`
          SELECT m."id"::text AS id, m."threadId"::text AS "threadId", m."at"
            FROM "Message" m
           WHERE m."threadId" = ANY(${threadIds}::uuid[])
             AND m."audience" = 'PARTNER'
             AND m."eventKey" IS NULL
             AND m."authorKind" <> 'SYSTEM'
             AND NOT EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."messageId" = m."id")
             AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."messageId" = m."id" AND h."userId" = ${reader.userId}::uuid)
             AND (${pattern}::text IS NULL OR m."bodyText" ILIKE ${pattern} ESCAPE '!'
                  OR EXISTS (SELECT 1 FROM "StoredFile" f WHERE f."id" = ANY(m."attachmentFileIds") AND f."originalName" ILIKE ${pattern} ESCAPE '!'
                             AND (f."priced" = false OR ${pricesSeen}::boolean) AND f."category" IS DISTINCT FROM 'MEASUREMENTS'))
             AND (${fileKind}::text IS NULL OR EXISTS (SELECT 1 FROM "StoredFile" f WHERE f."id" = ANY(m."attachmentFileIds")
                  AND CASE WHEN ${fileKind}::text = 'FILE' THEN f."kind"::text NOT IN ('PHOTO', 'AUDIO') ELSE f."kind"::text = ${fileKind}::text END))
             AND (${mentions}::boolean = false OR EXISTS (SELECT 1 FROM "ChatMention" c WHERE c."messageId" = m."id" AND c."userId" = ${reader.userId}::uuid))
             AND (${fromIds}::uuid[] IS NULL OR m."id" = ANY(${fromIds}::uuid[]))
             AND (${fromFilter.senderHash}::text IS NULL OR (m."authorKind" = 'PARTY' AND left(encode(sha256(convert_to(lower(coalesce(m."authorName", '')), 'UTF8')), 'hex'), 16) = ${fromFilter.senderHash}::text))
             AND (${after?.at ?? null}::timestamptz IS NULL OR (m."at", m."id") < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
           ORDER BY m."at" DESC, m."id" DESC
           LIMIT ${take}`
      : (client as unknown as Prisma.TransactionClient).$queryRaw<Candidate[]>`
          SELECT m."id"::text AS id, m."threadId"::text AS "threadId", m."at"
            FROM "Message" m
           WHERE (m."threadId" = ANY(${threadIds}::uuid[]) OR (m."threadId" = ANY(${floorIds}::uuid[]) AND m."forFloor"))
             AND (m."audience" = 'OFFICE' OR NOT (m."threadId" = ANY(${held}::uuid[])) OR m."authorId" = ${reader.userId}::uuid)
             AND m."eventKey" IS NULL
             AND m."authorKind" <> 'SYSTEM'
             AND NOT EXISTS (SELECT 1 FROM "MessageErasure" e WHERE e."messageId" = m."id")
             AND NOT EXISTS (SELECT 1 FROM "MessageHide" h WHERE h."messageId" = m."id" AND h."userId" = ${reader.userId}::uuid)
             AND (${pattern}::text IS NULL OR m."bodyText" ILIKE ${pattern} ESCAPE '!'
                  OR EXISTS (SELECT 1 FROM "StoredFile" f WHERE f."id" = ANY(m."attachmentFileIds") AND f."originalName" ILIKE ${pattern} ESCAPE '!'
                             AND (f."priced" = false OR ${pricesSeen}::boolean) AND f."category" IS DISTINCT FROM 'MEASUREMENTS'))
             AND (${fileKind}::text IS NULL OR EXISTS (SELECT 1 FROM "StoredFile" f WHERE f."id" = ANY(m."attachmentFileIds")
                  AND CASE WHEN ${fileKind}::text = 'FILE' THEN f."kind"::text NOT IN ('PHOTO', 'AUDIO') ELSE f."kind"::text = ${fileKind}::text END))
             AND (${mentions}::boolean = false
                  OR EXISTS (SELECT 1 FROM "ChatMention" c WHERE c."messageId" = m."id" AND c."userId" = ${reader.userId}::uuid)
                  OR EXISTS (SELECT 1 FROM "MessageMention" mm WHERE mm."messageId" = m."id" AND mm."userId" = ${reader.userId}::uuid))
             AND (${fromIds}::uuid[] IS NULL OR m."id" = ANY(${fromIds}::uuid[]))
             AND (${fromFilter.senderHash}::text IS NULL OR (m."authorKind" = 'PARTY' AND left(encode(sha256(convert_to(lower(coalesce(m."authorName", '')), 'UTF8')), 'hex'), 16) = ${fromFilter.senderHash}::text))
             AND (${after?.at ?? null}::timestamptz IS NULL OR (m."at", m."id") < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
           ORDER BY m."at" DESC, m."id" DESC
           LIMIT ${take}`,
  )
  const page = candidates.slice(0, query.limit)
  const last = page.at(-1)
  const nextCursor = candidates.length > query.limit && last ? encodeCursor({ at: last.at, id: last.id }) : null

  // ---- the page's messages whole, their files through the reader's own walls.
  const walls = fileWallsOf(reader)
  const { rows, files } = await asReader(reader, async (client) => {
    const read = page.length === 0 ? [] : ((await client.message.findMany({
      where: { id: { in: page.map((row) => row.id) } },
      select: portal
        ? { id: true, threadId: true, authorKind: true, authorName: true, channel: true, bodyText: true, attachmentFileIds: true, at: true }
        : { id: true, threadId: true, authorKind: true, authorName: true, channel: true, bodyText: true, attachmentFileIds: true, at: true, authorId: true },
    })) as HitRow[])
    return { rows: read, files: await walls(client, read.flatMap((row) => row.attachmentFileIds)) }
  })
  const seen = await withoutWalled(reader, files)
  const byId = new Map(rows.map((row) => [row.id, row] as const))
  const ordered = page.flatMap((row) => (byId.has(row.id) ? [byId.get(row.id)!] : []))
  const faces = await messageFacesOf(reader, ordered)
  // The hits' chats as the chat list draws them (server A's rows: title facts, picture).
  const hitRefs = [...new Set(ordered.map((row) => row.threadId))].flatMap((threadId) => refOfThread.get(threadId) ?? [])
  const facts = new Map((await chatRowsOf(reader, hitRefs)).map((row) => [`${row.key.recordType}:${row.key.recordId}`, row] as const))

  const hits = ordered.flatMap((row) => {
    const ref = refOfThread.get(row.threadId)
    const fact = ref ? facts.get(`${ref.recordType}:${ref.recordId}`) : undefined
    const face = faces.get(row.id)
    if (!ref || !fact || !face) return []
    const open = row.attachmentFileIds.flatMap((fileId) => (seen.has(fileId) ? [seen.get(fileId)!] : []))
    // A name hit counts only for a file the reader may OPEN (never a locked one, never a walled one: those are not in `seen`).
    const byText = q !== null && row.bodyText.toLowerCase().includes(q.toLowerCase())
    const byName = q !== null && open.some((file) => file.locked === undefined && file.originalName.toLowerCase().includes(q.toLowerCase()))
    if (q !== null && !byText && !byName) return []
    const wanted = fileKind === null ? open : open.filter((file) => (fileKind === 'FILE' ? file.kind !== 'PHOTO' && file.kind !== 'AUDIO' : file.kind === fileKind))
    if (fileKind !== null && wanted.length === 0) return []
    const named = byName && !byText ? wanted.find((file) => file.locked === undefined && file.originalName.toLowerCase().includes(q!.toLowerCase())) : undefined
    const file = named ?? wanted[0] ?? null
    return [{
      key: fact.key,
      title: fact.title,
      picture: fact.picture,
      message: { id: row.id, at: toUtcIso(row.at), author: face, kind: file ? fileKindWordOf(file.kind) : ('TEXT' as const), excerpt: excerptAround(row.bodyText, byText ? q : null), file },
    }]
  })

  // ---- the chats whose title facts hold the words (≤ 10; none in one chat): the scope's rows as the chat list draws them.
  let chats: ConversationRow[] = []
  if (q !== null && !query.chat) {
    const needle = q.toLowerCase()
    const holds = (value: string | number | null) => value !== null && String(value).toLowerCase().includes(needle)
    chats = (await chatRowsOf(reader, refs)).filter((row) => [row.title.ref, row.title.subject, row.title.groupName, row.title.customerName, row.title.companyName, row.title.customerSeq].some(holds)).slice(0, SEARCH_CHATS_MAX)
  }

  // ---- "From anybody": the faces who wrote in the scope (one message of each, its author's face; hidden faces are one).
  const fromFaces = await writersOf(reader, threadIds, held)
  return { chats, hits, from: fromFaces, nextCursor, capped }
}

/** The people who wrote in these threads (one message each as the face reads it), newest first; hidden faces collapse to one. */
async function writersOf(reader: ChatReader, threadIds: readonly string[], held: readonly string[]): Promise<Face[]> {
  const portal = reader.door === 'portal'
  const reps = await asReader(reader, (client) =>
    (client as unknown as Prisma.TransactionClient).$queryRaw<{ id: string; authorKind: string; authorName: string | null; channel: string }[]>`
      SELECT (array_agg(m."id"::text ORDER BY m."at" DESC))[1] AS id, m."authorKind"::text AS "authorKind", m."authorName", m."channel"::text AS channel
        FROM "Message" m
       WHERE m."threadId" = ANY(${[...threadIds]}::uuid[])
         AND m."eventKey" IS NULL
         AND m."authorKind" <> 'SYSTEM'
         AND (${portal}::boolean = false OR m."audience" = 'PARTNER')
         AND (m."audience" = 'OFFICE' OR NOT (m."threadId" = ANY(${[...held]}::uuid[]))) -- the designer's wall
       GROUP BY m."authorKind", m."authorName", m."channel"
       ORDER BY max(m."at") DESC
       LIMIT ${FROM_MAX * 3}`,
  )
  const faces = await messageFacesOf(reader, reps)
  const out = new Map<string, Face>()
  for (const rep of reps) {
    const face = faces.get(rep.id)
    // Every hidden face is one "The factory" (A numbers them per person: here they are one entry, under the first one's key).
    const key = face ? (face.hidden ? 'factory' : face.key) : null
    if (face && key && !out.has(key)) out.set(key, face)
    if (out.size >= FROM_MAX) break
  }
  return [...out.values()]
}
