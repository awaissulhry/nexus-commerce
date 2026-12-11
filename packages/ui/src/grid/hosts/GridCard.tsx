'use client'

/**
 * GDS — where a grid lives.
 *
 * `GridCard` — a PAGE host: the DS grid card (toolbar strip → grid → pager), the grid is
 * `autoHeight` and the page scrolls (decision 4). The card is a size container, so a toolbar's
 * selection cluster can adapt to the card's width with a container query instead of wrapping.
 *
 * `dock` (Outbound v2 sweep, Owner D16, 2026-12-11): the card of a SHEET page whose content scrolls above it and whose
 * band stays pinned (`AreaFrame kind="sheet"`). The card is then exactly the viewport below the band (the DS's measured
 * `--nds-grid-sheet-dock`, as `GridSheet`): scrolled to, its toolbar and column headers sit right under the band and the
 * rows scroll inside it. The grid inside takes the room with `fill` instead of `domLayout="autoHeight"`.
 *
 * `GridPanel` — a MODAL / DRAWER host: the same card, but the grid inside is bounded (the caller
 * passes `height`), because a dialog cannot hand scrolling to the page. The inventory editor is
 * the reference: strip → header → rows → totals row → footer strip, capped at 480.
 *
 * The grid itself never knows which host it is in — the card only removes the grid's own frame
 * (`grid.css`, `.nds-gridcard .nds-ag-wrap .ag-root-wrapper`).
 */
import { memo, type ReactNode } from 'react'

import { GridToastBoundary } from './GridToastBoundary'

export interface GridCardProps {
  /** The `GridToolbar` (or nothing). */
  toolbar?: ReactNode
  children: ReactNode
  /** `GridPager` on a page, `GridFooterStrip` in an editor. */
  footer?: ReactNode
  className?: string
  /**
   * Dock under the pinned band of a sheet page (see the file comment): the card's height is the viewport below the band,
   * the grid inside is `fill`. Off (default): the card grows with an `autoHeight` grid and the page scrolls, as before.
   */
  dock?: boolean
}

export const GridCard = memo(function GridCard({ toolbar, children, footer, className, dock = false }: GridCardProps) {
  return (
    <GridToastBoundary>
      <div className={['nds-gridcard', 'nds-grid-card', dock ? 'nds-grid-card-dock' : '', className].filter(Boolean).join(' ')}>
        {toolbar}
        {children}
        {footer}
      </div>
    </GridToastBoundary>
  )
})

export const GridPanel = memo(function GridPanel({ toolbar, children, footer, className }: Omit<GridCardProps, 'dock'>) {
  return (
    <GridToastBoundary>
      <div className={['nds-gridcard', 'nds-grid-panel', className].filter(Boolean).join(' ')}>
        {toolbar}
        {children}
        {footer}
      </div>
    </GridToastBoundary>
  )
})
