'use client'

/**
 * Outbound v2 (P1 §2e) — the ONE place an order opens on every Outbound page: `?order=<orderId>&parcel=<shipmentId>`.
 * Mounted once in OutboundShell; pages only link (`orderHref`) or write (`withOrder`) the address.
 *
 * Until U3 it shows today's order drawer; U3 swaps this one import for the DetailModal `OrderModal`.
 * Old addresses still open the right order: `?drawer=<orderId>` becomes `?order=`; `?id=<shipmentId>` (the dead link of the
 * order page) is read once to find its order, then becomes `?order=<its order>&parcel=<it>`. Closing removes both keys
 * and returns focus to what opened the order.
 */
import { useCallback, useEffect, useRef } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { getBackendUrl } from '@/lib/backend-url'
import { useRouter } from '@/lib/workspaces/navigation'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import OutboundOrderDrawer from '../OutboundOrderDrawer'
import { parseOrderParam, withOrder } from '../_lib/orderParam'

export function OrderModalHost() {
  const pathname = withoutWorkspace(usePathname() ?? '/')
  const params = useSearchParams()
  const search = params?.toString() ?? ''
  const router = useRouter()
  const { order, legacyDrawer, legacyShipment } = parseOrderParam(search)
  const opener = useRef<HTMLElement | null>(null)

  const go = useCallback((query: string) => {
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }, [pathname, router])

  // The old addresses, once each.
  useEffect(() => {
    if (legacyDrawer) go(withOrder(search, legacyDrawer))
  }, [legacyDrawer, search, go])
  useEffect(() => {
    if (!legacyShipment) return
    const ctrl = new AbortController()
    void (async () => {
      try {
        const res = await fetch(`${getBackendUrl()}/api/fulfillment/shipments/${encodeURIComponent(legacyShipment)}`, { cache: 'no-store', signal: ctrl.signal })
        const body = res.ok ? ((await res.json()) as { orderId?: string | null }) : null
        // A shipment with no order (or none at all): drop the old key, open nothing.
        go(body?.orderId ? withOrder(search, body.orderId, legacyShipment) : withOrder(search, null))
      } catch {
        /* aborted: the address moved on */
      }
    })()
    return () => ctrl.abort()
  }, [legacyShipment, search, go])

  // Remember what opened the order, to give focus back on close.
  // Closed another way (a menu link, Back): forget it, so the next order gives focus back to ITS opener.
  useEffect(() => {
    if (!order) { opener.current = null; return }
    if (!opener.current && typeof document !== 'undefined') opener.current = document.activeElement as HTMLElement | null
  }, [order])

  const close = useCallback(() => {
    const back = opener.current
    opener.current = null
    go(withOrder(search, null))
    if (back && typeof back.focus === 'function') window.setTimeout(() => { if (back.isConnected) back.focus() }, 0)
  }, [go, search])

  // `parcel` stays in the address for U3's Parcels tab; today's drawer opens on the order.
  return <OutboundOrderDrawer orderId={order} onClose={close} />
}
