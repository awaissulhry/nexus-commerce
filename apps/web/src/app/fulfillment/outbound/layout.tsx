import type { ReactNode } from 'react'
import { OutboundShell } from './_shell/OutboundShell'

/**
 * Every /fulfillment/outbound page, the legacy ones included, sits in the Outbound frame (plan U1): the DS
 * WorkspaceSubheader with its toggle right before the page title (Owner D1), then the page. Pages hand their header to
 * the frame with `OutboundFrame`. AppShell gives the area its edge-to-edge frame (`subheaderShell`).
 */
export default function OutboundLayout({ children }: { children: ReactNode }) {
  return <OutboundShell>{children}</OutboundShell>
}
