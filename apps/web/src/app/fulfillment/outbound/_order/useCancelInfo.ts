'use client'

/**
 * Before a person cancels an order: is the channel told? The server knows its switches (GET /api/orders/:id/cancel); the
 * window of the Ship queue and the one of Messages say the same words.
 */
import { useEffect, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'

export interface CancelInfo { channel: string; told: boolean; title: string; words: string }
/** Not read yet, or the read broke: never "it is told". */
export const cancelInfoUnknown = (channelName: string): CancelInfo => ({ channel: '', told: false, title: `Is ${channelName} told?`, words: `Nexus does not know it now. Look on ${channelName} after the cancel.` })

/** null while it is read. `orderId` null = the window is closed. */
export function useCancelInfo(orderId: string | null, channelName: string): CancelInfo | null {
  const [info, setInfo] = useState<CancelInfo | null>(null)
  useEffect(() => {
    setInfo(null)
    if (!orderId) return
    const ctrl = new AbortController()
    fetch(`${getBackendUrl()}/api/orders/${encodeURIComponent(orderId)}/cancel`, { cache: 'no-store', signal: ctrl.signal })
      .then(async (response) => { const body = response.ok ? await response.json() as CancelInfo : null; setInfo(body?.title ? body : cancelInfoUnknown(channelName)) })
      .catch(() => { if (!ctrl.signal.aborted) setInfo(cancelInfoUnknown(channelName)) })
    return () => ctrl.abort()
  }, [orderId, channelName])
  return info
}
