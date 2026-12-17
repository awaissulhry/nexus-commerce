import type { PreferencesColumnSpec, PreferencesValue } from '@nexus/ui/patterns'
import type { LinesGridColumn } from './model'

/**
 * Session 2 PR 2 (N6, D4) — the columns of a grid as the person arranged them: shown or hidden, their order, and ONE label map for
 * the built-in columns and the customer's own columns (a rename is a name of this order, never a change of the own column itself:
 * review 11). The Columns button opens the design system's Customise window (PreferencesModal) with the renames and "Add a column…"
 * in its workspace slot — no packages/ui change.
 */
export interface GridLayout {
  /** The hidden columns; null = as the columns start (a `hiddenAtFirst` column hidden, the rest shown). */
  readonly hidden: readonly string[] | null
  /** The columns' order (an id it does not name keeps its place after the named ones). */
  readonly order: readonly string[]
  /** Column id → the name the person gave it. */
  readonly labels: Readonly<Record<string, string>>
}
export const START_LAYOUT: GridLayout = Object.freeze({ hidden: null, order: [], labels: {} })

/** A column's name now: the person's rename, else its own name. */
export const labelOf = <R>(column: LinesGridColumn<R>, layout: GridLayout): string => layout.labels[column.colId]?.trim() || column.label

/** THE label map: every column's name now, by id (built-in and own columns alike). */
export function labelMapOf<R>(columns: readonly LinesGridColumn<R>[], layout: GridLayout): Record<string, string> {
  return Object.fromEntries(columns.map((column) => [column.colId, labelOf(column, layout)]))
}

/** Whether a column is hidden by this layout (a column that is always shown never is). */
export function isHidden<R>(column: LinesGridColumn<R>, layout: GridLayout): boolean {
  if (column.alwaysShown) return false
  return layout.hidden === null ? !!column.hiddenAtFirst : layout.hidden.includes(column.colId)
}

/** The columns the reader may have at all: money columns only with the price data (the money wall). */
export const allowedColumns = <R>(columns: readonly LinesGridColumn<R>[], prices: boolean): LinesGridColumn<R>[] => columns.filter((column) => prices || !column.money)

/** The columns in the layout's order (named first, the others after in their own order). */
export function orderedColumns<R>(columns: readonly LinesGridColumn<R>[], layout: GridLayout): LinesGridColumn<R>[] {
  const place = new Map(layout.order.map((id, index) => [id, index]))
  return columns
    .map((column, index) => ({ column, index }))
    .sort((a, b) => (place.get(a.column.colId) ?? layout.order.length + a.index) - (place.get(b.column.colId) ?? layout.order.length + b.index))
    .map((entry) => entry.column)
}

/** The columns on screen: allowed, in order, not hidden. */
export const shownColumns = <R>(columns: readonly LinesGridColumn<R>[], layout: GridLayout, prices: boolean): LinesGridColumn<R>[] => orderedColumns(allowedColumns(columns, prices), layout).filter((column) => !isHidden(column, layout))

/** How many allowed columns the layout hides ("Columns · 1 hidden"). */
export const hiddenCount = <R>(columns: readonly LinesGridColumn<R>[], layout: GridLayout, prices: boolean): number => allowedColumns(columns, prices).filter((column) => isHidden(column, layout)).length

// ---- the Customise window ---------------------------------------------------------------------------------------------------------
export function preferenceColumnsOf<R>(columns: readonly LinesGridColumn<R>[], layout: GridLayout): PreferencesColumnSpec[] {
  return orderedColumns(columns, layout).map((column) => ({ key: column.colId, label: labelOf(column, layout), ...(column.alwaysShown ? { alwaysShown: true } : {}) }))
}

export function preferencesOfLayout<R>(columns: readonly LinesGridColumn<R>[], layout: GridLayout): PreferencesValue {
  const ordered = orderedColumns(columns, layout)
  return {
    visibleColumns: ordered.filter((column) => !isHidden(column, layout)).map((column) => column.colId),
    columnOrder: ordered.map((column) => column.colId),
    stickyFirstColumn: false,
    stickyLastColumn: false,
    pageSize: 0,
    sortBy: '',
    sortDir: 'asc',
  }
}

/** The window's answer (and the renames typed in its slot) as the layout. A name equal to the column's own is no rename. */
export function layoutOfPreferences<R>(columns: readonly LinesGridColumn<R>[], next: PreferencesValue, renames: Readonly<Record<string, string>>): GridLayout {
  const ids = new Set(columns.map((column) => column.colId))
  const order = (next.columnOrder ?? next.visibleColumns).filter((id) => ids.has(id))
  const hidden = columns.filter((column) => !column.alwaysShown && !next.visibleColumns.includes(column.colId)).map((column) => column.colId)
  const labels: Record<string, string> = {}
  for (const column of columns) {
    const name = renames[column.colId]?.trim()
    if (name && name !== column.label) labels[column.colId] = name.slice(0, 40)
  }
  return { hidden, order, labels }
}

/** A layout as kept (JSON); anything unreadable is the start layout. */
export function layoutOfJson(raw: string | null): GridLayout {
  try {
    const value = raw ? (JSON.parse(raw) as Partial<GridLayout>) : null
    if (!value || typeof value !== 'object') return START_LAYOUT
    const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string') : [])
    const labels = value.labels && typeof value.labels === 'object' ? Object.fromEntries(Object.entries(value.labels).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {}
    return { hidden: value.hidden === null || value.hidden === undefined ? null : strings(value.hidden), order: strings(value.order), labels }
  } catch {
    return START_LAYOUT
  }
}
