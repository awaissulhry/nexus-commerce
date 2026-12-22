import { z } from 'zod'
import { FLOOR_FILE_TYPES, FLOOR_KINDS, type FloorKind } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { browserAddress } from '../../lib/api/browser-address' // owr-s5-23 step 6: a stored file's address as the browser opens it
import type { ApiClient } from '../../lib/api/client'
import type { OkWord } from '@nexus/factory-domain/threads/chat/oks'
import { oksSchema } from '../../lib/record-thread/oks'
import { uploadTo } from '../basket/help/api'
import { floorRead, floorWrite, seg, type TaskOutcome } from '../tasks/shared/task-api'

/**
 * owr-s5-3 (lane owr-, S5; plan § 1 "Floor chat", D13; R1 C14) — the floor chat's calls, on owr-s5-1's server
 * (`A/platform/threads/floor/contract.ts`, routes in `A/modules/production/floornotes/`). This web's own zod: only what the page reads
 * is required; an unknown face reads as the nameless floor, an unknown kind as words, so a new value never breaks the page.
 *
 *   state      GET  /floor/chat/state                      { on }: the site's FLOOR_CHAT gate (never refused)
 *   list       GET  /floor/chat                            "Floor · everybody" first, then the baskets; NO unread (the device's own)
 *   messages   GET  /floor/chat/:key/messages?after=       oldest first; no `after`: the newest page (`more`: older ones exist)
 *   older      GET  /floor/chat/:key/messages?before=      owr-s5-8: the page just before a message of this chat (`more`: older still)
 *   post       POST /floor/chat/:key/messages              { clientEventId, text?, fileIds?, mention?, occurredAt? } — a resend of
 *                                                          the same clientEventId is the same message (the device's waiting texts)
 *   files      POST /floor/chat/:key/files (+ /:fileId/complete): a photo (image/…) or a voice message (audio/…, ≤ 120 s)
 *   search     GET  /floor/chat/search?q=&kind=&key=       owr-s5-7: every floor chat this device may read (or `key`'s), newest first;
 *                                                          owr-s5-8: a photo hit carries its photo (`file`, the bubble's file shape);
 *                                                          owr-s5-9: a voice hit its length (`seconds`), and a voice file too
 *   pinned     the chat's newest pin on each messages read  owr-s5-7: `pinned` (the office pins; the floor only shows it)
 * Session 5 (Owner round 2026-12-17, N23 N24): two more kinds of chat — `bridge:<groupId>` (a chat with the brand the office opened) and
 * `team:<teamId>` (the team's room); a paper (PDF, Word, Excel, CSV, text) beside a photo and a voice message; `floorKind` (Update ·
 * Question); a reply (`replyToMessageId`); an office writer's first name.
 * Every route but the state asks the gate first: 409 `gate/FLOOR_CHAT` (a conflict without a rule's code) reads as "off".
 * Nothing here carries a price, a customer's name or a person's id (the server's wall; the page renders only these fields).
 */

export const EVERYBODY = 'everybody'

export const FLOOR_FACES = ['YOU', 'OFFICE', 'WORKER', 'FLOOR', /* N23: a person of the brand, in a chat with the brand */ 'CUSTOMER'] as const
export type FloorFace = (typeof FLOOR_FACES)[number]
export const MENTIONS = ['DESIGNER', 'TEAM_LEADER'] as const
export type Mention = (typeof MENTIONS)[number]
export const MESSAGE_KINDS = ['TEXT', 'PHOTO', 'VOICE', /* N24: a paper */ 'FILE'] as const
export type MessageKind = (typeof MESSAGE_KINDS)[number]

const face = z.enum(FLOOR_FACES).catch('FLOOR')
const mention = z.enum(MENTIONS).nullable().catch(null)
const kind = z.enum(MESSAGE_KINDS).catch('TEXT')
const name = z.string().nullable().catch(null)
/** Session 5 N24: "Update" · "Question"; null (and a server before it): a plain message. */
const floorKind = z.enum(FLOOR_KINDS).nullable().catch(null)
/** Session 5 N23: a paper of the customer on it waits for the office (nothing of the file is said). */
const fileWaits = z.literal(true).optional().catch(undefined)

