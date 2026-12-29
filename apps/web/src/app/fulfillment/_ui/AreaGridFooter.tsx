'use client'

/**
 * ISR v2 (P2 §1a, Addendum 1) — the ONE footer under a Fulfillment area grid:
 *
 *   "1–50 of 63"  ·  pager  ·  Rows per page 25 / 50 / 100 / 200  ·  "?" (the keys) at the far right
 *
 *   <AreaGridFooter offset={0} pageSize={50} total={63} onPage={setOffset} onPageSize={setPageSize} hints={keyHints} />
 *
 * Drawn by the DS `GridSheetFooter` (GridFooterStrip + the pager's Pagination / "Rows per page" + GridKeyHint), so it
 * looks like the Outbound sheets. Like there, the pager shows only when there is more than one page, and a phone gets
 * 44 px page buttons and no key hint. `hints`: the page's keys, printed the Outbound way (`_lib/keyHintWords.ts`); the "?"
 * window of the app shows them too.
 */
import { useNarrow } from '@/design-system/components'
import { GridSheetFooter, type KeyHint } from '@/design-system/grid'
import { withLetters } from '@/lib/list-letters'
import { usePageKeys } from '@/lib/page-keys'
import { NOT_READ } from '../_lib/readErrorWords'

const PAGE_SIZES = [25, 50, 100, 200] as const

export interface AreaGridFooterProps {
  /** The first row shown, 0-based. */
  offset: number
  pageSize: number
  /** All matching rows; null = not read yet (the count reads "—"). */
  total: number | null
  /** Called with the new offset (the first row of the picked page). */
  onPage: (offset: number) => void
  /** Called with the new rows per page (the page goes back to the first rows). */
  onPageSize: (size: number) => void
  /** The keys the "?" shows. Left out: no key hint. */
  hints?: readonly KeyHint[] | null
}

const n = (v: number) => v.toLocaleString('en-GB')

/** "1–50 of 63"; "0 of 0" when nothing matches; "—" when not read. */
export function rangeWords(offset: number, pageSize: number, total: number | null): string {
  if (total == null || !Number.isFinite(total)) return NOT_READ
  if (total <= 0) return '0 of 0'
  const first = Math.min(offset, total - 1) + 1
  const last = Math.min(offset + pageSize, total)
  return `${n(first)}–${n(last)} of ${n(total)}`
}

export function AreaGridFooter({ offset, pageSize, total, onPage, onPageSize, hints }: AreaGridFooterProps) {
  const narrow = useNarrow()
  usePageKeys(hints)
  const pageCount = Math.max(1, Math.ceil((total ?? 0) / pageSize))
  return (
    <GridSheetFooter
      count={rangeWords(offset, pageSize, total)}
      hints={hints && withLetters(hints)}
      touch={narrow}
      pager={{
        page: Math.floor(offset / pageSize) + 1,
        pageCount,
        pageSize,
        pageSizes: PAGE_SIZES,
        onPage: (page) => onPage((page - 1) * pageSize),
        onPageSize,
      }}
    />
  )
}
