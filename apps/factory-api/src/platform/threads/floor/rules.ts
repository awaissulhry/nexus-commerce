import { saidAlways } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { ASK_TO_KINDS, CALL_FILE_LIMITS, NO_FLOOR_TYPES, type AskTo, type FloorAskCode } from '@nexus/factory-domain/production/baskets/signals'
import type { CallRefusal } from '@nexus/factory-domain/production/calls/rules'
// Session 5 (Owner round 2026-12-17, N23): a chat with the brand the office opened with the floor (`bridge:<groupId>`).
import { bridgeKeyOf, groupIdOfBridgeKey } from '@nexus/factory-domain/threads/chat/floor-bridge'
// Session 5 (Owner round 2026-12-17, N24): a team's room (`team:<teamId>`), the office writer's first name, the papers the floor takes.
import { FLOOR_CHAT_WORDS, floorFileName, floorFileTypeOf, officeFirstName, teamIdOfTeamKey, teamKeyOf } from '@nexus/factory-domain/threads/chat/floor-chat'
import { fold, nameWords } from '../../email-out/mis-send/rules'

/**
 * The floor chat's rules, pure (owr-s5-1; lane owr- plan.md § 1 "Floor chat", D13; design order-workflow-2026-11-25 plan.md § 5d row 5,
 * walks 16, 29, 98; prototype chat.js floorKey / floorInfo / floorThreads, ui.js msgFace, core.js ASK_TO):
 *
 *   keys       "everybody" — the site's room ("Floor · everybody", chat.prisma FloorRoom) — or a basket's id (its chat lives on its
 *              work order's thread: Message.aboutKind 'Bundle'); session 5 N23: `bridge:<groupId>` — a chat with one brand that the
 *              office opened with the floor (chat.prisma ChatFloorBridge: the group's thread, its shared messages only); session 5
 *              N24: `team:<teamId>` — the room of one team (chat.prisma TeamRoom), for its leader, its workers and the office
 *   faces      ONE allow-list for the floor: "You" (the reader's own), "Office" (an office person — session 5 N24: with their FIRST
 *              name, "Office · Sam" — or the system's own note, nameless), a worker's name only where the site names workers, else
 *              nameless ("The floor"); never a person id, never the station's code
 *   the list   "Floor · everybody" first, then the reader's team rooms (N24), then the chats by their last message, newest first (the
 *              prototype's floorThreads)
 *   the @      two roles, never a person: DESIGNER, TEAM_LEADER (core.js ASK_TO). On a basket's chat it ALSO sends today's ask (a
 *              help call of the code below, the message's words as its note); on "everybody" it is the chip only (no basket)
 *   limits     words, a page, the voice length of a call (CALL_FILE_LIMITS: 2 minutes), files per message
 * Nothing here reads a database, names a customer or carries money.
 */

export const EVERYBODY_KEY = 'everybody'

export type FloorChatKey =
  | { readonly kind: 'EVERYBODY' }
  | { readonly kind: 'BASKET'; readonly bundleId: string }
  | { readonly kind: 'BRIDGE'; readonly groupId: string }
  // Session 5 N24: a team's room.
  | { readonly kind: 'TEAM'; readonly teamId: string }

/** The kinds of the list's rows. */
export const FLOOR_CHAT_KINDS = ['EVERYBODY', 'BASKET', 'BRIDGE', 'TEAM'] as const
export type FloorChatKind = (typeof FLOOR_CHAT_KINDS)[number]

/** The chat a path's key names, or null (an unknown key reads as an unknown chat). */
export function floorChatKeyOf(raw: string): FloorChatKey | null {
  if (raw === EVERYBODY_KEY) return { kind: 'EVERYBODY' }
  // Session 5 N23: a chat with the brand (`bridge:<groupId>`).
  const groupId = groupIdOfBridgeKey(raw)
  if (groupId) return { kind: 'BRIDGE', groupId }
  // Session 5 N24: a team's room (`team:<teamId>`).
  const teamId = teamIdOfTeamKey(raw)
  if (teamId) return { kind: 'TEAM', teamId }
  return isUuid(raw) ? { kind: 'BASKET', bundleId: raw } : null
}

