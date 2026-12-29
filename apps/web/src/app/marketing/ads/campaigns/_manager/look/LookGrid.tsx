'use client'

/**
 * A list of Google or Meta in the Ad Manager's look. Their lists come whole (a few hundred lines at most), so searching,
 * filtering, sorting and paging happen here. It takes the same columns and filters as the older grid it stands in for, and
 * says them in the page's words; what does not fit beside the others is one press away in "Columns".
 */
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Columns3, Download } from 'lucide-react'
import { EmptyState } from '@/design-system/components'
import { GridCard, GridPager, GridToolbar, NexusGrid, type ColDef, type NexusGridProps } from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { FilterBar, PreferencesModal, type FilterDimension } from '@/design-system/patterns'
import { filterRows } from '@/design-system/patterns/workspace-grid/filterRows'
import { Button, Skeleton, ToolbarButton } from '@/design-system/primitives'
import { enabledRank } from '../../_grid/enabledRank'
import type { FilterState, GridColumn, GridFilter, RangeVal } from '../../_grid/AdsDataGrid'
import { count } from '../format'
import { SearchBox } from '../ManagerList'
import { longest, lookLabel, lookPrefs, lookSort, NEAR_COLUMNS, widthFor } from './lookRules'

export interface LookGridProps<T> {
  rows: T[]; loading?: boolean; rowId: (row: T) => string; noun: string; firstColLabel: string
  renderFirst: (row: T) => ReactNode; firstSortValue?: (row: T) => string | number | null | undefined
  /** The small line under the name. */
  sub?: (row: T) => string | null
  columns: GridColumn<T>[]; filters?: GridFilter[]; filterState?: FilterState; onFilterStateChange?: (s: FilterState) => void; initialFilters?: FilterState
  searchPlaceholder?: string; searchValue?: (row: T) => string; showTotal?: boolean; totalFirst?: string; defaultSort?: { key: string; dir: 'asc' | 'desc' }
  /** What runs stands before what is paused or gone, whatever the order. */
  enabledFirst?: (row: T) => Parameters<typeof enabledRank>[0]
  /** The grid's older name for its kept columns; what somebody chose there still holds. */
  storageKey: string
  emptyLabel?: string; rowHeight?: number; onRowClick?: (row: T) => void
}
const idOf = (x: { data: { id: string } }) => x.data.id
const FIRST = 'first', words = (n: string) => n.charAt(0).toLowerCase() + n.slice(1)
const text = (x: ReactNode): string | null => (typeof x === 'string' || typeof x === 'number' ? String(x) : null)

