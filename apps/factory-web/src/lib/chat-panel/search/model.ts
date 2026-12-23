import { formOf, type ChatDoor } from '../door'
import { mss } from '../../record-thread/voice/model' // owr-s1-c4: the voice bubble's own length words
import type { SearchAnswer, SearchQuery } from '../index'
import type { ChatKey, Face } from '../model'

/**
 * owr-s1-7 step 7.1 — SEARCH, the pure part (prototype chat.js:77-103 `chatSearchBar`, `chatHits`, `markQ`, `hitRow`, `chatResults`; the
 * S1 contract § 4 `GET /chat/search` · `GET /portal/chat/search`): when a search may run (never an empty one: the server answers
 * `refusal/SEARCH_EMPTY`), the query it sends, the mark of the words in an excerpt (22 characters before them, "…" when cut), each hit's
 * kind of row, the section words. No React, no call.
 */

export const SEARCH_KINDS = ['ALL', 'PHOTO', 'FILE', 'VOICE', 'MENTIONS'] as const
export type SearchKind = (typeof SEARCH_KINDS)[number]
export type SearchHit = SearchAnswer['hits'][number]

/** This part's own words (`messages/<locale>/chat-search.json`). */
export const CHAT_SEARCH_NS = 'chat-search'
/** The words it reads: its own, the panel's (a chat's title) and the order life words. */
export const SEARCH_NAMESPACES: readonly string[] = [CHAT_SEARCH_NS, 'chat-panel', 'order-life']

/** The "From" pick: a face's key (`u:<id>`, `factory:<n>`, `c:<hash>`) and the name it shows. */
export interface FromPick {
  readonly key: string
  readonly name: string
}

/** What the reader asked: the words, the kind ("Find in"), the person ("From"). */
export interface SearchCriteria {
  readonly q: string
  readonly kind: SearchKind
  readonly from: FromPick | null
}
export const NO_SEARCH: SearchCriteria = Object.freeze({ q: '', kind: 'ALL', from: null })

/** The least words the server takes (1 letter is no word). */
export const MIN_WORDS = 2
/** The pause after typing before a search runs. */
export const TYPE_PAUSE_MS = 250
/** One page of hits. */
export const SEARCH_PAGE = 30

/** A search runs only with words (2 letters or more), a kind other than All, or a person — never an empty one (SEARCH_EMPTY). */
export function searchable(criteria: SearchCriteria): boolean {
  return criteria.q.trim().length >= MIN_WORDS || criteria.kind !== 'ALL' || criteria.from !== null
}

/** The list search holds something (its results replace the Show tabs and the rows): words typed, a kind or a person picked. */
export function searchOpen(criteria: SearchCriteria): boolean {
  return criteria.q.trim() !== '' || criteria.kind !== 'ALL' || criteria.from !== null
}

/** `<recordType>:<recordId>` — the contract's `chat` term (search in one chat). */
export const chatTerm = (chat: ChatKey): string => `${chat.recordType}:${chat.recordId}`

/** The query sent (contract § 4): the words only from 2 letters, the kind, the person, one chat or the whole list, the page. */
export function queryOf(criteria: SearchCriteria, chat: ChatKey | null, cursor: string | null): SearchQuery {
  const words = criteria.q.trim()
  return {
    ...(words.length >= MIN_WORDS ? { q: words.slice(0, 100) } : {}),
    kind: criteria.kind,
    ...(criteria.from ? { from: criteria.from.key } : {}),
    ...(chat ? { chat: chatTerm(chat) } : {}),
    ...(cursor ? { cursor } : {}),
    limit: SEARCH_PAGE,
  }
}

/** The "Find in" chips (chat.js:12 KIND_F): All · Photos · Files · Voice · "@ You" — never "@ You" on the floor door. */
export function kindsFor(door: ChatDoor): readonly SearchKind[] {
  return door === 'floor' ? SEARCH_KINDS.filter((kind) => kind !== 'MENTIONS') : SEARCH_KINDS
}
export const kindKey = (kind: SearchKind): string => (kind === 'ALL' ? 'search.all' : kind === 'PHOTO' ? 'search.photos' : kind === 'FILE' ? 'search.files' : kind === 'VOICE' ? 'search.voice' : 'search.me')

/** A verb sentence's key for the reader's door (office IT "tu", portal IT "voi"; the floor reads the office's). */
export const doorKey = (door: ChatDoor, key: string): string => `search.${formOf(door)}.${key}`

