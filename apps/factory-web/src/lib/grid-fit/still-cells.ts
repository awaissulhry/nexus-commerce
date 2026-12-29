import { useMemo, useRef } from 'react'
import type { ColDef, ColGroupDef } from '@nexus/ui/grid'

type Def<T> = ColDef<T> | ColGroupDef<T>
type Cell = (params: never) => unknown

/**
 * A page that makes the parts of its cells anew at every drawing gave the grid other parts each time, though they were written the same: the grid threw every
 * button of the table away and built new ones. A press that was on its way fell into nothing, and the focus of the keys was lost, at one tick, at one live
 * change. Here each column keeps one part, which draws what the newest one says: the cell stays, its words and its press change.
 *
 * The grid draws the cells of a column again only when the column differs from the one it has. A part that stays is no difference; so the column counts, in
 * the field that a column has for its page (`context`), how often its part was given anew.
 */
interface Held {
  newest: Cell
  readonly part: Cell
  /** One object for as long as the newest part is the same one: then the grid finds no difference, and draws nothing. */
  context: { readonly given: number }
}
/** By the column and the words of its code: the same code asks for its hooks in the same order, so one part may draw it for good. */
export type HeldCells = Map<string, Held>
export const heldCells = (): HeldCells => new Map()

/**
 * A part of the page's own. One that React or the grid keeps by itself (a memo, a class) is the same one at every drawing already, and it stays itself: the
 * design system knows its own by it (NexusGrid asks whether a column's part IS its ActionsCell).
 */
const isPlain = (cell: unknown): cell is Cell => typeof cell === 'function' && !(cell.prototype && ('getGui' in cell.prototype || 'isReactComponent' in cell.prototype))

/**
 * The parts that are held already. The shared list holds the page's own parts, and then its grid comes by here too: a second count would stand over the first
 * one, and never move.
 */
const kept = new WeakSet<Cell>()

export function stillCells<T>(columns: readonly Def<T>[], held: HeldCells): Def<T>[] {
  const seen = new Map<string, number>()
  const still = (column: Def<T>): Def<T> => {
    if ('children' in column) return { ...column, children: (column.children as Def<T>[]).map(still) }
    const cell: unknown = column.cellRenderer
    if (!isPlain(cell) || kept.has(cell)) return column
    const name = `${column.colId ?? String(column.field ?? column.headerName ?? '')}\n${String(cell)}`
    // Two columns of one name (a page that gives none) have a part each.
    const nth = seen.get(name) ?? 0
    seen.set(name, nth + 1)
    const key = `${nth}\n${name}`
    let one = held.get(key)
    if (!one) {
      const made: Held = { newest: cell, part: (params) => made.newest(params), context: { given: 0 } }
      kept.add(made.part)
      held.set(key, (one = made))
    } else if (one.newest !== cell) {
      one.newest = cell
      one.context = { given: one.context.given + 1 }
    }
    return { ...column, cellRenderer: one.part, context: column.context ? { ...column.context, still: one.context } : one.context }
  }
  return columns.map(still)
}

export function useStillCells<T>(columns: readonly Def<T>[] | null | undefined): Def<T>[] | null | undefined {
  const held = useRef(heldCells())
  return useMemo(() => columns && stillCells(columns, held.current), [columns])
}
