import { isFloorKind } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { FLOOR_FACES, type FloorFace } from './api'
import type { SeenMark, SeenMarks, WaitingText } from './model'

/**
 * owr-s5-3 step 1 — what ONE person's floor chat keeps on THIS device, and nowhere else (lane walls: "no read record of a worker";
 * owr-s5-1 "No unread count: what was read lives on the device"):
 *
 *   seen      per chat, the newest message this phone showed (the unread numbers come from it); never sent to the server
 *   started   the first list was read (its talk counts as seen: a new phone shows no old talk as new)
 *   mine      the ids of the messages this phone sent (a station site answers its own messages nameless: the phone still says "You")
 *   waiting   texts written with no network: sent again with the SAME clientEventId when the network is back (the server makes the
 *             message once); a photo or a voice message waits too, its bytes beside the book (media-kept.ts)
 * One book per person (`nexus-floor-chat:<worker id>`): another person on the device reads nothing of it. Storage that throws (a
 * private window, blocked site data) gives an empty book and keeps nothing: the page still works, unread starts again.
 */

export interface ChatBook {
  readonly seen: SeenMarks
  readonly started: boolean
  readonly mine: readonly string[]
  readonly waiting: readonly WaitingText[]
}

export const EMPTY_BOOK: ChatBook = Object.freeze({ seen: {}, started: false, mine: [], waiting: [] })

/** The ids of the newest messages sent from here that the book keeps (older ones are long seen). */
export const MINE_KEPT = 200
/** Texts that may wait on the phone at once (a full queue keeps the newest; the screen says it waits). */
export const WAITING_KEPT = 50

export interface BookStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const bookKey = (person: string): string => `nexus-floor-chat:${person}`

/** The browser's storage, or none (a private window, a test, the server). */
export function deviceStorage(): BookStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

const isMark = (value: unknown): value is SeenMark => typeof value === 'object' && value !== null && typeof (value as SeenMark).at === 'string' && Number.isFinite(Date.parse((value as SeenMark).at))
const isWaiting = (value: unknown): value is WaitingText =>
  typeof value === 'object' && value !== null && ['clientEventId', 'key', 'text', 'at'].every((field) => typeof (value as Record<string, unknown>)[field] === 'string')

/** Session 5 N24: the message a waiting text answers, as it was kept (a broken one: none — the text still goes). */
function keptReplyOf(value: unknown): WaitingText['replyTo'] {
  if (typeof value !== 'object' || value === null) return null
  const { id, face, name, text } = value as Record<string, unknown>
  if (typeof id !== 'string' || typeof text !== 'string' || !(FLOOR_FACES as readonly unknown[]).includes(face)) return null
  return { id, face: face as FloorFace, name: typeof name === 'string' ? name : null, text }
}

/** What a waiting photo or voice message was kept with (a broken one: none, and its message goes with it). */
function keptMediaOf(value: unknown): WaitingText['media'] {
  if (typeof value !== 'object' || value === null) return null
  const { kind, name, seconds, fileId } = value as Record<string, unknown>
  if ((kind !== 'PHOTO' && kind !== 'AUDIO') || typeof name !== 'string') return null
  return { kind, name, seconds: typeof seconds === 'number' ? seconds : null, ...(typeof fileId === 'string' ? { fileId } : {}) }
}

/** The person's book (an empty one when nothing is kept, the storage throws, or what is kept is not a book). */
export function readBook(person: string, storage: BookStorage | null = deviceStorage()): ChatBook {
  if (!storage) return EMPTY_BOOK
  try {
    const raw = storage.getItem(bookKey(person))
    if (!raw) return EMPTY_BOOK
    const kept = JSON.parse(raw) as Partial<Record<keyof ChatBook, unknown>>
    const seen = typeof kept.seen === 'object' && kept.seen !== null ? Object.fromEntries(Object.entries(kept.seen).filter(([, mark]) => isMark(mark))) : {}
    return {
      seen: seen as SeenMarks,
      started: kept.started === true,
      mine: Array.isArray(kept.mine) ? kept.mine.filter((id): id is string => typeof id === 'string').slice(-MINE_KEPT) : [],
      waiting: Array.isArray(kept.waiting) ? kept.waiting.filter(isWaiting).map((one) => ({ ...one, mention: one.mention === 'DESIGNER' || one.mention === 'TEAM_LEADER' ? one.mention : null, floorKind: isFloorKind(one.floorKind) ? one.floorKind : null, replyTo: keptReplyOf(one.replyTo), ...(one.media ? { media: keptMediaOf(one.media) } : {}) })).slice(-WAITING_KEPT) : [],
    }
  } catch {
    return EMPTY_BOOK
  }
}

/** Keeps the book (false: the device would not keep it). */
export function writeBook(person: string, book: ChatBook, storage: BookStorage | null = deviceStorage()): boolean {
  if (!storage) return false
  try {
    storage.setItem(bookKey(person), JSON.stringify(book))
    return true
  } catch {
    return false
  }
}

/** A chat's seen mark moved forward (never back). */
export function withSeen(book: ChatBook, key: string, mark: SeenMark | undefined): ChatBook {
  if (!mark) return book
  const now = book.seen[key]
  if (now && Date.parse(now.at) >= Date.parse(mark.at) && (now.id !== null || mark.id === null)) return book
  return { ...book, seen: { ...book.seen, [key]: mark } }
}

/** The first list: every chat's talk until now counts as seen (the marks a chat has already stay). */
export function withStart(book: ChatBook, baseline: SeenMarks): ChatBook {
  if (book.started) return book
  return { ...book, started: true, seen: { ...baseline, ...book.seen } }
}

/** A message sent from here (the newest MINE_KEPT ids kept). */
export function withMine(book: ChatBook, messageId: string): ChatBook {
  if (book.mine.includes(messageId)) return book
  return { ...book, mine: [...book.mine, messageId].slice(-MINE_KEPT) }
}

export function withWaiting(book: ChatBook, waiting: WaitingText): ChatBook {
  if (book.waiting.some((one) => one.clientEventId === waiting.clientEventId)) return book
  return { ...book, waiting: [...book.waiting, waiting].slice(-WAITING_KEPT) }
}

export function withoutWaiting(book: ChatBook, clientEventId: string): ChatBook {
  return book.waiting.some((one) => one.clientEventId === clientEventId) ? { ...book, waiting: book.waiting.filter((one) => one.clientEventId !== clientEventId) } : book
}

/** Its bytes are up: a send that is broken off now does not send them again. */
export const withFileUp = (book: ChatBook, clientEventId: string, fileId: string): ChatBook => ({ ...book, waiting: book.waiting.map((one) => (one.clientEventId === clientEventId && one.media ? { ...one, media: { ...one.media, fileId } } : one)) })
