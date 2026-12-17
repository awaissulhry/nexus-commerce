'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { fetchDesignerShares, shareWithDesigners, stopSharing, type DesignerShares, type SharedOrderRef } from './api'
import { failedKeyOf, notOffered, readsAgain, type SharePlan } from './model'

/**
 * N22 (session 6) — reads what the designers see (of the brand, or of one order) and shares or stops it. Every answer of the server is the
 * whole state, so the screen never guesses. One thing at a time; a plan of several runs in order, the stops first. A refusal says why in
 * words; after a change by someone else (409) it is read again, so the next press stands on the present state.
 */

/** `off`: the person or this server does not offer it — nothing is drawn. */
export type SharesState = 'off' | 'loading' | 'error' | 'ready'

export interface DesignerSharesPort {
  readonly state: SharesState
  readonly shares: DesignerShares | null
  /** A share or a stop is on its way. */
  readonly saving: boolean
  /** The last refusal (a key of `portal-designers`), or null. */
  readonly failed: string | null
  readonly onRetry: () => void
  /** Shares and stops; true when everything went through. */
  readonly run: (plan: SharePlan) => Promise<boolean>
  readonly clearFailed: () => void
}

export function useDesignerShares({ api, order, enabled }: { readonly api: ApiClient; readonly order: SharedOrderRef | null; readonly enabled: boolean }): DesignerSharesPort {
  const [read, setRead] = useState<{ readonly state: SharesState; readonly shares: DesignerShares | null }>({ state: enabled ? 'loading' : 'off', shares: null })
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const busy = useRef(false)
  // The newest call's answer counts; an older read never overwrites it.
  const turn = useRef(0)
  const recordType = order?.recordType ?? null
  const recordId = order?.recordId ?? null

  const load = useCallback(
    (signal?: AbortSignal) => {
      const mine = ++turn.current
      const of = recordType && recordId ? { recordType, recordId } : null
      return fetchDesignerShares(api, of, signal).then(
        (shares) => (mine === turn.current ? setRead({ state: 'ready', shares }) : undefined),
        (error: unknown) => (mine === turn.current ? setRead((now) => (now.shares ? now : { state: notOffered(error) ? 'off' : 'error', shares: null })) : undefined),
      )
    },
    [api, recordType, recordId],
  )

  useEffect(() => {
    if (!enabled) {
      turn.current += 1
      setRead({ state: 'off', shares: null })
      return undefined
    }
    const control = new AbortController()
    setRead({ state: 'loading', shares: null })
    void load(control.signal)
    return () => {
      turn.current += 1
      control.abort()
    }
  }, [enabled, load])

  const onRetry = useCallback(() => {
    setRead({ state: 'loading', shares: null })
    void load()
  }, [load])

  const run = useCallback(
    async (plan: SharePlan): Promise<boolean> => {
      if (busy.current) return false
      busy.current = true
      setSaving(true)
      setFailed(null)
      const of = recordType && recordId ? { recordType, recordId } : null
      const mine = ++turn.current
      const keep = (shares: DesignerShares) => (mine === turn.current ? setRead({ state: 'ready', shares }) : undefined)
      try {
        for (const share of plan.stop) keep(await stopSharing(api, share))
        for (const what of plan.share) keep(await shareWithDesigners(api, what, of))
        return true
      } catch (error) {
        setFailed(failedKeyOf(error))
        if (readsAgain(error)) await load()
        return false
      } finally {
        busy.current = false
        setSaving(false)
      }
    },
    [api, recordType, recordId, load],
  )

  const clearFailed = useCallback(() => setFailed(null), [])

  return { state: read.state, shares: read.shares, saving, failed, onRetry, run, clearFailed }
}
