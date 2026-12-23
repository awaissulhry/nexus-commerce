'use client'

import { useCallback, useEffect, useState } from 'react'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useCoalesced, useLive } from '../../_shared/buying/hooks'
import { readBuyingCounts, type BuyingCounts } from './api'

const EVENTS = ['purchase_order.', 'purchase_requests.', 'planning.run_finished', 'supplier_claim.'] as const

/** The numbers on the tabs, read again when something about buying changes; a number that cannot be read is not shown. */
export function useBuyingCounts(): BuyingCounts | null {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const may = session.permissions.includes('purchasing.view')
  const [counts, setCounts] = useState<BuyingCounts | null>(null)
  const load = useCallback(() => {
    if (!may) return
    readBuyingCounts(api)
      .then(setCounts)
      .catch(() => setCounts(null))
  }, [api, may])
  useEffect(load, [load])
  const soon = useCoalesced(load, 1500)
  useLive((change) => (EVENTS.some((prefix) => change.type.startsWith(prefix)) ? soon() : undefined), load, may)
  return counts
}
