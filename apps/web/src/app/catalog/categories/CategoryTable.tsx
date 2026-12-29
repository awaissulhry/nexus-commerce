'use client'

/** One list of this page: a table on a desk, cards on a phone. There the table showed only its first column, and its buttons stood outside the screen. */
import type { ReactNode } from 'react'
import type { ColDef } from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import styles from './categories.module.css'

export function CategoryTable<T>({ label, rows, rowKey, name, columns, empty }: {
  label: string; rows: T[]; rowKey: (row: T) => string
  /** What a card is called: the value of the first column in words. */
  name: (row: T) => string
  /** The first column names the row; a column `actions` holds its buttons. */
  columns: Column<T>[]; empty: ReactNode
}) {
  const phone = useCardList()
  if (!phone) return <DataGrid ariaLabel={label} rows={rows} rowKey={rowKey} columns={columns} emptyState={empty} />
  const cards: ColDef<T>[] = columns.map((column, i) => ({ colId: column.key, headerName: String(column.label), ...(i ? {} : { valueGetter: ({ data }) => (data ? name(data) : '') }) }))
  return <div className={styles.cards}><GridCardList<T> label={label} rows={rows} rowId={rowKey} columns={cards} state={rows.length ? undefined : empty}
    fields={Object.fromEntries(columns.map((column, i) => [column.key, { role: i === 0 ? 'title' as const : column.key === 'actions' ? 'footer' as const : 'field' as const, draw: (row: T) => column.render?.(row) }]))} /></div>
}