export const stateSchema = z.object({ on: z.boolean() })

const lastSchema = z.object({ face, name, kind, text: z.string().catch(''), mention, erased: z.boolean().catch(false), at: z.string(), floorKind, fileWaits })
/**
 * owr-s5-23 step 6 (look4: a broken photo bubble): every `src` below is a stored file's short link as the API gives it — R2's absolute,
 * the local store's a path ON THE API (`/local-files?token=…`) that this web host answers 404. Read through `browserAddress` (this app's
 * `/api` proxy for a path; an absolute address as it is), as every office and portal reader does — once, here at the parse.
 */
const pictureSchema = z.object({ fileId: z.string(), src: z.string().transform(browserAddress), expiresAt: z.string().nullable().catch(null) })

export const chatRowSchema = z.object({
  key: z.string(),
  kind: z.enum(['EVERYBODY', 'BASKET', /* N23: a chat with the brand */ 'BRIDGE', /* N24: the team's room */ 'TEAM']),
  /** The basket's card code (what opens it); null for "Floor · everybody". owr-s5-20: the page names the chat by the basket's NAME (model chatTitleOf). */
  title: z.string().nullable(),
  /** The customer's CODE · what the basket is; null for "Floor · everybody". */
  sub: z.string().nullable(),
  basketId: z.string().nullable(),
  picture: pictureSchema.nullable().catch(null),
  last: lastSchema.nullable().catch(null),
  lastAt: z.string().nullable(),
  /** N23: the office closed this chat with the brand (read, never written in). */
  closed: z.literal(true).optional().catch(undefined),
})
export const listSchema = z.object({ chats: z.array(chatRowSchema) })

/**
 * owr-s5-9 (prototype chat.js:56 the bubble's `0:${pad2(m.secs)}`, :90 hitRow "Voice · 0:06"): a voice note's length in whole seconds,
 * kept from the device's length at the upload; null for a photo, for a voice kept before it — and from a server before owr-s5-9.
 */
const seconds = z.number().int().positive().nullable().catch(null)

/**
 * A photo or a voice message: `src` a short link (60 s) only for a checked file, else null (the held tile); `expiresAt` its end;
 * owr-s5-9 `seconds` a voice note's length (null: none said).
 */
const fileSchema = z.object({
  id: z.string(),
  /** Session 5 N24: FILE a paper (its short `type`, never its name). */
  kind: z.enum(['PHOTO', 'AUDIO', 'FILE']),
  src: z.string().transform(browserAddress).nullable().catch(null),
  expiresAt: z.string().nullable().catch(null),
  seconds,
  type: z.enum(FLOOR_FILE_TYPES).nullable().catch(null),
  /** Session 5 N23: my paper in a chat with the brand: the customer gets it after the office checks it. */
  waitsForOffice: z.literal(true).optional().catch(undefined),
})
const quoteSchema = z.object({ id: z.string(), face, name, kind, text: z.string().catch(''), erased: z.boolean().catch(false) })

/**
 * owr-s5-20 step 9 (look S5-4 (1); P/chat.js chatBubble "Petra Printer · Patch & print"): a named worker's department (their phone's
 * pick); null for every other face — and from a server before owr-s5-20.
 */
const departmentSchema = z.object({ number: z.number().int(), name: z.string(), shortName: z.string(), nameI18n: z.record(z.string(), z.string()).catch({}) })

export const messageSchema = z.object({
  id: z.string(),
  at: z.string(),
  face,
  name,
  department: departmentSchema.nullable().catch(null),
  kind,
  text: z.string().catch(''),
  cut: z.boolean().catch(false),
  files: z.array(fileSchema).catch([]),
  quote: quoteSchema.nullable().catch(null),
  mention,
  erased: z.boolean().catch(false),
  floorKind,
  fileWaits,
  /** What people said under it with one tap, counted: nobody is named on the floor. */
  oks: oksSchema.optional().catch(undefined),
})
// ── owr-s5-7's shapes (search + pinned), exactly as `build/notes/owr-s5-7-contract.md` (step 3) writes them: every field required ────────
const exactFace = z.enum(FLOOR_FACES)
const exactKind = z.enum(MESSAGE_KINDS)

