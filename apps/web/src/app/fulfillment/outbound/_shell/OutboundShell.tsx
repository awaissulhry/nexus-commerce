'use client'

/**
 * The frame of every Outbound page (Outbound v2 P1 §2a; board O01FrameMenu): the shared fulfillment frame
 * (`fulfillment/_area/AreaShell`) on the Outbound route table. `layout.tsx` wraps every page in it.
 *
 * Pages hand their header to the frame with `<OutboundFrame title subtitle actions kind crumb>` (the shared `AreaPage`).
 *
 * The order popup (`?order=&parcel=`) is mounted here once, for every page (`OrderModalHost`).
 *
 * Visual pass (P1 §1, boards V01): the pipeline strip sits in the band under the header on every page but FBA and the
 * pack station; its one read (`useOutboundPipeline`) also gives the menu counts.
 */
import { createContext, useContext, type ReactNode } from 'react'
import { useAuth } from '@/lib/auth/AuthProvider'
import { AreaPage, AreaShell } from '../../_area/AreaShell'
import { OUTBOUND_AREA } from '../_lib/outboundRoutes'
import { OrderModalHost } from '../_ui/OrderModalHost'
import { OutboundStrip } from './OutboundStrip'
import { showsStrip, type OutboundPipelineBody } from './pipelineStripModel'
import { useOutboundPipeline } from './useOutboundPipeline'

/** A page's header and room, handed to the Outbound frame (the shared `AreaPage`). */
export const OutboundFrame = AreaPage

/** The shell's one pipeline reading, for a page that draws a part of it (Pack home's "Packed, no label"); null until read. */
const PipelineContext = createContext<OutboundPipelineBody | null>(null)
export function useOutboundPipelineReading(): OutboundPipelineBody | null {
  return useContext(PipelineContext)
}

export function OutboundShell({ children }: { children?: ReactNode }) {
  const { status, has } = useAuth()
  // Finance and a viewer open these pages without the right to the counts: no strip of dashes and no "Try again" for them.
  const mayCount = status === 'authed' && has('outbound.manage')
  const pipeline = useOutboundPipeline(mayCount)
  return (
    <PipelineContext.Provider value={pipeline.pipeline}>
      <AreaShell
        area={OUTBOUND_AREA}
        counts={pipeline.counts}
        strip={path => (showsStrip(path) && (mayCount || status !== 'authed') ? <OutboundStrip address={path} state={pipeline} /> : undefined)}
        host={<OrderModalHost />}
      >
        {children}
      </AreaShell>
    </PipelineContext.Provider>
  )
}
