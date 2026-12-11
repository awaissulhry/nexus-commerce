'use client'

/**
 * GDS — the footer under a page grid: pages on the left of the control, rows per page on the
 * right, the Ad Manager's arrangement. Decision 4: a page grid is `autoHeight` and THIS is what
 * decides how tall it is — 50 / 100 / 200 / 500 rows, the page scrolls.
 *
 * Wire it to AG's pagination:
 *   <GridPager page={page} pageCount={pageCount} pageSize={pageSize}
 *              onPage={(n) => api.paginationGoToPage(n - 1)}
 *              onPageSize={(n) => { setPageSize(n); api.paginationGoToPage(0) }} />
 */
import { memo, type ReactNode } from 'react'

import { Listbox, Pagination } from '../../components'

export const GRID_PAGE_SIZES = [50, 100, 200, 500] as const
export const DEFAULT_GRID_PAGE_SIZE = 50

export interface GridPagerProps {
  /** 1-based. */
  page: number
  pageCount: number
  pageSize: number
  onPage: (page: number) => void
  onPageSize: (size: number) => void
  pageSizes?: readonly number[]
  /** Left slot — a count line ("Showing 1–50 of 1,204"), a hint. */
  left?: ReactNode
  /**
   * The count right of the grow, before the page buttons (Outbound v2 tracking, board O23: "5 uploads"): muted small
   * words, `.nds-grid-pager-count`. Left out, nothing is drawn there.
   */
  count?: ReactNode
  /**
   * What a page holds (Bulk operations DS-4, 2026-12-08): `rows` (default) or `families` — a product sheet that pages by
   * family and never splits one. Picks the size control's words.
   */
  unit?: 'rows' | 'families'
  /** Leave out "Rows per page" (Outbound v2 pick lists, board O11: the page buttons alone). Default: shown. */
  hidePageSize?: boolean
  /** The page cannot change now: page buttons and other sizes are HELD with this reason, never disabled. */
  heldReason?: string | null
  /** Touch size (a phone): the page buttons are 44 px targets. */
  touch?: boolean
}

const PER_PAGE: Record<NonNullable<GridPagerProps['unit']>, string> = { rows: 'Rows per page', families: 'Families per page' }

export const GridPager = memo(function GridPager({ page, pageCount, pageSize, onPage, onPageSize, pageSizes = GRID_PAGE_SIZES, left, count, unit = 'rows', heldReason, hidePageSize, touch }: GridPagerProps) {
  const perPage = PER_PAGE[unit]
  return (
    <div className={touch ? 'nds-grid-pager touch' : 'nds-grid-pager'}>
      {left}
      <span className="nds-grid-pager-grow" />
      {count != null && <span className="nds-grid-pager-count">{count}</span>}
      <Pagination page={page} pageCount={pageCount} onPage={onPage} heldReason={heldReason} />
      {!hidePageSize && <div className="nds-grid-pager-rpp">
        {`${perPage}:`}
        <Listbox
          width={84}
          options={pageSizes.map((n) => ({ value: String(n), label: String(n), ...(heldReason && n !== pageSize ? { heldReason } : {}) }))}
          value={String(pageSize)}
          onChange={(v) => onPageSize(Number(v))}
          ariaLabel={perPage}
        />
      </div>}
    </div>
  )
})
