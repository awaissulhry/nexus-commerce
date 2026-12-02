'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { askChange, fetchChangeAsks, type PortalChangeAsks } from './api'

export type ChangeAsksRead = { status: 'loading' } | { status: 'ready'; value: PortalChangeAsks } | { status: 'error' } | { status: 'none' }

/**
 * owr-s4-34 (full list row 12; prototype prod.js:133-138 `prodChanges`, :181 `prodChange`) — the container of "Ask the factory for a
 * change": it reads the customer's own asks of the product once the product is read (GET /portal/catalogue/:styleId/change-asks), and
 * "Ask for the change" sends the words (POST, ONE Idempotency-Key per press) and shows the list the answer holds. A send that fails says so
 * in a quiet line and keeps what was typed (the view keeps the field until a send succeeds); nothing else moves.
 */
export function useChangeAsks({ api, styleId, enabled }: { api: ApiClient; styleId: string; /** The product is read. */ enabled: boolean }) {
  const [read, setRead] = useState<ChangeAsksRead>({ status: 'none' })
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!enabled) {
      setRead({ status: 'none' })
      return
    }
    const control = new AbortController()
    setRead((current) => (current.status === 'ready' ? current : { status: 'loading' }))
    fetchChangeAsks(api, styleId, control.signal)
      .then((value) => setRead({ status: 'ready', value }))
      .catch(() => {
        if (!control.signal.aborted) setRead((current) => (current.status === 'ready' ? current : { status: 'error' }))
      })
    return () => control.abort()
  }, [api, styleId, enabled, tick])

  const retry = useCallback(() => setTick((n) => n + 1), [])

  /** Sends the words; true when the factory has the ask (the field is then emptied). */
  const ask = useCallback(
    async (words: string): Promise<boolean> => {
      if (sending) return false
      setSending(true)
      setFailed(null)
      try {
        setRead({ status: 'ready', value: await askChange(api, styleId, words) })
        return true
      } catch {
        setFailed('overview.change.failed')
        // The rights or the product may have moved: read again, so the field shows only while asking is still possible.
        setTick((n) => n + 1)
        return false
      } finally {
        setSending(false)
      }
    },
    [api, styleId, sending],
  )

  return { read, sending, failed, retry, ask }
}
