'use client'

/**
 * The tick boxes of a NexusGrid with parent and child rows (look/TABLE-RULES.md, rule 6). The truth is `ticked`, the set
 * of child ids (`treeTicks.ts`); the boxes only show it. A press on a box changes the set, then the boxes follow: a
 * parent goes off when one of its children does, and a child under a ticked parent comes up ticked when it opens.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GridApi, NexusGridProps } from '@/design-system/grid'
import { applyTicks, keepTicks, tickedRows, type TickNode } from './treeTicks'

const NONE: ReadonlySet<string> = new Set()
/** The person's own presses; what the grid or this hook changes is not a press. */
const PRESSES: ReadonlySet<string> = new Set(['checkboxSelected', 'rowClicked', 'spaceKey', 'keyboardSelectAll', 'uiSelectAll', 'uiSelectAllFiltered', 'uiSelectAllCurrentPage'])

/** `possible`: the child ids a tick can stand for now; a line that was drafted or left the list since loses its tick. */
export function useTreeTicks<T>(nodes: readonly TickNode[], possible: ReadonlySet<string>) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(NONE)
  const rowIds = useMemo(() => tickedRows(ticked, nodes), [ticked, nodes])
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes
  const want = useRef(rowIds)
  want.current = rowIds
  const apiRef = useRef<GridApi<T> | null>(null)

  const sync = useCallback(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    const on = new Set(want.current)
    api.forEachNode(node => {
      const should = node.id != null && on.has(node.id)
      if (!!node.isSelected() !== should) node.setSelected(should, false, 'api')
    })
  }, [])
  useEffect(sync, [sync, rowIds, nodes])
  useEffect(() => setTicked(t => keepTicks(t, possible)), [possible])

  const setRows = useCallback((next: readonly string[]) => setTicked(t => applyTicks(t, nodesRef.current, next)), [])
  const toggle = useCallback((id: string) => setTicked(t => {
    const on = tickedRows(t, nodesRef.current)
    return applyTicks(t, nodesRef.current, on.includes(id) ? on.filter(x => x !== id) : [...on, id])
  }), [])
  const clear = useCallback(() => setTicked(t => (t.size ? NONE : t)), [])

  // Stable: AG re-reads an option that changes.
  const gridProps = useMemo<Pick<NexusGridProps<T>, 'onSelectionChanged' | 'onRowDataUpdated'>>(() => ({
    onSelectionChanged: e => {
      if (!PRESSES.has(e.source)) return
      const next: string[] = []
      e.api.forEachNode(node => { if (node.id != null && node.isSelected()) next.push(node.id) })
      setRows(next)
    },
    onRowDataUpdated: sync,
  }), [setRows, sync])
  const bind = useCallback((api: GridApi<T>) => { apiRef.current = api; sync() }, [sync])

  return { ticked, rowIds, setRows, toggle, clear, bind, gridProps }
}
