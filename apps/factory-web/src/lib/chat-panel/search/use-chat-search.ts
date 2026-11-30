'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ChatPanelApi, SearchAnswer } from '../index'
import type { ChatKey, ConversationRow } from '../model'
import { mergeHits, NO_SEARCH, queryOf, searchable, searchOpen, TYPE_PAUSE_MS, type FromPick, type SearchCriteria, type SearchHit } from './model'

/**
 * owr-s1-7 step 7.1 — the search's state:
 * - the LIST search lives in one small store of the tab (the panel is one per page): the list's `ChatSearch` writes it, web A's
 *   `ChatList` asks `useChatSearchOpen()` whether its results replace the Show tabs and rows, and a person's profile starts it with
 *   "All messages of <name>" (`searchFrom`). It stays while the panel closes and opens again (as the prototype's `UI.chat.q`); × clears it.
 * - the CHAT search is the `find` view's own state (it starts empty each time).
 * - `useSearchRun` runs the reads: 250 ms after typing, at once for a chip or a person, the call before aborted, never an empty search.
 */

type Listener = () => void
let listCriteria: SearchCriteria = NO_SEARCH
const listeners = new Set<Listener>()
const subscribe = (listener: Listener) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const read = (): SearchCriteria => listCriteria

/** The list search now (tests, and a part outside React). */
export const listSearchNow = (): SearchCriteria => listCriteria

/** Sets the list search (and tells every part that reads it). */
export function setListSearch(next: SearchCriteria): void {
  if (next === listCriteria) return
  listCriteria = next
  for (const listener of [...listeners]) listener()
}
/** The person profile's "All messages of <name>": the list search with that person, no words, all kinds. */
export function searchFrom(from: FromPick): void {
  setListSearch({ q: '', kind: 'ALL', from })
}
export function clearListSearch(): void {
  setListSearch(NO_SEARCH)
}

/** The list search, and its setter. */
export function useListSearch(): readonly [SearchCriteria, (next: SearchCriteria) => void] {
  const criteria = useSyncExternalStore(subscribe, read, () => NO_SEARCH)
  return [criteria, setListSearch] as const
}

/** web A's slot: the list search holds something — its results replace the Show tabs and the rows. */
export function useChatSearchOpen(): boolean {
  return searchOpen(useSyncExternalStore(subscribe, read, () => NO_SEARCH))
}

/** A search's answer as the view draws it. */
export interface SearchRun {
  readonly state: 'idle' | 'loading' | 'error' | 'ready'
  readonly chats: readonly ConversationRow[]
  readonly hits: readonly SearchHit[]
  readonly from: SearchAnswer['from']
  readonly capped: boolean
  readonly cursor: string | null
  readonly loadingMore: boolean
}
const IDLE: SearchRun = { state: 'idle', chats: [], hits: [], from: [], capped: false, cursor: null, loadingMore: false }

const isAbort = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError'

/**
 * Runs the search of these criteria (the whole list, or one chat): nothing while it is not searchable; the words wait 250 ms after the
 * last key (a chip or a person runs at once); a newer search aborts the older; `more()` reads the next page.
 */
export function useSearchRun(api: ChatPanelApi, criteria: SearchCriteria, chat: ChatKey | null): { readonly run: SearchRun; readonly more: () => void; readonly retry: () => void } {
  const [run, setRun] = useState<SearchRun>(IDLE)
  const runRef = useRef(run)
  runRef.current = run
  const criteriaRef = useRef(criteria)
  criteriaRef.current = criteria
  const [tick, setTick] = useState(0)
  const apiRef = useRef(api)
  apiRef.current = api
  const chatKey = chat ? `${chat.recordType}:${chat.recordId}` : null
  const chatRef = useRef(chat)
  chatRef.current = chat
  const lastWords = useRef(criteria.q)
  const can = searchable(criteria)
  const fromKey = criteria.from?.key ?? null

  useEffect(() => {
    if (!can) {
      setRun(IDLE)
      lastWords.current = criteria.q
      return
    }
    const control = new AbortController()
    // Typing waits; a chip, a person, a retry runs at once.
    const typed = criteria.q !== lastWords.current
    lastWords.current = criteria.q
    const go = () => {
      setRun((was) => ({ ...was, state: 'loading', loadingMore: false }))
      apiRef.current
        .search(queryOf(criteria, chatRef.current, null), control.signal)
        .then((answer) => setRun({ state: 'ready', chats: answer.chats, hits: answer.hits, from: answer.from, capped: answer.capped, cursor: answer.nextCursor, loadingMore: false }))
        .catch((error: unknown) => {
          if (!isAbort(error)) setRun((was) => ({ ...was, state: 'error', loadingMore: false }))
        })
    }
    const timer = typed ? setTimeout(go, TYPE_PAUSE_MS) : null
    if (!typed) go()
    return () => {
      if (timer) clearTimeout(timer)
      control.abort()
    }
    // The criteria are compared by their parts: a new object with the same words runs nothing again.
  }, [can, criteria.q, criteria.kind, fromKey, chatKey, tick])

  const more = useCallback(() => {
    const was = runRef.current
    if (was.state !== 'ready' || !was.cursor || was.loadingMore) return
    const cursor = was.cursor
    setRun({ ...was, loadingMore: true })
    apiRef.current
      .search(queryOf(criteriaRef.current, chatRef.current, cursor))
      .then((answer) => setRun((now) => ({ ...now, hits: mergeHits(now.hits, answer.hits), capped: now.capped || answer.capped, cursor: answer.nextCursor, loadingMore: false })))
      .catch(() => setRun((now) => ({ ...now, loadingMore: false })))
  }, [])
  const retry = useCallback(() => setTick((n) => n + 1), [])
  return { run, more, retry }
}
