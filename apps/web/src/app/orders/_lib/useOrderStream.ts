'use client'

/** The live stream of orders (`/orders/events`): ten orders in one second are one read. Answers if it is open. */
import { useEffect, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'

const ORDER_EVENTS = ['order.created', 'order.updated', 'order.cancelled', 'return.created'] as const
const SETTLE = 800

export function useOrderStream(on: boolean, changed: () => void): boolean {
  const [live, setLive] = useState(false)
  useEffect(() => {
    if (!on || typeof EventSource === 'undefined' || !streamsEnabled()) return
    let timer: number | null = null
    const stream = new EventSource(`${getBackendUrl()}/api/orders/events`)
    stream.onopen = () => setLive(true)
    stream.onerror = () => setLive(false)
    const soon = () => { timer ??= window.setTimeout(() => { timer = null; changed() }, SETTLE) }
    for (const type of ORDER_EVENTS) stream.addEventListener(type, soon)
    return () => { if (timer !== null) window.clearTimeout(timer); stream.close() }
  }, [on, changed])
  return live
}
