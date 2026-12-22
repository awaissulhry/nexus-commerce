import { oksOf, withOks, type OksView } from '../chat/ok-reads'
import type { Prisma } from '@nexus/factory-db'
import { LIVE_FILE_STATUS } from '../../files/live' // s3-files (N11)
import { NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { smallAddresses } from '../../../modules/product/images/small-pictures'
// owr-s5-1 (file src): the floor files' short links.
import { dispositionOf, PREVIEW_URL_SECONDS } from '@nexus/factory-domain/files/preview/rules'
// Session 5 (Owner round 2026-12-17, N24): papers on the floor (a PDF opens in the browser, another paper downloads), Update / Question.
import { previewModeOf } from '@nexus/factory-domain/files/preview/rules'
import { floorFileTypeOf, floorPaperName, isFloorKind, type FloorFileType, type FloorKind } from '@nexus/factory-domain/threads/chat/floor-chat'
import { isStorageKey } from '@nexus/factory-domain/files/keys'
import { storeCall } from '../../files/files'
import { processFiles } from '../../files/service'
import { basketHome } from '../../../modules/production/baskets/home'
import { basketScopesOf, basketWordsFor, orderFactsOf } from '../../../modules/production/baskets/store'
import { systemView } from '../../../modules/production/scans/access'
import type { Reader } from '../../../modules/production/scans/store'
import { scanSubjectFor } from '../../../modules/production/settings/subject'
import { basketMessagesWhere, CHAT_NOT_FOUND, chatMessagesWhere, chatPlaceOf, floorChatCaller, givenTo, isLead, openToday, roomMessagesWhere, roomOf, threadOfPlace, type ChatPlace } from './access'
// Session 5 (Owner round 2026-12-17, N23): the chats with the brand a worker is in (bridges).
import { bridgeMessagesWhere, floorBridgesOf, type FloorBridge } from './access'
// Session 5 N24: the team rooms a worker is in.
import { floorTeamsOf, type FloorTeam } from './access'
import { CHAT_FILE_KINDS, type FloorChatKind } from './rules'
import { brandPaperWaits, bridgeFileReachesFloor, floorPaperWaits } from '@nexus/factory-domain/threads/chat/floor-bridge'
import {
  excerptAround,
  excerptOf,
  FLOOR_CHAT_LIMITS,
  floorChatKeyOf,
  floorChatOrder,
  floorFaceOf,
  bridgeFaceOf,
  isFloorMention,
  keyTextOf,
  messageKindOf,
  searchHit,
  searchWordsOf,
  EVERYBODY_KEY,
  type FloorFace,
  type FloorMention,
  type FloorMessageKind,
  type FloorSearchKind,
} from './rules'

/**
 * The floor chat's reads (owr-s5-1; design plan.md § 5d row 5, walks 16, 29, 98; prototype chat.js floorThreads / floorConversation):
 *
 *   GET /floor/chat/state                 { on }: the site's FLOOR_CHAT gate (never refused: the web hides the Chat tab and the
 *                                         basket's Chat when off)
 *   GET /floor/chat                       the list: "Floor · everybody" first, then the baskets of the device's department pick
 *                                         (the phone home's list, need to know applied) and the open baskets of the site with
 *                                         talk — for a worker only the ones given to them (the prototype's maySeeBasket), for the
 *                                         team leader all — newest talk first. Each row: the basket's code (title), its
 *                                         customer's CODE · what it is (sub), its picture, its last message, `lastAt`. No unread
 *                                         count: what was read lives on the device (no read record of a worker)
 *   GET /floor/chat/:key/messages?after=  the bubbles: words, quote, voice, photo, @ role, time; the face through ONE allow-list
 *                                         (rules.floorFaceOf); a deleted message ("Delete for everyone", MessageErasure) is a
 *                                         line with no words and no file; owr-s5-7: `pinned`, the chat's newest pinned message
 *                                         (prototype chat.js:201/204 `cd-pin`; pinned in the office, never who pinned it);
 *                                         owr-s5-8 `?before=`: the page just before a message of this chat (older messages)
 *   GET /floor/chat/search?q=&kind=&key=  owr-s5-7 (prototype chat.js:93-104, :198, :204): the messages of the list's chats (or of
 *                                         the ONE chat `key` names, after its walls) with the words and of the kind, newest first;
 *                                         owr-s5-8: a photo hit carries its photo (`file`, the message view's short link);
 *                                         owr-s5-9: a voice hit its length (`seconds`), and every voice file of a message too
 * Session 5 N23 (Owner round 2026-12-17, Q1 = A): a chat with the brand the office opened with the floor (`bridge:<groupId>`) is a row
 * of the list (kind BRIDGE: its name, the customer's CODE, never its name) for the worker the office put in it; its messages are the
 * group thread's shared ones (access.bridgeMessagesWhere), each face by rules.bridgeFaceOf (YOU · OFFICE · WORKER by the shown name ·
 * CUSTOMER), its files read through the system view (the floor's own file wall keys on ONE site): a photo or a voice message of the chat,
 * any other file only with its FLOOR mark (factory-domain threads/chat/floor-bridge bridgeFileReachesFloor; the floor's file view shows
 * photos and voice messages), never a priced one. The list-wide search (no key) does not look in bridges; `key=bridge:<id>` does.
 * Session 5 N24 (Owner round 2026-12-17, "a full chat for the team leader"): the reader's team rooms (`team:<teamId>`, kind TEAM: the team's
 * name; access.floorTeamsOf — a worker in that team today) are rows of the list, right after "Floor · everybody", and the list-wide search
 * looks in them; an office post shows "Office · <first name>" (rules.floorFaceOf); a post says what it is (`floorKind`: UPDATE · QUESTION);
 * a paper (a PDF, a Word or Excel paper, a CSV, a text: kind FILE, its short type in `type`, never its name) reads as a photo does — shared
 * with the FLOOR, never priced, not deleted; its link opens a PDF in the browser and downloads any other paper, under a plain name.
 * Every route asks the gate first (access.floorChatCaller). The floor role reads no thread, message or order: after the floor's
 * checks they are read through the tenant's system view, and nothing goes back but the floor's view: never a person id, a
 * customer's name, a price or an amount, a mail, an office note that is not for the floor.
 */

// ---- shapes ----------------------------------------------------------------------------------------------------------------------

export interface FileView {
  readonly id: string
  /** Session 5 N24: + FILE — a paper (an ATTACHMENT file: a PDF, a Word or Excel paper, a CSV, a text). */
  readonly kind: 'PHOTO' | 'AUDIO' | 'FILE'
  /** A presigned GET that lives 60 seconds (the file's own short link; a photo, a voice note and a PDF inline, another paper as a download): only for an AVAILABLE file; else null. */
  readonly src: string | null
  readonly expiresAt: string | null
  /** owr-s5-9: a voice note's length in whole seconds (StoredFile.durationSeconds); null for a photo and for a voice kept before it. */
  readonly seconds: number | null
  /** Session 5 N24: a paper's short type (PDF · DOC · SHEET · TEXT; never its name); null for a photo and a voice note. */
  readonly type: FloorFileType | null
  /** Session 5 N23: true on a paper of a chat with the brand that waits for the office (the brand is given nothing of it yet); absent on every other file. */
  readonly waitsForOffice?: true
}

export interface QuoteView {
  readonly id: string
  readonly face: FloorFace
  readonly name: string | null
  readonly kind: FloorMessageKind
  readonly text: string
  readonly erased: boolean
}

/** owr-s5-20 step 9: a worker's department as the chips draw it (its number, names). */
export interface AuthorDepartmentView {
  readonly number: number
  readonly name: string
  readonly shortName: string
  readonly nameI18n: Record<string, string>
}

export interface FloorMessageView {
  readonly id: string
  readonly at: string
  readonly face: FloorFace
  /** A worker's name only where the site names workers; else null. */
  readonly name: string | null
  /** owr-s5-20 step 9: a named worker's department (their open session's pick); null otherwise. */
  readonly department: AuthorDepartmentView | null
  readonly kind: FloorMessageKind
  readonly text: string
  /** The words were cut at the floor's length (the rest stays in the office). */
  readonly cut: boolean
  readonly files: FileView[]
  readonly quote: QuoteView | null
  /** "@ Designer" · "@ Team leader" (Message.floorMention). */
  readonly mention: FloorMention | null
  /** "This message was deleted": no words, no file, no quote. */
  readonly erased: boolean
  /** Session 5 N24: "Update" · "Question" (Message.floorKind); null: a plain message (and a deleted one). */
  readonly floorKind: FloorKind | null
  /** Session 5 N23 (screens): a paper of the customer rides on it and waits for the office ("Waits for the office"): nothing of the file; absent: none. */
  readonly fileWaits?: true
  /** What people said under it with one tap, counted; absent: nobody. */
  readonly oks?: OksView
}

export interface LastView {
  readonly face: FloorFace
  readonly name: string | null
  readonly kind: FloorMessageKind
  readonly text: string
  readonly mention: FloorMention | null
  readonly erased: boolean
  readonly at: string
  /** Session 5 N24: "Update" · "Question"; null: a plain message (and a deleted one). */
  readonly floorKind: FloorKind | null
  /** Session 5 N23 (screens): as the message's: a paper of the customer waits for the office (a paper alone is never an empty line). */
  readonly fileWaits?: true
}

export interface PictureView {
  readonly fileId: string
  readonly src: string
  readonly expiresAt: string | null
}

export interface ChatRowView {
  readonly key: string
  readonly kind: FloorChatKind
  /** A basket's code; a chat with the brand's name; session 5 N24: a team's name; null for "Floor · everybody" (the web's words). */
  readonly title: string | null
  /** A basket's customer CODE · what it is; null for "Floor · everybody" (the web's words). */
  readonly sub: string | null
  readonly basketId: string | null
  readonly picture: PictureView | null
  readonly last: LastView | null
  readonly lastAt: string | null
  /** Session 5 N23 (screens): the office closed this chat with the brand (read, never written in); absent: open. */
  readonly closed?: true
}

/** owr-s5-7: the chat's newest pinned message (the line above the bubbles). */
export interface PinnedView {
  readonly messageId: string
  readonly text: string
  readonly face: FloorFace
  readonly name: string | null
  readonly kind: FloorMessageKind
}

/** owr-s5-7: one search result: the chat it is in, the message, its words around the hit, its face and kind. */
export interface SearchResultView {
  readonly key: string
  readonly messageId: string
  readonly text: string
  readonly face: FloorFace
  readonly name: string | null
  readonly kind: FloorMessageKind
  readonly at: string
  /** owr-s5-8: a PHOTO result's photo (the message view's file, its 60-second short link); null for TEXT and VOICE. */
  readonly file: FileView | null
  /** owr-s5-9 (chat.js:90 "Voice · 0:06"): a VOICE result's length in whole seconds (its voice note's); null for TEXT, PHOTO and a voice kept before it. */
  readonly seconds: number | null
}

// ---- messages as the floor reads them ------------------------------------------------------------------------------------------

const MESSAGE_COLUMNS = {
  id: true,
  threadId: true,
  authorKind: true,
  authorId: true,
  authorName: true,
  bodyText: true,
  attachmentFileIds: true,
  replyToMessageId: true,
  floorMention: true,
  floorKind: true, // session 5 N24
  at: true,
} as const satisfies Prisma.MessageSelect

type MessageRow = Prisma.MessageGetPayload<{ select: typeof MESSAGE_COLUMNS }>

interface Seen {
  readonly files: ReadonlyMap<string, FileView>
  readonly erased: ReadonlySet<string>
  readonly namesWorkers: boolean
  /** owr-s5-20 step 9: each named worker author's department (their open session's pick), by worker id. */
  readonly departments?: ReadonlyMap<string, AuthorDepartmentView>
  /** Session 5 N23: the chat with the brand these messages are of (its faces: rules.bridgeFaceOf); absent: a floor chat. */
  readonly bridge?: FloorBridge | undefined
  /** Session 5 N23: the customer's papers in these messages that wait for the office (ids, never sent): only a chat with the brand has them. */
  readonly waiting?: ReadonlySet<string>
}

/** Session 5 N23: a message's face for this reader — a chat with the brand's own rule, else the floor's ONE allow-list. */
const faceFor = (row: Pick<MessageRow, 'authorKind' | 'authorId' | 'authorName'>, seen: Seen, context: FloorContext) =>
  seen.bridge ? bridgeFaceOf(row, { actorId: context.actorId }) : floorFaceOf(row, { actorId: context.actorId, namesWorkers: seen.namesWorkers })

const asWords = (value: Prisma.JsonValue | null): Record<string, string> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).flatMap(([key, word]) => (typeof word === 'string' ? [[key, word]] : []))) : {}

