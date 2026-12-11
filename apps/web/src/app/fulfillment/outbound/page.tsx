import ShipQueueClient from './_queue/ShipQueueClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Ship queue (plan U2). Its old query addresses (`?tab=shipments`, `?tab=pending`, `?drawer=`) are redirected
 * by the request proxy (src/proxy.ts, _lib/legacyRootRedirect.ts) before this page renders. An old `?id=<shipmentId>`
 * stays; the shell's OrderModalHost finds its order.
 */
export default function OutboundPage() {
  return <ShipQueueClient />
}
