import { groupIdOfBridgeKey } from '@nexus/factory-domain/threads/chat/floor-bridge' // session 5 N23
import { teamIdOfTeamKey, type FloorKind } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import type { FloorLocale, Locale } from '../../lib/i18n/locales'
import type { Translate } from '../../lib/i18n/messages'
import { rowTimeOf, type Preview } from '../../lib/chat-panel'
import type { CardFiles, CardLink } from '../../lib/record-thread/card/model'
import type { RowModel } from '../../lib/record-thread/card/view/MessageRow'
import { runPlace, type RunPlace } from '../../lib/record-thread/feed/runs'
import { dayOf, dayWord, timeOf } from '../../lib/record-thread/parts/time'
import { senderTone, type SenderTone } from '../../lib/record-thread/parts/tones'
import { lettersOf } from '../../lib/people-picture/model'
import { mediaName } from '../basket/help/model'
import { basketNameOf } from '../basket/model'
import { EVERYBODY, type FloorChatRow, type FloorFace, type FloorMessage, type Mention } from './api'

/**
 * owr-s5-3 step 1 (design plan § 5d row 5, walks 16, 29, 98; prototype chat.js `floorThreads`, `floorChatList`, `floorConversation`,
 * `previewOf`, `chatFeed`, core.js `floorUnread`) — the floor chat without a screen:
 *
 *   keys      "everybody" ("Floor · everybody", the site's room) or a basket's id; the page is /floor/chat, one chat open = `?key=`
 *   the list  "Floor · everybody" first, then by the last message, newest first; a chat with no message after the ones with one
 *   a row     the title (Floor · everybody / the basket's NAME "B-0001J2", owr-s5-20) · the sub (Team leader and workers / the customer's CODE · what it
 *             is) — shown in place of the preview while a chat has no message, as the prototype · the time (hh:mm today, Yesterday,
 *             the day) · the preview ("You: …", "Office: …", a worker's first name, "The floor"; Voice message, Photo) · the unread
 *   unread    the DEVICE's own: what this phone has seen per chat stays on the phone (seen.ts), never sent; the first list a phone
 *             reads counts as seen (a new phone shows no old talk as new); more than a page = "99+"
 *   faces     ONE allow-list: You · Office · a worker's name (only where the site names workers) · The floor (nameless)
 *   the @     DESIGNER / TEAM_LEADER on both chats (walk 29); from a basket's chat it also sends today's ask (owr-s5-1 step 3)
 *   find      the search bars' query (words, Photos / Voice, from whom); what they find: search.ts (the server, owr-s5-7)
 *   sections  session 5 (Owner round 2026-12-17, N23 N24; design floor-chats): "Brand chats (the office is in them)" · "My team" ·
 *             "Factory" (Floor · everybody, the baskets) — the headings only when the person has a brand chat or a team room
 * Pure: no React, no call. Nothing here names a customer, a price or a person's id.
 */

export interface ChatWords {
  /** The floor chat's catalogue (`floor-chat`). */
  readonly t: Translate
  readonly locale: Locale
  /** The company's day today (`dayOf(now)`). */
  readonly today: string
  /**
   * owr-s5-39 step 2 (look S5-6 (2)): the FLOOR's own language (Urdu where the site offers it; `locale` is then its words' English base).
   * Absent or null: the page's (a design case, a test).
   */
  readonly floorLocale?: FloorLocale | null
}

/**
 * owr-s5-39 step 2 (look S5-6 (2); P/chat.js:17 dayWord → P/core.js:344 fmtDay `dd/mm/yyyy`): a day older than yesterday in the floor's
 * language. Urdu draws the date in Latin digits, as the prototype ("30/11/2026"); Italian and English keep the shared day word
 * ("Monday", "28 November"). Today and yesterday stay the catalogue's words ('آج' / 'کل').
 */
export const floorDayOf = (day: string, said: string, floorLocale: FloorLocale | null | undefined): string => {
  if (floorLocale !== 'ur') return said
  const [year, month, date] = day.split('-')
  return `${date}/${month}/${year}`
}

