import type { ReactNode } from 'react'
import { OutboundShell } from './_shell/OutboundShell'

/**
 * Every /fulfillment/outbound page sits in the Outbound frame (Outbound v2 P1 §2a): the DS AreaFrame with the area's
 * WorkspaceSubheader band (the menu button right before the page title), then the page; the order popup is mounted
 * there once. Pages hand their header to the frame with `OutboundFrame`.
 */
export default function OutboundLayout({ children }: { children: ReactNode }) {
  return <OutboundShell>{children}</OutboundShell>
}