/** The chat's newest pinned message (prototype chat.js:201-204 `cd-pin`): the office pins it, the floor only shows it. */
export const pinnedSchema = z.object({ messageId: z.string(), text: z.string(), face: exactFace, name: z.string().nullable(), kind: exactKind })

/**
 * One message found (prototype chat.js:81 chatHits): `text` cut by the server around the words (≤ 140), newest first, ≤ 50. owr-s5-8
 * `file`: a photo hit's photo (prototype chat.js:89 hitRow draws it), the bubble's file shape (a 60 s short link, or none while it is
 * checked); null for words and voice — and for a server before owr-s5-8 (the camera mark, as before). owr-s5-9 `seconds`: a voice hit's
 * length (prototype chat.js:90 "Voice · 0:06"); null for words and photos, for a voice kept before it, and from a server before owr-s5-9
 * (the word alone, as before).
 */
export const searchResultSchema = z.object({ key: z.string(), messageId: z.string(), text: z.string(), face: exactFace, name: z.string().nullable(), kind: exactKind, at: z.string(), file: fileSchema.nullable().catch(null), seconds })
export const searchSchema = z.object({ results: z.array(searchResultSchema) })

/** `pinned` on every read (also with `after`); a server without it yet (before owr-s5-7 lands) reads as no pin. */
export const messagesSchema = z.object({ key: z.string(), messages: z.array(messageSchema), more: z.boolean().catch(false), pinned: pinnedSchema.nullable().catch(null) })

const postSchema = z.object({ key: z.string(), messageId: z.string(), at: z.string(), ask: z.object({ existing: z.boolean() }).nullable().catch(null) })

export type ChatState = z.infer<typeof stateSchema>
export type FloorChatRow = z.infer<typeof chatRowSchema>
export type FloorChatList = z.infer<typeof listSchema>
export type FloorChatFile = z.infer<typeof fileSchema>
export type FloorMessage = z.infer<typeof messageSchema>
export type FloorMessages = z.infer<typeof messagesSchema>
export type Posted = z.infer<typeof postSchema>
export type FloorPinned = z.infer<typeof pinnedSchema>
export type SearchResult = z.infer<typeof searchResultSchema>
export type SearchAnswer = z.infer<typeof searchSchema>

export const readChatState = (api: ApiClient): Promise<TaskOutcome<ChatState>> => floorRead(api, '/floor/chat/state', { schema: stateSchema })

export const readChatList = (api: ApiClient): Promise<TaskOutcome<FloorChatList>> => floorRead(api, '/floor/chat', { schema: listSchema })

/** One chat's messages: the newest page, or (`after`) what came since that message. */
export const readChatMessages = (api: ApiClient, key: string, after?: string | null): Promise<TaskOutcome<FloorMessages>> =>
  floorRead(api, `/floor/chat/${seg(key)}/messages`, { query: after ? { after } : {}, schema: messagesSchema })

/**
 * owr-s5-8 — the page just before a message of this chat (oldest first; `more`: older ones still exist): the feed's top, and a jump to a
 * message not read yet (prototype chatFind / chatJump hold the whole chat).
 */
export const readOlderMessages = (api: ApiClient, key: string, before: string): Promise<TaskOutcome<FloorMessages>> =>
  floorRead(api, `/floor/chat/${seg(key)}/messages`, { query: { before }, schema: messagesSchema })

/** The kinds the search takes (prototype KIND_F on the floor: All · Photos · Voice; session 5 N24: Files); All sends no `kind`. */
export type SearchKindParam = 'PHOTO' | 'VOICE' | 'FILE'

/** What one search asks: the words, the kind, and ONE chat ("Search in this chat") or every chat of the list (null). */
export interface SearchAsk {
  readonly q: string
  readonly kind: 'ALL' | SearchKindParam
  readonly key: string | null
}