/** owr-s5-39 step 2: a list row's and a found message's time (S1's rowTimeOf: hh:mm today, Yesterday, else the day) — the day in the floor's language. */
export function floorRowTimeOf(at: string | null | undefined, words: ChatWords): string | null {
  const said = rowTimeOf(at, words)
  if (!at || said === null || words.floorLocale !== 'ur') return said
  const day = dayOf(at)
  return dayWord(day, words.today, words.locale).kind === 'date' ? floorDayOf(day, said, words.floorLocale) : said
}

export const isEverybody = (key: string): boolean => key === EVERYBODY

/** The page: the list alone, or one chat open. */
export const chatPath = (key?: string | null): string => (key ? `/floor/chat?key=${encodeURIComponent(key)}` : '/floor/chat')

/** What a chat key names (session 5: the server's keys, factory-domain's ONE rule): the room, a chat with the brand, a team's room, a basket. */
export type ChatKind = FloorChatRow['kind']
export const chatKindOf = (key: string): ChatKind => (key === EVERYBODY ? 'EVERYBODY' : groupIdOfBridgeKey(key) ? 'BRIDGE' : teamIdOfTeamKey(key) ? 'TEAM' : 'BASKET')

/** A chat key the page takes from its address: "everybody", `bridge:<id>`, `team:<id>` or an id-like value (anything else: no chat open). */
export function chatKeyFrom(raw: string | null | undefined): string | null {
  const key = (raw ?? '').trim()
  if (key === EVERYBODY || groupIdOfBridgeKey(key) || teamIdOfTeamKey(key)) return key
  return /^[0-9a-fA-F-]{8,64}$/.test(key) ? key : null
}

/** The words of one message (owr-s5-1 FLOOR_CHAT_LIMITS.text: the floor's own read limit). */
export const FLOOR_TEXT_MAX = 1000

/** The hand asks the floor's own people for help: in "Floor · everybody" and a basket's chat; a chat with the brand and a team's room send a paper there. */
export const handIn = (key: string): boolean => {
  const kind = chatKindOf(key)
  return kind === 'EVERYBODY' || kind === 'BASKET'
}

/** The list's parts, in the design's order (session 5 N23 N24). */
export const CHAT_SECTIONS = ['BRAND', 'TEAM', 'FACTORY'] as const
export type ChatSection = (typeof CHAT_SECTIONS)[number]
export const sectionOf = (kind: ChatKind): ChatSection => (kind === 'BRIDGE' ? 'BRAND' : kind === 'TEAM' ? 'TEAM' : 'FACTORY')

/** The rows by part (an empty part is left out); `heads`: the headings show — only with a brand chat or a team room beside the factory's. */
export function sectionsOf<Row extends { readonly kind: ChatKind }>(rows: readonly Row[]): { readonly heads: boolean; readonly parts: readonly { readonly section: ChatSection; readonly rows: readonly Row[] }[] } {
  const parts = CHAT_SECTIONS.map((section) => ({ section, rows: rows.filter((row) => sectionOf(row.kind) === section) })).filter((part) => part.rows.length > 0)
  return { heads: parts.some((part) => part.section !== 'FACTORY'), parts }
}

/** The prototype's floorThreads order: everybody first, then the newest talk; no message last; equal ones keep their order. */
export function chatOrder<Row extends Pick<FloorChatRow, 'kind' | 'lastAt'>>(rows: readonly Row[]): Row[] {
  const time = (row: Row) => (row.lastAt ? Date.parse(row.lastAt) : 0)
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => Number(b.row.kind === 'EVERYBODY') - Number(a.row.kind === 'EVERYBODY') || time(b.row) - time(a.row) || a.index - b.index)
    .map(({ row }) => row)
}

// ── faces (ONE allow-list) ────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Who wrote it, in words: You (the reader's own, or a message this phone sent) · "Office · Sam" (session 5: the first name the server gives;
 * else Office) · a worker's name · "Bianca · Customer" (N23: a person of the brand, by the first name) · The floor.
 */
