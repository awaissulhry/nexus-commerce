'use client'

/**
 * Reviews — a table on a desk, the same rows as cards on a phone. A table of five columns does not fit beside a thumb: the
 * state and the button stood outside the screen. The cards are the shared ones (`GridCardList`) and draw the very same
 * columns with the very same cells; the first column with a name is the card's title.
 *
 *   <CardsOnPhone label="Jobs" rows={rows} rowId={(r) => r.key} columns={COLUMNS} context={context}><NexusGrid … /></CardsOnPhone>
 */
import { useMemo, type ComponentType, type ReactNode } from 'react'
import { EmptyState, useNarrow } from '@/design-system/components'
import type { ColDef } from '@/design-system/grid'
import { GridCardList, type GridCardListProps } from '@/design-system/grid/card-list'
import s from './reviews-shell.module.css'

export interface CardsOnPhoneProps<T> extends Pick<GridCardListProps<T>, 'label' | 'rowId' | 'fields' | 'tree'> {
  rows: readonly T[] | null
  columns: readonly ColDef<T>[]
  /** What the cells read as `context` in the table. */
  context?: unknown
  /** What stands there when there are no rows (the words of the table's own overlay). */
  empty?: { title: string; message?: string }
  /** Ticks: the ids that are ticked, what a tick changes, and the buttons for them (they stand over the cards, with their words). */
  ticked?: { ids: readonly string[]; onChange: (ids: string[]) => void; actions: ReactNode }
  /** The table of the desk. */
  children: ReactNode
}

/**
 * The table's columns for the cards: each cell gets what the table gives it, the page's `context` and its own
 * `cellRendererParams` (the colours of a status). Without them the cell of a state stops the whole page.
 */
export function cardColumns<T>(columns: readonly ColDef<T>[], context: unknown): ColDef<T>[] {
  return columns.filter((c) => !c.hide && !c.initialHide).map((c): ColDef<T> => {
    const Cell = c.cellRenderer as ComponentType<Record<string, unknown>> | undefined
    if (!Cell || typeof Cell === 'string') return c
    const more = (p: Record<string, unknown>) => (typeof c.cellRendererParams === 'function' ? c.cellRendererParams({ ...p, context }) : c.cellRendererParams) as Record<string, unknown> | undefined
    return { ...c, cellRenderer: (p: Record<string, unknown>) => <Cell {...p} {...more(p)} context={context} /> }
  })
}

export function CardsOnPhone<T>({ rows, columns, context, empty, ticked, children, ...list }: CardsOnPhoneProps<T>) {
  const narrow = useNarrow()
  const cards = useMemo(() => cardColumns(columns, context), [columns, context])
  if (!narrow) return <>{children}</>
  const none = rows?.length === 0 && empty ? <EmptyState title={empty.title} description={empty.message} /> : undefined
  return <div className={s.phoneCards}><GridCardList<T> {...list} rows={rows} columns={cards} state={none} selection={ticked && { selected: ticked.ids, onChange: ticked.onChange, actions: ticked.actions }} touch /></div>
}
