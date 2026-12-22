import type { z } from 'zod'
import { officeQuietLineOf, quietLineOf } from '../record-thread/partner/quiet' // owr-s1-c4b: the chat's own quiet line words
import type { Locale } from '../i18n/locales'
import type { Translate } from '../i18n/messages'
import { dayOf, dayWord, timeOf } from '../record-thread/parts/time'
import type { ChatDoor } from './door'
import type { chatCountSchema, chatKeySchema, chatPictureSchema, chatTitleSchema, conversationRowSchema, conversationsSchema, faceSchema, lastLineSchema } from './schemas'

/**
 * owr-s1-4 step 4.1 (plan § 1 group 2 "The WhatsApp-like chat"; design § 5d, § 5e; prototype chat.js `chatThreads`, `chatList`,
 * `previewOf`, `threadInfo`) — the chat list without a screen: the contract's shapes (S1-contract.md § 1), the Show tabs, the portal's
 * General first, a row's title / sub line / preview / time in words, and the top bar's count (null = no number, never a made-up 0).
 * Pure: no React, no call (types only from the zod shapes).
 */

export type ChatKey = z.infer<typeof chatKeySchema>
export type ChatRecordType = ChatKey['recordType']
export type Face = z.infer<typeof faceSchema>
export type ChatTitle = z.infer<typeof chatTitleSchema>
export type ChatPicture = z.infer<typeof chatPictureSchema>
export type LastLine = z.infer<typeof lastLineSchema>
export type ConversationRow = z.infer<typeof conversationRowSchema>
export type Conversations = z.infer<typeof conversationsSchema>
export type ChatCount = z.infer<typeof chatCountSchema>

/**
 * What the panel shows a chat of: a chat (its contract key) or a record page's own record (the office frame offers any record — a work
 * order, an invoice — whose thread it portals into the panel), with its words (the row's title, or the frame's thread label).
 */
export interface ChatTarget {
  readonly type: string
  readonly id: string
  readonly label: string
}

export const keyOf = (chat: { readonly recordType: string; readonly recordId: string } | { readonly type: string; readonly id: string }): string =>
  'recordType' in chat ? `${chat.recordType}:${chat.recordId}` : `${chat.type}:${chat.id}`

export const sameTarget = (a: Pick<ChatTarget, 'type' | 'id'> | null | undefined, b: Pick<ChatTarget, 'type' | 'id'> | null | undefined): boolean => !!a && !!b && a.type === b.type && a.id === b.id

/** The contract key of a target, or null when its record is no chat of the list (a work order's page thread). */
export function chatKeyOf(target: Pick<ChatTarget, 'type' | 'id'>): ChatKey | null {
  return target.type === 'SalesOrder' || target.type === 'PortalOrderRequest' || target.type === 'Party' || target.type === 'ChatGroup' ? { recordType: target.type, recordId: target.id } : null
}

// ── the one row of filters: All · Unread · Orders · Groups (a customer's general chat too) · Floor (the office: the floor's rooms and the chats with it) ──
export const CHAT_TABS = ['ALL', 'UNREAD', 'ORDERS', 'GROUPS', 'FLOOR'] as const
export type ChatTab = (typeof CHAT_TABS)[number]
export const TAB_WORDS: Readonly<Record<ChatTab, string>> = { ALL: 'list.tab.all', UNREAD: 'list.tab.unread', ORDERS: 'list.tab.orders', GROUPS: 'list.tab.groups', FLOOR: 'list.tab.floor' }
/** The filters a door offers; Floor only where the office reaches the floor's rooms. */
export const tabsFor = (withFloor: boolean): readonly ChatTab[] => (withFloor ? CHAT_TABS : CHAT_TABS.filter((tab) => tab !== 'FLOOR'))