export function whoOf(face: FloorFace, name: string | null, mine: boolean, t: Translate): string {
  if (mine || face === 'YOU') return t('row.you')
  if (face === 'OFFICE') return name ? t('row.officeNamed', { name }) : t('row.office')
  if (face === 'CUSTOMER') return name ? t('row.customerNamed', { name: firstName(name) }) : t('row.customer')
  if (face === 'WORKER' && name) return name
  return t('row.floor')
}

/** A writer's colour key in one chat: the face and the name the server gave, never an id. */
export const senderKeyOf = (face: FloorFace, name: string | null, mine: boolean): string => (mine || face === 'YOU' ? 'you' : face === 'WORKER' && name ? `worker:${name}` : face.toLowerCase())

/**
 * owr-s5-24 step 3 (look S5-4 (2); P/core.js:448 the office's face `{ name:'Office', init:'O', tone:'blue' }`, P/chat.js:59-60 the bubble's
 * face and `.wn t-<tone>` name): the Office is BLUE wherever the floor draws it — the bubble's face and name, a quote of its words, a
 * found message's face — never the colour its key would hash to. Everybody else keeps the shared tone of their key (rt senderTone).
 */
export const FLOOR_TONES: ReadonlyMap<string, SenderTone> = new Map([['office', 'blue'], ['customer', /* session 5 N23 (design .msg.brand): the brand violet */ 'purple']])