/**
 * owr-s5-20 step 9 (look S5-4 (1)): the department of each worker who wrote one of these messages — the department their phone picked in
 * its OPEN session at this site (FloorSession.departmentId, the newest), read as the floor (its own site's sessions); only where the
 * site names workers (the face says the name there too). No other fact of the person goes back.
 */
async function authorDepartmentsOf(caller: CommandCaller, context: FloorContext, rows: readonly MessageRow[], namesWorkers: boolean): Promise<Map<string, AuthorDepartmentView>> {
  const workers = namesWorkers ? [...new Set(rows.flatMap((row) => (row.authorKind === 'WORKER' && row.authorId ? [row.authorId] : [])))] : []
  if (workers.length === 0) return new Map()
  return caller.withClient(async (db: Reader) => {
    const sessions = await db.floorSession.findMany({ where: { siteId: context.siteId, workerId: { in: workers }, endedAt: null, departmentId: { not: null } }, orderBy: [{ startedAt: 'desc' }, { id: 'asc' }], select: { workerId: true, departmentId: true } })
    const pick = new Map<string, string>()
    for (const session of sessions) if (session.workerId && session.departmentId && !pick.has(session.workerId)) pick.set(session.workerId, session.departmentId)
    const ids = [...new Set(pick.values())]
    const departments = new Map((ids.length === 0 ? [] : await db.department.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, name: true, shortName: true, nameI18n: true } })).map((row) => [row.id, row]))
    const out = new Map<string, AuthorDepartmentView>()
    for (const [workerId, departmentId] of pick) {
      const department = departments.get(departmentId)
      if (department) out.set(workerId, { number: department.number, name: department.name, shortName: department.shortName, nameI18n: asWords(department.nameI18n) })
    }
    return out
  })
}

