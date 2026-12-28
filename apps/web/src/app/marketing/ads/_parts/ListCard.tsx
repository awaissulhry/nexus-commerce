'use client'

/**
 * The one list of Nexus Advertising: every new page draws its list with this, so all lists look and work the same.
 *
 *   toolbar   the view switch, how many, the search, the filter chips … the page's own buttons, columns, a file.
 *   ticked    the toolbar becomes the bar of the ticked rows (`bulk`).
 *   a row     opens its window (`onOpen`); on a phone the same columns are cards.
 *
 * The page filters (`filters`, `more`) and hands over the rows that are left; the search is the list's own, or the page's
 * when it stands in the address (`q`). Which columns stand there, and in which order, is kept in this browser (`remember`);
 * a list with saved views (`saved`) leaves that to them.
 */
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Columns3, Download, MoreHorizontal, Search } from 'lucide-react'
import { Menu, ToolbarButton, type MenuItemDef } from '@/design-system/components'
import { actionsColumn, GridCard, GridPager, GridSelectionActions, GridToolbar, NexusGrid, gridSelection, rowVerbHeld, type ColDef, type GridApi, type GridRowKind, type GridStateApi, type IRowNode, type RowVerb, type RowVerbs } from '@/design-system/grid'
import { GridCardList, useCardList, type CardFieldOverride } from '@/design-system/grid/card-list'
import { ColumnCustomizer, FilterBar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { saveCsv, saveExcel } from './listFile'
import { boxKeys } from './fieldKeys'
import { nameOpens } from './cardCells'
import { withContext } from './cardContext'
import { fitWidth } from './fitWidth'
import { growHeads } from './growHeads'
import { growNumbers } from './growNumbers'
import { rowHeightWithTop } from './pinnedRow'
import { Swap } from './Swap'
import { menuNow, verbsNow } from './verbsNow'
import './parts.css'

/** The id of the row with the sums of all rows; it holds no box and no control. */
export const TOTALS_ID = '__all'

export interface ListCardProps<T extends { id: string }> {
  /** "plans". */
  noun: string
  /** Its one, when that is not the word without its "s": "search". */
  one?: string
  /** Its rows after the page's filters; null while they are read the first time. */
  rows: readonly T[] | null
  /** How many there are without a filter. */
  total: number
  /** The longest things the count says in the lists of this page: it keeps the room for them, so nothing beside it moves. */
  room?: readonly string[]
  cols: ColDef<T>[]
  /** The words a search looks in. */
  searchIn: (row: T) => string
  /** The list's name in this browser's memory. */
  remember: string
  views?: { value: string; label: string }[]; view?: string; onView?: (v: string) => void
  filters?: FilterDimension[]; more?: FilterDimension[]; onClear?: () => void
  /** The page's own buttons at the right (one primary at most). */
  actions?: ReactNode
  bulk?: (rows: T[], clear: () => void) => ReactNode
  /** Every row starts ticked and stays so until a person takes its tick away (`off`, by id). The bar for the ticked rows is the page's own. */
  picks?: { off: ReadonlySet<string>; onOff: (off: ReadonlySet<string>) => void }
  /** The list fills it: its table, for the keys of a page. Null on a phone. */
  table?: { current: GridApi<T> | null }
  onOpen?: (row: T) => void
  /** false: the name of a card has buttons of its own (a tree), so it is not one itself. */
  cardOpens?: boolean
  /** Rows that open nothing (a line "No portfolio"): their name on a card is plain words. */
  shut?: (row: T) => boolean
  /** The buttons of a row (at most two): at the right end of the table, at the foot of a card on a phone. */
  verbs?: (row: T) => RowVerb<T>[]
  /** The ⋯ of a row, on a phone at the end of its card. Its name for a screen reader: `rowMenuName`. */
  rowMenu?: (row: T) => MenuItemDef[]
  rowMenuName?: (row: T) => string
  hrefOf?: (row: T) => string | null
  /** The row with the sums, from the rows the search leaves. */
  totals?: (shown: readonly T[]) => T
  /** `context.current` of the grid: `onMode` and its like. */
  handlers?: Record<string, unknown>
  /** Rows that stand above the list whatever its order (the Brain above the rules): a press opens them, no box to tick. */
  pinned?: readonly T[]
  /** Saved views (`useGridState`): the grid's own memory then holds the columns, and `remember` only names the file. */
  saved?: Pick<GridStateApi<never>, 'initialState' | 'bind'>
  /** The words in the empty search box: "Search a word". */
  searchWords?: string
  /** The search, when the page keeps it. */
  q?: string; onQ?: (q: string) => void
  /** The rows of this page in the order shown: for what is read only for the rows a person sees. */
  onSeen?: (ids: string[]) => void
  /** The list fills it: every row in the order shown now, for the arrows of a window. */
  order?: { current: () => string[] }
  /** The read failed and nothing stands here (`nothing` says why): the count is "Not read", never 0. */
  unread?: boolean
  /** The page has its own window for a file: the button Export opens that. */
  onFile?: () => void
  /** Drawn when no row is left. */
  nothing?: ReactNode
  kind?: GridRowKind
  pager?: boolean
  /** The server sorts, over all its pages: the order now (null: its own), and what a press on a head asks. The columns say `serverSort(...)`. */
  sorted?: { now: { colId: string; dir: 'asc' | 'desc' } | null; onChange: (s: { colId: string; dir: 'asc' | 'desc' } | null) => void }
  /** Under the rows, when the server turns the pages (`pager` is then false). */
  foot?: ReactNode
  /** On a phone: the place of a column on the card, the line under its title, what stands at its right. */
  card?: Record<string, CardFieldOverride<T>>
  cardSub?: (row: T) => ReactNode
  cardMeta?: (row: T) => ReactNode
}

interface Kept { key: string; visible: boolean }
const keyOf = (name: string) => `nexus.ads.columns.${name}`
function kept(name: string): Kept[] | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(keyOf(name)) ?? 'null')
    return Array.isArray(v) && v.every((x) => typeof x?.key === 'string') ? v : null
  } catch { return null }
}
const named = <T,>(c: ColDef<T>) => !!c.colId && !!c.headerName?.trim()

