'use client'

/**
 * Outbound visual pass (P1 §1) — the pipeline strip's read, which also gives the menu counts (one number for both), on
 * the shared area read (`fulfillment/_area/strip/useAreaPipeline`): GET /api/fulfillment/outbound/pipeline on mount,
 * every 60 s, on focus and shortly after a shipment or an order changes. GET /today is read only when the strip could
 * earn its all-clear. A failed read keeps the last reading.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { useAreaPipeline } from '../../_area/strip/useAreaPipeline'
import type { OutboundCounts } from '../_lib/outboundRoutes'
import { allClearCandidate, countsFromPipeline, pipelineFrom, shippedTodayFrom, type OutboundPipelineBody } from './pipelineStripModel'

async function readJson(path: string): Promise<unknown> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

interface OutboundReading { pipeline: OutboundPipelineBody; shippedToday: number | undefined }

async function readOutbound(): Promise<OutboundReading | null> {
  const pipeline = pipelineFrom(await readJson('/api/fulfillment/outbound/pipeline'))
  if (!pipeline) return null
  const shippedToday = allClearCandidate(pipeline) ? shippedTodayFrom(await readJson('/api/fulfillment/outbound/today')) : undefined
  return { pipeline, shippedToday }
}

const EVENTS = ['shipment.created', 'shipment.updated', 'shipment.deleted', 'order.shipped'] as const

export interface OutboundPipelineState {
  pipeline: OutboundPipelineBody | null
  /** No reading has arrived yet and none failed. */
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
  const { reading, loading, failed, readAt, now, retry } = useAreaPipeline(enabled, readOutbound, [...EVENTS])
  const pipeline = reading?.pipeline ?? null
  return { pipeline, loading, failed, readAt, shippedToday: reading?.shippedToday, now, counts: countsFromPipeline(pipeline), retry }
}
