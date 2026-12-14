'use client'

/**
 * ISR v2 W0-2 — the frame of every page of a fulfillment area (Outbound, Inbound, Stock, Replenishment), lifted from
 * Outbound v2's OutboundShell (board O01FrameMenu). Each area's `layout.tsx` wraps its pages in it.
 *
 * The DS `AreaFrame` with the area's `WorkspaceSubheader` band: the menu is ONE button right before the page title that
 * opens the area's pages as a drawer, and the page's PageHeader — crumbs, title, subtitle, actions — is drawn inside the
 * band. Menu rows, crumbs, title and frame kind all come from the area's route table (`areaRoutes.ts`), so the server
 * draws the right frame before the page says anything.
 *
 * Pages never draw their own header: they render `<AreaPage title subtitle actions kind crumb>`, which hands the header
 * to this shell through context.
 *
 * `kind`: `page` (26 px top, 54 px sides, 16 px on a phone) or `sheet` (full width; the band stays pinned while the page
 * scrolls and the DS sheet docks under it). Default: the route table's frame for the address.
 *
 * Slots: `strip` (under the header, in the band; given the workspace-free address), `host` (mounted once after the page:
 * the area's window host), `counts` (the menu counts).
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
import { buildAreaNavigation, type AreaCounts } from './areaNav'
import { areaTable, type AreaDef } from './areaRoutes'

export interface AreaPageProps {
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

type FrameHeader = Omit<AreaPageProps, 'children'>

const FrameContext = createContext<Dispatch<SetStateAction<FrameHeader | null>> | null>(null)

/** A page's header and room, handed to the area shell. Renders its children as they are. */
export function AreaPage({ title, subtitle, actions, kind, crumb, children }: AreaPageProps) {
  const setFrame = useContext(FrameContext)
  // Every render: the actions are live (a toggle's state, a count). The shell's children are the same element, so the
  // shell's re-render does not render this page again.
  useLayoutEffect(() => { setFrame?.({ title, subtitle, actions, kind, crumb }) })
  useLayoutEffect(() => () => setFrame?.(null), [setFrame])
  return <>{children}</>
}

export interface AreaShellProps<Id extends string, Group extends string, Count extends string> {
  area: AreaDef<Id, Group, Count>
  /** The menu counts; a row shows its count only above 0. */
  counts?: AreaCounts<Count>
  /** The band's strip under the header, for a (workspace-free) address; undefined: none. */
  strip?: (path: string) => ReactNode
  /** Mounted once after the page, on every page of the area (the window host). */
  host?: ReactNode
  children?: ReactNode
}

export function AreaShell<Id extends string, Group extends string, Count extends string>(
  { area, counts, strip, host, children }: AreaShellProps<Id, Group, Count>,
) {
  const pathname = useAddressPathname() ?? area.root
  const query = useSearchParams()?.toString() ?? ''
  const address = query ? `${pathname}?${query}` : pathname
  const path = withoutWorkspace(address)
  const { status, has } = useAuth()
  const root = useRef<HTMLDivElement>(null)
  const chrome = useAreaChrome(root)
  const navigate = useAreaNavigate()
  const [frame, setFrame] = useState<FrameHeader | null>(null)
  const table = areaTable(area)

  const subheader = (
    <WorkspaceSubheader
      chrome={chrome}
      navigationLabel={`${area.title} navigation`}
      rowSize="roomy"
      title={area.title}
      subtitle={area.subtitle}
      groups={buildAreaNavigation(area, address, status === 'authed' ? has : undefined, counts)}
      onNavigate={navigate}
      header={
        <PageHeader
          eyebrow={<Breadcrumbs items={table.crumbTrail(path, frame?.crumb)} LinkComponent={Link} />}
          title={frame?.title ?? table.title(path)}
          subtitle={frame?.subtitle}
          actions={frame?.actions}
          phoneCompact
        />
      }
      tabs={strip?.(path)}
    />
  )

  return (
    <FrameContext.Provider value={setFrame}>
      <AreaFrame ref={root} kind={frame?.kind ?? table.frame(path)} subheader={subheader} phoneTouch inset="tight">
        {children}
        {host}
      </AreaFrame>
    </FrameContext.Provider>
  )
}
