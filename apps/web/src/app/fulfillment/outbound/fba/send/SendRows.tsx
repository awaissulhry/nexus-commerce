'use client'

/**
 * The SKU rows of the send window's Quantities and Cartons steps: the DS DataGrid, and below 720 px the same columns as
 * DS cards (pre-walk audit FBA #5: on a phone the grid hid the − / + and Edit to the right).
 * A cell is drawn by calling the column's own `render`, never as a component: the columns are new on each render, and a
 * new component type would remount the number field while a person types in it.
 */
import { useMemo, type ReactNode } from 'react'

import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'

export interface SendRowsProps<T extends { id: string }> {
  label: string
  columns: Column<T>[]
  rows: T[]
  /** The columns drawn full width under the card's fields (its buttons). */
  footer: readonly string[]
  emptyState: ReactNode
}

export function SendRows<T extends { id: string }>({ label, columns, rows, footer, emptyState }: SendRowsProps<T>) {
  const phone = useCardList()
  const defs = useMemo(() => columns.map((c) => ({ colId: c.key, headerName: typeof c.label === 'string' ? c.label : '', sortable: false })), [columns])
  if (!phone) {
    return <DataGrid ariaLabel={label} size="sm" headerMenus={false} columns={columns} rows={rows} rowKey={(r) => r.id} emptyState={emptyState} />
  }
  const fields = Object.fromEntries(columns.map((c, i) => [c.key, {
    role: i === 0 ? 'title' as const : footer.includes(c.key) ? 'footer' as const : 'field' as const,
    draw: (r: T) => c.render(r),
  }]))
  return <GridCardList<T> label={label} rows={rows} rowId={(r) => r.id} columns={defs} fields={fields} touch state={rows.length === 0 ? emptyState : undefined} />
}