/** The rows a tab shows (the server filters by `tab` too; this keeps a re-read honest while it runs). */
export function rowsForTab<T extends Pick<ConversationRow, 'kind' | 'unread'>>(rows: readonly T[], tab: ChatTab): T[] {
  return rows.filter((row) => (tab === 'UNREAD' ? row.unread > 0 : tab === 'ORDERS' ? row.kind === 'ORDER' : tab === 'GROUPS' ? row.kind !== 'ORDER' : tab === 'FLOOR' ? row.kind === 'GROUP' : true))
}

/** The portal's list: General first, always (prototype chatThreads' sort); the office keeps the server's order (newest first). */
export function generalFirst<T extends Pick<ConversationRow, 'kind'>>(rows: readonly T[], door: ChatDoor): T[] {
  if (door !== 'portal') return [...rows]
  return [...rows.filter((row) => row.kind === 'GENERAL'), ...rows.filter((row) => row.kind !== 'GENERAL')]
}

/** The rows of the next page after the ones read (a row is never listed twice: a live re-read may move it). */
export function mergeRows(read: readonly ConversationRow[], next: readonly ConversationRow[]): ConversationRow[] {
  const seen = new Set(read.map((row) => keyOf(row.key)))
  return [...read, ...next.filter((row) => !seen.has(keyOf(row.key)))]
}

/** The Unread tab's green number: the new messages (prototype: the sum of the rows'), from the count read when there is one. */
export function unreadMessagesOf(rows: readonly Pick<ConversationRow, 'unread'>[], count: ChatCount | null): number {
  return count ? count.unread : rows.reduce((sum, row) => sum + Math.max(0, row.unread), 0)
}

/**
 * The top bar's Chat count: null = not read (no number, never a made-up 0, as pc/model.ts chatCountOf did); `capped` (more chats than
 * the server scans) shows "99+" (the brief's rule).
 */
export function chatCountOf(count: ChatCount | null): number | null {
  if (!count) return null
  return count.capped ? Math.max(count.unread, 100) : Math.max(0, count.unread)
}

// ── a row in words ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface ChatWords {
  /** The panel's catalogue (`chat-panel`). */
  readonly t: Translate
  /** The order life words (`order-life`: `life.<LIFE>`). */
  readonly life: Translate
  readonly locale: Locale
  /** The company's day today (`dayOf(now)`): a row's time is a time today, "Yesterday", or a day. */
  readonly today: string
  /** owr-s1-c4b: the door's quiet line words (office `record-thread-card`, portal `record-thread-partner`); absent: the stored words. */
  readonly quiet?: Translate | undefined
}

/**
 * A chat's NAME: people look for the name and the picture, so an order is called what it is about ("Race suits 2027") and its number stands
 * beside it (`refOf`). An order with no name is called by its number (office "SO-2026-0142", portal "Your order 14"); a sent order of the
 * customer has no number yet ("Your order"). General and a group have their own names. The head, the list, the search and the info take it here.
 */
export function titleOf(row: Pick<ConversationRow, 'kind' | 'title' | 'party'>, door: ChatDoor, t: Translate): string {
  if (row.kind === 'GENERAL') return door === 'portal' ? t('general.portal', { company: row.title.companyName ?? '' }) : t('general.office', { customer: row.title.customerName ?? row.party?.name ?? '' })
  if (row.kind === 'GROUP') return row.title.groupName ?? ''
  return row.title.subject?.trim() || numberOf(row, door, t) || t('order.untitled')
}

/** An order's number as this door says it; null: it has none yet. */
function numberOf(row: Pick<ConversationRow, 'title'>, door: ChatDoor, t: Translate): string | null {
  if (door !== 'portal') return row.title.ref
  return row.title.customerSeq !== null ? t('order.portalTitle', { n: row.title.customerSeq }) : t('order.portalNew')
}

/** What stands beside the name: an order's number and, in the office, whose it is ("SO-2026-0142 · Seed Racing"); a group's customer. Never said twice. */
export function refOf(row: Pick<ConversationRow, 'kind' | 'title' | 'party'>, door: ChatDoor, t: Translate): string {
  if (row.kind === 'GENERAL') return ''
  const customer = door === 'portal' ? '' : (row.title.customerName ?? row.party?.name ?? '')
  const number = row.kind === 'ORDER' && row.title.subject?.trim() ? numberOf(row, door, t) : null
  return [number, customer].filter(Boolean).join(' · ')
}

