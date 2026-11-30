'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLiveBus } from '../../../../shell/live/use-live'
import { readHolds } from '../depth/api'
import { bandHoldMoved } from './band-status'

/**
 * owr-b-5a (plan § 3 D12, sample band 1; prototype rec.js `custBand`: "On hold" / "Active") — whether a hold is in force on the customer,
 * for the band's ONE status on every tab: GET /parties/:id/holds (parties.view, the right that opens the page), read on arrival, again
 * after a hold or credit change of this customer and when the live channel comes back. null while it is read, when it failed or when
 * the page may not read the customer (`enabled` false): the band then says the customer's own state.
 */
export function useBandHold(partyId: string, enabled: boolean): boolean | null {
  const api = useOfficeApi()
  const [onHold, setOnHold] = useState<boolean | null>(null)
  const reading = useRef<AbortController | null>(null)
  const read = useCallback(() => {
    reading.current?.abort()
    if (!enabled) {
      setOnHold(null)
      return
    }
    const controller = new AbortController()
    reading.current = controller
    readHolds(api, partyId, controller.signal)
      .then((holds) => {
        if (!controller.signal.aborted) setOnHold(holds.onHold)
      })
      .catch(() => {
        if (!controller.signal.aborted) setOnHold(null)
      })
  }, [api, partyId, enabled])
  useEffect(() => {
    read()
    return () => reading.current?.abort()
  }, [read])
  useLiveBus({ onChange: (change) => bandHoldMoved(change, partyId) && read(), onReconnect: read }, enabled)
  return onHold
}