/** The mark of the words in a text (chat.js:85 `markQ`): 22 characters before them ("…" when cut), the words, the rest. */
export interface Marked {
  readonly cut: boolean
  readonly before: string
  readonly match: string
  readonly after: string
}
export const MARK_LEAD = 22
export function markOf(text: string, q: string): Marked {
  const words = q.trim().toLocaleLowerCase()
  const at = words.length >= MIN_WORDS ? text.toLocaleLowerCase().indexOf(words) : -1
  if (at < 0) return { cut: false, before: text, match: '', after: '' }
  const from = Math.max(0, at - MARK_LEAD)
  return { cut: from > 0, before: text.slice(from, at), match: text.slice(at, at + words.length), after: text.slice(at + words.length) }
}

/** How a hit draws (chat.js:88): a photo's preview · a file's tag · the voice mark · the chat's picture (list) or the author (chat). */
export type HitThumb = 'photo' | 'file' | 'voice' | 'chat' | 'author'
export function thumbOf(hit: Pick<SearchHit, 'message'>, inChat: boolean): HitThumb {
  if (hit.message.kind === 'PHOTO') return 'photo'
  if (hit.message.kind === 'FILE') return 'file'
  if (hit.message.kind === 'VOICE') return 'voice'
  return inChat ? 'author' : 'chat'
}

/** A hit's file as far as it may be named: a locked one (priced, a measurement sheet) has no name (contract § 4) — "A locked file". */
export interface HitFile {
  readonly id: string
  readonly name: string | null
  readonly locked: boolean
}
export function hitFileOf(hit: Pick<SearchHit, 'message'>): HitFile | null {
  const file = hit.message.file
  if (!file) return null
  const locked = file.locked === 'PRICED' || file.locked === 'MEASUREMENTS'
  const name = typeof file.originalName === 'string' && file.originalName !== '' && !locked ? file.originalName : null
  return { id: file.id, name, locked }
}

/** A file's tag (chat.js:47 `fileTag`): its extension, upper case, at most 4 letters; none for a locked file. */
export function tagOf(name: string | null): string {
  if (!name) return ''
  const dot = name.lastIndexOf('.')
  return (dot > 0 ? name.slice(dot + 1) : 'file').toUpperCase().slice(0, 4)
}

/** The words of a hit's second line, before the mark: list scope "<First>: " (or "You: "); chat scope nothing (the author is the title). */
export const firstOf = (name: string): string => name.trim().split(/\s+/)[0] ?? name
export function whoOf(author: Pick<Face, 'name' | 'hidden' | 'you'>, words: { readonly you: string; readonly factory: string }): string {
  if (author.you) return words.you
  if (author.hidden || !author.name) return words.factory
  return author.name
}

/** The section heads (chat.js:101): list scope "Chats · n" then "Messages · n"; chat scope "Found · n". */
export const hitsHeadKey = (inChat: boolean): 'search.found' | 'search.messages' => (inChat ? 'search.found' : 'search.messages')

/** The people whose name holds the words typed (two letters or more), at most three. */
export function peopleNamed(people: readonly FromPick[], q: string): FromPick[] {
  const words = q.trim().toLowerCase()
  return words.length < MIN_WORDS ? [] : people.filter((person) => person.name.toLowerCase().includes(words)).slice(0, 3)
}

/** The "From" options: the people who wrote in scope (the answer's), and the person picked even when this answer did not name them. */
export function fromOptions(answerFrom: readonly Face[], picked: FromPick | null, factoryWord: string): FromPick[] {
  const options = answerFrom.map((face) => ({ key: face.key, name: face.hidden || !face.name ? factoryWord : face.name }))
  if (picked && !options.some((option) => option.key === picked.key)) options.unshift(picked)
  return options
}

/** The rows a search shows, merged when the next page comes (a hit never twice). */
export function mergeHits(read: readonly SearchHit[], next: readonly SearchHit[]): SearchHit[] {
  const seen = new Set(read.map((hit) => `${hit.message.id}:${hit.message.file?.id ?? ''}`))
  return [...read, ...next.filter((hit) => !seen.has(`${hit.message.id}:${hit.message.file?.id ?? ''}`))]
}

/** The refusal of a search, as a words key: the empty search never leaves this part; anything else "could not be read". */
export const searchFailKey = 'search.failed'

// ---- owr-s1-c4 (finish audit CHAT row 8; prototype chat.js:90 hitRow, :165 the Voice tab: "Voice message · 0:11") ---------------------
/** A voice note's length as the bubble writes it ("0:11"), from the answer's file (`seconds`, kept since owr-s1-23); null: none kept. */
export function voiceLengthOf(file: { readonly [key: string]: unknown } | null | undefined): string | null {
  const seconds = file?.seconds
  return typeof seconds === 'number' ? mss(seconds) : null
}
