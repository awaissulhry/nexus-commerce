'use client'

import { useEffect, useRef } from 'react'
import { gridScrollViewport, scrollGridTo, type GridApi } from '@/design-system/grid'
import { editorWish, opensEditor, scrollForEditor } from './editorRoom'

const HOST = '.nds-grid-sheet .ag-root-wrapper'
/** A locked cell opens nothing: the sheet stays where it is. */
const takesEditor = (cell: Element) => !cell.classList.contains('nds-cell-is-locked')
type AnyApi = Pick<GridApi, 'getFocusedCell' | 'getEditingCells' | 'getDisplayedColAfter' | 'getDisplayedLeftColumns' | 'isDestroyed'>

/**
 * Moves the sheet before an editor opens, so that it has its room (`editorRoom.ts`). It listens BEFORE the grid (capture):
 * the editor measures its cell when it mounts, so the scroll must have happened by then. Tab inside an editor opens the
 * next cell's: that one gets its room too. `columnOf` answers `null` for a column whose cells open a window, not an editor.
 */
export function useEditorRoom(getGridApi: () => AnyApi | null | undefined, gridReady: unknown, columnOf: (colId: string) => { kind?: string; shape?: string; slotGroup?: unknown } | undefined | null) {
  const live = useRef({ getGridApi, columnOf })
  live.current = { getGridApi, columnOf }
  useEffect(() => {
    if (!gridReady) return
    const host = document.querySelector<HTMLElement>(HOST)
    if (!host) return
    const make = (cell: Element | null | undefined, colId: string | null | undefined) => {
      if (!cell || !colId || !takesEditor(cell) || live.current.getGridApi()?.getDisplayedLeftColumns().some(column => column.getColId() === colId)) return
      const column = live.current.columnOf(colId)
      const viewport = gridScrollViewport(host)
      if (column === null || !viewport) return
      const fixed = host.getBoundingClientRect().left + (live.current.getGridApi()?.getDisplayedLeftColumns() ?? []).reduce((sum, column) => sum + column.getActualWidth(), 0)
      const next = scrollForEditor({ cellLeft: cell.getBoundingClientRect().left, windowWidth: window.innerWidth, fixedRight: fixed,
        scrollLeft: viewport.scrollLeft, maxScroll: viewport.scrollWidth - viewport.clientWidth, wish: editorWish(column) })
      if (next !== null) scrollGridTo(viewport, next)
    }
    const cellAt = (rowIndex: number, colId: string) => host.querySelector(`.ag-row[row-index="${rowIndex}"] [col-id="${CSS.escape(colId)}"]`)
    const onKey = (event: KeyboardEvent) => {
      const api = live.current.getGridApi()
      const focused = api && !api.isDestroyed() ? api.getFocusedCell() : null
      if (!api || !focused) return
      const editing = api.getEditingCells().length > 0
      if (editing && event.key === 'Tab' && !event.shiftKey) {
        // The next cell a Tab can edit: the first editable one to the right.
        for (let column = api.getDisplayedColAfter(focused.column); column; column = api.getDisplayedColAfter(column)) {
          const cell = cellAt(focused.rowIndex, column.getColId())
          if (!cell) return
          if (takesEditor(cell)) { make(cell, column.getColId()); return }
        }
        return
      }
      if (!editing && opensEditor(event) && (event.target as Element | null)?.closest('.ag-cell')) make(cellAt(focused.rowIndex, focused.column.getColId()), focused.column.getColId())
    }
    const onDoubleClick = (event: MouseEvent) => {
      const cell = (event.target as Element | null)?.closest('.ag-cell')
      make(cell, cell?.getAttribute('col-id'))
    }
    // The keydown of a pop-up editor happens outside the grid's root, so the window hears both.
    window.addEventListener('keydown', onKey, true)
    host.addEventListener('dblclick', onDoubleClick, true)
    return () => { window.removeEventListener('keydown', onKey, true); host.removeEventListener('dblclick', onDoubleClick, true) }
  }, [gridReady])
}
