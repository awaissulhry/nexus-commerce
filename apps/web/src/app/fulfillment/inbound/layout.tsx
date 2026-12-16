import type { ReactNode } from 'react'
import { InboundShell } from './_shell/InboundShell'

/**
 * Every /fulfillment/inbound page sits in the Inbound frame (ISR v2 IN-1, board I00): the DS AreaFrame with the area's
 * band (the menu button right before the page title) and the flow strip. Pages hand their header to the frame with
 * `InboundFrame`.
 */
export default function InboundLayout({ children }: { children: ReactNode }) {
  return <InboundShell>{children}</InboundShell>
}