/** Presigns at once (each writes its own gateway ledger row; the list's pictures go 8 at a time too). */
const PRESIGN_AT_ONCE = 8

interface StoredRow {
  readonly id: string
  readonly kind: string
  readonly status: string
  readonly contentType: string
  readonly storeAccountId: string
  readonly storageKey: string
}

/** Session 5 N24: how a file's short link serves it — a voice note and a photo inline, a paper inline when a browser shows it (a PDF), else as a download; never the uploaded name. */
function servedAs(file: Pick<StoredRow, 'kind' | 'contentType'>): string {
  if (file.kind === 'AUDIO') return dispositionOf('inline', 'voice-message')
  if (file.kind === 'PHOTO') return dispositionOf('inline', 'photo')
  return dispositionOf(previewModeOf(file.contentType), floorPaperName(file.contentType))
}

/** Session 5 N24: a stored file as the floor's view of it (a paper as FILE with its short type). */
function fileViewOf(file: StoredRow & { readonly durationSeconds: number | null }, links: ReadonlyMap<string, { readonly src: string; readonly expiresAt: string }>): FileView {
  const kind: FileView['kind'] = file.kind === 'AUDIO' ? 'AUDIO' : file.kind === 'PHOTO' ? 'PHOTO' : 'FILE'
  return { id: file.id, kind, src: links.get(file.id)?.src ?? null, expiresAt: links.get(file.id)?.expiresAt ?? null, seconds: kind === 'AUDIO' ? (file.durationSeconds ?? null) : null, type: kind === 'FILE' ? floorFileTypeOf(file.contentType) : null }
}

/**
 * The short link of each AVAILABLE file (the floor's own files path: what the floor reads at GET /files/:id/preview): a presigned GET
 * of the file itself, 60 seconds, inline, made as the tenant's system caller (a floor caller presigns so, as the download does). The
 * link names no file: the name it is served with is "photo" or "voice-message", never the uploaded name (it could name a person). A
 * file the store cannot presign now, or whose key no upload could have made, gets no link (the chat still reads).
 */
async function linksOf(caller: CommandCaller, files: readonly StoredRow[]): Promise<Map<string, { readonly src: string; readonly expiresAt: string }>> {
  const wanted = files.filter((file) => file.status === 'AVAILABLE' && isStorageKey(file.storageKey))
  const links = new Map<string, { readonly src: string; readonly expiresAt: string }>()
  if (wanted.length === 0) return links
  const runtime = processFiles()
  const store = systemView(caller)
  for (let at = 0; at < wanted.length; at += PRESIGN_AT_ONCE) {
    const part = wanted.slice(at, at + PRESIGN_AT_ONCE)
    const made = await Promise.all(
      part.map((file) =>
        storeCall(() =>
          runtime.storage.presignDownload(store, file.storeAccountId, {
            key: file.storageKey,
            contentType: file.contentType,
            disposition: servedAs(file), // session 5 N24: a paper too
            expiresInSeconds: PREVIEW_URL_SECONDS,
            now: runtime.clock.now(),
          }),
        ).catch(() => null),
      ),
    )
    part.forEach((file, index) => {
      const request = made[index]
      if (request) links.set(file.id, { src: request.url, expiresAt: toUtcIso(request.expiresAt) })
    })
  }
  return links
}

/**
 * What the floor may see of these messages: their files (photos, voice notes and — session 5 N24 — papers shared with the FLOOR, not
 * deleted, never priced, read as the floor: row-level security keeps them to its site; a link only for an AVAILABLE one), which were
 * deleted for everyone, and whether the site names workers.
 */
