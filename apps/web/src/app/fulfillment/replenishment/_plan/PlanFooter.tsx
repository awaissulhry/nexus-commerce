'use client'

/**
 * Plan — the grid footer of the three lists (boards R11, R12, R13): the shared area footer's form (DS `GridSheetFooter`:
 * the count, the pager and "Rows per page" when there is more than one page) with the board's words after the count:
 * "1–3 of 3 scenarios · a scenario never changes a real suggestion, PO or rule".
 */
import { useNarrow } from '@/design-system/components'
import { GridSheetFooter } from '@/design-system/grid'
import { rangeWords } from '../../_ui/AreaGridFooter'
import styles from './plan.module.css'

const PAGE_SIZES = [25, 50, 100, 200] as const

export interface PlanFooterProps {
  offset: number
  pageSize: number
  total: number
  /** The rows' noun, plural ("scenarios"). */
  noun: string
  /** The board's words after the count. */
  note: string
  onPage: (offset: number) => void
  onPageSize: (size: number) => void
}

export function PlanFooter({ offset, pageSize, total, noun, note, onPage, onPageSize }: PlanFooterProps) {
  const narrow = useNarrow()
  const foot = (
    <GridSheetFooter
      count={narrow ? `${rangeWords(offset, pageSize, total)} ${noun}` : `${rangeWords(offset, pageSize, total)} ${noun} · ${note}`}
      touch={narrow}
      pager={{
        page: Math.floor(offset / pageSize) + 1,
        pageCount: Math.max(1, Math.ceil(total / pageSize)),
        pageSize,
        pageSizes: PAGE_SIZES,
        onPage: page => onPage((page - 1) * pageSize),
        onPageSize,
      }}
    />
  )
  // The line of the footer never breaks: on a phone the words stand over it, all of them.
  return narrow ? <><p className={styles.footNote}>{note.charAt(0).toUpperCase() + note.slice(1)}</p>{foot}</> : foot
}
