import type { Translate } from '../../lib/i18n/messages'
import type { BarPin } from '../../lib/record-thread/head/pins-bar'
import type { FloorChatFile, FloorFace, FloorPinned, MessageKind, SearchResult } from './api'
import { floorRowTimeOf, whoOf, wordsOrKind, type ChatWords, type FindQuery, type FloorListRow } from './model'

/**
 * owr-s5-3 (the rest: prototype chat.js:198 `chatSearchBar('floor', keys)` + `chatResults(…, true)` over every floor chat, :204
 * `chatSearchBar('floor', [key], true)` in one chat, :87 `hitRow`, :204 `cd-pin`) — the floor chat's search and its pinned line, without a
 * screen. The server (owr-s5-7 contract, `GET /floor/chat/search?q=&kind=&key=`) finds the messages; the device keeps "From anybody" (who
 * wrote it, in the floor's words) and the chats whose name holds the words (prototype `chats`: `info.plain`, the title). The pinned line
 * is S1's ONE pinned bar (rt PinnedBar) with the floor's words. Pure.
 */

/** The list's search waits this long after the last key before it asks the server. */
export const SEARCH_PAUSE_MS = 300

/** The list asks the server while words are typed or a kind is picked (prototype chatSearching; "From anybody" alone filters nothing). */
export const asksServer = (query: FindQuery): boolean => query.q.trim() !== '' || query.kind !== 'ALL'

/** What one answer was asked for (the chat, the kind, the words): an answer for older words is dropped. */
export const searchKeyOf = (query: Pick<FindQuery, 'q' | 'kind'>, key: string | null): string => `${key ?? '*'}|${query.kind}|${query.q.trim().toLowerCase()}`

/** A search (the list's, or one chat's): asked, answered, failed, or no network (the found messages need the network; the chats found do not). */
export interface ListSearch {
  /** searchKeyOf the query it answers. */
  readonly for: string
  readonly state: 'reading' | 'ready' | 'failed' | 'offline'
  readonly results: readonly SearchResult[]
}

/** Chats whose name holds the words (prototype chatResults: `info.plain` — "Floor · everybody", the basket's NAME "B-0405": owr-s5-20). */
export function chatsNamed(rows: readonly FloorListRow[], q: string): FloorListRow[] {
  const words = q.trim().toLowerCase()
  if (!words) return []
  return rows.filter((row) => row.title.toLowerCase().includes(words))
}

/** One message found, as the list draws it (prototype hitRow with the chat: its picture, its name, "Who: words"). */
export interface ListHit {
  readonly key: string
  readonly messageId: string
  readonly kind: MessageKind
  readonly text: string
  readonly at: string
  readonly face: FloorFace
  readonly name: string | null
  /** The reader's own (sent from this phone, or the server's "YOU"). */
  readonly own: boolean
  /** Who wrote it, in the floor's words (ONE allow-list: You · Office · a worker's name · The floor). */
  readonly who: string
  /** The line's start: a worker's first name, else the same words. */
  readonly first: string
  readonly time: string | null
  /** The chat's row of the list (its picture and name); null: not in the list now (the hit still opens its chat). */
  readonly row: FloorListRow | null
  /** owr-s5-8: a photo hit's photo (prototype hitRow draws it); null: words, voice, or no photo from the server. */
  readonly file: FloorChatFile | null
  /** owr-s5-9: a voice hit's length in seconds (prototype hitRow "Voice · 0:06"); null: words, a photo, or no length kept. */
  readonly seconds: number | null
}

/** Session 5: the writers a filter names — as whoOf says them ("Office · Sam", "Bianca · Customer"). */
const firstOf = (who: string, worker: boolean): string => (worker ? (who.trim().split(/\s+/)[0] ?? who) : who)

/** The found messages: the kind (the server filters it too) and the person ("From anybody", the device's) filtered here, newest first. */
export function listHitsOf(results: readonly SearchResult[], query: FindQuery, rows: readonly FloorListRow[], mine: ReadonlySet<string>, words: ChatWords): ListHit[] {
  const byKey = new Map(rows.map((row) => [row.key, row]))
  return results
    .map((result): ListHit => {
      const own = mine.has(result.messageId) || result.face === 'YOU'
      const who = whoOf(result.face, result.name, own, words.t)
      return {
        key: result.key,
        messageId: result.messageId,
        kind: result.kind,
        text: result.text,
        at: result.at,
        face: result.face,
        name: result.name,
        own,
        who,
        first: firstOf(who, !own && result.face === 'WORKER' && result.name !== null),
        time: floorRowTimeOf(result.at, words), // owr-s5-39 step 2: the day in the floor's language
        row: byKey.get(result.key) ?? null,
        file: result.kind === 'PHOTO' ? result.file : null,
        seconds: result.kind === 'VOICE' ? result.seconds : null,
      }
    })
    .filter((hit) => (query.kind === 'ALL' || hit.kind === query.kind) && (query.from === null || hit.who === query.from))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

/** "From anybody" and who wrote what was found, each once, in their order. */
export function searchWritersOf(results: readonly SearchResult[], mine: ReadonlySet<string>, t: Translate): string[] {
  return [...new Set(results.map((result) => whoOf(result.face, result.name, mine.has(result.messageId), t)))]
}

/** The pinned message as S1's pinned bar takes it: who in the floor's words, its words (a voice message or a photo by its kind). */
export function pinOf(pinned: FloorPinned, mine: ReadonlySet<string>, t: Translate): BarPin {
  const words = wordsOrKind(pinned, t)
  return { messageId: pinned.messageId, pinnedAt: '', author: whoOf(pinned.face, pinned.name, mine.has(pinned.messageId), t), hidden: false, excerpt: words, office: false, files: 0, removed: false }
}
