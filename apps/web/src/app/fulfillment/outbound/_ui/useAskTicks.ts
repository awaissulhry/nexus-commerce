'use client'

/**
 * Outbound — the ticks of a grid (and of its phone cards) in which an order may wait for a person first (`askFirst`, `_lib/askFirst.ts`):
 * the box in the head and a range leave such a row out, and a row whose reason comes after the tick loses it. One press on its own box is
 * the person's yes. The page keeps its ticks as before; this only corrects a press.
 */
import { useCallback, useEffect, useRef, type MouseEvent } from 'react'
import type { GridApi } from '@/design-system/grid'
import { lateAsks, ticksAfterPress, type MayAsk } from '../_lib/askFirst'

/** What AG Grid says of a change of the ticks, the part read here. */
interface Changed<T> { api: GridApi<T>; source: string }
/** AG Grid's names for the box in the head (and Ctrl+A). */
const HEAD = /^(uiSelectAll|keyboardSelectAll)/

export function useAskTicks<T extends MayAsk>({ rows, ticked, setTicked, api, onNone }: {
  rows: readonly T[]
  ticked: readonly string[] | ReadonlySet<string>
  setTicked: (ids: string[]) => void
  /** The grid, or null: the phone's cards have none. */
  api: () => GridApi<T> | null
  /** The box in the head found nothing to tick: every order here waits for a person. */
  onNone: () => void
}) {
  const now = useRef({ rows, ticked: new Set(ticked), setTicked, api, onNone })
  now.current = { rows, ticked: new Set(ticked), setTicked, api, onNone }

  /** The press corrected, or null: as it was pressed. */
  const correct = useCallback((pressed: ReadonlySet<string>, head: boolean) => {
    const { rows, ticked, onNone } = now.current
    const keep = ticksAfterPress(rows, ticked, pressed, head)
    if (keep?.size === 0 && ticked.size === 0) onNone()
    return keep
  }, [])

  /** First in `onSelectionChanged`. True: the boxes are put right, and the grid tells the page once more. */
  const gridPress = useCallback((e: Changed<T>): boolean => {
    const keep = correct(new Set(e.api.getSelectedRows().map((r) => r.id)), HEAD.test(e.source))
    if (!keep) return false
    e.api.setNodesSelected({ nodes: e.api.getSelectedNodes().filter((node) => !!node.data && !keep.has(node.data.id)), newValue: false })
    return true
  }, [correct])

  // The cards say the new ticks and not which box was pressed, so the press itself is watched (`onClickCapture` around them).
  const head = useRef(false)
  const watchPress = useCallback((e: MouseEvent<HTMLElement>) => { head.current = !!(e.target as HTMLElement).closest?.('.nds-cardlist-all') }, [])
  const cardPress = useCallback((ids: string[]) => {
    const keep = correct(new Set(ids), head.current)
    // A row ticked by the keyboard is no press on that box.
    head.current = false
    now.current.setTicked(keep ? ids.filter((id) => keep.has(id)) : ids)
  }, [correct])

  const known = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const { ticked, setTicked, api } = now.current
    const late = lateAsks(rows, ticked, known.current)
    known.current = new Set(rows.filter((r) => r.askFirst).map((r) => r.id))
    if (late.length === 0) return
    const grid = api()
    const nodes = late.flatMap((id) => grid?.getRowNode(id) ?? [])
    if (grid && nodes.length) grid.setNodesSelected({ nodes, newValue: false })
    else setTicked([...ticked].filter((id) => !late.includes(id)))
  }, [rows])

  return { gridPress, cardPress, watchPress }
}
