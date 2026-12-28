'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { getRun, listRuns, retryRun, startRun, stopRun, type PublishRun } from './imagesApi'
import { isOpen } from './sent'

const ASK_EVERY = 2000

/**
 * "Publish photos" as the page sees it (2026-12-24): the worker sends, the page only looks. Leaving the page stops nothing; the
 * page finds an open send again when it comes back.
 */
export function usePublish(productId: string, onEnd: (run: PublishRun) => void) {
  const [runs, setRuns] = useState<PublishRun[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true), end = useRef(onEnd), wasOpen = useRef(new Set<string>())
  end.current = onEnd
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const keep = useCallback((run: PublishRun) => {
    if (!alive.current) return
    setRuns(list => [run, ...(list ?? []).filter(r => r.id !== run.id)].sort((a, b) => a.startedAt < b.startedAt ? 1 : -1))
    if (isOpen(run)) wasOpen.current.add(run.id)
    else if (wasOpen.current.delete(run.id)) end.current(run)
  }, [])
  const load = useCallback(async () => {
    try { const next = await listRuns(productId); if (alive.current) { for (const r of next) if (isOpen(r)) wasOpen.current.add(r.id); setRuns(next); setError(null) } } catch (e) { if (alive.current) setError((e as Error).message) }
  }, [productId])
  useEffect(() => { void load() }, [load])

  const open = runs?.find(isOpen) ?? null
  useEffect(() => {
    if (!open) return
    const timer = window.setInterval(() => { void getRun(productId, open.id).then(keep, () => undefined) }, ASK_EVERY)
    return () => window.clearInterval(timer)
  }, [productId, open?.id, keep]) // eslint-disable-line react-hooks/exhaustive-deps
  // Another window started or ended a send; the look some minutes after a send says "Live" here.
  useInvalidationChannel(['product-media.changed'], event => { if (typeof event.meta?.layer === 'string' && event.meta.layer.startsWith('PUBLISH:') && !open) void load() })

  return {
    runs, error, open, reload: load,
    start: async (requestKey: string, places: Array<{ key: string; seen: string | null; takeOff?: boolean }>) => { const run = await startRun(productId, requestKey, places); wasOpen.current.add(run.id); keep(run); return run },
    stop: async (id: string) => { const run = await stopRun(productId, id); keep(run); return run },
    retry: async (id: string, lineIds?: string[]) => { const run = await retryRun(productId, id, lineIds); wasOpen.current.add(run.id); keep(run); return run },
  }
}
export type Publishing = ReturnType<typeof usePublish>
