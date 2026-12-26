import { type ComponentType, type RefObject } from 'react'
import type { ColDef } from '@/design-system/grid'

/**
 * The columns of a list, for its cards on a phone. The table hands every cell its `context` (`context.current` holds the
 * live hands of the page); the cards draw the same cells without a table, so each cell gets it here.
 * Make them once for each set of columns: a new cell in each look would take the pointer out of a box while a person types.
 */
export function withContext<T>(cols: readonly ColDef<T>[], context: RefObject<Record<string, unknown>>): ColDef<T>[] {
  return cols.map((c) => {
    if (typeof c.cellRenderer !== 'function') return c
    const Cell = c.cellRenderer as ComponentType<Record<string, unknown>>
    return { ...c, cellRenderer: (x: Record<string, unknown>) => <Cell {...x} context={context} /> }
  })
}