/** The key as the answers carry it. */
export const keyTextOf = (key: FloorChatKey): string => (key.kind === 'EVERYBODY' ? EVERYBODY_KEY : key.kind === 'BRIDGE' ? bridgeKeyOf(key.groupId) : key.kind === 'TEAM' ? teamKeyOf(key.teamId) : key.bundleId)

export const FLOOR_CHAT_LIMITS = Object.freeze({
  /** The words of one message (the floor's own reads cut an office text here too: dispatch FLOOR_MESSAGES.text). */
  text: 1000,
  /** The messages one read gives (the newest; `after` gives what came since). */
  page: 50,
  /** The words of a quoted message and of a list row's last message. */
  excerpt: 140,
  /** The basket chats one list shows. */
  baskets: 100,
  /** Photos, voice messages and (session 5 N24) papers on one message. */
  filesPerMessage: 4,
  /** A voice message runs at most two minutes (the floor's call rule). */
  voiceSeconds: CALL_FILE_LIMITS.voiceSeconds,
  /** owr-s5-7: the words of one search (longer words are cut here). */
  searchWords: 100,
  /** owr-s5-7: the most results one search gives (newest first). */
  results: 50,
  /** owr-s5-7: the most messages one search looks at (newest first) before the floor's own checks. */
  searchLook: 400,
  /** Session 5 N24: the team rooms one list shows (a worker is in one or two teams). */
  teams: 10,
})

// ---- the @ ---------------------------------------------------------------------------------------------------------------------

export const FLOOR_MENTIONS = ASK_TO_KINDS
export type FloorMention = AskTo
export const isFloorMention = (value: unknown): value is FloorMention => (FLOOR_MENTIONS as readonly unknown[]).includes(value)

/** The ask an @ on a basket's chat sends (S5 lead, 2026-11-30): who answers is fixed by the code (signals ASK_TO). */
export const CHAT_ASK_CODE: Readonly<Record<FloorMention, FloorAskCode>> = Object.freeze({ DESIGNER: 'ASK_UNCLEAR', TEAM_LEADER: 'ASK_OTHER' })

// ---- faces ---------------------------------------------------------------------------------------------------------------------

// Session 5 N23: + CUSTOMER — a person of the brand, in a chat with the brand (a bridge) only.
export const FLOOR_FACES = ['YOU', 'OFFICE', 'WORKER', 'FLOOR', 'CUSTOMER'] as const
export type FloorFace = (typeof FLOOR_FACES)[number]

export interface AuthorFacts {
  readonly authorKind: string
  readonly authorId: string | null
  readonly authorName: string | null
}

/**
 * Who a message is from, as the floor reads it (the ONE allow-list): the reader's own → YOU; an office person → OFFICE with their first
 * name only (session 5 N24: "Office · Sam"; factory-domain threads/chat/floor-chat officeFirstName — never a surname or an id); the
 * system's own floor note (SYSTEM with no name: an order change) → OFFICE, nameless; another worker → WORKER with the name only where
 * the site names workers now; anything else (a station's message, a worker where the site names nobody) → FLOOR, nameless.
 */
export function floorFaceOf(author: AuthorFacts, reader: { readonly actorId: string; readonly namesWorkers: boolean }): { readonly face: FloorFace; readonly name: string | null } {
  if (author.authorKind === 'WORKER' && author.authorId !== null && author.authorId === reader.actorId) return { face: 'YOU', name: null }
  if (author.authorKind === 'USER') return { face: 'OFFICE', name: officeFirstName(author.authorName) }
  if (author.authorKind === 'SYSTEM' && author.authorName === null) return { face: 'OFFICE', name: null }
  if (author.authorKind === 'WORKER' && reader.namesWorkers && author.authorName) return { face: 'WORKER', name: author.authorName }
  return { face: 'FLOOR', name: null }
}

