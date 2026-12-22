/**
 * The chat list's own words and rules (owr- S1 THE CHAT, owr-s1-1 steps 2–3; LF2 plan/S1-contract.md § 1, § 2; design prototype
 * chat.js:27-34). Pure: the API (platform/threads/chat/conversations.ts) reads the rows; this file names what a chat is, which tab
 * shows it and what its last line is.
 *
 *   a chat      ChatKey = { recordType, recordId }: an ORDER (a SalesOrder, or a PortalOrderRequest that has no order yet), the
 *               customer's GENERAL (its own Party thread) or a GROUP (a ChatGroup). Any other record type is no chat (404).
 *   the tabs    ALL · UNREAD (unread > 0) · ORDERS (orders only) · GROUPS (General + groups: the prototype's "not an order")
 *   last line   TEXT · PHOTO · FILE · VOICE (its first file the reader may open) · SYSTEM (the factory's own message) · DELETED
 */

export const CHAT_RECORD_TYPES = ['SalesOrder', 'PortalOrderRequest', 'Party', 'ChatGroup'] as const
export type ChatRecordType = (typeof CHAT_RECORD_TYPES)[number]
export const isChatRecordType = (value: unknown): value is ChatRecordType => typeof value === 'string' && (CHAT_RECORD_TYPES as readonly string[]).includes(value)

export const CHAT_KINDS = ['ORDER', 'GENERAL', 'GROUP'] as const
export type ChatKind = (typeof CHAT_KINDS)[number]

export const CHAT_TABS = ['ALL', 'UNREAD', 'ORDERS', 'GROUPS', 'FLOOR'] as const
export type ChatTab = (typeof CHAT_TABS)[number]

/** The design's group tones and icons (BASE's ChatGroup_guard lists, lowercase). */
export const GROUP_TONES = ['blue', 'emerald', 'orange', 'pink', 'violet', 'cyan', 'yellow', 'red'] as const
export type GroupTone = (typeof GROUP_TONES)[number]
export const GROUP_ICONS = ['users', 'msg', 'layers', 'image', 'package', 'flag', 'tag', 'factory'] as const
export type GroupIcon = (typeof GROUP_ICONS)[number]

export const LAST_LINE_KINDS = ['TEXT', 'PHOTO', 'FILE', 'VOICE', 'SYSTEM', 'DELETED'] as const
export type LastLineKind = (typeof LAST_LINE_KINDS)[number]

/** The words a file kind is said in (PHOTO = a StoredFile PHOTO · VOICE = AUDIO · FILE = every other kind). */
export const FILE_KIND_WORDS = ['PHOTO', 'FILE', 'VOICE'] as const
export type FileKindWord = (typeof FILE_KIND_WORDS)[number]

/** The most rows one page of the chat list brings (the contract's limit 1–50). */
export const CHAT_PAGE_MAX = 50
/** The most threads with a message one chat-list read scans (the newest first); beyond, older chats fall out of part one. */
export const CHAT_SCAN_MAX = 2000
/** The top-bar count: the reader's chats with a message in the last COUNT_DAYS days, at most COUNT_THREAD_MAX threads (a lead pick). */
export const COUNT_DAYS = 60
export const COUNT_THREAD_MAX = 500

/** A chat's kind from its record type. */
export function kindOfChat(recordType: ChatRecordType): ChatKind {
  if (recordType === 'Party') return 'GENERAL'
  if (recordType === 'ChatGroup') return 'GROUP'
  return 'ORDER'
}

/** Whether a tab shows a chat of this record type (UNREAD's own test — unread > 0 — is the caller's). */
export function tabShows(tab: ChatTab, recordType: ChatRecordType): boolean {
  const kind = kindOfChat(recordType)
  if (tab === 'ORDERS') return kind === 'ORDER'
  if (tab === 'GROUPS') return kind !== 'ORDER'
  if (tab === 'FLOOR') return kind === 'GROUP' // the ones the office opened with the floor: the reader of the list picks them out
  return true
}

/** A file's kind as the chat says it. */
export const fileKindWordOf = (kind: string): FileKindWord => (kind === 'PHOTO' ? 'PHOTO' : kind === 'AUDIO' ? 'VOICE' : 'FILE')

/** The kind of a chat's last line: deleted first, then its first file the reader may open, then the factory's own, else words. */
export function lastLineKindOf(facts: { readonly deleted: boolean; readonly fileKind: string | null; readonly authorKind: string }): LastLineKind {
  if (facts.deleted) return 'DELETED'
  if (facts.fileKind !== null) return fileKindWordOf(facts.fileKind)
  if (facts.authorKind === 'SYSTEM') return 'SYSTEM'
  return 'TEXT'
}

/** A party's name as the chat says it (its trade name, else its legal name). */
export const partyNameOf = (party: { readonly legalName: string; readonly tradeName: string | null }): string => party.tradeName?.trim() || party.legalName
