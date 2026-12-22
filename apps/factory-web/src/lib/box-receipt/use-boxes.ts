'use client'

import { useCallback, useRef, useState } from 'react'
import type { ApiClient } from '../api/client'
import { newIdempotencyKey } from '../api/client'
import { isApiError } from '../api/errors'
import { sendBoxAct, type BoxAct, type BoxDoor, type Boxes } from './api'
import { actKey, failureOf, type BoxFailure } from './model'

export interface BoxActs {
  /** The press being saved (`actKey`), one at a time. */
  readonly busy: string | null
  readonly failure: { readonly shipmentId: string; readonly why: BoxFailure } | null
  readonly act: (shipmentId: string, act: BoxAct) => void
}

/**
 * The presses on a shipment's boxes, for the box page, the portal's list and the office's. `onBoxes` takes the boxes as the API answers
 * them. `onRefused` reads again (somebody else moved the shipment); `onSignedOut`: the session ended
 * (without it: not saved).
 */
export function useBoxActs(options: { readonly api: ApiClient; readonly door: BoxDoor; readonly onBoxes: (boxes: Boxes) => void; readonly onRefused?: () => void; readonly onSignedOut?: () => void }): BoxActs {
  const { api, door } = options
  const latest = useRef(options)
  latest.current = options
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState<BoxActs['failure']>(null)
  const running = useRef(false)
  const tried = useRef<{ key: string; idempotencyKey: string } | null>(null)

  const act = useCallback(
    (shipmentId: string, what: BoxAct) => {
      if (running.current) return
      running.current = true
      const key = actKey(shipmentId, what)
      if (tried.current?.key !== key) tried.current = { key, idempotencyKey: newIdempotencyKey() }
      setBusy(key)
      setFailure(null)
      sendBoxAct(api, door, shipmentId, what, tried.current.idempotencyKey)
        .then((boxes) => {
          tried.current = null
          latest.current.onBoxes(boxes)
        })
        .catch((error: unknown) => {
          if (isApiError(error) && error.kind === 'signed_out' && latest.current.onSignedOut) return latest.current.onSignedOut()
          const why = isApiError(error) ? failureOf(error.issues) : 'failed'
          setFailure({ shipmentId, why })
          if (isApiError(error) && error.kind !== 'unavailable') {
            tried.current = null
            latest.current.onRefused?.()
          }
        })
        .finally(() => {
          running.current = false
          setBusy(null)
        })
    },
    [api, door],
  )
  return { busy, failure, act }
}
