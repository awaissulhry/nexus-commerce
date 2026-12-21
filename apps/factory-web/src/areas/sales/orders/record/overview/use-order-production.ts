'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import { readOnceMore, spreadLater } from '../../../../../lib/api/read-once-more' // FR-10 (R2 #10): one quiet retry of a 429
import { readProblem } from '../../model'
import { getOrderProduction, type ProductionPart } from './api'
import { mergeRead, type ProductionState } from './model'

/**
 * F-SA-232 — the order page's production read (OR1, `GET /sales/orders/:orderId/production`): every part on arrival (the band's health
 * and Overview need it at once), then only the parts a live event touched (`again(parts)`, F-SA-239), merged into what the page holds
 * — a part re-read never blanks the others, and a failed re-read keeps the last good figures (said by the freshness line). One read at
 * a time per part set; an answer of an older read never replaces a newer one.
 */
/**
 * owb-of-lm12 (B9/B10): `only` — the parts this reader may read (a designer on the order without "Allow production": the Overview's
 * parts, asked by name; the server answers them to orders.view.own). Absent: every part, as before. A live re-read asks only those too.
 */
export function useOrderProduction(api: ApiClient, orderId: string | null, enabled = true, only?: readonly ProductionPart[] | null): { readonly state: ProductionState | null; readonly again: (parts?: readonly ProductionPart[]) => void } {
  const [state, setState] = useState<ProductionState | null>(enabled && orderId ? { status: 'loading' } : null)
  const turn = useRef(0)
  const held = useRef<ProductionState | null>(state)
  held.current = state

  const read = useCallback(
    (parts?: readonly ProductionPart[]) => {
      if (!orderId) return
      const mine = ++turn.current
      const partial = !!parts && parts.length > 0
      // owb-of-lm12: a reader limited to some parts asks those (a live re-read: the ones of them it touched); nothing left: no read.
      const asked = only ? (partial ? parts.filter((part) => only.includes(part)) : [...only]) : partial ? parts : undefined
      if (only && asked && asked.length === 0) return
      if (!partial || held.current?.status !== 'ready') setState((known) => (known?.status === 'ready' && partial ? known : { status: 'loading' }))
      // FR-10 (fix round 2026-12-21, R2 #10): a 429 of a burst is asked once more, quietly (lib/api/read-once-more.ts), while this read
      // still owns the part (a newer full read drops it, as the answer guard below); a second 429 says so (failed, with Try again).
      readOnceMore(() => getOrderProduction(api, orderId, asked), () => partial || mine === turn.current, spreadLater())
        .then((next) => {
          if (mine !== turn.current && !partial) return
          setState((known) => ({ status: 'ready', read: mergeRead(known?.status === 'ready' ? known.read : null, next) }))
        })
        .catch((error: unknown) => {
          if (mine !== turn.current) return
          // A failed re-read keeps the last good figures; a failed first read says so (this part only, with Try again).
          setState((known) => (known?.status === 'ready' ? known : { status: 'failed', problem: readProblem(error) }))
        })
    },
    [api, orderId, only],
  )

  useEffect(() => {
    if (!enabled || !orderId) {
      setState(null)
      return
    }
    read()
  }, [enabled, orderId, read])

  return { state, again: read }
}
