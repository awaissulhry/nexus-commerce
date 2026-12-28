'use client'

/**
 * The one list of the Ad Manager. The server searches, filters, sorts and turns the pages; this draws one page of it.
 *
 *   toolbar   number of lines · search · filter chips … ready set · views · columns · export. With ticked lines: what can be
 *             done with them instead.
 *   cells     plain elements (dom.tsx); whatever can be pressed says so with `data-act`, and one listener here hears them all
 *   phone     the same columns as cards
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import type { AdsManagerSort } from '@nexus/shared/ads-manager'
import { GridCard, GridPager, GridSelectionActions, GridToolbar, NexusGrid, gridSelection, type GridApi, type NexusGridProps } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, type FilterDimension } from '@/design-system/patterns'
import { Input } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { count } from './format'
import { SORT_COLUMN, type Col } from './columns'
import { Steady } from './parts'
import { roomFor, stepOut, withRoom, type RoomCol } from './room'
import { isPickable, type Row } from './rows'

export interface ManagerListProps {
  noun: string
  /** All lines that fit, on every page. */
  total: number
  rows: Row[]
  totals: Row[]
  cols: Col[]
  phone: boolean
  search: { words: string; value: string; onChange: (q: string) => void }
  filters: { chips: FilterDimension[]; more: FilterDimension[]; on: number; onClear: () => void }
  tools?: ReactNode
  /** At the start of the bar, before the search: the switch between the views of a page. */
  lead?: ReactNode
  sort: { sort: AdsManagerSort; dir: 'asc' | 'desc'; onChange: (sort: AdsManagerSort, dir: 'asc' | 'desc') => void }
  page: { number: number; pages: number; size: number; /** All lines stand here: no pages. */ hide?: boolean; onPage: (n: number) => void; onSize: (n: number) => void }
  /** Ticked lines and what can be done with them. */
  picked: { rows: Row[]; all: boolean; onChange: (rows: Row[]) => void; bar: ReactNode }
  /** Something in a cell was pressed. `at`: the element, for what opens beside it. */
  onAct: (what: string, row: Row, at: HTMLElement) => void
  onOpen: (row: Row) => void
  /** The next page of lines is on its way: the old ones stay, a little pale. */
  waiting: boolean
  /** Instead of the lines: empty, not read. */
  state?: ReactNode
  rowClass?: (row: Row) => string | undefined
  widths: Record<string, number>
  onWidth: (id: string, width: number) => void
  /** Changes in the words of the cells that are not in the rows (a number typed but not saved): draw these lines again. */
  redraw: { keys: readonly string[]; stamp: number }
  cardSub?: (row: Row) => ReactNode
  cardMeta?: (row: Row) => ReactNode
  phoneTotals?: ReactNode
  hrefOf?: (row: Row) => string | null
  /** A rule is dragged over the lines. */
  drop?: { over: (row: Row) => boolean; onDrop: (row: Row, data: DataTransfer) => void }
}

export const PAGE_SIZES = [25, 50, 100, 200]
/** From here the grid gets a height of its own and draws only what is seen. */
const TALL = 60

const keyOf = (x: { data: Row }) => x.data.key

/** Words typed in the search: asked 250 ms after the last key. */
export function SearchBox({ words, value, onChange }: ManagerListProps['search']) {
  const [text, setText] = useState(value)
  const told = useRef(value)
  useEffect(() => { if (value !== told.current) { told.current = value; setText(value) } }, [value])
  useEffect(() => {
    if (text === told.current) return
    const t = window.setTimeout(() => { told.current = text; onChange(text) }, 250)
    return () => window.clearTimeout(t)
  }, [text, onChange])
  return <Input size="sm" value={text} onChange={(e) => setText(e.target.value)} leadingIcon={<Search size={14} />} placeholder={words} aria-label={words} />
}

