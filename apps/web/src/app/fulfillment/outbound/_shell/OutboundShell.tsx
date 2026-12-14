'use client'

/**
 * The frame of every Outbound page (Outbound v2 P1 §2a; board O01FrameMenu). `layout.tsx` wraps every page in it.
 *
 * The DS `AreaFrame` with the area's `WorkspaceSubheader` band (pattern: Bulk operations' frame): the menu is ONE button
 * right before the page title that opens the area's pages as a drawer, and the page's PageHeader — crumbs, title,
 * subtitle, actions — is drawn inside the band. Menu rows, crumbs, title and frame kind all come from the route table
 * (`_lib/outboundRoutes.ts`), so the server draws the right frame before the page says anything.
 *
 * Pages never draw their own header: they render `<OutboundFrame title subtitle actions kind crumb>`, which hands the
 * header to this shell through context.
 *
 * `kind`: `page` (26 px top, 54 px sides, 16 px on a phone) or `sheet` (full width; the band stays pinned while the page
 * scrolls and the DS sheet docks under it). Default: the route table's frame for the address.
 *
 * The order popup (`?order=&parcel=`) is mounted here once, for every page (`OrderModalHost`).
 *
 * Visual pass (P1 §1, boards V01): the pipeline strip sits in the band under the header on every page but FBA and the
 * pack station; its one read (`useOutboundPipeline`) also gives the menu counts.
 */
import {
  createContext, useContext, useLayoutEffect, useRef, useState,
  type Dispatch, type ReactNode, type SetStateAction,
} from 'react'
// The address WITH its /w/<business> prefix: the panel's native links must keep the business when copied or opened in a
// new tab (as the Reviews and Bulk operations shells). Everything else uses @/lib/workspaces/*.
import { usePathname as useAddressPathname, useSearchParams } from 'next/navigation'
import { AreaFrame, PageHeader, WorkspaceSubheader } from '@/design-system/patterns'
import { Breadcrumbs } from '@/design-system/patterns/shell'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { useAreaChrome, useAreaNavigate } from '@/lib/workspaces/useAreaChrome'
import { outboundFrame } from '../_lib/outboundRoutes'
import { OrderModalHost } from '../_ui/OrderModalHost'
import { OUTBOUND_ROOT, OUTBOUND_SUBTITLE, OUTBOUND_TITLE, outboundCrumbTrail, outboundTitle } from './outbound-nav'
import { buildOutboundNavigation } from './outbound-navigation'
import { PipelineStrip } from './PipelineStrip'
import { showsStrip, type OutboundPipelineBody } from './pipelineStripModel'
import { useOutboundPipeline } from './useOutboundPipeline'

export interface OutboundFrameProps {
  /** The page's title. Default: its row's label (what a loading page shows). */
  title?: ReactNode
  subtitle?: ReactNode
  /** The page's own actions, at the right of its header. */
  actions?: ReactNode
  /** `page` or `sheet`: see the file comment. Default: the route table's frame for the address. */
  kind?: 'page' | 'sheet'
  /** The last crumb of a page under a row, when the page knows better (the order number on the pack station). */
  crumb?: string
  children?: ReactNode
}

type FrameHeader = Omit<OutboundFrameProps, 'children'>

const FrameContext = createContext<Dispatch<SetStateAction<FrameHeader | null>> | null>(null)

/** The shell's one pipeline reading, for a page that draws a part of it (Pack home's "Packed, no label"); null until read. */
const PipelineContext = createContext<OutboundPipelineBody | null>(null)
export function useOutboundPipelineReading(): OutboundPipelineBody | null {
  return useContext(PipelineContext)
}

/** A page's header and room, handed to the Outbound shell. Renders its children as they are. */
export function OutboundFrame({ title, subtitle, actions, kind, crumb, children }: OutboundFrameProps) {
  const setFrame = useContext(FrameContext)
  // Every render: the actions are live (a toggle's state, a count). The shell's children are the same element, so the
  // shell's re-render does not render this page again.
  useLayoutEffect(() => { setFrame?.({ title, subtitle, actions, kind, crumb }) })
  useLayoutEffect(() => () => setFrame?.(null), [setFrame])
  return <>{children}</>
}

export function OutboundShell({ children }: { children?: ReactNode }) {
  const pathname = useAddressPathname() ?? OUTBOUND_ROOT
  const query = useSearchParams()?.toString() ?? ''
  const address = query ? `${pathname}?${query}` : pathname
  const path = withoutWorkspace(address)
  const { status, has } = useAuth()
  const root = useRef<HTMLDivElement>(null)
  const chrome = useAreaChrome(root)
  const navigate = useAreaNavigate()
  const pipeline = useOutboundPipeline(status === 'authed')
  const [frame, setFrame] = useState<FrameHeader | null>(null)

  const subheader = (
    <WorkspaceSubheader
      chrome={chrome}
      navigationLabel="Outbound navigation"
      rowSize="roomy"
      title={OUTBOUND_TITLE}
      subtitle={OUTBOUND_SUBTITLE}
      groups={buildOutboundNavigation(address, status === 'authed' ? has : undefined, pipeline.counts)}
      onNavigate={navigate}
      header={
        <PageHeader
          eyebrow={<Breadcrumbs items={outboundCrumbTrail(path, frame?.crumb)} LinkComponent={Link} />}
          title={frame?.title ?? outboundTitle(path)}
          subtitle={frame?.subtitle}
          actions={frame?.actions}
          phoneCompact
        />
      }
      tabs={showsStrip(path) ? <PipelineStrip address={path} state={pipeline} /> : undefined}
    />
  )

  return (
    <FrameContext.Provider value={setFrame}>
      <PipelineContext.Provider value={pipeline.pipeline}>
        <AreaFrame ref={root} kind={frame?.kind ?? outboundFrame(path)} subheader={subheader} phoneTouch inset="tight">
          {children}
          <OrderModalHost />
        </AreaFrame>
      </PipelineContext.Provider>
    </FrameContext.Provider>
  )
}
