'use client'

/**
 * The one way a fulfilment table opens its rows (look/TABLE-RULES.md). It keeps which rows are open and gives:
 *
 * - `gridProps`: spread on `NexusGrid` (rows, ids, the note row, the child tint);
 * - `control`: for `<RowIdentity tree={control} row={row} …>`; stable, the chevron redraws itself;
 * - `cardTree`: for `GridCardList tree` on a phone (with `rows={list}`);
 * - `note(row)`: for `DataGrid renderExpanded`, beside `getSubRows` and `expanded={open}`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { gridSelection, type GridSelectionOptions, type NexusGridProps } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { childRows, isChildNote, type ChildNote } from './childRows'

export interface ChildRowsOptions<T> {
  rows: readonly T[]
  /** One id per row, children too. A record that can stand in both places: `childRowId(parentId, id)`. */
  rowId: (row: T) => string
  hasChildren: (row: T) => boolean
  /** null or undefined = not read yet. */
  childrenOf: (row: T) => readonly T[] | null | undefined
  failed?: (row: T) => string | null | undefined
  /** Which rows are open, when the page owns it (the address, "all open" at the start): with `onToggle`. Left out: the hook keeps it. */
  open?: ReadonlySet<string>
  onToggle?: (row: T, nextOpen: boolean) => void
  /** Reads the children: called when a row opens (also one that starts open), by "Try again", and for every open row when `refreshKey` changes. */
  load?: (row: T) => void
  refreshKey?: unknown
  /** What is under the row, with its number: "3 sizes", "4 lines". */
  linesWords: (row: T) => string
  /** The row's name: "Show the 3 sizes of GALE Jacket". */
  nameOf: (row: T) => string
  /** Open, and nothing there. Default "No lines". */
  noneWords?: string
}

/** What a row's identity cell needs. One object for the life of the table. */
export interface ChildRowsControl<T> {
  subscribe: (onChange: () => void) => () => void
  /** `slot` = nothing under this row. */
  stateOf: (row: T) => 'open' | 'closed' | 'slot'
  toggle: (row: T) => void
  labels: (row: T) => [collapsed: string, expanded: string]
}

/** The note's words. "Try again" stands in it when the read failed. */
export function ChildNoteLine({ note, noneWords = 'No lines', onRetry }: { note: ChildNote; noneWords?: string; onRetry: () => void }) {
  if (note.kind === 'failed') {
    return (
      <span className="nds-grid-note" role="alert">
        {note.reason} <Button size="xs" variant="secondary" onClick={(e) => { e.stopPropagation(); onRetry() }}>Try again</Button>
      </span>
    )
  }
  return <span className="nds-grid-note" role="status">{note.kind === 'reading' ? 'Reading…' : noneWords}</span>
}

interface NoteContext { draw: (note: ChildNote) => ReactNode }

/** The note as a whole grid row. Enter on the row presses its one button (the grid's own keys stop at cells). */
function NoteRow({ data, draw }: { data?: unknown } & NoteContext) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const row = ref.current?.closest<HTMLElement>('.ag-full-width-row')
    if (!row) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.target !== row) return
      const button = row.querySelector<HTMLButtonElement>('button')
      if (!button) return
      e.preventDefault()
      button.click()
    }
    row.addEventListener('keydown', onKey)
    return () => row.removeEventListener('keydown', onKey)
  }, [])
  return <div ref={ref} className="nds-grid-noterow">{isChildNote(data) ? draw(data) : null}</div>
}

const NONE: ReadonlySet<string> = new Set()

type GridProps<T> = Pick<NexusGridProps<T>, 'rowData' | 'getRowId' | 'isFullWidthRow' | 'fullWidthCellRenderer' | 'fullWidthCellRendererParams' | 'getRowClass'>

