'use client'

/**
 * ISR v2 IN-1 — the frame of every rebuilt Inbound page (boards I00, I00P): the shared fulfillment frame
 * (`fulfillment/_area/AreaShell`) on the Inbound route table, with the flow strip under the header and the menu badges
 * from the same one read (`useInboundPipeline`).
 *
 * Pages hand their header to the frame with `<InboundFrame title subtitle actions kind crumb>` (the shared `AreaPage`).
 *
 * While the build runs, an old Inbound page (not in `INBOUND_FRAMED`) is drawn as it was, with its own header: the frame
 * stays off there, so no page gets two headers. IN-15 removes that switch.
 *
 * The shipment window (`?shipment=<id>&tab=`, IN-5) is mounted here once, for every framed page (`ShipmentWindowHost`).
 */
import { createContext, useContext, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { useAuth } from '@/lib/auth/AuthProvider'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { AreaPage, AreaShell } from '../../_area/AreaShell'
import { INBOUND_AREA, INBOUND_ROOT, inboundFramed } from '../_lib/inboundRoutes'
import { InboundStrip } from './InboundStrip'
import { showsInboundStrip, type InboundStripBody } from './inboundStripModel'
import { useInboundPipeline } from './useInboundPipeline'
import { ShipmentWindowHost } from '../_window/ShipmentWindowHost'

/** A page's header and room, handed to the Inbound frame (the shared `AreaPage`). */
export const InboundFrame = AreaPage

/** The shell's one strip reading, for a page that draws a part of it (Arrivals' tiles); null until read. */
const StripContext = createContext<InboundStripBody | null>(null)
export function useInboundStripReading(): InboundStripBody | null {
  return useContext(StripContext)
}

function FramedInbound({ children }: { children?: ReactNode }) {
  const { status } = useAuth()
  const pipeline = useInboundPipeline(status === 'authed')
  return (
    <StripContext.Provider value={pipeline.strip}>
      <AreaShell
        area={INBOUND_AREA}
        counts={pipeline.counts}
        strip={path => (showsInboundStrip(path) ? <InboundStrip address={path} state={pipeline} /> : undefined)}
        host={<ShipmentWindowHost />}
      >
        {children}
      </AreaShell>
    </StripContext.Provider>
  )
}

export function InboundShell({ children }: { children?: ReactNode }) {
  const path = withoutWorkspace(usePathname() ?? INBOUND_ROOT)
  if (!inboundFramed(path)) return <>{children}</>
  return <FramedInbound>{children}</FramedInbound>
}