/**
 * Session 5 N23 — who a message of a chat with the brand (a bridge) is from, as its floor people read it: the reader's own → YOU; an
 * office person → OFFICE with their first name (N24, as floorFaceOf), the system → OFFICE nameless; another floor person of the chat →
 * WORKER with the name the brand reads too (their shown name, written on the post); a person of the brand → CUSTOMER with the name they
 * post under. Never a person id; the brand's company name is never a message's (the list row says its CODE).
 */
export function bridgeFaceOf(author: AuthorFacts, reader: { readonly actorId: string }): { readonly face: FloorFace; readonly name: string | null } {
  if (author.authorKind === 'WORKER' && author.authorId !== null && author.authorId === reader.actorId) return { face: 'YOU', name: null }
  if (author.authorKind === 'WORKER') return author.authorName ? { face: 'WORKER', name: author.authorName } : { face: 'FLOOR', name: null }
  if (author.authorKind === 'PARTY') return { face: 'CUSTOMER', name: author.authorName }
  if (author.authorKind === 'USER') return { face: 'OFFICE', name: officeFirstName(author.authorName) } // session 5 N24
  return { face: 'OFFICE', name: null }
}

// ---- what a message is -----------------------------------------------------------------------------------------------------------

// Session 5 N24: + FILE — a message with a paper (a PDF, a Word or Excel paper, a text) and no photo or voice.
export const FLOOR_MESSAGE_KINDS = ['TEXT', 'PHOTO', 'VOICE', 'FILE'] as const
export type FloorMessageKind = (typeof FLOOR_MESSAGE_KINDS)[number]

/** A voice message when it carries a voice note, a photo when it carries a picture, a file when it carries a paper, else words. */
export function messageKindOf(fileKinds: readonly string[]): FloorMessageKind {
  if (fileKinds.includes('AUDIO')) return 'VOICE'
  if (fileKinds.includes('PHOTO')) return 'PHOTO'
  if (fileKinds.includes('FILE')) return 'FILE'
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

/** The file kinds (StoredFile.kind) a floor chat message carries: photos, voice messages and (session 5 N24) papers. */
export const CHAT_FILE_KINDS = ['PHOTO', 'AUDIO', 'ATTACHMENT'] as const
export type ChatFileKind = (typeof CHAT_FILE_KINDS)[number]

/**
 * The kind of a file sent in the chat by its type: a picture is a PHOTO, a sound an AUDIO voice message; session 5 N24: a paper the floor
 * reads (factory-domain threads/chat/floor-chat FLOOR_PAPER_TYPES: a PDF, a Word or Excel paper, a CSV, a text) an ATTACHMENT; anything
 * else (a video, a design file, a page, a script) none.
 */
export function chatFileKindOf(contentType: string): ChatFileKind | null {
  const type = contentType.trim().toLowerCase()
  if (type.startsWith('image/')) return 'PHOTO'
  if (type.startsWith('audio/')) return 'AUDIO'
  if (floorFileTypeOf(type)) return 'ATTACHMENT'
  return null
}

/**
 * Session 5 N23 (lead's review, the brand wall): the name a floor upload is kept under. In a chat with the brand (`inBridge`) a photo and
 * a voice message go out at once, so the server names them ("photo.jpg", "voice-message.webm") and never trusts the sent name; a paper
 * keeps its own for the office (the brand reads a plain name: files/content-wall plainFloorNames). Anywhere else: as sent.
 */
export function keptFileName(file: { readonly kind: ChatFileKind; readonly contentType: string; readonly originalName: string }, inBridge: boolean): string {
  return inBridge && file.kind !== 'ATTACHMENT' ? floorFileName(file.contentType) : file.originalName
}

// ---- session 5 N23 (lead's review, the brand wall): a chat's title on the floor ------------------------------------------------

/** The bare letters and digits of a text, word by word: no case, no accent, no sign. */
const bareWords = (text: string): string[] => fold(text).match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * Does a text hold this name — the case, the accents, the spaces and the signs do not matter, nor the name's legal form at its end
 * ("SEED-racing 2027" holds "Seed Racing S.r.l.")? A name of fewer than four letters only as whole words ("AGV" not in "Bagvest").
 */
export function holdsName(text: string, name: string | null | undefined): boolean {
  const needle = nameWords(name ?? '').flatMap(bareWords).join('')
  if (needle === '') return false
  const words = bareWords(text)
  if (needle.length >= 4) return words.join('').includes(needle)
  return words.some((_, start) => words.slice(start).some((_word, length) => words.slice(start, start + length + 1).join('') === needle))
}

/**
 * The title a chat with the brand has on the FLOOR: the office's name of the chat — or null when that name holds the customer's own name
 * (legal or trade): the floor knows a customer by its CODE only, so the floor's page then writes the CODE and the order's number, or the
 * CODE and "All orders" in the worker's language. Asked on every READ (access.bridgesOf: the list, the head, the search), so a chat named
 * at its opening, renamed later, or named after an order's subject is covered; the office and the portal keep the typed name.
 */
export function bridgeTitleOnFloor(name: string, customer: { readonly legalName: string; readonly tradeName: string | null } | null | undefined): string | null {
  if (!customer) return null // whose chat it is cannot be read: no name at all
  return holdsName(name, customer.legalName) || holdsName(name, customer.tradeName) ? null : name
}
// ---- end lead's review

/** Words cut to a length, with "…" when cut. */
export function excerptOf(text: string, length: number = FLOOR_CHAT_LIMITS.excerpt): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= length ? flat : `${flat.slice(0, length - 1)}…`
}