/** The head's second line: an order "SO-2026-0142 · Seed Racing · In production" (portal "Your order 14 · In production"); General "Anything that is not one order"; a group "Group · 4 people (· Seed Racing)". */
export function subOf(row: Pick<ConversationRow, 'kind' | 'title' | 'party' | 'life' | 'memberCount'>, door: ChatDoor, words: Pick<ChatWords, 't' | 'life'>): string {
  const { t } = words
  if (row.kind === 'GENERAL') return t('general.sub')
  if (row.kind === 'GROUP') {
    const people = t('people', { count: row.memberCount ?? 0 })
    return door === 'portal' ? t('group.subPortal', { people }) : t('group.subOffice', { people, customer: row.title.customerName ?? row.party?.name ?? '' })
  }
  return [refOf(row, door, t), row.life ? words.life(`life.${row.life.life}`) : ''].filter(Boolean).join(' · ')
}

export type PreviewIcon = 'mic' | 'camera' | 'paperclip' | 'history' | 'users' // owr-s1-c4b: a person line's people icon (chat.js:50)

/** A row's last line (prototype previewOf): "Bianca: …" / "You: …", a voice / photo / file word with its icon, a quiet line with the history icon. */
export interface Preview {
  readonly who: string | null
  readonly icon: PreviewIcon | null
  readonly text: string
}

// Session 5 N23: a floor person's shown name ("Team leader · Sewing") is said whole: its first word is nobody's name.
const firstName = (name: string): string => (name.includes(' · ') ? name.trim() : (name.trim().split(/\s+/)[0] ?? name))

/** owr-s1-c4b: the words of a quiet line in this door (the office: the card's words; the portal: the portal's, THE face rule's who). */
export interface QuietWords {
  readonly door: ChatDoor
  readonly t: Translate
  /** owr-s1-c6: the reader's language, for a line's days ("12 Dec → 19 Dec"). */
  readonly locale?: Locale | undefined
}

export function previewOf(last: LastLine, t: Translate, quiet?: QuietWords, paperMayWait = false): Preview {
  // owr-s1-c4b (finish audit CHAT row 5; prototype chat.js:50 previewOf → sysLine): a quiet line reads as the chat's quiet line —
  // "Sam Sales added a line: Race suit, 1 piece" (history icon), "Bianca Brand added Sam Sales" (people icon) — never the stored English.
  if (last.event && quiet) {
    const event = last.event
    const said = quiet.door === 'office' ? officeQuietLineOf({ ...event, who: event.who?.name ?? null }, quiet.t, event.who?.you === true, quiet.locale) : quietLineOf(event, quiet.t, quiet.locale)
    if (said) return { who: null, icon: PERSON_LINES.has(event.key) ? 'users' : 'history', text: said }
  }
  if (last.kind === 'SYSTEM') return { who: null, icon: 'history', text: last.excerpt ?? '' }
  // C1: an author not given to the brand (or with no name) is "The factory" — the server says so; the panel never names one itself.
  const who = last.author.you ? t('row.you') : last.author.hidden || !last.author.name ? t('row.factory') : firstName(last.author.name)
  if (last.kind === 'DELETED') return { who, icon: null, text: t('row.deleted') }
  if (last.kind === 'VOICE') return { who, icon: 'mic', text: last.seconds ? lengthOf(last.seconds) : t('row.voice') }
  if (last.kind === 'PHOTO') return { who, icon: 'camera', text: (last.files ?? 1) > 1 ? t('row.photos', { count: last.files! }) : t('row.photo') }
  if (last.kind === 'FILE') return { who, icon: 'paperclip', text: last.fileName ?? last.excerpt ?? '' }
  // Session 5 N23 (B2 § 9): in a customer's group, a floor paper without words that waits for the office — said, never an empty line.
  if (paperMayWait && last.kind === 'TEXT' && !last.event && (last.excerpt ?? '').trim() === '') return { who, icon: 'paperclip', text: t('row.fileWaits') }
  return { who, icon: null, text: last.excerpt ?? '' }
}

