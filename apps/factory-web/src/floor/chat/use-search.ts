'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ApiClient } from '../../lib/api/client'
import { searchChats } from './api'
import type { FindQuery } from './model'
import { asksServer, SEARCH_PAUSE_MS, searchKeyOf, type ListSearch } from './search'

/**
 * owr-s5-3 — ONE search for the floor chat's two search bars (prototype chat.js:198 the list over every chat, :204 one chat): the server
 * (owr-s5-7 `GET /floor/chat/search`) is asked a moment after the last key while words are typed or a kind is picked; an answer for
 * older words is dropped; no network = "offline" (asked again when it is back); the gate closed (409) = the chat is off; signed out =
 * the floor's sign-in. `chatKey` null: every chat of the list.
 */
export function useFloorSearch(options: {
  readonly api: ApiClient
  readonly query: FindQuery
  readonly chatKey: string | null
  /** The site's gate is ON and the search bar is open. */
  readonly live: boolean
  readonly online: boolean
  readonly onSignedOut: () => void
  readonly onGateClosed: () => void
}): { readonly search: ListSearch | null; readonly retry: () => void } {
  const { api, chatKey, live, online, onSignedOut, onGateClosed } = options
  const q = options.query.q.trim()
  const kind = options.query.kind
  const [search, setSearch] = useState<ListSearch | null>(null)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    if (!live || !asksServer({ q, kind, from: null })) return setSearch(null)
    const asked = searchKeyOf({ q, kind }, chatKey)
    if (!online) return setSearch({ for: asked, state: 'offline', results: [] })
    let current = true
    setSearch((now) => (now && now.for === asked && now.state === 'ready' ? now : { for: asked, state: 'reading', results: [] }))
    const timer = window.setTimeout(() => {
      void searchChats(api, { q, kind, key: chatKey }).then((answer) => {
        if (!current) return
        if (answer.ok) return setSearch({ for: asked, state: 'ready', results: answer.value.results })
        if (answer.problem.kind === 'signedOut') return onSignedOut()
        if (answer.problem.kind === 'conflict') onGateClosed()
        setSearch({ for: asked, state: answer.problem.kind === 'offline' || answer.problem.kind === 'unavailable' ? 'offline' : 'failed', results: [] })
      })
    }, SEARCH_PAUSE_MS)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [api, q, kind, chatKey, live, online, tries, onSignedOut, onGateClosed])

  const retry = useCallback(() => setTries((n) => n + 1), [])
  return { search, retry }
}