export function ManagerList(p: ManagerListProps) {
  const router = useRouter()
  const api = useRef<GridApi<Row> | null>(null)
  const latest = useRef(p); latest.current = p
  const pickable = p.picked.rows.length > 0

  /** One listener for every cell: a link walks, a button acts. */
  const press = useCallback((e: MouseEvent<HTMLElement>, rowOf: (el: HTMLElement) => Row | null) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act], a[href]')
    if (!el) return
    const row = rowOf(el)
    if (el.dataset.act) { if (row) { e.stopPropagation(); latest.current.onAct(el.dataset.act, row, el) } return }
    const href = el.getAttribute('href')
    if (!href || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    e.preventDefault(); router.push(href)
  }, [router])

  const gridRow = useCallback((el: HTMLElement): Row | null => {
    const id = el.closest<HTMLElement>('[row-id]')?.getAttribute('row-id')
    return id ? api.current?.getRowNode(id)?.data ?? null : null
  }, [])

  const { keys, stamp } = p.redraw
  useEffect(() => {
    if (!stamp || !api.current) return
    const nodes = keys.flatMap((k) => api.current!.getRowNode(k) ?? [])
    if (nodes.length) api.current.refreshCells({ rowNodes: nodes })
  }, [keys, stamp])
  // The ticks of the grid follow the page's ("Clear", "Pick all", another page).
  const setting = useRef(false)
  useEffect(() => {
    const g = api.current
    if (!g) return
    const want = new Set(p.picked.rows.map((r) => r.key))
    setting.current = true
    g.forEachNode((n) => { const on = p.picked.all ? isPickable(n.data) : want.has(n.data?.key ?? ''); if (n.isSelected() !== on) n.setSelected(on, false, 'api') })
    setting.current = false
  }, [p.picked.rows, p.picked.all, p.rows])

  // The grid keeps these: a new function each time would make it work out its columns again (`latest` has today's page).
  const on = useMemo((): Pick<NexusGridProps<Row>, 'getRowClass' | 'onGridReady' | 'onSelectionChanged' | 'onColumnResized' | 'onSortChanged' | 'onRowClicked'> => ({
    getRowClass: (x) => (x.data && latest.current.rowClass?.(x.data)) || undefined,
    onGridReady: (e) => { api.current = e.api; const w = Object.entries(latest.current.widths); if (w.length) e.api.applyColumnState({ state: w.map(([colId, width]) => ({ colId, width, flex: null })) }) },
    onSelectionChanged: (e) => { if (!setting.current && e.source !== 'api' && e.source !== 'rowDataChanged') latest.current.picked.onChange(e.api.getSelectedRows()) },
    onColumnResized: (e) => { if (e.finished && e.source === 'uiColumnResized' && e.column) latest.current.onWidth(e.column.getColId(), e.column.getActualWidth()) },
    onSortChanged: (e) => { if (e.source !== 'uiColumnSorted') return; const c = e.api.getColumnState().find((s) => s.sort); const sort = c && (e.api.getColumnDef(c.colId)?.context as { sort?: AdsManagerSort } | undefined)?.sort; if (sort) latest.current.sort.onChange(sort, c!.sort as 'asc' | 'desc') },
    onRowClicked: (e) => { const t = e.event?.target as HTMLElement | undefined; if (e.data && t && !t.closest('button, a, input, [role=switch], [data-act], .ag-selection-checkbox, .ag-checkbox-input-wrapper')) latest.current.onOpen(e.data) },
  }), [])
  const tall = p.rows.length > TALL
  // A number is never cut: its column has the room of the longest one of these rows.
  const flat = useMemo(() => p.cols.flatMap((c) => (c as RoomCol).children ?? [c as RoomCol]), [p.cols])
  const need = JSON.stringify(useMemo(() => (p.phone ? {} : roomFor(flat, p.rows, p.totals ?? [])), [p.phone, flat, p.rows, p.totals]))
  const box = useRef<HTMLDivElement>(null), [room, setRoom] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = box.current; if (!el) return
    const look = () => setRoom(Math.floor(el.clientWidth)), seen = new ResizeObserver(look)
    look(); seen.observe(el)
    return () => seen.disconnect()
  }, [p.phone])
  const own = useMemo(() => withRoom(p.cols as RoomCol[], JSON.parse(need) as Record<string, number>, p.widths), [p.cols, need, p.widths])
  // The grid takes a width only when it is built. Rows that come later can need more ("Archived", a bigger number): their column grows then, and never gets smaller.
  useEffect(() => {
    const g = api.current, more = g ? own.flatMap((c) => c.children ?? [c]).filter((c) => c.colId && !p.widths[c.colId] && typeof c.width === 'number' && c.width > (g.getColumn(c.colId)?.getActualWidth() ?? Infinity)) : []
    if (more.length) g!.applyColumnState({ state: more.map((c) => ({ colId: c.colId!, width: c.width })) })
  }, [own, p.widths])
  // The same columns stay the same object while the window moves by a few pixels: the grid is not built again.
  const gone = stepOut(own, room).filter((c, i) => c.hide && !own[i]!.hide).map((c) => c.colId).join()
  const cols = useMemo(() => (gone ? own.map((c) => (gone.split(',').includes(c.colId!) ? { ...c, hide: true } : c)) : own) as Col[], [own, gone])
  const selection = useMemo(() => gridSelection<Row>({ isRowSelectable: (n) => !n.rowPinned && isPickable(n.data) }), [])
  const bar = <FilterBar layout="chips" dimensions={p.filters.chips} more={p.filters.more.length ? { dimensions: p.filters.more } : undefined} activeCount={p.filters.on} onClear={p.filters.onClear} />
  const amount = <><b>{count(p.total)}</b> {p.noun}</>

  if (p.phone) {
    const byKey = new Map(p.rows.map((r) => [r.key, r]))
    return (
      <div className="am-phone" onClickCapture={(e) => press(e, (el) => byKey.get(el.closest<HTMLElement>('[data-row-id], [data-id]')?.dataset.rowId ?? '') ?? rowIn(el, byKey))}>
        {(p.lead || p.tools) && <div className="am-phone-tools">{p.lead}{p.tools}</div>}
        {p.phoneTotals}
        <GridCardList<Row> label={p.noun} rows={p.rows} rowId={(r) => r.key}
          columns={[...flat.filter((c) => !c.hide).map((c) => ({ ...c, cellRenderer: withKey(c) })), ...(p.cardSub ? [{ colId: '__sub', headerName: 'sub', cellRenderer: ({ data }: { data: Row }) => <span className="am-small am-sub">{p.cardSub!(data)}</span> } as Col] : [])]}
          fields={{ actions: { role: 'aside' }, ...(p.cardSub ? { __sub: { role: 'subtitle' } } : {}) } as never} count={amount} search={<SearchBox {...p.search} />} tools={bar} hrefOf={p.hrefOf} cardMeta={p.cardMeta} state={p.state}
          sort={{ colId: SORT_COLUMN[p.sort.sort] ?? 'spend', dir: p.sort.dir }} onSortChange={(s) => { const sort = (flat.find((c) => c.colId === s?.colId)?.context as { sort?: AdsManagerSort } | undefined)?.sort; if (s && sort) p.sort.onChange(sort, s.dir) }}
          selection={{ selected: p.picked.rows.map((r) => r.key), onChange: (ids) => p.picked.onChange(ids.flatMap((id) => byKey.get(id) ?? [])), actions: p.picked.bar }} />
        {!p.state && !p.page.hide && <GridPager page={p.page.number} pageCount={p.page.pages} pageSize={p.page.size} onPage={p.page.onPage} onPageSize={p.page.onSize} pageSizes={PAGE_SIZES} />}
      </div>
    )
  }

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    // Enter on a cell presses what is in it: every button of the list works without a mouse.
    // On the button itself too (the keyboard is there after a menu): the grid would keep that Enter for itself.
    if (e.key !== 'Enter') return
    const at = e.target as HTMLElement, el = at.matches('.ag-cell') ? at.querySelector<HTMLElement>('[data-act], a[href]') : at.closest<HTMLElement>('.ag-cell [data-act], .ag-cell a[href]')
    if (el) { e.preventDefault(); e.stopPropagation(); el.click() }
  }
  const dropRow = (e: { target: EventTarget | null }) => { const el = e.target as HTMLElement; const row = gridRow(el); return row && p.drop?.over(row) ? { row, id: el.closest('[row-id]')!.getAttribute('row-id')! } : null }
  const light = (id: string | null) => document.querySelectorAll<HTMLElement>('.am-list .ag-row').forEach((r) => r.classList.toggle('am-drop', id !== null && r.getAttribute('row-id') === id))
  return (
    <div ref={box} className="am-list" data-waiting={p.waiting || undefined} aria-busy={p.waiting} onClick={(e) => press(e, gridRow)} onKeyDownCapture={onKey}
      onDragOver={p.drop ? (e) => { const at = dropRow(e); light(at?.id ?? null); if (at) { e.preventDefault(); e.dataTransfer.dropEffect = 'link' } } : undefined} onDragLeave={p.drop ? () => light(null) : undefined}
      onDrop={p.drop ? (e) => { const at = dropRow(e); light(null); if (at) { e.preventDefault(); p.drop!.onDrop(at.row, e.dataTransfer) } } : undefined}>
      <GridCard
        toolbar={
          <GridToolbar wrap count={pickable ? undefined : <Steady wide>{amount}</Steady>} right={pickable ? undefined : p.tools}>
            {pickable ? <GridSelectionActions>{p.picked.bar}</GridSelectionActions> : <>{p.lead}<span className="am-search" data-wide={p.search.words.length > 20 || undefined}><SearchBox {...p.search} /></span>{bar}</>}
          </GridToolbar>
        }
        footer={p.state || p.page.hide ? undefined : <GridPager page={p.page.number} pageCount={p.page.pages} pageSize={p.page.size} onPage={p.page.onPage} onPageSize={p.page.onSize} pageSizes={PAGE_SIZES} />}
      >
        {p.state ?? (
          <NexusGrid<Row>
            key={tall ? 'tall' : 'auto'} density="cozy" rows="two-line" {...(tall ? { height: 'min(78vh, 980px)' } : { domLayout: 'autoHeight' as const })}
            rowData={p.rows} pinnedBottomRowData={p.totals} getRowId={keyOf} columnDefs={cols} rowSelection={selection} maintainColumnOrder={false}
            suppressCellFocus={false} animateRows={false} {...on}
          />
        )}
      </GridCard>
    </div>
  )
}

/** On a card the key of the line stands on each drawn field, so one listener finds the line there too. */
function withKey(c: Col) {
  const Draw = c.cellRenderer as (x: { data: Row }) => ReactNode
  return function Field({ data }: { data: Row }) { return <span data-row-id={data.key} className="am-field"><Draw data={data} /></span> }
}
const rowIn = (el: HTMLElement, rows: Map<string, Row>): Row | null => { const at = el.closest('li, article')?.querySelector<HTMLElement>('[data-row-id]')?.dataset.rowId; return (at && rows.get(at)) || null }
