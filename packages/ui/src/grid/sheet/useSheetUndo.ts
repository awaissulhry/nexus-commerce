import { useCallback, useMemo, useRef } from 'react'
import type { GridApi } from 'ag-grid-community'
import type { CellSaveTracker } from '../editors/roundTrip'
import type { SheetCellOutcome, SheetWriter } from '../editors/sheetWriter'

import { operationFence } from './sheetOperation'
import { HISTORY_ONLY, isInheritValue, routeHistoryValues, SheetUndoHistory, undoShortcut, writeHistoryValues, type ApplyCellValues, type SheetCellChange, type SheetInheritValue } from './sheetUndo'
import { movedValueOf } from './sheetStamps'

/** Puts one cell back to what it inherits (G3): the scope shows the inherited value and saves the reset with `intent`. */
export type ResetCellBack = (rowId: string, colId: string, before: SheetInheritValue, onOutcome: (outcome: SheetCellOutcome) => void) => void

/** A reset the sheet makes (the cell menu, Delete → Reset, a bulk "Use base price"): one cell's own value goes. */
export interface SheetResetRecord {
  rowId: string
  colId: string
  intent: 'reset' | 'reset-list'
  /** The cell as it is now, with its own value. */
  cell: unknown
}

/**
 * The undo's operation fence (`operation(run)`: ONE step, ONE save), and how a reset joins it (`recordReset`): the step
 * holds the cell's own value as its "before" and the inheritance as its "after", so ⌘Z puts the own value back (through
 * the grid, like a typed edit) and ⌘⇧Z resets again (the scope's `resetCell`). It returns the writer's `onOutcome` for the
 * reset: a reset the server did not store leaves the history.
 */
export type SheetOperation = ((run: () => void) => void) & {
  recordReset?: (reset: SheetResetRecord) => (outcome: SheetCellOutcome) => void
}

export interface SheetUndoOptions {
  /** The scope's save marks: an edit over a refused or unanswered one takes its "before" from what the server holds. */
  tracker?: Pick<CellSaveTracker, 'get'>
  /** The scope's reset of one cell; without it an inherited "before" is written back as its plain value. */
  resetCell?: ResetCellBack
}

/**
 * The sheet's undo, wired: a history that survives the sheet's re-reads (`sheetUndo.ts`), ⌘Z / ⌘⇧Z on a focused cell,
 * and the grid's operation events as ONE fence for both the history (one step) and the writer (one save).
 */