export function useChildRows<T>(options: ChildRowsOptions<T>) {
  const { rows, rowId, hasChildren, childrenOf, failed, refreshKey } = options
  const latest = useRef(options)
  latest.current = options
  const [own, setOwn] = useState<ReadonlySet<string>>(NONE)
  const open = options.open ?? own
  const openRef = useRef(open)
  openRef.current = open

  const { list, data, parentOf } = useMemo(
    () => childRows({ rows, rowId, open, hasChildren, childrenOf, failed }),
    [rows, rowId, open, hasChildren, childrenOf, failed],
  )
  const parentRef = useRef(parentOf)
  parentRef.current = parentOf

  const toggle = useCallback((row: T) => {
    const id = latest.current.rowId(row)
    const nextOpen = !openRef.current.has(id)
    if (!latest.current.open) {
      const next = new Set(openRef.current)
      if (nextOpen) next.add(id)
      else next.delete(id)
      openRef.current = next
      setOwn(next)
    }
    latest.current.onToggle?.(row, nextOpen)
  }, [])

  // A row that has just opened, by its chevron or by the page, reads its children.
  const asked = useRef(new Set<string>())
  useEffect(() => {
    const { load, rowId: idOf, hasChildren: has } = latest.current
    for (const id of asked.current) if (!open.has(id)) asked.current.delete(id)
    if (!load) return
    for (const row of rows) {
      const id = idOf(row)
      if (!open.has(id) || asked.current.has(id) || !has(row)) continue
      asked.current.add(id)
      load(row)
    }
  }, [open, rows])

  // The page read again: the open rows' children are read again too.
  const seen = useRef(refreshKey)
  useEffect(() => {
    if (Object.is(seen.current, refreshKey)) return
    seen.current = refreshKey
    const { rows: now, rowId: idOf, load } = latest.current
    if (load) for (const row of now) if (openRef.current.has(idOf(row))) load(row)
  }, [refreshKey])

  const listeners = useRef(new Set<() => void>())
  useEffect(() => { for (const tell of [...listeners.current]) tell() }, [open, rows, hasChildren])

  const control = useMemo<ChildRowsControl<T>>(() => ({
    subscribe: (tell) => { listeners.current.add(tell); return () => { listeners.current.delete(tell) } },
    stateOf: (row) => {
      const id = latest.current.rowId(row)
      if (parentRef.current.has(id) || !latest.current.hasChildren(row)) return 'slot'
      return openRef.current.has(id) ? 'open' : 'closed'
    },
    toggle,
    labels: (row) => {
      const what = `the ${latest.current.linesWords(row)} of ${latest.current.nameOf(row)}`
      return [`Show ${what}`, `Hide ${what}`]
    },
  }), [toggle])

  const draw = useCallback((note: ChildNote) => (
    <ChildNoteLine
      note={note}
      noneWords={latest.current.noneWords}
      onRetry={() => {
        const { rows: now, rowId: idOf, load } = latest.current
        const row = now.find((r) => idOf(r) === note.parentId)
        if (row) load?.(row)
      }}
    />
  ), [])
  const noteOf = useCallback((row: unknown) => (isChildNote(row) ? draw(row) : null), [draw])

  // Everything but the rows keeps its identity: AG re-reads an option that changes.
  const fixed = useMemo<Omit<GridProps<T>, 'rowData'>>(() => ({
    getRowId: (p) => (isChildNote(p.data) ? p.data.id : latest.current.rowId(p.data)),
    isFullWidthRow: (p) => isChildNote(p.rowNode.data),
    fullWidthCellRenderer: NoteRow,
    fullWidthCellRendererParams: { draw } satisfies NoteContext,
    getRowClass: (p) => (p.data == null ? undefined
      : isChildNote(p.data) || parentRef.current.has(latest.current.rowId(p.data)) ? 'nds-grid-kid' : undefined),
  }), [draw])
  // The columns never draw a note (it is a full-width row), so the grid's row type stays the page's own.
  const gridProps = useMemo<GridProps<T>>(() => ({ ...fixed, rowData: list as T[] }), [fixed, list])

  const isChild = useCallback((row: T) => isChildNote(row) || parentRef.current.has(latest.current.rowId(row)), [])
  const cardTree = useMemo(() => ({
    isChild,
    note: noteOf,
    fold: (row: T) => {
      const state = control.stateOf(row)
      return state === 'slot' ? null : { open: state === 'open', label: latest.current.linesWords(row), onToggle: () => toggle(row) }
    },
    // `open` and `list` are here so that the cards redraw when a row opens or its children arrive.
  }), [isChild, noteOf, control, toggle, open, list])

  /** DataGrid: what `renderExpanded` draws under an open row; null once its children are there. */
  const note = useCallback((row: T): ReactNode => {
    const only = childRows({ rows: [row], rowId, open, hasChildren, childrenOf, failed }).list[1]
    return isChildNote(only) ? <div className="nds-grid-noterow">{draw(only)}</div> : null
  }, [rowId, open, hasChildren, childrenOf, failed, draw])

  return { gridProps, control, cardTree, note, open, toggle, isChild, list: list as T[], data }
}

/**
 * The tick box column of a table with child rows: `gridSelection`, but a note is never ticked, and a row for which
 * `canTick` says no has no box (rule 6: only an action that takes the child gives it a box). Make it once, outside the component.
 */
export function childRowSelection<T>({ canTick, selectAll }: { canTick?: (row: T) => boolean } & Pick<GridSelectionOptions<T>, 'selectAll'> = {}) {
  return gridSelection<T>({
    selectAll,
    isRowSelectable: (node) => !node.rowPinned && node.data != null && !isChildNote(node.data) && (canTick?.(node.data) ?? true),
  })
}
