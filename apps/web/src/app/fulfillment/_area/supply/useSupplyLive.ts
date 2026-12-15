'use client'

/**
 * FBA v3 — the live hint every supply read listens to: `supply.status_changed` (FB-5) on the area's server event stream.
 * Stock, Inbound and Replenishment get it on the inbound stream, Outbound › FBA on the outbound stream (supply-live.ts).
 *
 *   useSupplyStatusChanged({ enabled, onEvent })                        any SKU (a list: read its statuses again)
 *   useSupplyStatusChanged({ enabled, productId, onEvent })             one SKU (a window: its status, its story)
 *
 * Only where the page's streams are on (`streamsEnabled`). Harmless while the event never comes. Read only.
 */
import { useEffect, useRef } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { SUPPLY_EVENT } from './stockSupplyModel'

export type SupplyStream = 'inbound' | 'outbound'

/** The fields of the live message a reader needs (apps/api/src/services/supply/supply-live.ts `SupplyLiveMessage`). */
export interface SupplyLiveHint {
  type?: string
  productId?: string
  sku?: string
  at?: string
}

const STREAM_PATH: Record<SupplyStream, string> = {
  inbound: '/api/fulfillment/inbound/events',
  outbound: '/api/fulfillment/outbound/events',
}

/** The message is about this SKU (no SKU asked: every message is). */
export function isSupplyHintFor(hint: SupplyLiveHint | null, productId?: string | null): boolean {
  if (!hint || hint.type !== SUPPLY_EVENT) return false
  return !productId || hint.productId === productId
}

export interface SupplyStatusChangedOptions {
  enabled: boolean
  /** Only this SKU's messages; absent: every SKU's. */
  productId?: string | null
  stream?: SupplyStream
  onEvent: (hint: SupplyLiveHint) => void
}

export function useSupplyStatusChanged({ enabled, productId = null, stream = 'inbound', onEvent }: SupplyStatusChangedOptions) {
  const cb = useRef(onEvent)
  cb.current = onEvent
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof EventSource === 'undefined' || !streamsEnabled()) return
    const source = new EventSource(`${getBackendUrl()}${STREAM_PATH[stream]}`)
    const handle = (e: MessageEvent) => {
      let hint: SupplyLiveHint | null = null
      try { hint = JSON.parse(String(e.data)) as SupplyLiveHint } catch { /* a ping or a heartbeat */ }
      // A named event with an unreadable body is still the event: a list reads again; a window needs its SKU.
      if (!hint && e.type === SUPPLY_EVENT && !productId) { cb.current({ type: SUPPLY_EVENT }); return }
      if (isSupplyHintFor(hint, productId)) cb.current(hint!)
    }
    source.addEventListener(SUPPLY_EVENT, handle as EventListener)
    source.addEventListener('message', handle)
    return () => source.close()
  }, [enabled, productId, stream])
}
