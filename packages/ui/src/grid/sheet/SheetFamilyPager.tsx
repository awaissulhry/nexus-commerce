'use client'

/**
 * The product sheet's family pager (Bulk operations DS-4, 2026-12-08) — the DS `GridPager` with families per page, its own
 * bar between the grid and the status strip (board "Edit in bulk"). Held, never disabled, while a save is still on its
 * way (read from the sheet's save status store): a new page would drop the edits' undo and their marks.
 */
import { useSyncExternalStore } from 'react'

import { GridPager } from '../toolbars/GridPager'
import { FAMILY_PAGE_SIZES, FAMILY_PAGER_HOLD, familyRangeLabel } from './sheetPagerModel'
import type { SheetSaveStatusStore } from './sheetSaveStatusStore'

export interface SheetFamilyPagerProps {
  /** 1-based. */
  page: number
  pageCount: number
  /** Families per page: 10 · 25 · 50 · 100. */
  pageSize: number
  onPage: (page: number) => void
  onPageSize: (size: number) => void
  /** How many families match in all (the read's `page.families`) — the line's "of N". */
  families: number
}

const noSubscription = () => () => undefined
const noPendingWrite = () => false

export function SheetFamilyPager({ saveStatus, ...p }: SheetFamilyPagerProps & { saveStatus?: SheetSaveStatusStore }) {
  const pending = useSyncExternalStore(saveStatus?.subscribe ?? noSubscription, saveStatus?.getPendingWrite ?? noPendingWrite, saveStatus?.getPendingWrite ?? noPendingWrite)
  return (
    <GridPager
      unit="families"
      page={p.page}
      pageCount={p.pageCount}
      pageSize={p.pageSize}
      pageSizes={FAMILY_PAGE_SIZES}
      onPage={p.onPage}
      onPageSize={p.onPageSize}
      heldReason={pending ? FAMILY_PAGER_HOLD : null}
      left={<span className="nds-cell-muted">{familyRangeLabel(p.page, p.pageSize, p.families)}</span>}
    />
  )
}