async function seenOf(caller: CommandCaller, context: FloorContext, rows: readonly MessageRow[], place?: ChatPlace | null): Promise<Seen> {
  if (place && 'bridge' in place) return bridgeSeenOf(caller, place.bridge, rows)
  const fileIds = [...new Set(rows.flatMap((row) => row.attachmentFileIds))]
  const files = await caller.withClient(async (db: Reader) => ({
    // owr-s5-9: + durationSeconds (the floor role reads it: a voice note's length).
    // Session 5 N24: + papers (ATTACHMENT), never a priced file (a priced file never has the FLOOR mark: asked again here).
    files: fileIds.length === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: fileIds }, status: LIVE_FILE_STATUS /* s3-files: a removed file is gone from the floor */, kind: { in: [...CHAT_FILE_KINDS] }, visibility: { has: 'FLOOR' }, priced: false }, select: { id: true, kind: true, status: true, contentType: true, storeAccountId: true, storageKey: true, durationSeconds: true } }),
    namesWorkers: (await scanSubjectFor(db, context.siteId)) === 'WORKER',
  }))
  const links = await linksOf(caller, files.files)
  const ids = rows.map((row) => row.id)
  const erased = ids.length === 0 ? [] : await systemView(caller).withClient((db: Reader) => db.messageErasure.findMany({ where: { messageId: { in: ids } }, select: { messageId: true } }))
  return {
    files: new Map(files.files.map((file) => [file.id, fileViewOf(file, links)])),
    erased: new Set(erased.map((row) => row.messageId)),
    namesWorkers: files.namesWorkers,
    departments: await authorDepartmentsOf(caller, context, rows, files.namesWorkers),
  }
}

/**
 * Session 5 N23: what a bridge's floor people may see of these messages — the files of THIS chat (its group's, not deleted) that reach
 * the floor (bridgeFileReachesFloor: a photo or a voice message, another kind only with its FLOOR mark; never a priced one) and that the
 * floor's file view shows (photos and voice messages), read through the system view (the bridge's people may work at two sites; the
 * floor role's file wall keys on one); which were deleted for everyone. No name rule of a site and no department: the brand's chat
 * names its floor people by their shown names.
 */
async function bridgeSeenOf(caller: CommandCaller, bridge: FloorBridge, rows: readonly MessageRow[]): Promise<Seen> {
  const fileIds = [...new Set(rows.flatMap((row) => row.attachmentFileIds))]
  const system = systemView(caller)
  const stored =
    fileIds.length === 0
      ? []
      : await system.withClient((db: Reader) =>
          db.storedFile.findMany({ where: { id: { in: fileIds }, recordType: 'ChatGroup', recordId: bridge.groupId, status: LIVE_FILE_STATUS }, select: { id: true, kind: true, status: true, contentType: true, storeAccountId: true, storageKey: true, durationSeconds: true, visibility: true, priced: true } }),
        )
  // Session 5 N24: + papers (ATTACHMENT): with their FLOOR mark only (bridgeFileReachesFloor), never priced.
  const files = stored.filter((file) => (CHAT_FILE_KINDS as readonly string[]).includes(file.kind) && bridgeFileReachesFloor({ kind: file.kind, visibility: file.visibility, priced: file.priced }))
  const links = await linksOf(caller, files)
  const ids = rows.map((row) => row.id)
  const erased = ids.length === 0 ? [] : await system.withClient((db: Reader) => db.messageErasure.findMany({ where: { messageId: { in: ids } }, select: { messageId: true } }))
  return {
    // A paper the brand is not given yet says so (the leader's own bubble: "waits for the office").
    files: new Map(files.map((file) => [file.id, { ...fileViewOf(file, links), ...(floorPaperWaits({ recordType: 'ChatGroup', kind: file.kind, visibility: file.visibility }) ? { waitsForOffice: true as const } : {}) }])),
    erased: new Set(erased.map((row) => row.messageId)),
    namesWorkers: false,
    departments: new Map(),
    bridge,
    // The customer's papers the office has not let in: the floor is told that one waits, nothing of it.
    waiting: new Set(stored.filter((file) => brandPaperWaits({ recordType: 'ChatGroup', kind: file.kind, visibility: file.visibility, priced: file.priced })).map((file) => file.id)),
  }
}

const mentionOf = (row: Pick<MessageRow, 'floorMention'>): FloorMention | null => (isFloorMention(row.floorMention) ? row.floorMention : null)
/** Session 5 N24: what a post is (Update · Question), or null. */
const floorKindOf = (row: Pick<MessageRow, 'floorKind'>): FloorKind | null => (isFloorKind(row.floorKind) ? row.floorKind : null)

/** Session 5 N23: a paper of the customer on this message still waits for the office. */
const fileWaitsOf = (row: Pick<MessageRow, 'id' | 'attachmentFileIds'>, seen: Seen): { fileWaits?: true } => (!seen.erased.has(row.id) && row.attachmentFileIds.some((id) => seen.waiting?.has(id)) ? { fileWaits: true } : {})

function filesOf(row: MessageRow, seen: Seen): FileView[] {
  return row.attachmentFileIds.flatMap((id) => {
    const file = seen.files.get(id)
    return file ? [file] : []
  })
}

function lastOf(row: MessageRow, seen: Seen, context: FloorContext): LastView {
  const erased = seen.erased.has(row.id)
  const face = faceFor(row, seen, context)
  return { ...face, kind: erased ? 'TEXT' : messageKindOf(filesOf(row, seen).map((file) => file.kind)), text: erased ? '' : excerptOf(row.bodyText), mention: erased ? null : mentionOf(row), erased, at: toUtcIso(row.at), floorKind: erased ? null : floorKindOf(row), ...fileWaitsOf(row, seen) }
}

function messageOf(row: MessageRow, seen: Seen, context: FloorContext, quoted: ReadonlyMap<string, MessageRow>): FloorMessageView {
  const erased = seen.erased.has(row.id)
  const face = faceFor(row, seen, context)
  const files = erased ? [] : filesOf(row, seen)
  const of = row.replyToMessageId && !erased ? quoted.get(row.replyToMessageId) : undefined
  const quote: QuoteView | null = of
    ? (() => {
        const gone = seen.erased.has(of.id)
        return { id: of.id, ...faceFor(of, seen, context), kind: gone ? 'TEXT' : messageKindOf(filesOf(of, seen).map((file) => file.kind)), text: gone ? '' : excerptOf(of.bodyText), erased: gone }
      })()
    : null
  return {
    id: row.id,
    at: toUtcIso(row.at),
    ...face,
    // owr-s5-20 step 9: a named worker's department after the name (P/chat.js chatBubble); none for any other face.
    department: face.face === 'WORKER' && row.authorId ? (seen.departments?.get(row.authorId) ?? null) : null,
    kind: erased ? 'TEXT' : messageKindOf(files.map((file) => file.kind)),
    text: erased ? '' : row.bodyText.slice(0, FLOOR_CHAT_LIMITS.text),
    cut: !erased && row.bodyText.length > FLOOR_CHAT_LIMITS.text,
    files,
    quote,
    mention: erased ? null : mentionOf(row),
    erased,
    floorKind: erased ? null : floorKindOf(row), // session 5 N24
    ...fileWaitsOf(row, seen),
  }
}