/** A writer's colour: the Office blue (FLOOR_TONES), anyone else the shared tone of their key. */
export const floorToneOf = (face: FloorFace, name: string | null, mine: boolean): SenderTone => {
  const key = senderKeyOf(face, name, mine)
  return FLOOR_TONES.get(key) ?? senderTone(key)
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name

/** A row's last line (prototype previewOf): "You: …", "Office: …", a worker's first name; Voice message, Photo, a deleted line. */
export function previewOf(last: NonNullable<FloorChatRow['last']>, t: Translate): Preview {
  const said = last.face === 'CUSTOMER' ? t('row.customer') : whoOf(last.face, last.name, false, t)
  const who = last.face === 'WORKER' && last.name ? firstName(last.name) : said
  if (last.erased) return { who, icon: null, text: t('row.deleted') }
  if (last.kind === 'VOICE') return { who, icon: 'mic', text: t('row.voice') }
  if (last.kind === 'PHOTO') return { who, icon: 'camera', text: t('row.photo') }
  // Session 5: a paper, and a paper of the customer that waits for the office — never an empty line.
  if (last.kind === 'FILE') return { who, icon: 'paperclip', text: last.text.trim() || t('row.file') }
  if (last.text.trim() === '') return { who, icon: 'paperclip', text: t(last.fileWaits ? 'row.fileWaits' : 'row.file') }
  return { who, icon: null, text: last.text }
}

// ── a row of the list ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** One chat of the list, in words; the shape S1's ChatRow draws (`ChatRowLike`), the picture drawn by the floor (`basket`). */
export interface FloorListRow {
  readonly key: string
  readonly kind: ChatKind
  /** Session 5 N23: the office closed this chat with the brand. */
  readonly closed: boolean
  readonly title: string
  readonly sub: string
  readonly time: string | null
  /** Unread: the time in the success colour, bold. */
  readonly timeOn: boolean
  /** null: no message yet (the row shows its sub, muted). */
  readonly preview: Preview | null
  readonly unread: number
  /** S1's ChatRow's own picture: none; the floor passes its picture (the basket's, or the factory tile). */
  readonly picture: null
  /**
   * The basket (its code for "Open the basket", its picture's short link); null for "Floor · everybody". owr-s5-20 step 2: the picture
   * whole (its file, link and end), as the floor's picture part draws it.
   */
  readonly basket: { readonly id: string; readonly code: string; readonly src: string | null; readonly picture: FloorChatRow['picture'] } | null
}

/**
 * owr-s5-20 step 1 (look S5-2 (1), S5-3 (1), S5-3b (1); P/chat.js:186 floorInfo `title: b.id`, the basket's name "B-0405") — a basket's
 * chat is named by the basket's NAME, as the floor names it everywhere ("B-0001J2": basket/model basketNameOf, the paper's), in the list
 * row, the chat's head and a search hit; the server's title stays the card CODE in `basket.code` (what "Open the basket" opens).
 */
export const chatTitleOf = (row: Pick<FloorChatRow, 'kind' | 'title'> & Partial<Pick<FloorChatRow, 'sub'>>, t: Translate): string =>
  row.kind === 'EVERYBODY' ? t('everybody.title') : row.kind === 'TEAM' ? (row.title ?? t('head.chat')) : row.kind === 'BRIDGE' ? brandChatTitleOf(row.title, row.sub ?? null, t) : basketNameOf(row.title ?? '')

/**
 * Session 5 N23 (design floor-chats "SEED-C1 · Knee sliders 2027"): a chat with the brand is named by the customer's CODE (never its name)
 * and what it is about — the office's name of the chat without its "— floor" end (every chat here is with the floor). No title: the
 * office's name holds the customer's name (the server keeps it back: fa floor/rules.ts bridgeTitleOnFloor), so the floor reads the CODE
 * and the order's number ("SEED-C1 · SEED-SO-0100", the row's own `sub`), or the CODE and "All orders".
 */
function brandChatTitleOf(title: string | null, sub: string | null, t: Translate): string {
  if (title === null && sub) return sub.includes(' · ') ? sub : `${sub} · ${t('bridge.allOrders')}`
  const name = (title ?? '').replace(/\s+[—–-]\s+(floor|reparto)$/iu, '').trim()
  const code = (sub ?? '').split(' · ')[0]!.trim()
  return [code, name].filter((part) => part !== '').join(' · ') || t('head.chat')
}

export function listRowOf(row: FloorChatRow, unread: number, words: ChatWords): FloorListRow {
  const everybody = row.kind === 'EVERYBODY'
  const count = Math.max(0, unread)
  return {
    key: row.key,
    kind: row.kind,
    title: chatTitleOf(row, words.t),
    sub: everybody ? words.t('everybody.sub') : row.kind === 'TEAM' ? words.t('team.sub') : row.kind === 'BRIDGE' ? words.t('bridge.sub') : (row.sub ?? ''),
    closed: row.closed === true,
    time: row.last ? floorRowTimeOf(row.last.at, words) : null,
    timeOn: count > 0,
    preview: row.last ? previewOf(row.last, words.t) : null,
    unread: count,
    picture: null,
    basket: everybody || !row.basketId ? null : { id: row.basketId, code: row.title ?? '', src: row.picture?.src ?? null, picture: row.picture },
  }
}

/** The list in words, in the prototype's order, each with the device's unread. */
export function listRowsOf(rows: readonly FloorChatRow[], seen: SeenMarks, counted: CountedMarks, words: ChatWords): FloorListRow[] {
  return chatOrder(rows).map((row) => listRowOf(row, unreadOf(row, seen[row.key], counted[row.key]), words))
}

// ── unread, on the device only ────────────────────────────────────────────────────────────────────────────────────────────────────
/** What this phone saw of a chat: its newest message on the screen (`id` null: the first list's line, a time only). */
export interface SeenMark {
  readonly at: string
  readonly id: string | null
}
export type SeenMarks = Readonly<Record<string, SeenMark>>

/** A chat's new messages counted for one last message (counted again when the chat's last message changes). */
export interface Counted {
  readonly lastAt: string
  readonly count: number
}
export type CountedMarks = Readonly<Record<string, Counted>>

/** More than one page came: S1's row draws "99+". */
export const MANY = 100

/** Talk this phone has not seen, by another writer (the list's last line; the reader's own is never new). */
export function hasNew(row: Pick<FloorChatRow, 'lastAt' | 'last'>, seen: SeenMark | undefined): boolean {
  if (!row.lastAt || !row.last || row.last.face === 'YOU') return false
  return !seen || Date.parse(row.lastAt) > Date.parse(seen.at)
}

/** The chat must be counted (again): new talk, and not counted for this last message yet. */
export const needsCount = (row: Pick<FloorChatRow, 'lastAt' | 'last'>, seen: SeenMark | undefined, counted: Counted | undefined): boolean => hasNew(row, seen) && counted?.lastAt !== row.lastAt

/** The new messages of a read (since the seen mark, none of the reader's own; more than a page: MANY). */
export function countNew(messages: readonly Pick<FloorMessage, 'id' | 'at' | 'face'>[], more: boolean, seen: SeenMark | undefined, mine: ReadonlySet<string>): number {
  if (more) return MANY
  const since = seen ? Date.parse(seen.at) : Number.NEGATIVE_INFINITY
  return messages.filter((message) => message.face !== 'YOU' && !mine.has(message.id) && Date.parse(message.at) > since).length
}

/** A row's unread: 0 when seen; the count once counted for its last message; 0 until then (never a made-up number). */
export function unreadOf(row: Pick<FloorChatRow, 'lastAt' | 'last'>, seen: SeenMark | undefined, counted: Counted | undefined): number {
  if (!hasNew(row, seen)) return 0
  return counted && counted.lastAt === row.lastAt ? counted.count : 0
}

/** The Chat tab's number (prototype floorChatUnread: the rows' sum). */
export function totalUnread(rows: readonly FloorChatRow[], seen: SeenMarks, counted: CountedMarks): number {
  return rows.reduce((sum, row) => sum + unreadOf(row, seen[row.key], counted[row.key]), 0)
}

/** The first list a phone reads: what came before counts as seen. */
export function baselineOf(rows: readonly Pick<FloorChatRow, 'key' | 'lastAt'>[]): Record<string, SeenMark> {
  return Object.fromEntries(rows.flatMap((row) => (row.lastAt ? [[row.key, { at: row.lastAt, id: null }]] : [])))
}

/** A chat on the screen is read (prototype "on the screen = read"): its newest message; never back in time. */
export function seenAfter(seen: SeenMark | undefined, newest: Pick<FloorMessage, 'id' | 'at'> | null | undefined): SeenMark | undefined {
  if (!newest) return seen
  if (seen && Date.parse(seen.at) >= Date.parse(newest.at)) return seen
  return { at: newest.at, id: newest.id }
}

// ── the feed ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A message this phone keeps until it is sent (no network): drawn as the reader's own, "Waiting". */
export interface WaitingText {
  readonly clientEventId: string
  readonly key: string
  readonly text: string
  readonly mention: Mention | null
  /** Session 5 N24: what it is (Update · Question) and the message it answers; a text kept before has neither. */
  readonly floorKind?: FloorKind | null
  readonly replyTo?: { readonly id: string; readonly face: FloorFace; readonly name: string | null; readonly text: string } | null
  /** When it was written (sent as `occurredAt`). */
  readonly at: string
  /** A photo or a voice message that waits: its bytes stand under `clientEventId` (media-kept.ts); `fileId` once they are up. */
  readonly media?: { readonly kind: 'PHOTO' | 'AUDIO'; readonly name: string; readonly seconds: number | null; readonly fileId?: string | undefined } | null
  /** On this screen only, never kept: where its picture or sound is read. */
  readonly src?: string | null
}

export type FeedItem =
  | { readonly kind: 'day'; readonly key: string; readonly text: string }
  | { readonly kind: 'unread'; readonly key: string; readonly count: number }
  | { readonly kind: 'message'; readonly key: string; readonly message: FloorMessage; readonly mine: boolean; readonly place: RunPlace; readonly waiting: boolean }

/** A photo or a voice message with no network, as it waits: named as one that goes at once. */
export const waitingMediaOf = (taken: { readonly clientEventId: string; readonly key: string; /** The basket's code, in its chat. */ readonly title: string | null; readonly kind: 'PHOTO' | 'AUDIO'; readonly type: string; readonly seconds: number | null; readonly replyTo: WaitingText['replyTo']; readonly at: Date }): WaitingText => ({
  clientEventId: taken.clientEventId,
  key: taken.key,
  text: '',
  mention: null,
  floorKind: null,
  replyTo: taken.replyTo,
  at: taken.at.toISOString(),
  media: { kind: taken.kind, name: mediaName(chatKindOf(taken.key) === 'BASKET' ? (taken.title ?? 'FLOOR') : 'FLOOR', taken.kind === 'PHOTO' ? 'photo' : 'voice', taken.at, taken.type), seconds: taken.seconds },
})

/** What waits as a message of the feed (the reader's own): its words, or its photo or voice from this phone. */
export function waitingMessageOf(waiting: WaitingText): FloorMessage {
  const id = `waiting:${waiting.clientEventId}`
  const { media } = waiting
  return {
    id,
    at: waiting.at,
    face: 'YOU',
    name: null,
    department: null,
    kind: media ? (media.kind === 'PHOTO' ? 'PHOTO' : 'VOICE') : 'TEXT',
    text: waiting.text,
    cut: false,
    files: media ? [{ id, kind: media.kind, src: waiting.src ?? null, expiresAt: null, seconds: media.seconds, type: null }] : [],
    quote: waiting.replyTo ? { ...waiting.replyTo, kind: 'TEXT', erased: false } : null,
    mention: waiting.mention,
    erased: false,
    floorKind: waiting.floorKind ?? null,
  }
}

/** A run is ONE person's messages: the office's and the brand's people share a colour, never a run (session 5: they have names now). */
const runKeyOf = (message: Pick<FloorMessage, 'face' | 'name'>, mine: boolean): string => (!mine && (message.face === 'OFFICE' || message.face === 'CUSTOMER') && message.name ? `${message.face.toLowerCase()}:${message.name}` : senderKeyOf(message.face, message.name, mine))

const isMine = (message: Pick<FloorMessage, 'id' | 'face'>, mine: ReadonlySet<string>): boolean => message.face === 'YOU' || mine.has(message.id)

/**
 * The feed as the prototype's chatFeed draws it: a day line ("Today", "Yesterday", the day) before each day; "3 unread messages"
 * before the first message of another writer after what the phone had seen when the chat opened (`since`); each message with its
 * place in its run (mine on the end side, a run's first bubble with the face and the name). The waiting texts come last.
 */
export function feedItemsOf(messages: readonly FloorMessage[], waiting: readonly WaitingText[], mine: ReadonlySet<string>, since: SeenMark | null | undefined, words: ChatWords): FeedItem[] {
  const all = [...messages, ...waiting.map(waitingMessageOf)]
  const sinceAt = since ? Date.parse(since.at) : null
  const fresh = sinceAt === null ? [] : all.filter((message) => !message.id.startsWith('waiting:') && !isMine(message, mine) && Date.parse(message.at) > sinceAt)
  const run = (message: FloorMessage) => ({ kind: 'note' as const, at: message.at, senderKey: runKeyOf(message, isMine(message, mine)), mine: isMine(message, mine), replyTo: message.quote ? ({} as CardLink) : null })
  const items: FeedItem[] = []
  let day: string | null = null
  all.forEach((message, index) => {
    const today = dayOf(message.at)
    if (today !== day) {
      day = today
      const said = dayWord(today, words.today, words.locale)
      items.push({ kind: 'day', key: `day:${today}`, text: said.kind === 'today' ? words.t('feed.today') : said.kind === 'yesterday' ? words.t('feed.yesterday') : floorDayOf(today, said.text, words.floorLocale) })
    }
    if (fresh.length > 0 && fresh[0] === message) items.push({ kind: 'unread', key: 'unread', count: fresh.length })
    const previous = index > 0 ? all[index - 1]! : null
    const next = index < all.length - 1 ? all[index + 1]! : null
    const place = runPlace(previous ? run(previous) : null, run(message), next ? run(next) : null)
    const block = message.files.length > 0 || message.mention !== null || message.floorKind !== null || message.fileWaits === true
    items.push({ kind: 'message', key: message.id, message, mine: isMine(message, mine), place: { ...place, showName: place.showName || (place.side === 'others' && block) }, waiting: message.id.startsWith('waiting:') })
  })
  return items
}

/** Messages read again or since: each once (a newer read of one replaces it: fresh short links), in time order. */
export function mergeMessages(now: readonly FloorMessage[], came: readonly FloorMessage[]): FloorMessage[] {
  const byId = new Map(now.map((message) => [message.id, message]))
  for (const message of came) byId.set(message.id, message)
  return [...byId.values()].map((message, index) => ({ message, index })).sort((a, b) => Date.parse(a.message.at) - Date.parse(b.message.at) || a.index - b.index).map(({ message }) => message)
}

/** The refusals the floor says in its own words (owr-s5-1 FLOOR_CHAT_REFUSALS, the price check, the help calls' NO_STATION). */
export const REFUSAL_CODES = ['FLOOR_PRICE', 'EMPTY', 'NO_ASK_TILE', 'CHAT_CLOSED', 'NOT_THIS_CHAT', 'FILE_NOT_HERE', 'NOT_A_CHAT_FILE', 'VOICE_TOO_LONG', 'NO_STATION', /* a photo or a voice that waited and is not on the phone any more */ 'GONE_FROM_PHONE', /* session 5 N23 N24 */ 'NAMES_OTHER_CUSTOMER', 'NO_MENTION_HERE', 'NO_MENTION_TEAM'] as const

/** The word key of a refusal's code, or null (then the server's own words). Session 5: a closed chat that is no basket's says it without the basket. */
export const refusalKey = (code: string | null | undefined, chatKey?: string | null): string | null =>
  code === 'CHAT_CLOSED' && chatKey && chatKindOf(chatKey) !== 'BASKET' ? 'refusal.CHAT_CLOSED_HERE' : code && (REFUSAL_CODES as readonly string[]).includes(code) ? `refusal.${code}` : null

/** The line after a send: "Sent."; session 5 N23: a paper in a chat with the brand waits for the office (the customer gets it after the office checks it). */
export const saidAfterSend = (paperWaits = false): string => (paperWaits ? 'feed.paperWaits' : 'composer.sent')

/**
 * The three big answers stand only when somebody else spoke last and this person has not answered: "OK" and "Later" mark that message, "Problem" opens
 * the help window. Null: nothing to answer.
 */
export function toAnswer(messages: readonly FloorMessage[], mine: ReadonlySet<string>): FloorMessage | null {
  const last = messages[messages.length - 1]
  return last && !last.erased && !last.oks?.mine && last.face !== 'YOU' && !mine.has(last.id) ? last : null
}

const NO_FILES: CardFiles = { photos: [], others: [], held: [], more: 0, hidden: 0, sheets: 0 }

/**
 * A message's words, or what it carries when it has none (a quote, the pinned line, the reply's bar): a voice message, a photo, a paper;
 * session 5: a text with no words carries a file the floor does not read ("File") — never an empty line.
 */
export const wordsOrKind = (message: Pick<FloorMessage, 'kind' | 'text'>, t: Translate): string =>
  message.text.trim() || t(message.kind === 'VOICE' ? 'row.voice' : message.kind === 'PHOTO' ? 'row.photo' : 'row.file')

/** The quote of a reply as the shared row draws it (QuoteBlock): who in the floor's words, the words or the kind of what it quotes. */
export function quoteLinkOf(quote: NonNullable<FloorMessage['quote']>, at: string, t: Translate): CardLink {
  const words = wordsOrKind(quote, t)
  return { id: quote.id, author: whoOf(quote.face, quote.name, false, t), excerpt: quote.erased ? '' : words, at, authorKind: 'USER', senderKey: senderKeyOf(quote.face, quote.name, false), erased: quote.erased }
}

/**
 * owr-s5-20 step 9 (look S5-4 (1)): a worker's face says the letters the floor shows that person by everywhere else (the picture part's
 * lettersOf: "Seed Worker A1-1" → "S1", never the bubble's own "SA"). The shared face (rt Avatar) takes a name and draws the first letters of
 * its first and last word, so the two letters go to it as two words ("S 1").
 */
export const floorFaceWordsOf = (name: string): string => [...lettersOf(name)].join(' ')

/** owr-s5-20 step 9: a worker's department after the name, in the floor's language (its own words when it has them). */
export const departmentWordsOf = (department: FloorMessage['department'], locale: string): string | null => (department ? department.nameI18n[locale]?.trim() || department.name : null)

/**
 * One message as the shared row (rt MessageRow) takes it: its words (or "erased"), who in the floor's words, the person's tile (none for
 * the nameless floor: the "?" tile, slate), no files in the row (the floor's photo and voice are drawn in its top slot).
 * owr-s5-20 step 9 (look S5-4 (1); P/chat.js chatBubble): a worker's face wears the floor's letters for that person ("S1") and the name is
 * followed by their department ("Petra Printer · Patch & print": the shared row's `org` after the name).
 */
export function rowModelOf(message: FloorMessage, mine: boolean, words: ChatWords, options: { readonly waiting?: boolean; readonly quotedAt?: string | null } = {}): RowModel {
  const who = whoOf(message.face, message.name, mine, words.t)
  const nameless = !mine && message.face === 'FLOOR'
  const worker = !mine && message.face === 'WORKER' && message.name !== null
  return {
    id: message.id,
    at: message.at,
    kindClass: 'is-floor-chat',
    ariaLabel: words.t('feed.row', { who, time: timeOf(message.at, words.locale) }),
    who,
    face: nameless ? null : worker ? floorFaceWordsOf(who) : !mine && (message.face === 'OFFICE' || message.face === 'CUSTOMER') && message.name ? message.name : who,
    // owr-a-gh-floor-words-4: the department in the floor's own language (Urdu: its nameI18n.ur), as the floor's other department names
    org: worker ? departmentWordsOf(message.department, words.floorLocale ?? words.locale) : null,
    tone: nameless ? 'slate' : floorToneOf(message.face, message.name, mine),
    words: message.erased ? 'erased' : message.text.trim() ? { text: message.text, quoted: null } : null,
    files: NO_FILES,
    replyTo: message.quote && !message.erased ? quoteLinkOf(message.quote, options.quotedAt ?? message.at, words.t) : null,
    pending: options.waiting === true,
    ...(message.oks ? { oks: message.oks } : {}),
  }
}

/**
 * owr-s5-9 — a voice note's length as the floor says it (prototype chat.js:56 the bubble, :90 hitRow: "0:06"): minutes, a colon, two
 * digits of seconds — 6 → "0:06", 75 → "1:15", 120 → "2:00". The bubble and the search hit use this one.
 */
export function voiceLengthOf(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

// ── the search bars' query ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Find in (prototype KIND_F on the floor, without "@ You"): All · Photos · Voice · Files (session 5 N24: the floor chat carries papers now). */
export const FIND_KINDS = ['ALL', 'PHOTO', 'VOICE', 'FILE'] as const
export type FindKind = (typeof FIND_KINDS)[number]

export interface FindQuery {
  readonly q: string
  readonly kind: FindKind
  /** Who wrote it, in the floor's words ("From anybody": null). */
  readonly from: string | null
}

export const NO_FIND: FindQuery = { q: '', kind: 'ALL', from: null }

export const finding = (query: FindQuery): boolean => query.q.trim() !== '' || query.kind !== 'ALL' || query.from !== null

// ── owr-s5-8: a jump to a message the chat has not read yet (prototype chatFind / chatJump hold the whole chat) ─────────────────────────
/** A jump reads at most this many older pages (50 each) before it gives up at the chat's end. */
export const JUMP_PAGES = 10

/**
 * What a jump to a message (a search hit, a quote, the pinned line) does with what is read: `show` it (scroll to it, focus it) once it is
 * read; read the page `older` than the oldest while older ones exist and fewer than JUMP_PAGES were read for it; `wait` for the older
 * page under way; else `stop` (the chat stays at its end, nothing is said: nothing false).
 */
export type JumpStep = 'show' | 'older' | 'wait' | 'stop'

export function jumpStepOf(
  jump: { readonly id: string; readonly pages: number },
  read: { readonly state: 'loading' | 'ready' | 'failed' | 'gone'; readonly messages: readonly Pick<FloorMessage, 'id'>[]; readonly older: boolean },
  readingOlder: boolean,
): JumpStep {
  if (read.messages.some((message) => message.id === jump.id)) return 'show'
  if (read.state !== 'ready' || !read.older || jump.pages >= JUMP_PAGES) return 'stop'
  return readingOlder ? 'wait' : 'older'
}