// ---- search (owr-s5-7 step 3; prototype chat.js:80-104 chatSearching / chatHits / markQ, :93 chatSearchBar, :198, :204) -------------

/**
 * The kinds a floor search filters on: the prototype's "Find in" chips on the floor (KIND_F without "@ You"). "All" is no kind; session 5
 * N24: the floor chat takes papers too (chatFileKindOf), so "Files" (FILE) finds the messages with one.
 */
export const FLOOR_SEARCH_KINDS = ['PHOTO', 'VOICE', 'FILE'] as const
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
 * The prototype's floorThreads order: "Floor · everybody" first, then (session 5 N24) the reader's team rooms ("My team", the design's
 * floor-chats list), then by the last message, newest first; a chat with no message after every chat with one; equal ones keep the order
 * they came in (the department's baskets, then the baskets with talk).
 */
export function floorChatOrder<Row extends { readonly kind: FloorChatKind; readonly lastAt: string | null }>(rows: readonly Row[]): Row[] {
  const time = (row: Row) => (row.lastAt ? Date.parse(row.lastAt) : 0)
  const rank = (row: Row) => (row.kind === 'EVERYBODY' ? 2 : row.kind === 'TEAM' ? 1 : 0)
  return [...rows].sort((a, b) => rank(b) - rank(a) || time(b) - time(a))
}

// ---- refusals (409 refusal/<CODE>, the fix as the second issue; the floor's web words key on the code) -----------------------------

const refusal = (code: string, message: string, fix: string): CallRefusal => Object.freeze({ code, message, fix })

export const FLOOR_CHAT_REFUSALS = Object.freeze({
  EMPTY: refusal('EMPTY', saidAlways('Write something, or send a photo or a voice message.', 'Scrivi qualcosa, o manda una foto o un messaggio vocale.'), saidAlways('Type a few words, or tap the camera or the microphone.', 'Scrivi due parole, o tocca la fotocamera o il microfono.')),
  NO_ASK_TILE: refusal('NO_ASK_TILE', NO_FLOOR_TYPES.ASK, saidAlways('Send it without the @, or ask the office to add the ask tiles.', 'Mandalo senza la @, o chiedi all’ufficio di aggiungere i tasti delle domande.')),
  CHAT_CLOSED: refusal('CHAT_CLOSED', saidAlways("This basket's chat is closed in the office.", 'L’ufficio ha chiuso la chat di questo cesto.'), saidAlways('Tell your team leader, or ask from the basket (Ask).', 'Dillo al tuo capo squadra, o chiedi dal cesto (Chiedi).')),
  NOT_THIS_CHAT: refusal('NOT_THIS_CHAT', saidAlways('That message is not in this chat.', 'Quel messaggio non è in questa chat.'), saidAlways('Reply to a message of this chat.', 'Rispondi a un messaggio di questa chat.')),
  FILE_NOT_HERE: refusal('FILE_NOT_HERE', saidAlways('A photo, a voice message or a file of this chat goes with it.', 'Con il messaggio va una foto, un vocale o un file di questa chat.'), saidAlways('Send the photo, the voice message or the file again in this chat.', 'Manda di nuovo qui la foto, il vocale o il file.')),
  // Session 5 N24: papers too (a PDF, a Word or Excel paper, a text): factory-domain threads/chat/floor-chat (en · it · ur).
  NOT_A_CHAT_FILE: refusal('NOT_A_CHAT_FILE', saidAlways(FLOOR_CHAT_WORDS.NOT_A_CHAT_FILE.en, FLOOR_CHAT_WORDS.NOT_A_CHAT_FILE.it), saidAlways(FLOOR_CHAT_WORDS.NOT_A_CHAT_FILE_FIX.en, FLOOR_CHAT_WORDS.NOT_A_CHAT_FILE_FIX.it)),
  VOICE_TOO_LONG: refusal('VOICE_TOO_LONG', saidAlways(`A voice message runs at most ${FLOOR_CHAT_LIMITS.voiceSeconds / 60} minutes.`, `Un messaggio vocale dura al massimo ${FLOOR_CHAT_LIMITS.voiceSeconds / 60} minuti.`), saidAlways('Record a shorter one, or two.', 'Registrane uno più corto, o due.')),
  // ---- session 5 N23: a chat with the brand (a bridge).
  // The brand wall: the floor hears other brands' names and codes; a message naming another customer is never sent to this one.
  NAMES_OTHER_CUSTOMER: refusal('NAMES_OTHER_CUSTOMER', saidAlways('This message names another customer, and this chat is read by one customer only.', 'Questo messaggio nomina un altro cliente, e questa chat la legge un cliente solo.'), saidAlways('Take the other name out, or ask the office.', 'Togli l’altro nome, o chiedi all’ufficio.')),
  // The @ roles call the floor's own people: a chat with the brand has none (Message_floor_mention).
  NO_MENTION_HERE: refusal('NO_MENTION_HERE', saidAlways('The @ calls the floor in a floor chat; this chat is with the customer.', 'La @ chiama il reparto in una chat di reparto; questa chat è con il cliente.'), saidAlways('Send it without the @.', 'Mandalo senza la @.')),
  // N24: a team room has its leader in it (and the database's Message_floor_mention takes no @ there).
  NO_MENTION_TEAM: refusal('NO_MENTION_TEAM', saidAlways(FLOOR_CHAT_WORDS.NO_MENTION_TEAM.en, FLOOR_CHAT_WORDS.NO_MENTION_TEAM.it), saidAlways(FLOOR_CHAT_WORDS.NO_MENTION_TEAM_FIX.en, FLOOR_CHAT_WORDS.NO_MENTION_TEAM_FIX.it)),
  // ---- end session 5
} satisfies Record<string, CallRefusal>)