// ---- GET /floor/chat/:key/messages ----------------------------------------------------------------------------------------------

export interface MessagesQuery {
  /** A message of this chat: what came after it (oldest first). Left out: the newest page. */
  readonly after?: string | undefined
  /** owr-s5-8: a message of this chat: the page just before it (oldest first). Never with `after`. */
  readonly before?: string | undefined
}

/**
 * One chat's messages, oldest first. Without `after` / `before`: the newest page, `more` = older ones exist. With `after` (a message of
 * this chat): what came since, `more` = more than a page came. owr-s5-8, with `before` (a message of this chat): the page just before
 * it, `more` = older ones still exist (the feed's older messages; a jump to an old one, prototype chatFind / chatJump). A message not of
 * this chat as `after` or `before` reads as an unknown chat (404, after every wall of the chat itself); both at once: 400.
 */
export async function floorChatMessages(caller: CommandCaller, rawKey: string, query: MessagesQuery = {}): Promise<{ readonly key: string; readonly messages: FloorMessageView[]; readonly more: boolean; readonly pinned: PinnedView | null }> {
  const context = await floorChatCaller(caller)
  if (query.after && query.before) throw new ValidationError('Give after or before, not both.', [{ path: 'querystring/before', message: 'Give after or before, not both.' }])
  const key = floorChatKeyOf(rawKey)
  if (!key) throw new NotFoundError(CHAT_NOT_FOUND)
  const place = await chatPlaceOf(caller, context, key)
  const page = FLOOR_CHAT_LIMITS.page
  const read = await systemView(caller).withClient(async (db: Reader) => {
    const thread = await threadOfPlace(db, place)
    if (!thread) {
      if (query.after || query.before) throw new NotFoundError(CHAT_NOT_FOUND)
      return { rows: [] as MessageRow[], more: false, quoted: new Map<string, MessageRow>(), pinned: null }
    }
    const where = chatMessagesWhere(place, thread.id)
    /** The message `after` / `before` names, only of THIS chat (another chat's, or none: an unknown chat). */
    const anchorOf = async (id: string) => {
      const anchor = isUuid(id) ? await db.message.findFirst({ where: { AND: [where, { id }] }, select: { id: true, at: true } }) : null
      if (!anchor) throw new NotFoundError(CHAT_NOT_FOUND)
      return anchor
    }
    let rows: MessageRow[]
    let more: boolean
    if (query.after) {
      const anchor = await anchorOf(query.after)
      const found = await db.message.findMany({ where: { AND: [where, { OR: [{ at: { gt: anchor.at } }, { at: anchor.at, id: { gt: anchor.id } }] }] }, orderBy: [{ at: 'asc' }, { id: 'asc' }], take: page + 1, select: MESSAGE_COLUMNS })
      more = found.length > page
      rows = found.slice(0, page)
    } else if (query.before) {
      // owr-s5-8: the page just before the anchor, in the newest page's order (time, then id), turned oldest first.
      const anchor = await anchorOf(query.before)
      const found = await db.message.findMany({ where: { AND: [where, { OR: [{ at: { lt: anchor.at } }, { at: anchor.at, id: { lt: anchor.id } }] }] }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: page + 1, select: MESSAGE_COLUMNS })
      more = found.length > page
      rows = found.slice(0, page).reverse()
    } else {
      const found = await db.message.findMany({ where, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: page + 1, select: MESSAGE_COLUMNS })
      more = found.length > page
      rows = found.slice(0, page).reverse()
    }
    // The quoted messages, only from this chat (a quote of anything else shows no quote).
    const quoteIds = [...new Set(rows.flatMap((row) => (row.replyToMessageId ? [row.replyToMessageId] : [])))]
    const quotes = quoteIds.length === 0 ? [] : await db.message.findMany({ where: { AND: [where, { id: { in: quoteIds } }] }, select: MESSAGE_COLUMNS })
    // owr-s5-7: the newest pinned message of THIS chat by its time (chat.js:201), one deleted for everyone passed over.
    const pinned = await db.message.findFirst({ where: { AND: [where, { pins: { some: {} } }, { erasures: { none: {} } }] }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: MESSAGE_COLUMNS })
    return { rows, more, quoted: new Map(quotes.map((row) => [row.id, row])), pinned }
  })
  const seen = await seenOf(caller, context, [...read.rows, ...read.quoted.values(), ...(read.pinned ? [read.pinned] : [])], place)
  // What people said under them with one tap, counted: the floor reads no name of who.
  const oks = await systemView(caller).withClient((db: Reader) => oksOf(db as Parameters<typeof oksOf>[0], read.rows.filter((row) => !seen.erased.has(row.id)).map((row) => row.id), { id: context.actorId, names: null }))
  return { key: keyTextOf(key), messages: read.rows.map((row) => withOks(messageOf(row, seen, context, read.quoted), oks)), more: read.more, pinned: read.pinned ? pinnedOf(read.pinned, seen, context) : null }
}

/** owr-s5-7: the pinned line: its words cut as a list row's, its face and kind (a pinned message deleted for everyone never comes here). */
function pinnedOf(row: MessageRow, seen: Seen, context: FloorContext): PinnedView {
  const face = faceFor(row, seen, context)
  return { messageId: row.id, text: excerptOf(row.bodyText), ...face, kind: messageKindOf(filesOf(row, seen).map((file) => file.kind)) }
}

// ---- GET /floor/chat ------------------------------------------------------------------------------------------------------------

const OPEN_WORK_ORDERS = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
/** The most baskets with talk one list looks at. */
const TALK_LOOK = 500

interface BasketRowFacts {
  readonly id: string
  readonly code: string
  readonly customerCode: string | null
  readonly label: string | null
  readonly picture: PictureView | null
}

