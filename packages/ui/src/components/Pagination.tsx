import { ChevronLeft, ChevronRight } from 'lucide-react'

export interface PaginationProps {
  page: number
  pageCount: number
  onPage: (page: number) => void
  className?: string
  /**
   * Bulk operations DS-4 (2026-12-08): the pages cannot change now (a save is still on its way). Every page button is
   * HELD with this reason — reachable, announced, no page change — never disabled. Omitted: the pager as before.
   */
  heldReason?: string | null
}

/** Windowed page list with first/last + current±1 and ellipses. */
function pageList(page: number, pageCount: number): Array<number | 'gap'> {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1)
  const wanted = [1, pageCount, page, page - 1, page + 1].filter((p) => p >= 1 && p <= pageCount)
  const sorted = Array.from(new Set(wanted)).sort((a, b) => a - b)
  const out: Array<number | 'gap'> = []
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push('gap')
    out.push(p)
  })
  return out
}

/** Pager (H10 `.h10-am-pager` look). Controlled via `page` / `onPage`. */
export function Pagination({ page, pageCount, onPage, className, heldReason }: PaginationProps) {
  /* Held: the button stays focusable and says why; a click does nothing (the DS Button's `heldReason` rule). */
  const held = (to: () => void) => heldReason
    ? { 'aria-disabled': true as const, 'aria-description': heldReason, onClick: () => undefined }
    : { onClick: to }
  return (
    <div className={`nds-pager${className ? ` ${className}` : ''}`}>
      <button type="button" className="nds-pgbtn" disabled={page <= 1} {...held(() => onPage(page - 1))} aria-label="Previous page">
        <ChevronLeft size={15} />
      </button>
      {pageList(page, pageCount).map((p, i) =>
        p === 'gap' ? (
          <span key={`gap-${i}`} className="nds-pgell">
            …
          </span>
        ) : (
          <button
            key={p}
            type="button"
            className={['nds-pgbtn', p === page ? 'on' : ''].filter(Boolean).join(' ')}
            aria-current={p === page ? 'page' : undefined}
            {...held(() => onPage(p))}
          >
            {p}
          </button>
        ),
      )}
      <button type="button" className="nds-pgbtn" disabled={page >= pageCount} {...held(() => onPage(page + 1))} aria-label="Next page">
        <ChevronRight size={15} />
      </button>
    </div>
  )
}
