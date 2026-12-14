'use client'

/**
 * ISR v2 IN-1 — the Inbound strip's read, which also gives the menu counts (one number for both), on the shared area
 * read (`fulfillment/_area/strip/useAreaPipeline`): GET /api/fulfillment/inbound/kpis on mount, every 60 s, on focus and
 * shortly after a shipment, a receipt, a problem or a PO changes. A failed read keeps the last reading.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { useAreaPipeline } from '../../_area/strip/useAreaPipeline'
import type { InboundCounts } from '../_lib/inboundRoutes'
import { countsFromStrip, inboundStripFrom, type InboundStripBody } from './inboundStripModel'

export const INBOUND_KPIS_PATH = '/api/fulfillment/inbound/kpis'

async function readInboundStrip(): Promise<InboundStripBody | null> {
  try {
    const res = await fetch(`${getBackendUrl()}${INBOUND_KPIS_PATH}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    return res.ok ? inboundStripFrom(await res.json()) : null
  } catch {
    return null
  }
}

const EVENTS = [
  'inbound.created', 'inbound.updated', 'inbound.received', 'inbound.discrepancy', 'inbound.cancelled', 'po.transitioned',
] as const

export interface InboundPipelineState {
  strip: InboundStripBody | null
  /** No reading has arrived yet and none failed. */
  loading: boolean
  /** The last read failed (the last good reading, if any, is kept). */
  failed: boolean
  /** When the shown reading arrived (ms). */
  readAt: number | null
  /** Now, ticking so the stale words appear on time. */
  now: number
  counts: InboundCounts
  retry: () => void
}

export function useInboundPipeline(enabled: boolean): InboundPipelineState {
  const { reading, loading, failed, readAt, now, retry } = useAreaPipeline(enabled, readInboundStrip, [...EVENTS])
  return { strip: reading, loading, failed, readAt, now, counts: countsFromStrip(reading), retry }
}
