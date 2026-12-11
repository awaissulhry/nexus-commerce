'use client'

/**
 * GDS — the ONE footer of a docked sheet page (Outbound v2 round 2, lead ruling L2, 2026-12-11): the count words, then
 * at the right the pager with "Rows per page" (only when there is more than one page) and the round `?` with the keys.
 *
 *   <GridCard dock toolbar={…} footer={
 *     <GridSheetFooter count="12 orders" hints={keyHints} touch={narrow}
 *       pager={{ page, pageCount, pageSize, pageSizes, onPage, onPageSize }} />
 *   }>
 *
 * Every docked page draws this one form (boards O02 / O05: "12 orders · ?"), never a bare `GridPager` or a pager-glyph
 * key hint. The count is the live region; the pager and the `?` sit beside it, never inside it (the GridSheet rule). A
 * phone (`touch`) draws no key hint (R-7) and 44 px page buttons.
 */
import { memo, type ReactNode } from 'react'

import { Listbox, Pagination } from '../../components'
import { GridFooterStrip } from './GridFooterStrip'
import { GridKeyHint } from './GridKeyHint'
import { GRID_PAGE_SIZES } from './GridPager'
import type { KeyHint } from './keyHintWords'

export interface GridSheetFooterPager {
  /** 1-based. */
  page: number
  pageCount: number
  pageSize: number
  onPage: (page: number) => void
  onPageSize: (size: number) => void
  /** The sizes "Rows per page" offers (default 50 · 100 · 200 · 500). One size (a read with a fixed page): no size control. */
  pageSizes?: readonly number[]
  /** The page cannot change now: page buttons and other sizes are HELD with this reason, never disabled. */
  heldReason?: string | null
}

export interface GridSheetFooterProps {
  /** The count words ("12 orders", "Reading…"): the strip's live region. */
  count: ReactNode
  /** The page's keys, shown by the round `?`. Left out (or a phone, `touch`): no key hint. */
  hints?: readonly KeyHint[] | null
  /** The pages. Drawn only when there is more than one page; "Rows per page" with them. */
  pager?: GridSheetFooterPager | null
  /** A phone: 44 px page buttons, no key hint. */
  touch?: boolean
  /** Words for the size control. Default "Rows per page". */
  perPageLabel?: string
}

export const GridSheetFooter = memo(function GridSheetFooter({ count, hints, pager, touch, perPageLabel = 'Rows per page' }: GridSheetFooterProps) {
  const paged = !!pager && pager.pageCount > 1
  const held = pager?.heldReason
  const sizes = pager?.pageSizes ?? GRID_PAGE_SIZES
  return (
    <GridFooterStrip className={['nds-grid-sheet-status', 'nds-grid-sheetfoot', touch ? 'touch' : ''].filter(Boolean).join(' ')}>
      <div className="nds-grid-sheet-status-live" role="status" aria-live="polite">
        <span>{count}</span>
      </div>
      <span className="nds-grid-footstrip-grow" />
      {paged && (
        <span className="nds-grid-sheetfoot-pages">
          <Pagination page={pager.page} pageCount={pager.pageCount} onPage={pager.onPage} heldReason={held} />
          {sizes.length > 1 && <span className="nds-grid-pager-rpp">
            {`${perPageLabel}:`}
            <Listbox
              width={84}
              options={sizes.map((n) => ({ value: String(n), label: String(n), ...(held && n !== pager.pageSize ? { heldReason: held } : {}) }))}
              value={String(pager.pageSize)}
              onChange={(v) => pager.onPageSize(Number(v))}
              ariaLabel={perPageLabel}
            />
          </span>}
        </span>
      )}
      {!touch && hints && hints.length > 0 && <GridKeyHint placement="sheet" hints={hints} />}
    </GridFooterStrip>
  )
})
