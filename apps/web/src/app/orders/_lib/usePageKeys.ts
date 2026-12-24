'use client'

/**
 * The keys that the foot of a list promises: J and K move, Enter opens, X ticks, "/" searches (the app says it, the page puts the
 * focus into its own search). They rest while a person types and while a window is open: the window has its own J and K.
 */
import { useEffect, useRef, type RefObject } from 'react'
import type { GridApi } from '@/design-system/grid'

export function useListKeys<T>(grid: RefObject<GridApi<T> | null>, search: RefObject<HTMLInputElement | null>, open: (row: T) => void): void {
  const doer = useRef(open)
  useEffect(() => { doer.current = open })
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
      else return
      event.preventDefault()
    }
    const find = () => { search.current?.focus(); search.current?.select() }
    window.addEventListener('keydown', press)
    window.addEventListener('nexus:focus-search', find)
    return () => { window.removeEventListener('keydown', press); window.removeEventListener('nexus:focus-search', find) }
  }, [grid, search])
}
