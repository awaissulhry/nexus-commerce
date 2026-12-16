'use client'

/**
 * ISR v2 W0-4 — an area's ONE count read (lifted from Outbound v2's useOutboundPipeline): it feeds the strip AND the menu
 * badges, so the two never disagree. Read on mount, every `everyMs` (60 s), when the tab regains focus and shortly after
 * one of `events` arrives on the invalidation channel. A failed read keeps the last reading (it then ages into
 * "as of hh:mm"); with no reading yet the strip says "Counts not read · Retry".
 *
 * `read` resolves the reading, or null for a failed or broken answer; keep it stable (module-level or useCallback).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useInvalidationChannel, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { STALE_AFTER_MS } from './stripModel'

export interface AreaPipelineState<T> {
  reading: T | null
  /** No reading has arrived yet and none failed. */
  loading: boolean
  /** The last read failed (the last good reading, if any, is kept). */
  failed: boolean
  /** When the shown reading arrived (ms). */
  readAt: number | null
  /** Now, ticking every 30 s so the stale words appear on time. */
  now: number
  retry: () => void
}

export function useAreaPipeline<T>(
  enabled: boolean,
  read: () => Promise<T | null>,
  events: InvalidationType[],
  everyMs = 60_000,
): AreaPipelineState<T> {
  const [reading, setReading] = useState<T | null>(null)
  const [failed, setFailed] = useState(false)
  const [readAt, setReadAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const inFlight = useRef(false)
  const alive = useRef(true)
  const timer = useRef<number | null>(null)

  const run = useCallback(async () => {
    if (!enabled || inFlight.current) return
    inFlight.current = true
    try {
      const next = await read()
      if (!alive.current) return
      const at = Date.now()
      setNow(at)
      if (next) {
        setReading(next)
        setReadAt(at)
        setFailed(false)
      } else {
        setFailed(true)
      }
    } finally {
      inFlight.current = false
    }
  }, [enabled, read])

  useEffect(() => {
    alive.current = true
    void run()
    const id = window.setInterval(run, everyMs)
    const tick = window.setInterval(() => setNow(Date.now()), STALE_AFTER_MS / 4)
    const onFocus = () => void run()
    window.addEventListener('focus', onFocus)
    return () => {
      alive.current = false
      window.clearInterval(id)
      window.clearInterval(tick)
      window.removeEventListener('focus', onFocus)
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [run, everyMs])

  useInvalidationChannel(events, () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = null
      void run()
    }, 300)
  })

  return { reading, loading: enabled && reading === null && !failed, failed, readAt, now, retry: () => void run() }
}