const subOf = (basket: Pick<BasketRowFacts, 'customerCode' | 'label'>): string | null => [basket.customerCode, basket.label].filter((part): part is string => Boolean(part)).join(' · ') || null

/**
 * The open baskets of the site with talk that this device may list: the team leader all, a worker only the ones given to them — of a
 * restricted order only the ones given to them today (S5 N25: the list names no chat that does not open).
 */
async function talkBaskets(caller: CommandCaller, context: FloorContext, skip: ReadonlySet<string>): Promise<BasketRowFacts[]> {
  const system = systemView(caller)
  const talked = await system.withClient(async (db: Reader) =>
    (
      await db.message.findMany({
        where: { aboutKind: 'Bundle', direction: 'INTERNAL_NOTE', channel: 'APP', forFloor: true, amount: null, thread: { is: { recordType: 'WorkOrder', siteId: context.siteId } } },
        distinct: ['aboutId'],
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
        take: TALK_LOOK,
        select: { aboutId: true },
      })
    ).flatMap((row) => (row.aboutId && !skip.has(row.aboutId) ? [row.aboutId] : [])),
  )
  if (talked.length === 0) return []
  const bundles = await caller.withClient((db: Reader) =>
    db.bundle.findMany({ where: { id: { in: talked }, siteId: context.siteId, status: 'ACTIVE', workOrder: { is: { status: { in: [...OPEN_WORK_ORDERS] } } } }, select: { id: true, code: true, workOrderId: true, workOrderSizeId: true, quantity: true, part: true } }),
  )
  const given = isLead(context) ? null : await caller.withClient((db: Reader) => givenTo(db, context.actorId, bundles.map((bundle) => bundle.id)))
  const theirs = bundles.filter((bundle) => given === null || given.has(bundle.id))
  const closed = new Set<string>()
  if (given !== null) {
    const scopes = await system.withClient((db: Reader) => basketScopesOf(db, theirs))
    for (const bundle of theirs) if (scopes.get(bundle.id)?.restricted && !(await openToday(caller, context, bundle))) closed.add(bundle.id)
  }
  const order = new Map(talked.map((id, at) => [id, at]))
  const listed = theirs.filter((bundle) => !closed.has(bundle.id)).sort((a, b) => order.get(a.id)! - order.get(b.id)!).slice(0, FLOOR_CHAT_LIMITS.baskets)
  if (listed.length === 0) return []
  const facts = new Map<string, Awaited<ReturnType<typeof orderFactsOf>>>()
  for (const bundle of listed) facts.set(bundle.id, await system.withClient((db: Reader) => orderFactsOf(db, { workOrderId: bundle.workOrderId, workOrderSizeId: bundle.workOrderSizeId, siteId: context.siteId })))
  const words = await caller.withClient((db: Reader) => basketWordsFor(db, listed))
  // The pictures: one small address per distinct order picture (the phone home's way).
  const fileIds = [...new Set([...facts.values()].flatMap((one) => (one.picture ? [one.picture.fileId] : [])))]
  const files = fileIds.length === 0 ? [] : await system.withClient((db: Reader) => db.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } }))
  const addresses = await smallAddresses(system, files)
  return listed.map((bundle) => {
    const fileId = facts.get(bundle.id)?.picture?.fileId
    const address = fileId ? addresses.get(fileId) : undefined
    return {
      id: bundle.id,
      code: bundle.code,
      customerCode: facts.get(bundle.id)?.customerCode ?? null,
      label: words.get(bundle.id)?.label ?? null,
      picture: fileId && address ? { fileId, src: address.url, expiresAt: address.expiresAt } : null,
    }
  })
}

/**
 * The baskets of the list (the prototype's floorThreads keys after "Floor · everybody"): the department's baskets — the phone home's
 * "In this department" list (its need-to-know rule), for a device that scans — then the open baskets with talk this device may list.
 * owr-s5-7: the search looks in exactly these chats.
 */
async function listBaskets(caller: CommandCaller, context: FloorContext): Promise<BasketRowFacts[]> {
  const here: BasketRowFacts[] = holds(actorOf(context), PRODUCTION_SCAN)
    ? (await basketHome(caller)).here.slice(0, FLOOR_CHAT_LIMITS.baskets).map((row) => ({ id: row.bundleId, code: row.code, customerCode: row.customerCode || null, label: row.label, picture: row.picture }))
    : []
  const talk = await talkBaskets(caller, context, new Set(here.map((row) => row.id)))
  return [...here, ...talk].slice(0, FLOOR_CHAT_LIMITS.baskets)
}

/** GET /floor/chat: the list, as the prototype's floorChatList draws it. */
export async function floorChatList(caller: CommandCaller): Promise<{ readonly chats: ChatRowView[] }> {
  const context = await floorChatCaller(caller)
  const baskets = await listBaskets(caller, context)

  // The last message of each chat, through the system view.
  const last = await systemView(caller).withClient(async (db: Reader) => {
    const room = await roomOf(db, context.siteId)
    const roomThread = room ? await db.thread.findFirst({ where: { recordType: 'FloorRoom', recordId: room.id }, select: { id: true } }) : null
    const ofBasket = new Map(baskets.map((basket) => [basket.id, basket]))
    const cells = baskets.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: [...ofBasket.keys()] } }, select: { id: true, workOrderId: true } })
    const threads = cells.length === 0 ? [] : await db.thread.findMany({ where: { recordType: 'WorkOrder', recordId: { in: [...new Set(cells.map((cell) => cell.workOrderId))] } }, select: { id: true, recordId: true } })
    const threadOf = new Map(threads.map((thread) => [thread.recordId, thread.id]))
    const rows = new Map<string, MessageRow>()
    if (roomThread) {
      const row = await db.message.findFirst({ where: roomMessagesWhere(roomThread.id), orderBy: [{ at: 'desc' }, { id: 'desc' }], select: MESSAGE_COLUMNS })
      if (row) rows.set(EVERYBODY_KEY, row)
    }
    for (const cell of cells) {
      const threadId = threadOf.get(cell.workOrderId)
      if (!threadId) continue
      const row = await db.message.findFirst({ where: basketMessagesWhere(threadId, cell.id), orderBy: [{ at: 'desc' }, { id: 'desc' }], select: MESSAGE_COLUMNS })
      if (row) rows.set(cell.id, row)
    }
    return rows
  })
  const seen = await seenOf(caller, context, [...last.values()])
  const lastView = (key: string): LastView | null => {
    const row = last.get(key)
    return row ? lastOf(row, seen, context) : null
  }
  const rows: ChatRowView[] = [
    { key: EVERYBODY_KEY, kind: 'EVERYBODY', title: null, sub: null, basketId: null, picture: null, last: lastView(EVERYBODY_KEY), lastAt: lastView(EVERYBODY_KEY)?.at ?? null },
    ...baskets.map((basket) => {
      const one = lastView(basket.id)
      return { key: keyTextOf({ kind: 'BASKET', bundleId: basket.id }), kind: 'BASKET' as const, title: basket.code, sub: subOf(basket), basketId: basket.id, picture: basket.picture, last: one, lastAt: one?.at ?? null }
    }),
    // Session 5 N23: the chats with the brand this worker is in.
    ...(await bridgeRowsOf(caller, context)),
    // Session 5 N24: the rooms of the teams this worker is in today.
    ...(await teamRowsOf(caller, context)),
  ]
  return { chats: floorChatOrder(rows) }
}

