'use client'

/**
 * The verbs for the ticked rows in the bulk sheet's toolbar (board "Edit in bulk": Edit… · Find and replace…; the toolbar
 * draws Clear itself). Lane BO-BULK owns this file from BULK-1 on: its Edit… window (the studio's bulk Edit dialog, fed
 * by `catalogueBulkSource`, contract C8) writes through `apply` — one save, one ⌘Z — like find and replace does.
 * PAGE-3 adds Publish… on a channel scope.
 */
import { Button } from '@/design-system/primitives'
import type { SheetCellChange } from '@/design-system/grid/sheet/sheetUndo'
import type { SheetColumn, StudioRow } from '@/app/products/[id]/edit/_studio/sheet/master/types'
import type { ChannelSheetRow, SheetColumn as ChannelColumn } from '@/app/products/[id]/edit/_studio/sheet/channel/types'

/** A row of the sheet on screen: the Shared product's, or a channel view's (PAGE-3). */
export type BulkRow = StudioRow | ChannelSheetRow
export type BulkColumn = SheetColumn | ChannelColumn

export interface BulkActionsProps {
  scope: 'master' | 'channel'
  /** The ticked rows (rows on this page only: the words say so). */
  rows: readonly BulkRow[]
  /** Every row on this page, for "Set 9 of 12". */
  pageRows: readonly BulkRow[]
  /** The sheet's columns: the Edit window's fields come from these. */
  columns: readonly BulkColumn[]
  /** Writes a set of cells as ONE operation (one save, one ⌘Z): the path find and replace writes through. */
  apply: (changes: SheetCellChange[]) => void
  /** Opens or closes the find and replace panel under the bar. */
  onFindReplace?: () => void
  findReplaceOpen?: boolean
}

/** ⛔ KEEP until BULK-1: Edit… is held with its reason, never hidden and never a button that does nothing. */
export const EDIT_HELD = 'The Edit window comes in the next step. Until then, type, fill or paste in the cells.'

export function BulkActions({ onFindReplace, findReplaceOpen }: BulkActionsProps) {
  return (
    <>
      {/* ⛔ KEEP — BO-BULK replaces this held button with the Edit… window (BULK-1). */}
      <Button size="sm" heldReason={EDIT_HELD}>Edit…</Button>
      {onFindReplace && <Button size="sm" active={findReplaceOpen} aria-expanded={findReplaceOpen} onClick={onFindReplace}>Find and replace…</Button>}
    </>
  )
}
