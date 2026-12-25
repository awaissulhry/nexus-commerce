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
import Link from '@/lib/workspaces/Link'
import s from './reviews-shell.module.css'

export interface CardsOnPhoneProps<T> extends Pick<GridCardListProps<T>, 'label' | 'rowId' | 'fields' | 'tree' | 'hrefOf'> {
  rows: readonly T[] | null
  columns: readonly ColDef<T>[]
  /** What the cells read as `context` in the table. */
  context?: unknown
  /** What stands there when there are no rows (the words of the table's own overlay). */
  empty?: { title: string; message?: string }
  /** Ticks: the ids that are ticked, and what a tick changes. The buttons for them stand in the bar above the list, as on a desk. */
  ticked?: { ids: readonly string[]; onChange: (ids: string[]) => void }
  /** The table of the desk. */
  children: ReactNode
}

export function CardsOnPhone<T>({ rows, columns, context, empty, ticked, children, ...list }: CardsOnPhoneProps<T>) {
  const narrow = useNarrow()
  const cards = useMemo(() => columns.filter((c) => !c.hide && !c.initialHide).map((c): ColDef<T> => {
    const Cell = c.cellRenderer as ComponentType<Record<string, unknown>> | undefined
    return Cell && typeof Cell !== 'string' ? { ...c, cellRenderer: (p: Record<string, unknown>) => <Cell {...p} context={context} /> } : c
  }), [columns, context])
  if (!narrow) return <>{children}</>
  const none = rows?.length === 0 && empty ? <EmptyState title={empty.title} description={empty.message} /> : undefined
  return <div className={s.phoneCards}><GridCardList<T> {...list} rows={rows} columns={cards} state={none} linkAs={Link} selection={ticked && { selected: ticked.ids, onChange: ticked.onChange, actions: null }} touch /></div>
}
