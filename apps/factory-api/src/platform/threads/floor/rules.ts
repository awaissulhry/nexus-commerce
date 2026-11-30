import { isUuid } from '@nexus/factory-domain/core/ids'
import { ASK_TO_KINDS, CALL_FILE_LIMITS, NO_FLOOR_TYPES, type AskTo, type FloorAskCode } from '@nexus/factory-domain/production/baskets/signals'
import type { CallRefusal } from '@nexus/factory-domain/production/calls/rules'

/**
 * The floor chat's rules, pure (owr-s5-1; lane owr- plan.md § 1 "Floor chat", D13; design order-workflow-2026-11-25 plan.md § 5d row 5,
 * walks 16, 29, 98; prototype chat.js floorKey / floorInfo / floorThreads, ui.js msgFace, core.js ASK_TO):
 *
 *   keys       "everybody" — the site's room ("Floor · everybody", chat.prisma FloorRoom) — or a basket's id (its chat lives on its
 *              work order's thread: Message.aboutKind 'Bundle')
 *   faces      ONE allow-list for the floor: "You" (the reader's own), "Office" (an office person, or the system's own note), a worker's
 *              name only where the site names workers, else nameless ("The floor"); never a person id, never the station's code
 *   the list   "Floor · everybody" first, then the chats by their last message, newest first (the prototype's floorThreads)
 *   the @      two roles, never a person: DESIGNER, TEAM_LEADER (core.js ASK_TO). On a basket's chat it ALSO sends today's ask (a
 *              help call of the code below, the message's words as its note); on "everybody" it is the chip only (no basket)
 *   limits     words, a page, the voice length of a call (CALL_FILE_LIMITS: 2 minutes), files per message
 * Nothing here reads a database, names a customer or carries money.
 */

export const EVERYBODY_KEY = 'everybody'

export type FloorChatKey = { readonly kind: 'EVERYBODY' } | { readonly kind: 'BASKET'; readonly bundleId: string }

/** The chat a path's key names, or null (an unknown key reads as an unknown chat). */
export function floorChatKeyOf(raw: string): FloorChatKey | null {
  if (raw === EVERYBODY_KEY) return { kind: 'EVERYBODY' }
  return isUuid(raw) ? { kind: 'BASKET', bundleId: raw } : null
}

/** The key as the answers carry it. */
export const keyTextOf = (key: FloorChatKey): string => (key.kind === 'EVERYBODY' ? EVERYBODY_KEY : key.bundleId)

export const FLOOR_CHAT_LIMITS = Object.freeze({
  /** The words of one message (the floor's own reads cut an office text here too: dispatch FLOOR_MESSAGES.text). */
  text: 1000,
  /** The messages one read gives (the newest; `after` gives what came since). */
  page: 50,
  /** The words of a quoted message and of a list row's last message. */
  excerpt: 140,
  /** The basket chats one list shows. */
  baskets: 100,
  /** Photos and voice messages on one message. */
  filesPerMessage: 4,
  /** A voice message runs at most two minutes (the floor's call rule). */
  voiceSeconds: CALL_FILE_LIMITS.voiceSeconds,
  /** owr-s5-7: the words of one search (longer words are cut here). */
  searchWords: 100,
  /** owr-s5-7: the most results one search gives (newest first). */
  results: 50,
  /** owr-s5-7: the most messages one search looks at (newest first) before the floor's own checks. */
  searchLook: 400,
})

// ---- the @ ---------------------------------------------------------------------------------------------------------------------

export const FLOOR_MENTIONS = ASK_TO_KINDS
export type FloorMention = AskTo
export const isFloorMention = (value: unknown): value is FloorMention => (FLOOR_MENTIONS as readonly unknown[]).includes(value)

/** The ask an @ on a basket's chat sends (S5 lead, 2026-11-30): who answers is fixed by the code (signals ASK_TO). */
export const CHAT_ASK_CODE: Readonly<Record<FloorMention, FloorAskCode>> = Object.freeze({ DESIGNER: 'ASK_UNCLEAR', TEAM_LEADER: 'ASK_OTHER' })

