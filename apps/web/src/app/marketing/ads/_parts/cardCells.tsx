import { type ComponentType, type ReactNode } from 'react'
import type { ColDef } from '@/design-system/grid'
import { columnText, type CardFieldOverride } from '@/design-system/grid/card-list'
import { Button } from '@/design-system/primitives'

const idOf = <T,>(c: ColDef<T>): string => c.colId ?? String(c.field ?? '')
/**
 * On a phone a list is cards. The name of a card opens its window, as a press on the row does in the table. A row with an
 * address of its own keeps its link (the card list draws that by itself); `shut` are rows that open nothing (the sums).
 * Make them once for each set of columns: a new cell in each look would take the pointer out of a box while a person types.
 */
export function nameOpens<T>(cols: readonly ColDef<T>[], card: Readonly<Record<string, CardFieldOverride<T>>> | undefined, open: (row: T) => void, shut: (row: T) => boolean): { cols: ColDef<T>[]; card: Record<string, CardFieldOverride<T>> } {
  const own = card ?? {}, first = cols.find((c) => own[idOf(c)]?.role === 'title') ?? cols.find((c) => !c.hide && !!c.headerName && own[idOf(c)]?.role !== 'hidden'), id = first ? idOf(first) : null
  const press = (row: T, words: ReactNode) => (shut(row) ? words : <Button variant="link" inline wrap className="nds-cardlist-link ads-cardopen" onClick={() => open(row)}>{words}</Button>), draw = id ? own[id]?.draw : undefined
  return {
    cols: cols.map((c) => {
      if (c !== first) return c
      const Cell = typeof c.cellRenderer === 'function' ? (c.cellRenderer as ComponentType<{ data: T }>) : null
      return { ...c, cellRenderer: (x: { data: T }) => press(x.data, Cell ? <Cell {...x} /> : columnText(c, x.data)) }
    }),
    card: draw && id ? { ...own, [id]: { ...own[id], draw: (row) => press(row, draw(row)) } } : { ...own },
  }
}