export function LookGrid<T>(p: LookGridProps<T>) {
  const phone = useCardList(), { columns, rowId } = p, noun = words(p.noun), many = `${noun}${/s$/.test(noun) ? '' : 's'}`
  const [q, setQ] = useState(''), [mine, setMine] = useState<FilterState>(p.initialFilters ?? {}), [sort, setSort] = useState(p.defaultSort ?? { key: FIRST, dir: 'asc' as const }), [page, setPage] = useState(1), [size, setSize] = useState(50), [choosing, setChoosing] = useState(false)
  const [shown, setShown] = useState<string[]>(() => lookPrefs(p.storageKey, columns.map((c) => c.key)) ?? NEAR_COLUMNS(columns))
  const picked = p.filterState ?? mine, latest = useRef(p); latest.current = p
  const change = (key: string, v: string | string[] | RangeVal) => { const next = { ...picked, [key]: v }; setPage(1); if (p.onFilterStateChange) p.onFilterStateChange(next); if (!p.filterState) setMine(next) }
  const clear = () => { setPage(1); setQ(''); if (p.onFilterStateChange) p.onFilterStateChange({}); if (!p.filterState) setMine({}) }

  const fits = useMemo(() => {
    const typed = q.trim().toLowerCase(), some = filterRows(p.rows, p.filters, picked, columns).filter((r) => !typed || (p.searchValue?.(r) ?? '').toLowerCase().includes(typed))
    const by = sort.key === FIRST ? p.firstSortValue : columns.find((c) => c.key === sort.key)?.sortValue
    const sorted = by ? lookSort(some, by, sort.dir) : some, state = latest.current.enabledFirst
    return state ? lookSort(sorted, (r) => enabledRank(state(r)), 'asc') : sorted
  }, [p.rows, p.filters, picked, columns, q, sort, p.searchValue, p.firstSortValue])
  const pages = Math.max(1, Math.ceil(fits.length / size)), at = Math.min(page, pages), rows = fits.slice((at - 1) * size, at * size)

  type Line = { id: string; row: T | null }
  const lines = useMemo((): Line[] => rows.map((row) => ({ id: rowId(row), row })), [fits, at, size]) // eslint-disable-line react-hooks/exhaustive-deps
  const cols = useMemo((): ColDef<Line>[] => {
    const col = (key: string, head: string, draw: (row: T) => ReactNode, total: ReactNode, o: { right: boolean; sort: boolean; width?: number; tip?: string; first?: boolean }): ColDef<Line> => ({
      colId: key, headerName: head, headerTooltip: o.tip, ...(o.first ? { flex: 1, minWidth: o.width ?? 240 } : { width: o.width ?? widthFor(head, 0) }), ...(o.right ? { type: 'rightAligned' } : {}), cellClass: `nds-ag-cell${o.right ? ' am-r' : ''}`,
      cellRenderer: ({ data }: { data?: Line }) => (!data ? null : <span className="am-cell"><span className="am-look-cell">{data.row ? draw(data.row) : <b>{total}</b>}</span></span>), sortable: o.sort, comparator: () => 0, sortingOrder: ['desc', 'asc'], suppressHeaderMenuButton: true, sort: sort.key === key ? sort.dir : null,
    })
    const by = new Map(columns.map((c) => [c.key, c]))
    return [
      col(FIRST, p.firstColLabel, (r) => { const under = latest.current.sub?.(r); return <span className="am-two">{latest.current.onRowClick ? <Button variant="link" inline className="am-name am-namebtn" onClick={() => latest.current.onRowClick!(r)}>{latest.current.renderFirst(r)}</Button> : <b>{latest.current.renderFirst(r)}</b>}{under && <em>{under}</em>}</span> }, `${p.totalFirst ? 'All' : 'The'} ${count(fits.length)} ${fits.length === 1 ? noun : many} shown`, { right: false, sort: !!p.firstSortValue, first: true, width: Math.round(Math.min(340, Math.max(240, 36 + 7.8 * Math.max(0, ...p.rows.slice(0, 200).map((r) => longest(latest.current.renderFirst(r))))))) }),
      ...shown.flatMap((k) => { const c = by.get(k); return c ? [col(k, lookLabel(c), c.render, typeof c.total === 'function' ? c.total(fits) : c.total, { right: c.align ? c.align === 'right' : c.metric !== false, sort: !!c.sortValue && c.sortable !== false, tip: c.tip, width: c.width ?? widthFor(lookLabel(c), Math.max(0, ...p.rows.slice(0, 200).map((r) => longest(c.render(r))))) })] : [] }),
    ]
  }, [columns, shown, fits, p.rows, sort]) // eslint-disable-line react-hooks/exhaustive-deps

  const heard = useMemo((): Pick<NexusGridProps<Line>, 'onSortChanged' | 'onRowClicked'> => ({
    onSortChanged: (e) => { if (e.source !== 'uiColumnSorted') return; const s = e.api.getColumnState().find((c) => c.sort); if (s) { setSort({ key: s.colId, dir: s.sort as 'asc' }); setPage(1) } },
    onRowClicked: (e) => { if (e.data?.row && !(e.event?.target as HTMLElement).closest('button, a, input')) latest.current.onRowClick?.(e.data.row) },
  }), [])
  const dims = (p.filters ?? []).map((f): FilterDimension => {
    const v = picked[f.key], label = f.label === 'Campaign type' ? 'Type' : f.label
    if (f.kind === 'range') { const r = (v as RangeVal | undefined) ?? { min: '', max: '' }; return { key: f.key, label: lookLabel({ key: f.key, label: f.label }), kind: 'range', unit: f.unit, min: r.min, max: r.max, onChange: (min, max) => change(f.key, { min, max }) } }
    if (f.kind === 'multiselect') return { key: f.key, label, kind: 'multiselect', value: (v as string[] | undefined) ?? [], options: f.options, searchable: f.searchable, onChange: (x) => change(f.key, x) }
    return { key: f.key, label, kind: 'select', value: (v as string | undefined) ?? '', options: [{ value: '', label: 'All' }, ...f.options.filter((o) => o.value)], onChange: (x) => change(f.key, x) }
  })
  const on = Object.values(picked).filter((v) => (Array.isArray(v) ? v.length : typeof v === 'string' ? v : v && (v.min || v.max))).length
  const bar = dims.length ? <FilterBar layout="chips" dimensions={dims.filter((d) => d.kind !== 'range')} more={dims.some((d) => d.kind === 'range') ? { dimensions: dims.filter((d) => d.kind === 'range') } : undefined} activeCount={on} onClear={clear} /> : null
  const save = () => {
    const cell = (x: string | number | null | undefined) => { const t = x == null ? '' : String(x); return /^[=+\-@\t\r]/.test(t) && Number.isNaN(Number(t)) ? `"'${t.replace(/"/g, '""')}"` : /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
    const all = [[p.firstColLabel, ...columns.map(lookLabel)], ...fits.map((r) => [p.searchValue?.(r) ?? text(p.renderFirst(r)) ?? rowId(r), ...columns.map((c) => text(c.render(r)) ?? c.sortValue?.(r) ?? '')])]
    const url = URL.createObjectURL(new Blob([`\uFEFF${all.map((r) => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a')
    a.href = url; a.download = `${p.storageKey.replace(/^h10-|-cols$/g, '')}-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(url)
  }
  const tools = <><ToolbarButton icon={<Columns3 size={14} />} label="Columns" onClick={() => setChoosing(true)} /><ToolbarButton icon={<Download size={14} />} label="Save as CSV" onClick={save} /></>
  // "40 products", and while a person searches "3 of 40" in the same room: the field they type in stays under their hands.
  const all = p.rows.length, whole = <><b>{count(all)}</b> {all === 1 ? noun : many}</>
  const amount = p.loading ? <Skeleton width={90} /> : fits.length === all ? whole : <span className="ads-count"><span className="was" aria-hidden>{whole}</span><span><b>{count(fits.length)}</b> of {count(all)}<span className="noun"> {many}</span></span></span>
  const search = p.searchValue && <SearchBox words={p.searchPlaceholder?.replace(/…$/, '') ?? `Search ${many}`} value={q} onChange={(x) => { setQ(x); setPage(1) }} />
  const total: Line[] = p.showTotal && fits.length ? [{ id: 'total', row: null }] : []
  const state = p.loading ? <div className="am-reading" role="status" aria-label={`Reading ${many}`}>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} width="100%" />)}</div>
    : !fits.length ? <EmptyState title={on || q ? `No ${noun} fits these filters` : `No ${many} here`} description={on || q ? `${count(p.rows.length)} ${many} are here. Your filters hide them all.` : p.emptyLabel} action={on || q ? <Button size="sm" onClick={clear}>Clear the filters</Button> : undefined} /> : null
  const pager = !state && fits.length > 25 ? <GridPager page={at} pageCount={pages} pageSize={size} onPage={setPage} onPageSize={(n) => { setSize(n); setPage(1) }} pageSizes={[25, 50, 100, 200]} /> : undefined

  return (
    <>
      {phone ? (
        <div className="am-phone">
          <div className="am-phone-tools">{tools}</div>
          <GridCardList<Line> label={many} rows={lines} rowId={(r) => r.id} columns={cols} count={amount} search={search || undefined} tools={bar ?? undefined} state={state ?? undefined}
            sort={{ colId: sort.key, dir: sort.dir }} onSortChange={(s) => { if (s) setSort({ key: s.colId, dir: s.dir }) }} />
          {pager}
        </div>
      ) : (
        <GridCard toolbar={<GridToolbar wrap count={amount} right={tools}>{search && <span className="am-search">{search}</span>}{bar}</GridToolbar>} footer={pager}>
          {state ?? <NexusGrid<Line> key={shown.join()} density="cozy" rows="two-line" rowHeight={p.rowHeight} domLayout="autoHeight" rowData={lines} pinnedBottomRowData={total} getRowId={idOf} columnDefs={cols} animateRows={false} {...heard} />}
        </GridCard>
      )}
      {choosing && <PreferencesModal open onClose={() => setChoosing(false)} title="Columns" value={{ visibleColumns: [FIRST, ...shown], stickyFirstColumn: true, stickyLastColumn: false, pageSize: size, sortBy: sort.key, sortDir: sort.dir }} defaultVisible={[FIRST, ...NEAR_COLUMNS(columns)]} showSticky={false} pageSizeChoices={[25, 50, 100, 200]} inViewCount
        allColumns={[{ key: FIRST, label: p.firstColLabel, defaultLocked: true }, ...columns.map((c) => ({ key: c.key, label: lookLabel(c) }))]} sortFieldOptions={[...(p.firstSortValue ? [{ value: FIRST, label: p.firstColLabel }] : []), ...columns.filter((c) => c.sortValue).map((c) => ({ value: c.key, label: lookLabel(c) }))]}
        onConfirm={(v) => { const keys = v.visibleColumns.filter((k: string) => k !== FIRST); setShown(keys); setSize(v.pageSize); setSort({ key: v.sortBy, dir: v.sortDir }); try { window.localStorage.setItem(`nexus.ads.look.${p.storageKey}`, JSON.stringify(keys)) } catch { /* for this visit */ } setChoosing(false) }} />}
    </>
  )
}
