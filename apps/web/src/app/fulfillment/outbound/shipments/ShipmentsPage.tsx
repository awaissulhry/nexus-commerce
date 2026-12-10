'use client'

/**
 * Outbound › Shipments — the legacy shipments list on its own page (plan U2), unchanged inside, in the Outbound frame.
 * U6 rewrites it on the design system. A row opens its order in the shell's popup (`?order=`, OrderModalHost).
 */
import { useOutboundEvents } from '@/lib/sync/use-outbound-events'
import ShipmentsClient from '../ShipmentsClient'
import { OutboundFrame } from '../_shell/OutboundShell'

export default function ShipmentsPage() {
  // Server events (a webhook, a channel upload) re-emit into the invalidation channel the list listens to.
  useOutboundEvents()
  return (
    <OutboundFrame title="Shipments" subtitle="Every parcel from draft to delivered" kind="page">
      <ShipmentsClient />
    </OutboundFrame>
  )
}
