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
 * `phoneTouch` (Outbound v2 round 2, L3): at ≤ 760 px every DS control in the frame — and in the DS overlays it opens —
 * takes its 44 px touch target (`lib/phoneTouch.tsx`). Off by default.
 *
 * App-free: the app builds the subheader (its navigation, crumbs, router and permissions) and passes it in.
 * `[data-area-frame]` marks the root, so an area's layout can tell a page that renders the frame from one that does not;
 * `name` is its value, so one app's stylesheet can tell its own area frames from the others.
 */
import { forwardRef, useRef, type ReactNode } from 'react'
import { PHONE_TOUCH_CLASS, PhoneTouchProvider } from '../lib/phoneTouch'
import { sheetDockStyle, useSheetDock, useSheetDockEnd } from './sheetDock'

export type AreaFrameKind = 'page' | 'sheet'

export interface AreaFrameProps {
  /** The area's band: its `WorkspaceSubheader` with the page's header. */
  subheader: ReactNode
  /** `page` (default) or `sheet`: see the file comment. */
  kind?: AreaFrameKind
  /** The value of the root's `data-area-frame` (ISR v2 D8), for an app rule on these pages only. Default: empty, as before. */
  name?: string
  /** Phone touch sizes for every DS control in the frame and its overlays (≤ 760 px): see the file comment. */
  phoneTouch?: boolean
  /** `page` only: `tight` keeps the 16 px inset of a sheet at every width (Outbound ruling R-V6: one page inset). */
  inset?: 'default' | 'tight'
  /**
   * ISR v2 (Stock board S00P): the area's phone bottom bar (a DS `BottomBar`), drawn after the page. Under 720 px the
   * frame keeps its last content clear of the fixed bar. Absent: as before.
   */
  bottomBar?: ReactNode
  children?: ReactNode
}

export const AreaFrame = forwardRef<HTMLDivElement, AreaFrameProps>(function AreaFrame({ subheader, kind = 'page', name = '', phoneTouch = false, inset = 'default', bottomBar, children }, ref) {
  const band = useRef<HTMLDivElement>(null)
  const dock = useSheetDock(band, kind === 'sheet')
  const end = useSheetDockEnd(band, kind === 'sheet')
  return (
    <PhoneTouchProvider value={phoneTouch}>
      <div ref={ref} className={['nds-area-frame', phoneTouch ? PHONE_TOUCH_CLASS : '', bottomBar != null ? 'has-bottombar' : ''].filter(Boolean).join(' ')} data-area-frame={name}>
        {kind === 'sheet' ? <div ref={band} className="nds-area-frame-band">{subheader}</div> : subheader}
        <div className={kind === 'sheet' ? 'nds-area-frame-sheet' : inset === 'tight' ? 'nds-area-frame-content tight' : 'nds-area-frame-content'}
          style={kind === 'sheet' ? sheetDockStyle(dock, end) : undefined}>{children}</div>
        {bottomBar}
      </div>
    </PhoneTouchProvider>
  )
})
