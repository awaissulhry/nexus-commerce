'use client'

import { useCallback, useEffect, useState } from 'react'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useCoalesced, useLive } from '../../_shared/buying/hooks'
import { readStockCounts, type StockCounts } from './deliveries/api'

const EVENTS = ['purchase_order.', 'inventory.receipt', 'inventory.unplanned_changed', 'inventory.stock_count'] as const

/** The numbers on the tabs of Stock, read again when a delivery or a count changes; one that cannot be read is not shown. */
export function useStockCounts(): StockCounts | null {
  const api = useOfficeApi()
  const { permissions } = useOfficeSession()
  const may = permissions.includes('inventory.stock.view')
  const [counts, setCounts] = useState<StockCounts | null>(null)
  const load = useCallback(() => {
    if (!may) return
    readStockCounts(api)
      .then(setCounts)
      .catch(() => setCounts(null))
  }, [api, may])
  useEffect(load, [load])
  const soon = useCoalesced(load, 1500)
  useLive((change) => (EVENTS.some((prefix) => change.type.startsWith(prefix)) ? soon() : undefined), load, may)
  return counts
}
