'use client'

/**
 * The box in the head of a grid that pages or searches by itself: it ticks the rows a person sees, no row of a page they left and none
 * that a search hides (`rowsOfPage.ts`). It also keeps Shift + click in sight (`rangeAnchor.ts`): every grid with this head has both.
 */
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import type { LoadedRowsSelectionHeader } from '@/design-system/grid'
import { Checkbox } from '@/design-system/primitives'
import { rangeAnchor } from './rangeAnchor'
import { rowsInSight } from './rowsInSight'

const EVENTS = ['selectionChanged', 'modelUpdated', 'paginationChanged'] as const

export function PageRowsSelectionHeader({ api }: ComponentProps<typeof LoadedRowsSelectionHeader>) {
  const nodes = useCallback(() => rowsInSight(api).filter((node) => node.data && node.selectable && !node.rowPinned), [api])
  const [state, setState] = useState({ all: false, some: false, empty: true })
  const refresh = useCallback(() => {
    if (api.isDestroyed()) return
    const rows = nodes(), selected = rows.filter((node) => node.isSelected()).length
    const next = { all: rows.length > 0 && selected === rows.length, some: selected > 0 && selected < rows.length, empty: rows.length === 0 }
    setState((was) => (was.all === next.all && was.some === next.some && was.empty === next.empty ? was : next))
  }, [api, nodes])
  useEffect(() => {
    refresh()
    for (const event of EVENTS) api.addEventListener(event, refresh)
    return () => { if (!api.isDestroyed()) for (const event of EVENTS) api.removeEventListener(event, refresh) }
  }, [api, refresh])
  const box = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    const grid = box.current?.closest<HTMLElement>('[role="treegrid"], [role="grid"]')
    if (!grid) return
    const anchor = rangeAnchor()
    const press = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key !== ' ') return
      const at = event.target instanceof Element ? event.target : null
      const row = at?.closest('input[type="checkbox"], [col-id="ag-Grid-SelectionColumn"]') ? at.closest('[row-id]') : null
      const node = row && !api.isDestroyed() ? api.getRowNode(row.getAttribute('row-id')!) : undefined
      if (!node?.selectable || !anchor.press(api.paginationGetCurrentPage(), event.shiftKey)) return
      // The grid would tick everything between here and a row on another page.
      event.preventDefault()
      event.stopPropagation()
      // After the event: the browser puts a box whose click was stopped back to how it stood.
      const next = !node.isSelected()
      setTimeout(() => { if (!api.isDestroyed()) node.setSelected(next) })
    }
    grid.addEventListener('click', press, true)
    grid.addEventListener('keydown', press, true)
    api.addEventListener('sortChanged', anchor.forget)
    api.addEventListener('filterChanged', anchor.forget)
    return () => {
      grid.removeEventListener('click', press, true)
      grid.removeEventListener('keydown', press, true)
      if (api.isDestroyed()) return
      api.removeEventListener('sortChanged', anchor.forget)
      api.removeEventListener('filterChanged', anchor.forget)
    }
  }, [api])
  return <Checkbox aria-label={api.getGridOption('pagination') ? 'Select the rows of this page' : 'Select all shown rows'} checked={state.all} disabled={state.empty}
    ref={(element) => { box.current = element; if (element) element.indeterminate = state.some }}
    onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => { if (event.key === ' ') event.stopPropagation() }}
    onChange={(event) => api.setNodesSelected({ nodes: nodes(), newValue: event.target.checked })} />
}