// ---- faces ---------------------------------------------------------------------------------------------------------------------

export const FLOOR_FACES = ['YOU', 'OFFICE', 'WORKER', 'FLOOR'] as const
export type FloorFace = (typeof FLOOR_FACES)[number]

export interface AuthorFacts {
  readonly authorKind: string
  readonly authorId: string | null
  readonly authorName: string | null
}

/**
 * Who a message is from, as the floor reads it (the ONE allow-list): the reader's own → YOU; an office person → OFFICE; the
 * system's own floor note (SYSTEM with no name: an order change) → OFFICE; another worker → WORKER with the name only where the site
 * names workers now; anything else (a station's message, a worker where the site names nobody) → FLOOR, nameless.
 */
export function floorFaceOf(author: AuthorFacts, reader: { readonly actorId: string; readonly namesWorkers: boolean }): { readonly face: FloorFace; readonly name: string | null } {
  if (author.authorKind === 'WORKER' && author.authorId !== null && author.authorId === reader.actorId) return { face: 'YOU', name: null }
  if (author.authorKind === 'USER') return { face: 'OFFICE', name: null }
  if (author.authorKind === 'SYSTEM' && author.authorName === null) return { face: 'OFFICE', name: null }
  if (author.authorKind === 'WORKER' && reader.namesWorkers && author.authorName) return { face: 'WORKER', name: author.authorName }
  return { face: 'FLOOR', name: null }
}

// ---- what a message is -----------------------------------------------------------------------------------------------------------

export const FLOOR_MESSAGE_KINDS = ['TEXT', 'PHOTO', 'VOICE'] as const
export type FloorMessageKind = (typeof FLOOR_MESSAGE_KINDS)[number]

/** A voice message when it carries a voice note, a photo when it carries a picture, else words. */
export function messageKindOf(fileKinds: readonly string[]): FloorMessageKind {
  if (fileKinds.includes('AUDIO')) return 'VOICE'
  if (fileKinds.includes('PHOTO')) return 'PHOTO'
  return 'TEXT'
}

/**
 * owr-s5-9 — the length a voice note keeps (StoredFile.durationSeconds; design chat.js:90 "Voice · 0:06"): the device's length in
 * whole seconds, 1 to FLOOR_CHAT_LIMITS.voiceSeconds (the CHECK StoredFile_durationSeconds_voice holds the same 1 to 120). A part of a
 * second counts as one; a length the device did not say (none, 0, not a number) keeps none — never a length made up. The uploads refuse
 * a longer one first; one past the limit is kept at the limit.
 */
export function voiceSecondsKept(durationSeconds: number | undefined): number | null {
  if (durationSeconds === undefined || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null
  return Math.min(FLOOR_CHAT_LIMITS.voiceSeconds, Math.max(1, Math.round(durationSeconds)))
}

/** The kind of a file sent in the chat by its type: a picture is a PHOTO, a sound an AUDIO voice message; anything else none. */
export function chatFileKindOf(contentType: string): 'PHOTO' | 'AUDIO' | null {
  const type = contentType.trim().toLowerCase()
  if (type.startsWith('image/')) return 'PHOTO'
  if (type.startsWith('audio/')) return 'AUDIO'
  return null
}

/** Words cut to a length, with "…" when cut. */
export function excerptOf(text: string, length: number = FLOOR_CHAT_LIMITS.excerpt): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= length ? flat : `${flat.slice(0, length - 1)}…`
}

// ---- search (owr-s5-7 step 3; prototype chat.js:80-104 chatSearching / chatHits / markQ, :93 chatSearchBar, :198, :204) -------------

/**
 * The kinds a floor search filters on: the prototype's "Find in" chips on the floor (KIND_F without "@ You"). "All" is no kind; the
 * floor chat takes only photos and voice messages (chatFileKindOf), so a "Files" chip finds nothing and needs no server.
 */