/** Session 5 N24: the last message of each team room the reader is in (a room nobody wrote in yet: none), through the system view. */
async function teamLastOf(caller: CommandCaller, teams: readonly FloorTeam[]): Promise<Map<string, MessageRow>> {
  const roomIds = teams.flatMap((team) => (team.roomId ? [team.roomId] : []))
  if (roomIds.length === 0) return new Map()
  return systemView(caller).withClient(async (db: Reader) => {
    const threads = await db.thread.findMany({ where: { recordType: 'TeamRoom', recordId: { in: roomIds } }, select: { id: true, recordId: true } })
    const out = new Map<string, MessageRow>()
    for (const thread of threads) {
      const row = await db.message.findFirst({ where: roomMessagesWhere(thread.id), orderBy: [{ at: 'desc' }, { id: 'desc' }], select: MESSAGE_COLUMNS })
      if (row) out.set(thread.recordId, row)
    }
    return out
  })
}

/**
 * Session 5 N24: the list's rows of the reader's team rooms (the design's "My team"): the team's name, its last message the floor reads
 * (the site's name rule and the office's first name, as "Floor · everybody").
 */
async function teamRowsOf(caller: CommandCaller, context: FloorContext): Promise<ChatRowView[]> {
  const teams = await floorTeamsOf(caller, context, FLOOR_CHAT_LIMITS.teams)
  if (teams.length === 0) return []
  const last = await teamLastOf(caller, teams)
  const seen = await seenOf(caller, context, [...last.values()])
  return teams.map((team) => {
    const row = team.roomId ? last.get(team.roomId) : undefined
    const one = row ? lastOf(row, seen, context) : null
    return { key: keyTextOf({ kind: 'TEAM', teamId: team.id }), kind: 'TEAM' as const, title: team.name, sub: null, basketId: null, picture: null, last: one, lastAt: one?.at ?? null }
  })
}

/** Session 5 N23: the most chats with the brand one list shows. */
const BRIDGE_ROWS = 50

/**
 * Session 5 N23: the list's rows of the chats with the brand this device's worker is in (an open member row at its site; a deleted
 * group's never): the chat's name (the office's words; null when it holds the customer's name: access FloorBridge.title), the customer's
 * CODE · the order's number (never the customer's name), its last message the floor reads.
 */
async function bridgeRowsOf(caller: CommandCaller, context: FloorContext): Promise<ChatRowView[]> {
  const bridges = await floorBridgesOf(caller, context, BRIDGE_ROWS)
  if (bridges.length === 0) return []
  const closed = new Set<string>()
  const last = await systemView(caller).withClient(async (db: Reader) => {
    const threads = await db.thread.findMany({ where: { recordType: 'ChatGroup', recordId: { in: bridges.map((bridge) => bridge.groupId) } }, select: { id: true, recordId: true, status: true } })
    for (const thread of threads) if (thread.status === 'CLOSED') closed.add(thread.recordId)
    const out = new Map<string, MessageRow>()
    for (const thread of threads) {
      const row = await db.message.findFirst({ where: bridgeMessagesWhere(thread.id), orderBy: [{ at: 'desc' }, { id: 'desc' }], select: MESSAGE_COLUMNS })
      if (row) out.set(thread.recordId, row)
    }
    return out
  })
  const rows: ChatRowView[] = []
  for (const bridge of bridges) {
    const row = last.get(bridge.groupId)
    const one = row ? lastOf(row, await bridgeSeenOf(caller, bridge, [row]), context) : null
    const sub = [bridge.customerCode, bridge.orderNumber].filter((part): part is string => Boolean(part)).join(' · ') || null
    rows.push({ key: keyTextOf({ kind: 'BRIDGE', groupId: bridge.groupId }), kind: 'BRIDGE', title: bridge.title, sub, basketId: null, picture: null, last: one, lastAt: one?.at ?? null, ...(closed.has(bridge.groupId) ? { closed: true as const } : {}) })
  }
  return rows
}

// ---- owr-s5-7 step 3: GET /floor/chat/search ------------------------------------------------------------------------------------

export interface SearchQuery {
  /** Words in the text, any case (trimmed, the first FLOOR_CHAT_LIMITS.searchWords characters). */
  readonly q?: string | undefined
  /** "Find in": PHOTO or VOICE; left out: every kind. */
  readonly kind?: FloorSearchKind | undefined
  /** ONE chat ("Search in this chat"); left out: every chat of the list. */
  readonly key?: string | undefined
}

/** A chat the search looks in: its key, its thread, its basket (null: "Floor · everybody" or a team room), and which of the thread's messages are its. */
interface SearchScope {
  readonly key: string
  readonly threadId: string
  readonly bundleId: string | null
  readonly where: Prisma.MessageWhereInput
}

/** The chat of the first scope (in the list's order) a message is in: a work order's own floor note is in each basket chat of it. */
function scopeOfRow(scopes: readonly SearchScope[], row: { readonly threadId: string; readonly aboutKind: string | null; readonly aboutId: string | null }): SearchScope | undefined {
  return scopes.find((scope) => scope.threadId === row.threadId && (scope.bundleId === null || row.aboutKind !== 'Bundle' || row.aboutId === scope.bundleId))
}