/** Columns whose order the server makes: the arrow shows it, and the grid leaves the rows as they came. The others cannot be sorted. The first of `can` is the server's own order: a third press on another head goes back to it. */
export const serverSort = <T,>(cols: ColDef<T>[], can: readonly string[], now: { colId: string; dir: 'asc' | 'desc' }): ColDef<T>[] => cols.map((c) => (can.includes(c.colId ?? '') ? { ...c, sortable: true, comparator: () => 0, sort: c.colId === now.colId ? now.dir : null, ...(c.colId === can[0] ? { sortingOrder: ['desc', 'asc'] as const } : {}) } as ColDef<T> : { ...c, sortable: false }))
/** A column is as wide as its own name with what stands beside it (the sort arrow, the button of the menu), so that a press on it never cuts the name. */
const roomy = <T,>(cols: ColDef<T>[]): ColDef<T>[] => cols.map((c) => (typeof c.width === 'number' && named(c) ? { ...c, width: Math.max(c.width, fitWidth([c.headerName], { min: 0, more: 30 + (c.sortable === false ? 0 : 16) + (c.suppressHeaderMenuButton ? 0 : 24), px: 11.5, weight: 700 })) } : c))

/**
 * The first list of a page can be drawn a moment before its style is there: the buttons then measure a cell without its
 * edges, and the last one is cut. This waits until the edges are there, and lets them measure again when one is really cut
 * (to draw all of them again costs more than the rest of a click).
 */
function uncut<T>(api: GridApi<T>, turns = 100) {
  if (api.isDestroyed()) return
  const cells = [...document.querySelectorAll<HTMLElement>('.ag-cell[col-id="actions"]')], style = cells[0] && getComputedStyle(cells[0]), edges = style ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) : 0
  if (turns > 0 && !edges) { setTimeout(() => uncut(api, turns - 1), 60); return }
  if (cells.some((x) => (x.querySelector('.nds-cell-actions')?.scrollWidth ?? 0) > x.clientWidth - edges + 1)) {
    api.refreshCells({ columns: ['actions'], force: true })
    // The column that takes the rest of the room took it before the buttons grew: it is told to take the rest again.
    requestAnimationFrame(() => { if (!api.isDestroyed()) api.applyColumnState({ state: api.getColumnState().flatMap((c) => (c.flex ? [{ colId: c.colId, flex: c.flex }] : [])) }) })
  }
}

