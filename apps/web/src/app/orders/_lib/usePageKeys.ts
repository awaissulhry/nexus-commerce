'use client'

/**
 * The keys that the foot of a list promises: J and K move, Enter opens, X ticks, "/" searches (the app says it, the page puts the
 * focus into its own search). They rest while a person types and while a window is open: the window has its own J and K.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { GridApi, NexusGridProps } from '@/design-system/grid'

/** A key of one list only: what it does with the row in focus; true = it did something. */
export type OwnKey<T> = (key: string, row: T | null) => boolean
function useListKeys<T>(grid: RefObject<GridApi<T> | null>, search: RefObject<HTMLInputElement | null>, open: (row: T) => void, own?: OwnKey<T>): void {
  const doer = useRef(open)
  const mine = useRef(own)
  useEffect(() => { doer.current = open; mine.current = own })
  useEffect(() => {
    const move = (by: number) => {
      const api = grid.current
      const count = api?.getDisplayedRowCount() ?? 0
      if (!api || !count) return
      const at = api.getFocusedCell()
      const index = Math.max(0, Math.min(count - 1, at ? at.rowIndex + by : 0))
      const column = at?.column ?? api.getAllDisplayedColumns()[1]
      api.ensureIndexVisible(index)
      if (column) api.setFocusedCell(index, column)
    }
    const press = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || target?.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]') || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const api = grid.current
      const at = api?.getFocusedCell()
      const node = api && at ? api.getDisplayedRowAtIndex(at.rowIndex) : null
      if (event.key === 'j') move(1)
      else if (event.key === 'k') move(-1)
      else if (event.key === 'Enter' && node?.data && !target?.closest('a, button')) doer.current(node.data)
      else if (event.key === 'x' && node) node.setSelected(!node.isSelected())
      else if (!mine.current?.(event.key, node?.data ?? null)) return
      event.preventDefault()
    }
    const find = () => { search.current?.focus(); search.current?.select() }
    window.addEventListener('keydown', press)
    window.addEventListener('nexus:focus-search', find)
    return () => { window.removeEventListener('keydown', press); window.removeEventListener('nexus:focus-search', find) }
  }, [grid, search])
}

/** After the paint: before it, the grid does not know its own new room yet. A column a person sized keeps its width. */
function shareRoom<T>(api: GridApi<T>): void {
  if (api.isDestroyed()) return
  const state = api.getAllDisplayedColumns().flatMap((column) => (column.getFlex() ? [{ colId: column.getColId(), flex: column.getFlex() }] : []))
  if (state.length) api.applyColumnState({ state })
}

/**
 * What the three lists share: the ticked rows, a press on a row that opens it (not one on a button, a link or a tick), and the keys.
 * The handlers keep their identity: AG Grid builds its columns again for a new one.
 */
export function useListGrid<T extends { id: string }>(search: RefObject<HTMLInputElement | null>, open: (row: T) => void, own?: OwnKey<T>) {
  const grid = useRef<GridApi<T> | null>(null)
  const [ticked, setTicked] = useState<string[]>([])
  const doer = useRef(open)
  useEffect(() => { doer.current = open })
  useListKeys(grid, search, open, own)
  const clear = useCallback(() => { grid.current?.deselectAll(); setTicked([]) }, [])
  const on = useMemo<Pick<NexusGridProps<T>, 'onGridReady' | 'onSelectionChanged' | 'onRowClicked' | 'onColumnResized' | 'onFirstDataRendered'>>(() => ({
    onGridReady: (event) => { grid.current = event.api },
    onSelectionChanged: (event) => setTicked(event.api.getSelectedRows().map((row) => row.id)),
    // The column of buttons takes the width of its widest row; the columns that share the rest have to share again then.
    onColumnResized: (event) => { if (event.finished && event.source === 'api' && event.column?.getColId() === 'actions') window.setTimeout(shareRoom, 0, event.api) },
    onFirstDataRendered: (event) => { window.setTimeout(shareRoom, 60, event.api) },
    onRowClicked: (event) => { if (event.data && !(event.event?.target as HTMLElement | null)?.closest?.('a, button, input, [role="checkbox"]')) doer.current(event.data) },
  }), [])
  return { ticked, setTicked, clear, on }
}
