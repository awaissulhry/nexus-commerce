'use client'

/**
 * The verbs for the ticked rows in the bulk sheet's toolbar (board "Edit in bulk": Edit… · Find and replace…; the toolbar
 * draws Clear itself). Lane BO-BULK owns this file.
 *
 * Edit… opens the studio's bulk Edit window (`matrix/bulk/BulkEditDialog.tsx`, the SAME component the Matrix opens), fed
 * by `catalogueBulkSource` (contract C8). Its Apply counts what the change reaches once (SAFE-3, `bulkReach.ts`), asks
 * first above 200 live listings (board Win-confirm), refuses above the cap, then writes through `apply` — one save, one ⌘Z,
 * the road find and replace takes — and waits for each cell's answer (`runAndWait.ts`). The toast repeats the server's
 * counts. PAGE-3 adds Publish… on a channel scope.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { useActionConfirm } from '@/design-system/grid'
import { useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import type { CellSaveTracker } from '@/design-system/grid/editors/roundTrip'
import type { SheetCellChange } from '@/design-system/grid/sheet/sheetUndo'
import { useAuth } from '@/lib/auth/AuthProvider'
import type { SheetColumn, StudioRow } from '@/app/products/[id]/edit/_studio/sheet/master/types'
import type { ChannelSheetRow, SheetColumn as ChannelColumn } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import { BulkEditDialog } from '@/app/products/[id]/edit/_studio/matrix/bulk/BulkEditDialog'
import type { BulkFieldId, BulkResult } from '@/app/products/[id]/edit/_studio/matrix/bulk/types'
import type { SentNote } from '../_sheet/useCatalogueSheet'
import { countReach } from '../_sheet/catalogueSenders'
import type { ResetTarget } from '@/app/products/[id]/edit/_studio/sheet/sheetReset'
import { destinationLabel as publishDestinationLabel } from '@/app/products/_publication/dialog/outcome'
import { catalogueBulkSource, type RunReport } from './catalogueBulkSource'
import { channelBulkSource } from './channelBulkSource'
import { ReachRefused, channelReachUnits, confirmImpact, countChange, needsConfirm, overCapWords, reachUnits } from './bulkReach'
import { runAndWait } from './runAndWait'

/** A row of the sheet on screen: the Shared product's, or a channel view's (PAGE-3). */
export type BulkRow = StudioRow | ChannelSheetRow
export type BulkColumn = SheetColumn | ChannelColumn

/**
 * The scope's own rows and columns (PAGE-3): the Shared product's, or a channel view's — never mixed, so each side keeps
 * its exact types (the Edit window reads the Shared product's; on a channel view it is held).
 */
export type BulkActionsScope =
  | {
      scope: 'master'
      /** The ticked rows (rows on this page only: the words say so). */
      rows: readonly StudioRow[]
      /** Every row on this page, for "Set 9 of 12". */
      pageRows: readonly StudioRow[]
      /** The sheet's columns: the Edit window's fields come from these. */
      columns: readonly SheetColumn[]
    }
  | { scope: 'channel'; rows: readonly ChannelSheetRow[]; pageRows: readonly ChannelSheetRow[]; columns: readonly ChannelColumn[] }

export type BulkActionsProps = BulkActionsScope & {
  /** Writes a set of cells as ONE operation (one save, one ⌘Z): the path find and replace writes through. */
  apply: (changes: SheetCellChange[]) => void
  /** Opens or closes the find and replace panel under the bar. */
  onFindReplace?: () => void
  findReplaceOpen?: boolean
  /** The sheet's save marks: the Edit window waits for each cell's answer. Absent = Edit… is held. */
  tracker?: Pick<CellSaveTracker, 'get' | 'subscribe'>
  /** What the last operation sent (the page's send note): the window's result repeats it. */
  sent?: SentNote
  /** The scope's market and language (the reach count names them like the save). */
  market?: string
  locale?: string
  /** A channel view's channel and account (BULK-1b): the reach names the same marketplace context as its save. */
  channel?: string
  accountId?: string | null
  /** A channel view's one-save reset (the sheet control's): "Use base price". */
  reset?: (targets: ResetTarget[]) => Promise<void>
}

/** The Shared product's prices carry no currency; the studio shows them in euros (`bulkCurrency`'s own fallback). */
export const SHARED_CURRENCY = 'EUR'
export const EDIT_HELD_NO_TRACKER = 'The Edit window needs the sheet to finish loading.'
export const NOTHING_TICKED = 'Tick rows first'
export const EDIT_PERMISSION = 'You need "Edit products" to change products'
export const CANCELLED = 'You cancelled. Nothing was saved.'

const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const NO_ROWS: readonly StudioRow[] = []
const NO_COLUMNS: readonly SheetColumn[] = []
const NO_CHANNEL_ROWS: readonly ChannelSheetRow[] = []
const NO_CHANNEL_COLUMNS: readonly ChannelColumn[] = []

