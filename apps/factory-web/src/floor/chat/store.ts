'use client'

import { useSyncExternalStore } from 'react'
import type { FloorChatRow } from './api'
import { chatPath, totalUnread, type CountedMarks } from './model'
import { EMPTY_BOOK, readBook, writeBook, type ChatBook } from './seen'

/**
 * owr-s5-3 step 2 — the floor chat's ONE state for the whole floor app (no React context: the frame's tab, the basket's tile and the
 * Chat page read the same): the site's gate (owr-s5-1 `GET /floor/chat/state`), the list, the unread counted per chat, and the
 * person's device book (seen.ts). FloorChatHost fills it; nothing on the server is written by reading it.
 *
 *   on        null: not read yet (no tab, no tile — today's look until the gate says ON) · false: OFF · true: ON
 *   open      the page of a chat, through the floor's moves (FloorMoves: never the browser's error page offline)
 */

export interface FloorChatState {
  readonly person: string | null
  readonly on: boolean | null
  readonly rows: readonly FloorChatRow[] | null
  readonly counted: CountedMarks
  readonly book: ChatBook
  /** Waiting texts the server refused when they were sent again (shown once in their chat, then dropped). */
  readonly refused: readonly { readonly key: string; readonly text: string; readonly code: string | null }[]
}

const INITIAL: FloorChatState = Object.freeze({ person: null, on: null, rows: null, counted: {}, book: EMPTY_BOOK, refused: [] })

let state: FloorChatState = INITIAL
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

export const floorChat = {
  getSnapshot: (): FloorChatState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  /** Another person (or nobody) on the device: nothing of the one before stays on screen; the new person's own book is read. */
  forPerson(person: string | null): void {
    if (state.person === person) return
    state = { ...INITIAL, person, book: person ? readBook(person) : EMPTY_BOOK }
    emit()
  },
  set(patch: Partial<Omit<FloorChatState, 'person' | 'book'>>): void {
    state = { ...state, ...patch }
    emit()
  },
  /** The book changed: kept on the device for this person, then on screen. */
  keepBook(book: ChatBook): void {
    if (book === state.book) return
    if (state.person) writeBook(state.person, book)
    state = { ...state, book }
    emit()
  },
  /** The floor's move to a page (FloorApp's router.push); null outside the floor app. */
  navigate: null as ((path: string) => void) | null,
  /** Read the gate, send what waits, read the list (FloorChatHost's); null while the host does not run. */
  refresh: null as (() => Promise<void>) | null,
  /** Open a chat's page (the basket's Chat tile): through the floor's moves. */
  open(key: string | null): void {
    floorChat.navigate?.(chatPath(key))
  },
  /** Tests and the design cases: the state as given. */
  reset(next: Partial<FloorChatState> = {}): void {
    state = { ...INITIAL, ...next }
    emit()
  },
}

export function useFloorChat(): FloorChatState {
  return useSyncExternalStore(floorChat.subscribe, floorChat.getSnapshot, floorChat.getSnapshot)
}

/** The site's floor chat is ON (the basket's 4th tile is Chat; OFF or not read yet: today's tiles). */
export function useFloorChatOn(): boolean {
  return useFloorChat().on === true
}

/** The Chat tab: null while the gate is not ON (no tab); else the device's unread (0: no number). */
export function chatTabOf(chat: Pick<FloorChatState, 'on' | 'rows' | 'counted' | 'book'>): number | null {
  if (chat.on !== true) return null
  return chat.rows ? totalUnread(chat.rows, chat.book.seen, chat.counted) : 0
}

export function useFloorChatTab(): number | null {
  return chatTabOf(useFloorChat())
}
