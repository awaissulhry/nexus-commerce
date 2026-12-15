'use client'

/**
 * ISR v2 RE-1 — the Replenishment flow read, on the shared area read (`fulfillment/_area/strip/useAreaPipeline`):
 * GET /api/fulfillment/replenishment/flow on mount, every 60 s, on focus and shortly after a PO, stock or inbound event.
 * It feeds the strip AND the menu badges. A failed read keeps the last reading (it ages into "as of hh:mm"); with none
 * the strip says "Counts not read · Retry" and the menu shows no badges.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { useAreaPipeline, type AreaPipelineState } from '../../_area/strip/useAreaPipeline'
import { REPL_FLOW_PATH, replFlowFrom, type ReplFlowBody } from './replFlow'

async function readReplFlow(): Promise<ReplFlowBody | null> {
  try {
    const res = await fetch(`${getBackendUrl()}${REPL_FLOW_PATH}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    return res.ok ? replFlowFrom(await res.json()) : null
  } catch {
    return null
  }
}

const EVENTS = [
  'po.created', 'po.updated', 'po.transitioned', 'po.deleted', 'po.received', 'inbound.updated', 'inbound.received', 'stock.adjusted',
  'replenishment.suggestion_changed',
] as const

export function useReplFlow(enabled: boolean): AreaPipelineState<ReplFlowBody> {
  return useAreaPipeline(enabled, readReplFlow, [...EVENTS])
}
