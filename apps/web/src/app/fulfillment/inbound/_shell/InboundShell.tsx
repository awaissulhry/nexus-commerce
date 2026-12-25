'use client'

/**
 * ISR v2 IN-1 — the frame of every rebuilt Inbound page (boards I00, I00P): the shared fulfillment frame
 * (`fulfillment/_area/AreaShell`) on the Inbound route table, with the flow strip under the header and the menu badges
 * from the same one read (`useInboundPipeline`).
 *
 * Pages hand their header to the frame with `<InboundFrame title subtitle actions kind crumb>` (the shared `AreaPage`).
 *
 * The shipment window (`?shipment=<id>&tab=`, IN-5) is mounted here once, for every framed page (`ShipmentWindowHost`).
 */
import { createContext, useContext, type ReactNode } from 'react'
import { useAuth } from '@/lib/auth/AuthProvider'
import { AreaPage, AreaShell } from '../../_area/AreaShell'
import { INBOUND_AREA } from '../_lib/inboundRoutes'
import { InboundStrip } from './InboundStrip'
import { showsInboundStrip, type InboundStripBody } from './inboundStripModel'
import { useInboundPipeline } from './useInboundPipeline'
import { useSupplyStatusChanged } from '../../_area/supply/useSupplyLive'
import { ShipmentWindowHost } from '../_window/ShipmentWindowHost'

/** A page's header and room, handed to the Inbound frame (the shared `AreaPage`). */
export const InboundFrame = AreaPage

/** The shell's one strip reading, for a page that draws a part of it (Arrivals' tiles); null until read. */
const StripContext = createContext<InboundStripBody | null>(null)
export function useInboundStripReading(): InboundStripBody | null {
  return useContext(StripContext)
}

export function InboundShell({ children }: { children?: ReactNode }) {
  const { status, has } = useAuth()
  // A person who may open Inbound but not work in it reads no counts: no strip of dashes and no "Try again" for them.
  const mayCount = status === 'authed' && has('inbound.manage')
  const pipeline = useInboundPipeline(mayCount)
  // X07: the Late tile's "· 1 urgent" follows a SKU's supply status (lane F's live hint) — the strip reads again.
  useSupplyStatusChanged({ enabled: mayCount, onEvent: pipeline.retry })
  return (
    <StripContext.Provider value={pipeline.strip}>
      <AreaShell
        area={INBOUND_AREA}
        counts={pipeline.counts}
        strip={path => (showsInboundStrip(path) && (mayCount || status !== 'authed') ? <InboundStrip address={path} state={pipeline} /> : undefined)}
        host={<ShipmentWindowHost />}
      >
        {children}
      </AreaShell>
    </StripContext.Provider>
  )
}
