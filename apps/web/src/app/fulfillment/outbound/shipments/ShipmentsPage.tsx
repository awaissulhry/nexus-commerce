'use client'

/**
 * Outbound › Shipments — the legacy shipments list on its own page (plan U2), unchanged inside, in the Outbound frame.
 * U3 rewrites it on the design system and brings the order modal; until then `?drawer=<orderId>` opens the legacy
 * order drawer here too, as it did on the old root-page tab.
 */
import { useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import { useOutboundEvents } from '@/lib/sync/use-outbound-events'
import { useRouter } from '@/lib/workspaces/navigation'
import OutboundOrderDrawer from '../OutboundOrderDrawer'
import ShipmentsClient from '../ShipmentsClient'
import { OutboundFrame } from '../_shell/OutboundShell'
import { OUTBOUND_SHIPMENTS } from '../_lib/outboundParams'

export default function ShipmentsPage() {
  const router = useRouter()
  const params = useSearchParams()
  // Server events (a webhook, a channel upload) re-emit into the invalidation channel the list listens to.
  useOutboundEvents()
  const drawer = params?.get('drawer') ?? null

  const closeDrawer = useCallback(() => {
    const next = new URLSearchParams(params?.toString() ?? '')
    next.delete('drawer')
    const query = next.toString()
    router.replace(query ? `${OUTBOUND_SHIPMENTS}?${query}` : OUTBOUND_SHIPMENTS, { scroll: false })
  }, [params, router])

  return (
    <OutboundFrame title="Shipments" subtitle="Every parcel from draft to delivered">
      <ShipmentsClient />
      <OutboundOrderDrawer orderId={drawer} onClose={closeDrawer} />
    </OutboundFrame>
  )
}