/** The search's query (owr-s5-7): `q` (trimmed; may be empty with a kind), `kind` unless All, `key` for one chat. "From anybody" stays here. */
export function searchParamsOf(ask: SearchAsk): Record<string, string> {
  const q = ask.q.trim()
  return { ...(q ? { q } : {}), ...(ask.kind === 'ALL' ? {} : { kind: ask.kind }), ...(ask.key ? { key: ask.key } : {}) }
}

/** GET /floor/chat/search: over every floor chat this device may read, or one (`key`); newest first, at most 50. */
export const searchChats = (api: ApiClient, ask: SearchAsk): Promise<TaskOutcome<SearchAnswer>> => floorRead(api, '/floor/chat/search', { query: searchParamsOf(ask), schema: searchSchema })

export interface PostBody {
  /** The device's own id for the message: the same id on a resend (`crypto.randomUUID()` fits CLIENT_SCAN_ID). */
  readonly clientEventId: string
  readonly text?: string
  readonly fileIds?: readonly string[]
  readonly mention?: Mention
  /** Session 5 N24: "Update" · "Question"; absent: a plain message. */
  readonly floorKind?: FloorKind
  /** Session 5 N24: the message of THIS chat it answers. */
  readonly replyToMessageId?: string
  /** When it was written (a waiting text keeps its own time). */
  readonly occurredAt?: string
}

/** What a post sends: only the fields given (an empty text is left out). */
export function postBodyOf(body: PostBody): Record<string, unknown> {
  const text = body.text?.trim() ?? ''
  return {
    clientEventId: body.clientEventId,
    ...(text ? { text } : {}),
    ...(body.fileIds && body.fileIds.length > 0 ? { fileIds: [...body.fileIds] } : {}),
    ...(body.mention ? { mention: body.mention } : {}),
    ...(body.floorKind ? { floorKind: body.floorKind } : {}),
    ...(body.replyToMessageId ? { replyToMessageId: body.replyToMessageId } : {}),
    ...(body.occurredAt ? { occurredAt: body.occurredAt } : {}),
  }
}

/** One message; the Idempotency-Key is the message's own id, so a lost answer and a resend are one message. */
export const postChatMessage = (api: ApiClient, key: string, body: PostBody): Promise<TaskOutcome<Posted>> =>
  floorWrite(api, 'POST', `/floor/chat/${seg(key)}/messages`, { body: postBodyOf(body), schema: postSchema, idempotencyKey: body.clientEventId })

/** A photo, a voice message or (session 5 N24) a paper up to the chat's own record (announce, PUT to the store, complete): today's floornotes pattern. */
export const uploadChatFile = (api: ApiClient, key: string, file: Blob, fileName: string, durationSeconds?: number) => uploadTo(api, `/floor/chat/${seg(key)}/files`, file, fileName, durationSeconds)

const okSchema = z.object({ messageId: z.string(), oks: oksSchema })
/** "OK", "Later", or taken back (null), under a message of this chat. */
export const sayOkInChat = (api: ApiClient, key: string, messageId: string, word: OkWord | null, idempotencyKey: string): Promise<TaskOutcome<z.infer<typeof okSchema>>> =>
  floorWrite(api, 'POST', `/floor/chat/${seg(key)}/messages/${seg(messageId)}/ok`, { body: { word }, schema: okSchema, idempotencyKey })
/** The worker's own message, deleted for everyone: the line "deleted" stays. */
export const deleteInChat = (api: ApiClient, key: string, messageId: string, idempotencyKey: string): Promise<TaskOutcome<{ messageId: string }>> =>
  floorWrite(api, 'POST', `/floor/chat/${seg(key)}/messages/${seg(messageId)}/delete`, { body: {}, schema: z.object({ messageId: z.string() }), idempotencyKey })

/** A read refused by the gate (409 `gate/FLOOR_CHAT`: a conflict with no rule's code). */
export const gateClosed = (outcome: TaskOutcome<unknown>): boolean => !outcome.ok && outcome.problem.kind === 'conflict'
