'use client'

/**
 * A plain list: a page says its columns once, and gets the table of the design system on a desk (sorting, keys, a pager from 50 rows on)
 * and cards on a phone. For the small lists of Settings, Orders and Insights that need no ticks, saved views or column window.
 *
 *   <PlainList label="Word list" noun={['word', 'words']} rows={rows} rowId={(w) => w.id} columns={COLUMNS} onOpen={edit}
 *     search={<Input …/>} chips={<FilterChip …/>} empty={<EmptyState …/>} />
 *
 * `rows` null = the first read runs. Make `columns` once (a constant or `useMemo`): new columns take the focus out of the table.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNarrow } from '@/design-system/components'
import { GridCard, GridDensityProvider, NexusGrid, compareForAgGrid, type ColDef, type ICellRendererParams, type NexusGridProps } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { Button, Skeleton } from '@/design-system/primitives'
import { AreaGridFooter } from '../../fulfillment/_ui/AreaGridFooter'
import { usePageKeys } from '@/lib/page-keys'
import { countWords, pageOf } from './plainList'
import s from './plainList.module.css'

export interface PlainColumn<T> {
  id: string
  head: string
  draw: (row: T) => ReactNode
  /** What it sorts by. Left out: the column does not sort. Null = nothing known, always last. */
  by?: (row: T) => string | number | null
  /** The first sorting of the list. */
  first?: 'asc' | 'desc'
  /** A width in px; or `grow` (a share of the room) with `min`. */
  width?: number
  grow?: number
  min?: number
  /** Numbers stand at the right. */
  number?: boolean
  help?: string
  /** Its place on the card of a phone. Default: a line with its name. */
  phone?: 'title' | 'subtitle' | 'aside' | 'field' | 'footer' | 'hide'
}
export interface PlainListProps<T> {
  label: string
  noun: readonly [one: string, many: string]
  rows: readonly T[] | null
  /** All rows, when `rows` is what a search or a chip left: "3 of 40 words". */
  of?: number
  rowId: (row: T) => string
  columns: readonly PlainColumn<T>[]
  /** One line of text for each row, or two (default). */
  oneLine?: boolean
  onOpen?: (row: T) => void
  /** What Enter and a press do, for the list of keys: "change the word". */
  opens?: string
  search?: ReactNode
  chips?: ReactNode
  /** At the right end above the list. */
  tools?: ReactNode
  /** In place of the rows when there are none (nothing yet, nothing found, not read). */
  empty: ReactNode
  /** Rows on a page (50). */
  size?: number
  /** It stands in a card that has a title: no second frame, and no count (the pager says it). */
  inCard?: boolean
}

const WAITING = [0, 1, 2, 3, 4, 5]
const INSIDE = 'a, button, input, [role="checkbox"], [role="switch"]'

/** The table is as high as its rows, and the page scrolls: a page of 200 rows is far below this. */
const ALL_ROWS = 20_000
export function PlainList<T>({ label, noun, rows, of, rowId, columns, oneLine, onOpen, opens = 'open', search, chips, tools, empty, size: firstSize = 50, inCard }: PlainListProps<T>) {
  const narrow = useNarrow(), [at, setAt] = useState(0), [size, setSize] = useState(firstSize), open = useRef(onOpen), id = useRef(rowId)
  useEffect(() => { open.current = onOpen; id.current = rowId })
  // The grid keeps these for its whole life: a new one at each draw would make it begin again.
  const idOf = useCallback(({ data }: { data: T }) => id.current(data), [])
  const pressed = useCallback<NonNullable<NexusGridProps<T>['onRowClicked']>>((event) => { if (event.data && !(event.event?.target as HTMLElement | null)?.closest?.(INSIDE)) open.current?.(event.data as T) }, [])
  const keyed = useCallback<NonNullable<NexusGridProps<T>['onCellKeyDown']>>((event) => { const key = event.event as KeyboardEvent | null | undefined; if (key?.key === 'Enter' && event.data && !(key.target as HTMLElement | null)?.closest?.(INSIDE)) open.current?.(event.data as T) }, [])
  const { shown, offset } = pageOf(rows ?? [], at, size), long = (rows?.length ?? 0) > firstSize
  const defs = useMemo<ColDef<T>[]>(() => columns.map((c) => ({
    colId: c.id, headerName: c.head, headerTooltip: c.help, suppressHeaderMenuButton: true, sortable: !!c.by, comparator: (a: unknown, b: unknown, _x, _y, down) => compareForAgGrid(a, b, down), sort: c.first ?? null,
    valueGetter: ({ data }) => (data && c.by ? c.by(data) : null), cellRenderer: ({ data }: ICellRendererParams<T>) => (data ? <span className={c.number ? s.number : s.cell}>{c.draw(data)}</span> : null),
    ...(c.grow ? { flex: c.grow, minWidth: c.min ?? 140 } : { width: c.width ?? 140 }), ...(c.number ? { headerClass: 'ag-right-aligned-header' } : {}),
  })), [columns])
  const keys = useMemo(() => [{ keyLabel: '↑ ↓', label: 'move' }, ...(onOpen ? [{ keyLabel: 'Enter', label: opens }] : [])], [onOpen === undefined, opens]) // eslint-disable-line react-hooks/exhaustive-deps
  usePageKeys(narrow || long || !rows?.length ? null : keys)
  const footer = long ? <AreaGridFooter offset={offset} pageSize={size} total={rows!.length} onPage={setAt} onPageSize={(n) => { setSize(n); setAt(0) }} hints={narrow ? null : keys} /> : undefined
  const above = (search || chips || tools || (rows && !inCard)) && <div className={s.above}>{search && <span className={s.search}>{search}</span>}{chips}<span className={s.count}>{rows && (rows.length || of) && !inCard ? countWords(rows.length, of, noun) : ''}</span>{tools}</div>
  const none = rows !== null && rows.length === 0
  if (narrow) return (
    <div className={inCard ? `${s.page} ${s.inCard}` : s.page}>{above}
      <GridCardList<T> label={label} rows={rows && shown} rowId={rowId} touch state={none ? empty : undefined} columns={defs.filter((d) => columns.find((c) => c.id === d.colId)?.phone !== 'hide')}
        fields={Object.fromEntries(columns.map((c) => [c.id, { role: c.phone === 'hide' ? undefined : c.phone ?? 'field', draw: (row: T) => (c.phone === 'title' && onOpen ? <Button variant="link" inline wrap onClick={() => onOpen(row)}>{c.draw(row)}</Button> : c.draw(row)) }]))} />
      {footer}
    </div>
  )
  return (
    <GridDensityProvider value="compact">
      <div className={inCard ? `${s.page} ${s.inCard}` : s.page}>{above}
        {none ? <div className={s.none}>{empty}</div> : rows === null ? <div className={s.wait} role="status" aria-label="Reading…">{WAITING.map((row) => <span key={row}><Skeleton width={`${70 - row * 7}%`} /></span>)}</div> : (
          <GridCard footer={footer}>
            <NexusGrid<T> plain plainMaxHeight={ALL_ROWS} rows={oneLine ? 'text' : 'two-line'} rowData={shown as T[]} getRowId={idOf} columnDefs={defs} suppressCellFocus={false}
              onRowClicked={pressed} onCellKeyDown={keyed} />
          </GridCard>
        )}
      </div>
    </GridDensityProvider>
  )
}
