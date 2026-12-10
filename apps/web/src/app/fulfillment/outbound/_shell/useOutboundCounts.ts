'use client'

/**
 * Outbound v2 (P1 §2c) — the menu's counts (`outboundCounts.ts`), read on mount, every 60 s, when the tab regains focus,
 * and shortly after a shipment or an order changes (the invalidation channel). Pattern: Reviews' useReviewsCounts.
 * Only the counts of live rows are read. A failed read keeps the last counts: a count is a hint, never a reason to break
 * the shell.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { outboundRoute } from '../_lib/outboundRoutes'
import { labelToBuyFrom, mergeCounts, shipQueueFrom, type OutboundCounts } from './outboundCounts'

async function readJson(path: string): Promise<unknown> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

export function useOutboundCounts(enabled: boolean): OutboundCounts {
  const [counts, setCounts] = useState<OutboundCounts>({})
  const inFlight = useRef(false)
  const alive = useRef(true)
  const timer = useRef<number | null>(null)

  const read = useCallback(async () => {
    if (!enabled || inFlight.current) return
    inFlight.current = true
    try {
      const [sidebar, shipments] = await Promise.all([
        outboundRoute('shipQueue').live ? readJson('/api/sidebar/counts') : null,
        outboundRoute('shipments').live ? readJson('/api/fulfillment/shipments?tab=label_to_buy&pageSize=1') : null,
      ])
      if (alive.current) setCounts(last => mergeCounts(last, { shipQueue: shipQueueFrom(sidebar), labelToBuy: labelToBuyFrom(shipments) }))
    } finally {
      inFlight.current = false
    }
  }, [enabled])

  useEffect(() => {
    alive.current = true
    void read()
    const id = window.setInterval(read, 60_000)
    const onFocus = () => void read()
    window.addEventListener('focus', onFocus)
    return () => {
      alive.current = false
      window.clearInterval(id)
      window.removeEventListener('focus', onFocus)
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [read])

  useInvalidationChannel(['shipment.created', 'shipment.updated', 'shipment.deleted', 'order.shipped'], () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = null
      void read()
    }, 300)
  })

  return counts
}