export const FLOOR_SEARCH_KINDS = ['PHOTO', 'VOICE'] as const
export type FloorSearchKind = (typeof FLOOR_SEARCH_KINDS)[number]

/** The words of a search, trimmed and cut (the prototype's `q.trim()`); null: no words. */
export function searchWordsOf(raw: string | null | undefined): string | null {
  const words = (raw ?? '').trim().slice(0, FLOOR_CHAT_LIMITS.searchWords).trim()
  return words.length > 0 ? words : null
}

/** Does a message as the floor reads it fit the search (chatHits: its kind when a kind is picked, the words in its text, any case)? */
export function searchHit(message: { readonly text: string; readonly kind: FloorMessageKind }, search: { readonly q: string | null; readonly kind: FloorSearchKind | null }): boolean {
  if (search.kind !== null && message.kind !== search.kind) return false
  return search.q === null || message.text.toLowerCase().includes(search.q.toLowerCase())
}

/** How far before the words a result's text starts (the prototype's markQ: 22 characters). */
const AROUND_LEAD = 22

/**
 * A result's words (the prototype's markQ): from a little before the words, "…" in front when the start is cut, at most `length`
 * characters with "…" when cut; without words (a kind alone) the start of the text.
 */
export function excerptAround(text: string, q: string | null, length: number = FLOOR_CHAT_LIMITS.excerpt): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const at = q ? flat.toLowerCase().indexOf(q.toLowerCase()) : -1
  const from = at > AROUND_LEAD ? at - AROUND_LEAD : 0
  const lead = from > 0 ? '…' : ''
  const body = flat.slice(from)
  const room = length - lead.length
  return lead + (body.length > room ? `${body.slice(0, room - 1)}…` : body)
}

// ---- the list --------------------------------------------------------------------------------------------------------------------

/**
 * The prototype's floorThreads order: "Floor · everybody" first, then by the last message, newest first; a chat with no message
 * after every chat with one; equal ones keep the order they came in (the department's baskets, then the baskets with talk).
 */
export function floorChatOrder<Row extends { readonly kind: 'EVERYBODY' | 'BASKET'; readonly lastAt: string | null }>(rows: readonly Row[]): Row[] {
  const time = (row: Row) => (row.lastAt ? Date.parse(row.lastAt) : 0)
  return [...rows].sort((a, b) => Number(b.kind === 'EVERYBODY') - Number(a.kind === 'EVERYBODY') || time(b) - time(a))
}

// ---- refusals (409 refusal/<CODE>, the fix as the second issue; the floor's web words key on the code) -----------------------------

const refusal = (code: string, message: string, fix: string): CallRefusal => Object.freeze({ code, message, fix })

export const FLOOR_CHAT_REFUSALS = Object.freeze({
  EMPTY: refusal('EMPTY', 'Write something, or send a photo or a voice message.', 'Type a few words, or tap the camera or the microphone.'),
  NO_ASK_TILE: refusal('NO_ASK_TILE', NO_FLOOR_TYPES.ASK, 'Send it without the @, or ask the office to add the ask tiles.'),
  CHAT_CLOSED: refusal('CHAT_CLOSED', "This basket's chat is closed in the office.", 'Tell your team leader, or ask from the basket (Ask).'),
  NOT_THIS_CHAT: refusal('NOT_THIS_CHAT', 'That message is not in this chat.', 'Reply to a message of this chat.'),
  FILE_NOT_HERE: refusal('FILE_NOT_HERE', 'A photo or a voice message of this chat goes with it.', 'Take the photo or record the voice message again in this chat.'),
  NOT_A_CHAT_FILE: refusal('NOT_A_CHAT_FILE', 'The chat takes a photo or a voice message.', 'Send a picture (image/…) or a sound (audio/…).'),
  VOICE_TOO_LONG: refusal('VOICE_TOO_LONG', `A voice message runs at most ${FLOOR_CHAT_LIMITS.voiceSeconds / 60} minutes.`, 'Record a shorter one, or two.'),
} satisfies Record<string, CallRefusal>)