export function BulkActions(props: BulkActionsProps) {
  const { scope, rows, apply, onFindReplace, findReplaceOpen, tracker, sent, market, locale, channel, accountId, reset } = props
  const shared = props.scope === 'master' ? props : null
  const onChannel = props.scope === 'channel' ? props : null
  const pageRows = shared?.pageRows ?? NO_ROWS
  const columns = shared?.columns ?? NO_COLUMNS
  const { has } = useAuth()
  const { toast } = useToast()
  const confirm = useActionConfirm()
  const [open, setOpen] = useState(false)
  // The send note as it is now: read after the cells answered (the save sets it before it answers them).
  const sentRef = useRef(sent)
  sentRef.current = sent
  // The rows and columns as they are now, for the open window (a save's quiet re-read lands while it is open).
  const liveRef = useRef({ pageRows, columns })
  liveRef.current = { pageRows, columns }
  const channelRef = useRef({ pageRows: onChannel?.pageRows ?? NO_CHANNEL_ROWS, columns: onChannel?.columns ?? NO_CHANNEL_COLUMNS })
  channelRef.current = { pageRows: onChannel?.pageRows ?? NO_CHANNEL_ROWS, columns: onChannel?.columns ?? NO_CHANNEL_COLUMNS }

  const canEdit = has('products.edit')
  const canPrice = canEdit && has('products.price.edit')
  // Held in the Inbox order: no right → nothing ticked → none can take it (the window's own fields say why).
  const held = !canEdit ? EDIT_PERMISSION : rows.length === 0 ? NOTHING_TICKED
    : !tracker || !market || (scope === 'channel' ? !channel || !reset : !locale) ? EDIT_HELD_NO_TRACKER : null

  const gate = useCallback(async (field: BulkFieldId, changes: SheetCellChange[]) => {
    const { pageRows: rowsNow, columns: columnsNow } = liveRef.current
    const units = reachUnits(changes, rowsNow, columnsNow, market!, locale!)
    const answer = await countChange(units, rowsNow, countReach, `edit-${Date.now()}`)
    if (answer.overCap) throw new ReachRefused(overCapWords(answer))
    if (!needsConfirm(answer.sends)) return
    const products = new Set(changes.map((c) => c.rowId)).size
    if (!(await confirm.ask(confirmImpact(field, products, answer, new Date().toISOString())))) throw new Error(CANCELLED)
  }, [market, locale, confirm])

  /* A channel view: the reach always runs and the count is always shown; the > 200 confirm only for cells that push
     (eBay, Shopify). Amazon offer cells wait for Publish: no confirm, and the cap (queued live rows) never counts them. */
  const channelGate = useCallback(async (field: BulkFieldId, changes: SheetCellChange[], resets: boolean) => {
    const { pageRows: rowsNow, columns: columnsNow } = channelRef.current
    const units = channelReachUnits(changes, rowsNow, columnsNow, { channel: channel!, market: market!, accountId, locale }, resets)
    const answer = await countChange(units, rowsNow, countReach, `edit-${Date.now()}`)
    if (answer.overCap) throw new ReachRefused(overCapWords(answer))
    if (channel!.toUpperCase() === 'AMAZON' || !needsConfirm(answer.sends)) return
    const products = new Set(changes.map((c) => c.rowId)).size
    if (!(await confirm.ask(confirmImpact(field, products, answer, new Date().toISOString())))) throw new Error(CANCELLED)
  }, [channel, market, accountId, locale, confirm])

  const run = useCallback(async (changes: SheetCellChange[]): Promise<RunReport> => {
    const startedAt = Date.now()
    const sendsSince = (since: number) => { const note = sentRef.current; return note && note.at >= since ? note.sends : null }
    const report = await runAndWait(changes, apply, tracker!, sendsSince)
    // The send note renders a moment after the save answered: read it once more after that render.
    await nextTick()
    return { ...report, sends: report.sends ?? sendsSince(startedAt) }
  }, [apply, tracker])

  /* "Use base price": the cells' own reset, ONE save; each cell's answer as for a value. */
  const runReset = useCallback(async (targets: ResetTarget[]): Promise<RunReport> => {
    const startedAt = Date.now()
    const sendsSince = (since: number) => { const note = sentRef.current; return note && note.at >= since ? note.sends : null }
    const cells = targets.map((t) => ({ rowId: t.rowId, colId: t.colId, before: null, after: null }))
    const report = await runAndWait(cells, () => { void reset!(targets) }, tracker!, sendsSince)
    await nextTick()
    return { ...report, sends: report.sends ?? sendsSince(startedAt) }
  }, [reset, tracker])

  const source = useMemo(() => (open && held === null
    ? shared
      ? catalogueBulkSource({ ticked: shared.rows, pageRows, columns, currency: SHARED_CURRENCY, canEdit, canPrice, run, gate, live: () => liveRef.current })
      : onChannel
        ? channelBulkSource({
          channel: channel!, market: market!, where: publishDestinationLabel(channel!, market!), ticked: onChannel.rows, pageRows: onChannel.pageRows, columns: onChannel.columns,
          canEdit, canPrice, run, runReset, live: () => channelRef.current,
          gate: channelGate,
        })
        : null
    : null
  // The window keeps the rows it opened on: a re-read while it is open must not start it again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [open])

  const onApplied = (result: BulkResult) => toast(result.sentence, result.tone === 'success' ? 'success' : result.tone === 'warning' ? 'warning' : 'danger')

  return (
    <>
      <Button size="sm" heldReason={held ?? undefined} onClick={() => setOpen(true)}>Edit…</Button>
      {onFindReplace && <Button size="sm" active={findReplaceOpen} aria-expanded={findReplaceOpen} onClick={onFindReplace}>Find and replace…</Button>}
      {source && <BulkEditDialog open source={source} onClose={() => setOpen(false)} onApplied={onApplied} />}
      {confirm.element}
    </>
  )
}