/**
 * GET /floor/chat/search (prototype chatHits / chatResults): the messages of the chats this device may read — the list's chats
 * ("Floor · everybody" and listBaskets: the same gate, site, need-to-know and restricted rules), or the ONE chat `key` names after
 * chatPlaceOf's walls — with the words (any case) and of the kind, newest first, at most FLOOR_CHAT_LIMITS.results; no words and no
 * kind: nothing. A message deleted for everyone never hits. Each result once: the floor's view only (face, name by the allow-list,
 * kind of the files the floor may see, the words around the hit), never a person id, a customer's name or money.
 */
export async function floorChatSearch(caller: CommandCaller, query: SearchQuery = {}): Promise<{ readonly results: SearchResultView[] }> {
  const context = await floorChatCaller(caller)
  const q = searchWordsOf(query.q)
  const kind = query.kind ?? null
  // The ONE chat, after its walls (an unknown or hidden chat is not found, as its messages); else the list's baskets.
  const one = query.key !== undefined ? floorChatKeyOf(query.key) : null
  if (query.key !== undefined && !one) throw new NotFoundError(CHAT_NOT_FOUND)
  const place = one ? await chatPlaceOf(caller, context, one) : null
  if (q === null && kind === null) return { results: [] }
  const baskets = place ? [] : await listBaskets(caller, context)
  // Session 5 N24: the list-wide search looks in the reader's team rooms too.
  const teams = place ? [] : await floorTeamsOf(caller, context, FLOOR_CHAT_LIMITS.teams)

  const read = await systemView(caller).withClient(async (db: Reader) => {
    const scopes: SearchScope[] = []
    if (place) {
      const thread = await threadOfPlace(db, place)
      if (thread) scopes.push({ key: keyTextOf(place.key), threadId: thread.id, bundleId: 'basket' in place ? place.basket.id : null, where: chatMessagesWhere(place, thread.id) })
    } else {
      const room = await roomOf(db, context.siteId)
      const roomThread = room ? await db.thread.findFirst({ where: { recordType: 'FloorRoom', recordId: room.id }, select: { id: true } }) : null
      if (roomThread) scopes.push({ key: EVERYBODY_KEY, threadId: roomThread.id, bundleId: null, where: roomMessagesWhere(roomThread.id) })
      // Session 5 N24: the team rooms (after the room, before the baskets: the list's order).
      const teamRooms = teams.flatMap((team) => (team.roomId ? [{ teamId: team.id, roomId: team.roomId }] : []))
      const teamThreads = teamRooms.length === 0 ? [] : await db.thread.findMany({ where: { recordType: 'TeamRoom', recordId: { in: teamRooms.map((room) => room.roomId) } }, select: { id: true, recordId: true } })
      for (const room of teamRooms) {
        const thread = teamThreads.find((one) => one.recordId === room.roomId)
        if (thread) scopes.push({ key: keyTextOf({ kind: 'TEAM', teamId: room.teamId }), threadId: thread.id, bundleId: null, where: roomMessagesWhere(thread.id) })
      }
      const cells = baskets.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: baskets.map((basket) => basket.id) } }, select: { id: true, workOrderId: true } })
      const workOrderOf = new Map(cells.map((cell) => [cell.id, cell.workOrderId]))
      const threads = cells.length === 0 ? [] : await db.thread.findMany({ where: { recordType: 'WorkOrder', recordId: { in: [...new Set(cells.map((cell) => cell.workOrderId))] } }, select: { id: true, recordId: true } })
      const threadOf = new Map(threads.map((thread) => [thread.recordId, thread.id]))
      for (const basket of baskets) {
        const threadId = threadOf.get(workOrderOf.get(basket.id) ?? '')
        if (threadId) scopes.push({ key: keyTextOf({ kind: 'BASKET', bundleId: basket.id }), threadId, bundleId: basket.id, where: basketMessagesWhere(threadId, basket.id) })
      }
    }
    if (scopes.length === 0) return { scopes, rows: [] }
    // ONE message read over the scopes. `contains` may take % and _ loosely: the exact words are checked again below (searchHit).
    const rows = await db.message.findMany({
      where: {
        AND: [
          { OR: scopes.map((scope) => scope.where) },
          q ? { bodyText: { contains: q, mode: 'insensitive' } } : {},
          kind ? { attachmentFileIds: { isEmpty: false } } : {},
          { erasures: { none: {} } },
        ],
      },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: FLOOR_CHAT_LIMITS.searchLook,
      select: { ...MESSAGE_COLUMNS, aboutKind: true, aboutId: true },
    })
    return { scopes, rows }
  })
  if (read.rows.length === 0) return { results: [] }
  const seen = await seenOf(caller, context, read.rows, place)
  const results: SearchResultView[] = []
  for (const row of read.rows) {
    if (results.length >= FLOOR_CHAT_LIMITS.results) break
    if (seen.erased.has(row.id)) continue
    const scope = scopeOfRow(read.scopes, row)
    if (!scope) continue
    const files = filesOf(row, seen)
    const messageKind = messageKindOf(files.map((file) => file.kind))
    if (!searchHit({ text: row.bodyText, kind: messageKind }, { q, kind })) continue
    const face = faceFor(row, seen, context)
    // owr-s5-8: a photo hit draws its photo (chat.js:89): the message's first photo the floor may see, as the message view gives it.
    // Session 5 N24: a FILE hit its first paper (its short type, its link).
    const file = messageKind === 'PHOTO' ? (files.find((one) => one.kind === 'PHOTO') ?? null) : messageKind === 'FILE' ? (files.find((one) => one.kind === 'FILE') ?? null) : null
    // owr-s5-9: a voice hit says its length (chat.js:90 "Voice · 0:06"): its first voice note's, as the bubble gives it; none kept → null.
    const seconds = messageKind === 'VOICE' ? (files.find((one) => one.kind === 'AUDIO')?.seconds ?? null) : null
    results.push({ key: scope.key, messageId: row.id, text: excerptAround(row.bodyText, q), ...face, kind: messageKind, at: toUtcIso(row.at), file, seconds })
  }
  return { results }
}