/** A voice message's length ("0:21"). */
const lengthOf = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`

/** A row's time: "08:04" today, "Yesterday", else the day (prototype: hh:mm today, else dayWord). */
export function rowTimeOf(at: string | null | undefined, words: Pick<ChatWords, 't' | 'locale' | 'today'>): string | null {
  if (!at) return null
  const day = dayOf(at)
  if (day === words.today) return timeOf(at, words.locale)
  const said = dayWord(day, words.today, words.locale)
  return said.kind === 'yesterday' ? words.t('row.yesterday') : said.kind === 'date' ? said.text : timeOf(at, words.locale)
}

/** One row of the list, in words. */
export interface ListRow {
  readonly key: string
  readonly chat: ChatKey
  readonly target: ChatTarget
  readonly title: string
  /** Beside the name: its number and whose it is. */
  readonly ref: string
  readonly sub: string
  readonly time: string | null
  /** Unread: the time in the success colour, bold. */
  readonly timeOn: boolean
  /** null: "No message yet" (C5: drafts and empty chats are listed). */
  readonly preview: Preview | null
  readonly unread: number
  readonly mentioned: boolean
  readonly picture: ChatPicture
  /** The row's accessible name: "<title>, 2 new messages" while unread. */
  readonly label: string
  readonly row: ConversationRow
}

export function listRowOf(row: ConversationRow, door: ChatDoor, words: ChatWords): ListRow {
  const title = titleOf(row, door, words.t)
  const unread = Math.max(0, row.unread)
  return {
    key: keyOf(row.key),
    chat: row.key,
    target: { type: row.key.recordType, id: row.key.recordId, label: title },
    title,
    ref: refOf(row, door, words.t),
    sub: subOf(row, door, words),
    time: rowTimeOf(row.last?.at, words),
    timeOn: unread > 0,
    preview: row.last ? previewOf(row.last, words.t, words.quiet ? { door, t: words.quiet, locale: words.locale } : undefined, door === 'portal' && row.kind === 'GROUP') : null,
    unread,
    mentioned: row.mentioned === true,
    picture: row.picture,
    label: unread > 0 ? words.t('row.new', { name: title, count: unread }) : title,
    row,
  }
}

/** The floor's rooms among the chats, by their last message: the newest first, as everything else; one nobody wrote in yet after the talk. */
export function withRooms<Room extends { readonly at: string | null }>(rows: readonly ListRow[], rooms: readonly Room[]): (ListRow | Room)[] {
  const out: (ListRow | Room)[] = [...rows]
  for (const room of rooms) {
    const place = out.findIndex((one) => {
      const at = 'row' in one ? one.row.last?.at : one.at
      return room.at === null ? !at : !at || at < room.at
    })
    out.splice(place === -1 ? out.length : place, 0, room)
  }
  return out
}

/** The list's rows for a tab, in words (portal: General first). */
export function listRowsOf(rows: readonly ConversationRow[], tab: ChatTab, door: ChatDoor, words: ChatWords): ListRow[] {
  return rowsForTab(generalFirst(rows, door), tab).map((row) => listRowOf(row, door, words))
}

/** The list's state: read once (rows), being read, or failed (with the rows read before, kept). */
export type ListState = { readonly state: 'loading' } | { readonly state: 'error' } | { readonly state: 'ready'; readonly rows: readonly ConversationRow[]; readonly nextCursor: string | null }

/** owr-s1-c4b: the person lines (the people icon); every other quiet line is an order's change (the history icon). */
const PERSON_LINES: ReadonlySet<string> = new Set(['quiet.personAdded', 'quiet.personTakenOut'])