export function ListCard<T extends { id: string }>(p: ListCardProps<T>) {
  const phone = useCardList()
  const [own, setOwn] = useState('')
  const q = p.q ?? own, setQ = p.onQ ?? setOwn
  const [picked, setPicked] = useState<T[]>([])
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [layout, setLayout] = useState<Kept[] | null>(null)
  const [per, setPer] = useState(50), [page, setPage] = useState(1), [pages, setPages] = useState(1)
  const api = useRef<GridApi<T> | null>(null)
  const context = useRef<Record<string, unknown>>({}); context.current = p.handlers ?? {}
  const openCard = useRef(p.onOpen), shutRef = useRef(p.shut); openCard.current = p.onOpen; shutRef.current = p.shut
  const opens = !!p.onOpen && p.cardOpens !== false, onCards = useMemo(() => { const cols = withContext(p.cols, context); return opens ? nameOpens(cols, p.card, (r) => openCard.current?.(r), (r) => r.id === TOTALS_ID || !!shutRef.current?.(r)) : { cols, card: p.card } }, [p.cols, p.card, opens])
  const table = p.table, ticks = useRef(p.picks), sorted = useRef(p.sorted); ticks.current = p.picks; sorted.current = p.sorted
  const saves = !!p.saved, saved = useRef(p.saved); saved.current = p.saved
  useEffect(() => { if (!saves) setLayout(kept(p.remember)) }, [p.remember, saves])

  // The box follows the keys at once; the list behind it (thousands of rows) follows when the hand rests.
  const words = useDeferredValue(q).trim().toLowerCase()
  const shown = useMemo(() => (p.rows ?? []).filter((r) => !words || p.searchIn(r).toLowerCase().includes(words)), [p.rows, words, p.searchIn])
  const menu = useRef(p.rowMenu); menu.current = p.rowMenu
  const menuName = useRef(p.rowMenuName); menuName.current = p.rowMenuName
  // The column of buttons measures itself. Told its first width again with every change of a row it shrank and grew back, which left a gap beside the table: it is told the width it has.
  const buttonsWidth = useRef<number | null>(null), keepsWidth = (def: ColDef<T>): ColDef<T> => ({ ...def, width: buttonsWidth.current ?? def.width })
  const hasMenu = !!p.rowMenu, verbs = useRef(p.verbs), hasVerbs = !!p.verbs; verbs.current = p.verbs
  const withKeys = useMemo(() => p.cols.map((c): ColDef<T> => (c.suppressKeyboardEvent || c.editable ? c : { ...c, suppressKeyboardEvent: boxKeys })), [p.cols])
  const allCols = useMemo((): ColDef<T>[] => (hasMenu ? [...withKeys, { ...keepsWidth(actionsColumn<T>({ ...(hasVerbs ? { primary: (r: T) => verbsNow(() => verbs.current, r) as unknown as RowVerbs<T> } : {}), menuLabel: (r) => menuName.current?.(r) ?? 'More', items: (r) => menuNow(() => menu.current, r) })),
    // The buttons follow the state of the row: a row that changed draws them again.
    ...(hasVerbs ? { valueGetter: (x: { data?: T }) => x.data, equals: () => false } : {}) }] : withKeys), [withKeys, hasMenu, hasVerbs])
  const cols = useMemo(() => {
    const all = roomy(allCols)
    // With saved views a column only STARTS hidden: what a view or a person says later must not be put back by these.
    if (saves) return all.map((c): ColDef<T> => (c.hide === undefined ? c : { ...c, hide: undefined, initialHide: c.hide ?? undefined }))
    if (!layout) return all
    const at = new Map(layout.map((l, i) => [l.key, { i, visible: l.visible }]))
    const place = all.filter(named).map((c, i) => ({ c: { ...c, hide: !(at.get(c.colId!)?.visible ?? !c.hide) }, i: at.get(c.colId!)?.i ?? 100 + i })).sort((a, b) => a.i - b.i).map((x) => x.c)
    let n = 0
    return all.map((c) => (named(c) ? place[n++]! : c))
  }, [layout, allCols, saves])
  const [columnsNow, setColumnsNow] = useState<Kept[] | null>(null)
  /** The columns as the grid has them now (its order, what it shows). */
  const readColumns = useCallback((a: GridApi<T>) => setColumnsNow(a.getColumnState().map((c) => ({ key: c.colId, visible: !c.hide }))), [])
  const listed = useMemo((): Array<{ key: string; label: string; visible: boolean }> => {
    const base = cols.filter(named).map((c) => ({ key: c.colId!, label: c.headerName!, visible: !(c.hide ?? c.initialHide) }))
    if (!saves || !columnsNow) return base
    const at = new Map(columnsNow.map((c, i) => [c.key, { i, visible: c.visible }]))
    return base.map((c) => ({ ...c, visible: at.get(c.key)?.visible ?? c.visible })).sort((a, b) => (at.get(a.key)?.i ?? 999) - (at.get(b.key)?.i ?? 999))
  }, [cols, saves, columnsNow])
  const hidden = listed.filter((c) => !c.visible).length
  const narrowed = !!words || shown.length !== p.total

  const pick = useCallback((rows: T[]) => setPicked(rows), [])
  const clear = useCallback(() => { api.current?.deselectAll(); setPicked([]) }, [])
  // Ticked rows are always rows of now: new numbers reach the bar, a row that is gone leaves it.
  const ticked = useMemo(() => { const now = new Map(shown.map((r) => [r.id, r])); return picked.flatMap((r) => now.get(r.id) ?? []) }, [picked, shown])

  const views = p.views && <SegmentedControl size="sm" ariaLabel="View" options={p.views} value={p.view!} onChange={(v) => p.onView?.(v)} wrap={false} />
  const label = p.searchWords ?? `Search ${p.noun}`
  const search = <Input size="sm" type="search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} leadingIcon={<Search size={14} />} placeholder={phone ? 'Search' : label} aria-label={label} />
  const active = [...(p.filters ?? []), ...(p.more ?? [])].filter((d) => (d.kind === 'multiselect' ? d.value.length > 0 : d.kind === 'toggle' ? d.value : false)).length
  const bar = p.filters && <FilterBar layout="chips" dimensions={p.filters} more={p.more?.length ? { dimensions: p.more } : undefined} activeCount={active} onClear={p.onClear} />
  // "7 plans", and while a person searches "2 of 7" in the same room: the field they type in stays under their hands.
  const whole = <><b>{p.total.toLocaleString('en-GB')}</b> {p.total === 1 ? p.one ?? p.noun.replace(/s$/, '') : p.noun}</>
  const said = p.unread ? <>Not read</> : !p.rows ? <>Reading…</> : !narrowed ? whole : <span className="ads-count"><span className="was" aria-hidden>{whole}</span><span><b>{shown.length.toLocaleString('en-GB')}</b> of {p.total.toLocaleString('en-GB')}<span className="noun"> {p.noun}</span></span></span>
  // `room`: a page with more lists than one keeps the place beside the count from list to list.
  const count = p.room ? <Swap start now={said} all={p.room.map((x) => <b key={x}>{x}</b>)} /> : said

  const sums = useMemo(() => (p.totals && shown.length > 1 ? [p.totals(shown)] : undefined), [p.totals, shown])
  const selection = useMemo(() => gridSelection<T>(), [])
  const open = useRef(p.onOpen); open.current = p.onOpen
  const seen = useRef(p.onSeen); seen.current = p.onSeen
  /** The rows of the page on screen, after filter and sort. */
  const tellSeen = useCallback((a: GridApi<T>) => {
    if (!seen.current) return
    const size = a.paginationGetPageSize(), from = a.paginationGetCurrentPage() * size, ids: string[] = []
    for (let i = from; i < Math.min(from + size, a.getDisplayedRowCount()); i++) { const id = a.getDisplayedRowAtIndex(i)?.data?.id; if (id) ids.push(id) }
    seen.current(ids)
  }, [])
  const top = p.pinned
  const orderNow = () => {
    const a = api.current, ids = (top ?? []).map((r) => r.id)
    if (a && !a.isDestroyed()) a.forEachNodeAfterFilterAndSort((n) => { if (n.data) ids.push(n.data.id) })
    else ids.push(...shown.map((r) => r.id))
    return ids
  }
  if (p.order) p.order.current = orderNow
  const cards = phone ? shown.slice(0, page * 25) : null, cardIds = cards?.map((r) => r.id).join('|')
  useEffect(() => { if (cardIds != null) seen.current?.(cardIds ? cardIds.split('|') : []) }, [cardIds])
  /** Every row that no hand took the tick from has it: also one that came in later. */
  const tick = useCallback((a: GridApi<T>) => {
    const off = ticks.current?.off
    if (!off || a.isDestroyed()) return
    const on: IRowNode<T>[] = [], no: IRowNode<T>[] = []
    a.forEachNode((n) => { if (n.data && n.isSelected() === off.has(n.data.id)) (off.has(n.data.id) ? no : on).push(n) })
    if (on.length) a.setNodesSelected({ nodes: on, newValue: true, source: 'api' })
    if (no.length) a.setNodesSelected({ nodes: no, newValue: false, source: 'api' })
  }, [])
  const off = p.picks?.off
  useEffect(() => { if (off && api.current) tick(api.current) }, [off, shown, tick])
  /** The columns whose width a person set. */
  const byHand = useRef(new Set<string>())
  // One object for the life of the list: the grid sets itself up again for each new option it is given.
  const grid = useMemo((): Partial<ComponentProps<typeof NexusGrid<T>>> => {
    /** A cell or a place on it that has a control of its own does not open the row. */
    const CONTROL = 'button, a, input, [role=switch], .ag-selection-checkbox, .nds-cell-mode'
    /** When the rows that can be seen stand still: their numbers get the room they need. */
    let soon: Array<ReturnType<typeof setTimeout>> = []
    // Twice: what a cell draws itself (two shops in one cell) can come after the first look.
    const grow = (a: GridApi<T>) => { soon.forEach(clearTimeout); soon = [setTimeout(() => { uncut(a); growNumbers(a, byHand.current) }, 80), setTimeout(() => growNumbers(a, byHand.current), 400)] }
    return {
      getRowId: (x) => x.data.id, onGridPreDestroyed: () => { api.current = null; if (table) table.current = null },
      onGridReady: (e) => {
        api.current = e.api; if (table) table.current = e.api
        if (!saved.current) return
        saved.current.bind(e.api)
        const tell = () => { if (!e.api.isDestroyed()) readColumns(e.api) }
        e.api.addEventListener('columnVisible', tell); e.api.addEventListener('columnMoved', tell); tell()
      },
      onPaginationChanged: (e) => { setPage(e.api.paginationGetCurrentPage() + 1); setPages(Math.max(1, e.api.paginationGetTotalPages())); tellSeen(e.api) },
      onModelUpdated: (e) => tellSeen(e.api),
      onRowDataUpdated: (e) => grow(e.api), onViewportChanged: (e) => grow(e.api),
      onColumnResized: (e) => { if (e.source === 'uiColumnResized') for (const c of e.columns ?? []) byHand.current.add(c.getColId()); const c = e.api.getColumn('actions'); if (!c) return; buttonsWidth.current = c.getActualWidth(); if (e.source !== 'uiColumnResized') requestAnimationFrame(() => uncut(e.api)) },
      onFirstDataRendered: (e) => { tick(e.api); requestAnimationFrame(() => uncut(e.api)); grow(e.api) },
      onSortChanged: (e) => {
        requestAnimationFrame(() => growHeads(e.api))
        if (!sorted.current || e.source !== 'uiColumnSorted') return
        const c = e.api.getColumnState().find((s) => s.sort); sorted.current.onChange(c ? { colId: c.colId, dir: c.sort as 'asc' | 'desc' } : null)
      },
      onSelectionChanged: (e) => {
        if (!ticks.current) { setPicked(e.api.getSelectedRows()); return }
        if (e.source === 'api') return
        const next = new Set(ticks.current.off)
        e.api.forEachNode((n) => { if (n.data) { if (n.isSelected()) next.delete(n.data.id); else next.add(n.data.id) } })
        ticks.current.onOff(next)
      },
      // The list of a cell closed and left the keyboard on the page: back to its cell. What was opened from it keeps its place.
      onCellEditingStopped: (e) => { window.setTimeout(() => { if (document.activeElement === document.body && !e.api.isDestroyed() && e.node.rowIndex !== null) e.api.setFocusedCell(e.node.rowIndex, e.column, e.rowPinned) }, 0) },
      onRowClicked: (e) => { if (e.data && e.node.rowPinned !== 'bottom' && !(e.event?.target as HTMLElement | null)?.closest(CONTROL)) open.current?.(e.data) },
      // By keyboard: Enter on a cell opens the row, as a press does.
      onCellKeyDown: (e) => { const key = e.event as KeyboardEvent | null | undefined, cell = (key?.target as HTMLElement | null)?.closest?.('.ag-cell'); if (key?.key === 'Enter' && e.data && e.node.rowPinned !== 'bottom' && cell && !cell.querySelector(CONTROL)) open.current?.(e.data) },
    }
  }, [readColumns, tellSeen, tick, table])
  if (phone) {
    const under: ColDef<T>[] = p.cardSub ? [{ colId: '__sub', headerName: 'More', cellRenderer: (x: { data: T }) => <span className="ads-small ads-sub">{p.cardSub!(x.data)}</span> }] : []
    const more: ColDef<T>[] = hasMenu ? [{ colId: '__menu', headerName: '', cellRenderer: (x: { data: T }) => { const items = menuNow(() => menu.current, x.data), buttons = verbsNow(() => verbs.current, x.data), more = items.length ? <Menu align="right" touch label={<MoreHorizontal size={14} aria-hidden />} triggerProps={{ className: 'nds-btn sm icon', 'aria-label': p.rowMenuName?.(x.data) ?? 'More' }} items={items} /> : null; return buttons.length ? <span className="ads-cardverbs">{buttons.map((v, i) => <Button key={i} touch aria-label={v.ariaLabel?.(x.data)} heldReason={rowVerbHeld(v, x.data)} onClick={() => v.onClick?.(x.data)}>{v.label}</Button>)}{more}</span> : more } }] : []
    const many = page * 25, first = [...(top ?? []), ...shown]
    return (
      <div className="ads-phone-list" data-sub={!!p.cardSub || undefined}>
        {views && <div className="ads-phone-bar">{views}</div>}
        {p.actions && <div className="ads-phone-bar">{p.actions}</div>}
        <GridCardList<T> label={p.noun} rows={p.rows ? first.slice(0, many + (top?.length ?? 0)) : null} rowId={(r) => r.id} columns={[...onCards.cols.filter((c) => !c.hide), ...under, ...more]}
          fields={{ ...(hasVerbs ? { __menu: { role: 'footer' as const, hideWhileSelecting: true } } : {}), ...(onCards.card ?? {}), ...(p.cardSub ? { __sub: { role: 'subtitle' as const } } : {}) }} {...(p.sorted ? { sort: p.sorted.now, onSortChange: p.sorted.onChange } : {})} count={count} search={search} tools={bar} hrefOf={p.hrefOf} cardMeta={p.cardMeta}
          state={p.rows && !first.length ? p.nothing : undefined} more={shown.length > many ? { label: `Show ${Math.min(25, shown.length - many)} more`, onMore: () => setPage(page + 1) } : null}
          selection={p.bulk ? { selected: ticked.map((r) => r.id), onChange: (ids) => pick(shown.filter((r) => ids.includes(r.id))), actions: p.bulk(ticked, clear) } : undefined} />
        {p.foot}
      </div>
    )
  }

  const busy = !p.rows, bulk = p.bulk && ticked.length > 0
  const file = (kind: 'csv' | 'xlsx' | 'all') => { const a = api.current; if (a) void (kind === 'csv' ? saveCsv(a, p.remember, narrowed) : saveExcel(a, p.remember, narrowed, kind === 'all')) }
  return (
    <>
      {columnsOpen && (
        <ColumnCustomizer open onClose={() => setColumnsOpen(false)} columns={listed.map((c, i) => ({ ...c, locked: i === 0 }))}
          onApply={(next) => {
            const keep = next.map((x) => ({ key: x.key, visible: x.visible }))
            setColumnsOpen(false)
            if (saves && api.current) {
              // The box to tick stays first and the menu of a row last: they are columns too.
              const others = api.current.getColumnState().map((c) => c.colId).filter((id) => !keep.some((x) => x.key === id)), box = others.filter((id) => id.startsWith('ag-Grid'))
              api.current.applyColumnState({ state: [...box.map((colId) => ({ colId })), ...keep.map((x) => ({ colId: x.key, hide: !x.visible })), ...others.filter((id) => !box.includes(id)).map((colId) => ({ colId }))], applyOrder: true })
              return
            }
            setLayout(keep)
            try { window.localStorage.setItem(keyOf(p.remember), JSON.stringify(keep)) } catch { /* a private window keeps nothing */ }
          }} />
      )}
      <GridCard
        toolbar={
          <GridToolbar wrap count={bulk ? undefined : count} right={bulk ? undefined : <span className="ads-lv-right">
            <ToolbarButton icon={<Columns3 size={14} />} label={hidden ? `Columns, ${hidden} more` : 'Columns'} onClick={() => setColumnsOpen(true)} />
            {p.onFile ? <ToolbarButton label="Export…" icon={<Download size={14} aria-hidden />} onClick={p.onFile} /> : <Menu align="right" label={<Download size={14} aria-hidden />} triggerProps={{ className: 'nds-btn sm icon', 'aria-label': 'Export' }} items={[
              { id: 'x', label: 'This list, Excel', onSelect: () => file('xlsx') }, { id: 'c', label: 'This list, CSV', onSelect: () => file('csv') }, { id: 'a', label: 'With all columns, Excel', onSelect: () => file('all') },
            ]} />}
            {p.actions}
          </span>}>
            {bulk
              ? <GridSelectionActions><b className="ads-picked">{ticked.length} picked</b>{p.bulk!(ticked, clear)}<Button size="sm" variant="link" onClick={clear}>Clear</Button></GridSelectionActions>
              : <>{views}<span className="ads-search">{search}</span>{bar}</>}
          </GridToolbar>
        }
        footer={p.foot ? p.foot : p.pager !== false && !busy && shown.length > 25 ? <GridPager page={page} pageCount={pages} pageSize={per} pageSizes={[25, 50, 100]} onPage={(n) => api.current?.paginationGoToPage(n - 1)} onPageSize={(n) => { setPer(n); setPage(1) }} /> : undefined}
      >
        {busy ? <div className="ads-skeleton" role="status" aria-label={`Reading ${p.noun}`}>{Array.from({ length: 6 }, (_, i) => <div key={i}><Skeleton width="34%" /><Skeleton width="14%" /><Skeleton width="10%" /><Skeleton width="12%" /><Skeleton width="8%" /></div>)}</div>
          : !shown.length && !top?.length ? <div className="ads-pick-fill">{p.nothing}</div>
          : (
            <NexusGrid<T>
              density="cozy" rows={p.kind ?? 'text'} domLayout="autoHeight" rowData={shown as T[]} columnDefs={cols} context={context} {...grid}
              pinnedTopRowData={top as T[] | undefined} {...(top?.length ? { getRowHeight: rowHeightWithTop(p.kind ?? 'text') } : {})} initialState={p.saved?.initialState} pinnedBottomRowData={sums} pagination={p.pager !== false} paginationPageSize={per} suppressPaginationPanel paginationPageSizeSelector={false} suppressCellFocus={false} rowSelection={p.bulk || p.picks ? selection : undefined}
            />
          )}
      </GridCard>
    </>
  )
}
