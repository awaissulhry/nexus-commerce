'use client'

/**
 * Outbound visual pass (P1 §1) — the pipeline strip's read, which also gives the menu counts (one number for both).
 * GET /api/fulfillment/outbound/pipeline on mount, every 60 s, when the tab regains focus and shortly after a shipment
 * or an order changes (the invalidation channel). GET /today is read only when the strip could earn its all-clear.
 * A failed read keeps the last reading (it then ages into "as of hh:mm"); with no reading yet the strip says
 * "Counts not read · Retry".
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import type { OutboundCounts } from '../_lib/outboundRoutes'
import {
  STALE_AFTER_MS, allClearCandidate, countsFromPipeline, pipelineFrom, shippedTodayFrom, type OutboundPipelineBody,
} from './pipelineStripModel'

async function readJson(path: string): Promise<unknown> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

export interface OutboundPipelineState {
  pipeline: OutboundPipelineBody | null
  /** No reading has arrived yet and none is in flight. */
  loading: boolean
  /** The last read failed (the last good reading, if any, is kept). */
  failed: boolean
  /** When the shown reading arrived (ms). */
  readAt: number | null
  /** /today done.shipped, read only for the all-clear. */
  shippedToday: number | undefined
  /** Now, ticking every 30 s so the stale words appear on time. */
  now: number
  counts: OutboundCounts
  retry: () => void
}

export function useOutboundPipeline(enabled: boolean): OutboundPipelineState {
  const [pipeline, setPipeline] = useState<OutboundPipelineBody | null>(null)
  const [failed, setFailed] = useState(false)
  const [readAt, setReadAt] = useState<number | null>(null)
  const [shippedToday, setShippedToday] = useState<number | undefined>(undefined)
  const [now, setNow] = useState(() => Date.now())
  const inFlight = useRef(false)
  const alive = useRef(true)
  const timer = useRef<number | null>(null)

  const read = useCallback(async () => {
    if (!enabled || inFlight.current) return
    inFlight.current = true
    try {
      const next = pipelineFrom(await readJson('/api/fulfillment/outbound/pipeline'))
      const shipped = next && allClearCandidate(next) ? shippedTodayFrom(await readJson('/api/fulfillment/outbound/today')) : undefined
      if (!alive.current) return
      const at = Date.now()
      setNow(at)
      if (next) {
        setPipeline(next)
        setReadAt(at)
        setShippedToday(shipped)
        setFailed(false)
      } else {
        setFailed(true)
      }
    } finally {
      inFlight.current = false
    }
  }, [enabled])

  useEffect(() => {
    alive.current = true
    void read()
    const id = window.setInterval(read, 60_000)
    const tick = window.setInterval(() => setNow(Date.now()), STALE_AFTER_MS / 4)
    const onFocus = () => void read()
    window.addEventListener('focus', onFocus)
    return () => {
      alive.current = false
      window.clearInterval(id)
      window.clearInterval(tick)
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

  return {
    pipeline,
    loading: enabled && pipeline === null && !failed,
    failed,
    readAt,
    shippedToday,
    now,
    counts: countsFromPipeline(pipeline),
    retry: () => void read(),
  }
}