export function useSheetUndo<Row>(writer: SheetWriter<Row>, getGridApi: () => GridApi<Row> | null, options: SheetUndoOptions = {}) {
  const history = useMemo(() => new SheetUndoHistory(), [])
  const live = useRef(options)
  live.current = options
  /* bulk-1d — the cells a reset was recorded for, and what each followed when its reset was last undone. */
  const resetsMade = useRef(new Set<string>())
  const followed = useRef(new Map<string, { value: unknown; cell: unknown }>())

  /* Each value goes back through the grid, so it takes the typed-edit road (write gate, formula check, save); the
     writer fence around them makes the whole step ONE request. Rows the sheet no longer holds are skipped.
     🔴 AG reports `cellValueChanged` AFTER the current turn (only fillStart/pasteStart are synchronous, AG 36.1), so
     the fence closes on the next turn — after the grid has reported every change — and the source names the change
     (`undo` / `redo`) so `record` can tell it from an operator's edit.
     G3 — an inherited "before" is not a value: the scope resets the cell (one reset per list and row), in the same fence. */
  const apply = useCallback<ApplyCellValues>((values, direction) => {
    const api = getGridApi()
    if (!api || api.isDestroyed()) return
    /* bulk-1d — an undo of a reset: what the cell follows now (value and provenance) is what a redo shows again. */
    if (direction === 'undo') for (const { rowId, colId, value } of values) {
      const key = `${rowId}::${colId}`
      if (isInheritValue(value) || !resetsMade.current.has(key)) continue
      const node = api.getRowNode(rowId)
      if (!node) continue
      const cell = (node.data as { values?: Record<string, unknown> } | undefined)?.values?.[colId]
      followed.current.set(key, { value: api.getCellValue({ rowNode: node, colKey: colId }), cell })
    }
    writer.beginOperation()
    try {
      const { resetCell, tracker } = live.current
      writeHistoryValues(api, routeHistoryValues(values, resetCell && (({ rowId, colId, value }) => {
        // What the cell shows now is what the server holds, unless an earlier edit of it is unsettled (`edit`).
        const node = api.getRowNode(rowId)
        const shown = node ? api.getCellValue({ rowNode: node, colKey: colId }) : undefined
        resetCell(rowId, colId, value, history.edit({ rowId, colId, before: shown, after: value }, unconfirmed(tracker, rowId, colId), false))
      })), direction)
    } finally {
      setTimeout(() => writer.endOperation(), 0)
    }
  }, [writer, getGridApi, history])

  /** True when the key was an undo/redo and was handled. An open editor keeps its own text undo. */
  const onKeyDown = useCallback((event: Event | null | undefined): boolean => {
    const key = event as KeyboardEvent | null | undefined
    if (!key || typeof key.key !== 'string') return false
    const action = undoShortcut(key)
    if (!action || (getGridApi()?.getEditingCells().length ?? 0) > 0) return false
    key.preventDefault()
    if (action === 'undo') history.undo(apply)
    else history.redo(apply)
    return true
  }, [history, apply, getGridApi])

  /** An operator's edit (never the undo's or redo's own write-back, which AG reports later with that source). */
  const record = useCallback((change: SheetCellChange, source?: string) => {
    if (source === 'undo' || source === 'redo') return
    history.record(change)
  }, [history])

  /**
   * G2 — an edit about to be saved: recorded with what the server holds as its "before", and kept only if the save
   * stores it. Returns the writer's `onOutcome` for it. An undo's or redo's own write-back is no step, but what it stores
   * is the next edit's "before".
   */
  const edit = useCallback((change: SheetCellChange, source?: string) => {
    const replay = source === 'undo' || source === 'redo'
    /* Field stamps (re-review of #611) — a cell refused because its field moved: the server holds the value its mark
       names, read from the cell the grid holds when the ledger asks (`sheetStamps.ts` `movedValueOf`). */
    const serverValue = () => {
      const data = getGridApi()?.getRowNode(change.rowId)?.data as { values?: Record<string, unknown> } | undefined
      return movedValueOf(data?.values?.[change.colId])
    }
    return history.edit(change, unconfirmed(live.current.tracker, change.rowId, change.colId), !replay, serverValue)
  }, [history, getGridApi])

  /**
   * G2 — an edit that never reached the writer and was not stored (dropped while formulas loaded, a refused formula
   * save): no step, but the next edit of the cell takes `before` — what the server holds — as its "before".
   */
  const unsaved = useCallback((change: SheetCellChange) => { history.unsaved(change) }, [history])

  /**
   * P1 — the sheet's own multi-cell writes (Clear on Delete, Set every row…) as ONE undo step and ONE save, exactly like
   * the grid's fill and paste: `run` writes through the grid (`setDataValue`), and the fence closes on the next turn,
   * after AG has reported every change.
   */
  const fence = useCallback((run: () => void) => {
    writer.beginOperation()
    history.begin()
    try {
      run()
    } finally {
      setTimeout(() => { history.end(); writer.endOperation() }, 0)
    }
  }, [writer, history])

  /**
   * bulk-1d — a reset as a step of the open operation: "before" is the value the cell shows now (its own), "after" the
   * inheritance. What it inherits is known only once the reset is saved and read, so the "after" reads it when the step
   * is undone (`apply`) — what a redo then shows until the sheet reads the cell again.
   */
  const recordReset = useCallback((reset: SheetResetRecord) => {
    const api = getGridApi()
    const node = api?.getRowNode(reset.rowId)
    const before = api && node ? api.getCellValue({ rowNode: node, colKey: reset.colId }) : undefined
    const key = `${reset.rowId}::${reset.colId}`
    resetsMade.current.add(key)
    const after: SheetInheritValue = Object.freeze({
      [HISTORY_ONLY]: true as const,
      kind: 'sheet-inherit' as const,
      intent: reset.intent,
      list: null,
      get value() { return followed.current.get(key)?.value },
      get cell() { return followed.current.get(key)?.cell ?? reset.cell },
    })
    return history.edit({ rowId: reset.rowId, colId: reset.colId, before, after }, unconfirmed(live.current.tracker, reset.rowId, reset.colId))
  }, [history, getGridApi])

  const operation = useMemo<SheetOperation>(() => Object.assign((run: () => void) => fence(run), { recordReset }), [fence, recordReset])

  /* The grid's fill / paste / range-delete events open ONE step and ONE save together. AG's own undo is off (it forgets
     everything on each re-read); ⌘Z is handled by `onKeyDown` instead. */
  const gridProps = useMemo(() => ({
    undoRedoCellEditing: false,
    ...operationFence({
      beginOperation: () => { writer.beginOperation(); history.begin() },
      endOperation: () => { history.end(); writer.endOperation() },
    }),
  }), [writer, history])

  return { history, record, edit, unsaved, onKeyDown, gridProps, operation }
}

/** The cell shows an edit the server did not store: refused, or no answer came. */
function unconfirmed(tracker: SheetUndoOptions['tracker'], rowId: string, colId: string): boolean {
  const state = tracker?.get(rowId, colId)?.state
  return state === 'refused' || state === 'unknown'
}
