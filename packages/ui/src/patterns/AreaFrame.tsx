'use client'

/**
 * The frame of an area's page (moved from Bulk operations' frame, Stock UI PR 0, 2026-12-09): the area's subheader band
 * (a `WorkspaceSubheader`, NOT pinned, with the page's `PageHeader` in it) on top, then the page's own content.
 *
 *   <AreaFrame subheader={<WorkspaceSubheader … />}>…</AreaFrame>
 *   <AreaFrame kind="sheet" subheader={…}><GridSheet … /></AreaFrame>
 *
 * `kind`: `page` (default: 26 px top, 54 px sides and bottom; 16 px on a phone) or `sheet` (full width, no padding: the
 * band stays pinned at the top of the app's scroll container while the page scrolls, and the DS sheet docks under it —
 * Owner D16: the page's head scrolls away, and once the sheet's toolbar meets the band both stay in view and the sheet has
 * the whole height below the band). The dock is measured (`useSheetDock`) and stamped on the sheet's slot as
 * `--nds-grid-sheet-dock` (`sheetDockStyle`), with the room kept under the app's scroll container (the Ask AI strip,
 * `useSheetDockEnd`) as `--nds-grid-sheet-dock-end`.
 *
 * App-free: the app builds the subheader (its navigation, crumbs, router and permissions) and passes it in.
 * `[data-area-frame]` marks the root, so an area's layout can tell a page that renders the frame from one that does not.
 */
import { forwardRef, useRef, type ReactNode } from 'react'
import { sheetDockStyle, useSheetDock, useSheetDockEnd } from './sheetDock'

export type AreaFrameKind = 'page' | 'sheet'

export interface AreaFrameProps {
  /** The area's band: its `WorkspaceSubheader` with the page's header. */
  subheader: ReactNode
  /** `page` (default) or `sheet`: see the file comment. */
  kind?: AreaFrameKind
  children?: ReactNode
}

export const AreaFrame = forwardRef<HTMLDivElement, AreaFrameProps>(function AreaFrame({ subheader, kind = 'page', children }, ref) {
  const band = useRef<HTMLDivElement>(null)
  const dock = useSheetDock(band, kind === 'sheet')
  const end = useSheetDockEnd(band, kind === 'sheet')
  return (
    <div ref={ref} className="nds-area-frame" data-area-frame="">
      {kind === 'sheet' ? <div ref={band} className="nds-area-frame-band">{subheader}</div> : subheader}
      <div className={kind === 'sheet' ? 'nds-area-frame-sheet' : 'nds-area-frame-content'}
        style={kind === 'sheet' ? sheetDockStyle(dock, end) : undefined}>{children}</div>
    </div>
  )
})
