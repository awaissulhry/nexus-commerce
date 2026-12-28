'use client'

/**
 * ISR v2 ST-2 — Stock › Overview (`/fulfillment/stock`; boards S01, S01b, S01c, S01P, S14). A sheet page in the Stock
 * frame:
 *
 *   Header   "Overview", the board's subtitle; right: the stock sync chip (one state, worst first), "Updated 10:42 · live"
 *            and Refresh
 *   Tiles    own warehouses: On hand · Reserved · Available · In transit · Value at cost; apart, with a lock and never
 *            added: Amazon FBA (read only) · Shopify mirror · Shared pool
 *   Status   the "Stock status" bar (a part = the Status filter; ≥ 25 % out says "severe" in words) and "Needs a look"
 *   Sheet    Table (product × own warehouse, families open to their sizes, the count set in the row) · Matrix · Cards;
 *            search, Location, Status, ABC, Fulfilment and Sort chips, all in the address; Views (with the default view)
 *            and Columns; the shared footer with pages
 *   Bulk     the ticked rows (a family = its sizes): Adjust · Move · Reserve · More, Export ticked (ST-3, StockBulk)
 *   Phone    the card list, Select → the bottom bulk bar (the same actions, bottom sheets)
 *
 * The address is the state (`stockParams`): an old key is replaced once. A row opens `?product=<sku>` (the product
 * window is ST-4). Reads stay fresh by the listing stream's stock events, a 30 s poll and a read on focus.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RotateCw, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, NexusGrid,
  csvFileName, downloadCsv, toCsv, useGridShortcuts, useGridState,
  type GridApi, type GridDensityName, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, SegmentedControl } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { parseSupplyFilter, supplyCsvWords, supplyFiltersOn, withSupplyFilter, withoutSupplyFilter } from '../../_area/supply/stockSupplyModel'
import { StockSupplyLadder, SupplyDeskChip, SupplyPhonePill, supplyDeskItem, supplyStatusColumn } from '../../_area/supply/StockSupplyParts'
import { useStockSupply, useSupplyMatch } from '../../_area/supply/useStockSupply'
import { windowHref } from '../../_area/window/windowParam'
import { usePublishProductList } from '../_window/productList'
import { needsPermission } from '../../_lib/heldWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { childRowSelection, useChildRows } from '../../_ui/table/useChildRows'
import { useLazyChildren } from '../../_ui/table/useLazyChildren'
import { StockFrame } from '../_shell/StockShell'
import {
  ABC_CLASSES, FULFILMENT_METHODS, OVERVIEW_SORTS, PRODUCT_WINDOW, clearedOverview, hasLegacyOverviewKeys,
  hasOverviewState, legacyStatusLevels, overviewFiltersOn, parseOverviewParams, serializeOverviewParams,
  type OverviewLayout, type OverviewParams, type OverviewSort,
} from '../_lib/stockParams'
import { INSIGHTS_READ_URL } from '../_lib/insightsRead'
import { stockHref } from '../_lib/stockRoutes'
import { UNDO_MS, countKeyName, countPayload, savedWords, staleWords, undoKeyName, undoPayload, undoStaleWords, type CountAnswer } from './countModel'
import { readFamily, sendCount } from './overviewApi'
import { COLUMN_SPECS, DEFAULT_VISIBLE, columnsThatFit, OVERVIEW_COLUMNS, OVERVIEW_DEFAULT_COLDEF, PRODUCT_MIN, productWidth, type OverviewGridContext } from './overviewColumns'
import { DELETED_UNITS, PARENT_UNITS, lookHrefs, stockLink } from './overviewLinks'
import {
  familiesBySize,
  SORT_WORDS, byProductQuery, csvColumns, lookChips, matrixIgnores, matrixOf, matrixSupplyRow, overviewRows, productRows, productsQuery, sizeRows,
  type ApiLocation, type ApiProduct, type ByProductAnswer, type OverviewRow, type ProductsAnswer, type StockKpis,
} from './overviewModel'
import { LiveNote, RefreshButton, SyncChip } from './OverviewHeader'
import { OverviewCards, OverviewMatrix } from './OverviewMatrix'
import { OverviewPhone } from './OverviewPhone'
import { OverviewTiles } from './OverviewTiles'
import { ParentUnits } from './ParentUnits'
import { useStockBulk } from './StockBulk'
import { syncChip, type PushHealth, type SyncStatus } from './syncChipModel'
import s from './overview.module.css'

const PATH = stockHref('overview')
const SUBTITLE = 'What we have on our own shelves, what is reserved, and what the channels may sell'
const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'stock.transferred', 'inventory.stock_changed', 'inbound.received']
const rowIdOf = (r: OverviewRow) => r.id
const isFamily = (r: OverviewRow) => r.kind === 'parent'
const SIZES_FAILED = 'The sizes could not be read.'
const SELECTION = childRowSelection<OverviewRow>({ selectAll: 'all' }) as NexusGridProps<OverviewRow>['rowSelection']
const IN_WINDOW = 'Open the product: this button is at the bottom of its window.'
const READ_WORDS = 'The stock read did not answer. Check the connection, then try again.'
const LAYOUTS: Array<{ id: OverviewLayout; label: string }> = [{ id: 'table', label: 'Table' }, { id: 'matrix', label: 'Matrix' }, { id: 'cards', label: 'Cards' }]

interface LocationsAnswer { locations: Array<ApiLocation & { isActive?: boolean }> }
interface InsightsAnswer { stockoutRisk?: unknown[]; allocationGaps?: unknown[]; syncConflicts?: unknown[] }
interface CyclesAnswer { counts?: Array<{ status: string }> }
interface ViewPage extends Partial<Omit<OverviewParams, 'page'>> { columns?: string[]; density?: GridDensityName }

type Conflict =
  | { kind: 'stale'; title: string; line: string; row: OverviewRow; value: number; current: number | null; reasonId: string }
  | { kind: 'undoStale'; title: string; line: string }
  | { kind: 'refused'; title: string; line: string }
  | { kind: 'unknown'; title: string }

export function OverviewScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  // Finance and a viewer see the stock and not Replenishment, where the supply status comes from: then nothing of it is asked or drawn,
  // in place of "Not read" in every row.
  const canSupply = authStatus !== 'authed' || has('replenishment.view')
  const countHeld = authStatus === 'loading'
    ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'set counts')
  const bulkHeld = authStatus === 'loading'
    ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'change stock in bulk')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseOverviewParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: OverviewParams) => OverviewParams) => {
    const next = serializeOverviewParams(update(stateRef.current), queryRef.current)
    if (next === queryRef.current) return
    router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
  }, [router])
  // An old key (`search`, `abcClass`, `view=matrix` …) is replaced once with the new spelling; an old stock-status filter
  // (`status=`, `outOfStock=true`) becomes the supply Status filter (SK-4b).
  useEffect(() => {
    if (hasLegacyOverviewKeys(query)) {
      let next = serializeOverviewParams(parseOverviewParams(query), query)
      const levels = legacyStatusLevels(query)
      if (levels.length) {
        const f = parseSupplyFilter(next)
        next = withSupplyFilter(next, { ...f, levels: [...f.levels, ...levels.filter((l) => !f.levels.includes(l))] })
      }
      router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
    }
  }, [query, router])
  const filtersOn = overviewFiltersOn(state) + supplyFiltersOn(parseSupplyFilter(query))
  const filtered = filtersOn > 0
  const navigate = useCallback((next: string) => router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false }), [router])
  const look = search?.get('look')
  const closeLook = useCallback(() => {
    const p = new URLSearchParams(queryRef.current)
    p.delete('look')
    navigate(p.toString())
  }, [navigate])
  const clearAll = useCallback(() => navigate(serializeOverviewParams(clearedOverview(stateRef.current), withoutSupplyFilter(queryRef.current))), [navigate])

  // ── Reads ──
  const { connected } = useListingEvents(canView && streamsEnabled())
  const table = state.layout === 'table' || phone
  // FBA v3 X05 + SK-4b: the supply Status filter names its matching products first; the list reads keep those (`ids=`).
  const match = useSupplyMatch({ query, enabled: canView && canSupply, invalidationTypes: INVALIDATE })
  const idsRef = useRef(match.stockIds)
  idsRef.current = match.stockIds
  const listReady = canView && !match.matching
  const products = useAreaLive<ProductsAnswer>({ url: listReady && table ? `/api/stock/products?${productsQuery(state, undefined, match.stockIds)}` : null, stream: 'none', invalidationTypes: INVALIDATE })
  const byProduct = useAreaLive<ByProductAnswer>({ url: listReady && !table ? `/api/stock/by-product?${byProductQuery(state, match.stockIds)}` : null, stream: 'none', invalidationTypes: INVALIDATE })
  const kpis = useAreaLive<StockKpis>({ url: canView ? '/api/stock/kpis' : null, stream: 'none', invalidationTypes: INVALIDATE })
  const locations = usePolledList<LocationsAnswer>({ url: canView ? '/api/stock/locations' : null, intervalMs: 120_000 })
  const insights = usePolledList<InsightsAnswer>({ url: canView ? INSIGHTS_READ_URL : null, intervalMs: 60_000, invalidationTypes: INVALIDATE })
  const sync = usePolledList<SyncStatus>({ url: canView ? '/api/stock/sync-status' : null, intervalMs: 60_000 })
  // The queue of the pushes is for who may open the admin pages; the chip says the rest without it.
  const push = usePolledList<PushHealth>({ url: canView && (authStatus !== 'authed' || has('admin.view')) ? '/api/admin/push-health' : null, intervalMs: 60_000 })
  const recalls = usePolledList<{ total?: number }>({ url: canView ? '/api/stock/recalls?status=OPEN&pageSize=1' : null, intervalMs: 120_000 })
  const cycles = usePolledList<CyclesAnswer>({ url: canView ? '/api/fulfillment/cycle-counts?limit=50' : null, intervalMs: 120_000 })
  const list = table ? products : byProduct
  const reading = list.loading || kpis.loading
  const refreshAll = useCallback(() => {
    match.refetch(); products.refresh(); byProduct.refresh(); kpis.refresh(); insights.refetch(); sync.refetch(); push.refetch(); recalls.refetch(); cycles.refetch()
  }, [match, products, byProduct, kpis, insights, sync, push, recalls, cycles])

  const warehouses = useMemo(
    () => (locations.data?.locations ?? []).filter((l) => l.type === 'WAREHOUSE' && l.isActive !== false),
    [locations.data],
  )
  const warehouseCodes = useMemo(() => warehouses.map((w) => w.code), [warehouses])
  const now = Date.now()
  const chip = sync.data ? syncChip(sync.data, now) : null
  const chips = useMemo(() => lookChips({
    recallsOpen: recalls.data?.total ?? null,
    pushFailures: sync.data?.outboundQueue.failed ?? null,
    unitsOnParents: kpis.data?.unitsOnParents ?? null,
    unitsOnDeleted: kpis.data?.unitsOnDeleted ?? null,
    stockoutRisk: insights.data?.stockoutRisk?.length ?? null,
    allocationGaps: insights.data?.allocationGaps?.length ?? null,
    countsOpen: cycles.data?.counts ? cycles.data.counts.filter((c) => c.status === 'DRAFT' || c.status === 'IN_PROGRESS').length : null,
    fbaChanges24h: insights.data?.syncConflicts?.length ?? null,
  }, lookHrefs()), [recalls.data, sync.data, kpis.data, insights.data, cycles.data])

  // ── Families: a family opens to its sizes (read on demand, read again with the page) ──
  const bySize = useMemo(() => new Set((products.data?.items ?? []).filter((p) => p.bySize).map((p) => p.id)), [products.data])
  const bySizeRef = useRef(bySize)
  bySizeRef.current = bySize
  const readSizesOf = useCallback((id: string) => readFamily(productsQuery(stateRef.current, id, idsRef.current, bySizeRef.current.has(id))), [])
  const sizes = useLazyChildren<ApiProduct>(readSizesOf, SIZES_FAILED)
  const { byId: kids, failed: sizesFailed, load: loadKids } = sizes
  const heads = useMemo(() => (products.data ? overviewRows(products.data.items, state) : []), [products.data, state])
  const childrenOf = useCallback((r: OverviewRow) => {
    const read = kids[r.productId]
    return read && sizeRows(r, read, state.location)
  }, [kids, state.location])
  // A size was typed: its family opens and shows it. Once per search; what the person opens or closes after that stays.
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(() => new Set())
  const openedFor = useRef<string | null>(null)
  useEffect(() => {
    const words = products.data?.search ?? null
    if (!products.data || words !== (state.q || null) || openedFor.current === words) return
    openedFor.current = words
    const found = new Set(familiesBySize(products.data.items))
    if (found.size > 0) setOpenRows((now) => new Set([...now, ...heads.filter((r) => found.has(r.productId)).map(rowIdOf)]))
  }, [products.data, state.q, heads])
  const tree = useChildRows<OverviewRow>({
    open: openRows,
    onToggle: useCallback((r: OverviewRow, next: boolean) => setOpenRows((now) => {
      const ids = new Set(now)
      if (next) ids.add(rowIdOf(r)); else ids.delete(rowIdOf(r))
      return ids
    }), []),
    rows: heads,
    rowId: rowIdOf,
    hasChildren: isFamily,
    childrenOf,
    failed: useCallback((r: OverviewRow) => sizesFailed(r.productId), [sizesFailed]),
    load: (r) => void loadKids(r.productId),
    refreshKey: products.updatedAt,
    linesWords: (r) => `${r.sizes} ${r.sizes === 1 ? 'size' : 'sizes'}`,
    nameOf: (r) => r.title,
    noneWords: 'No sizes here',
  })
  const rows = tree.data
  const matrix = useMemo(() => (byProduct.data ? matrixOf(byProduct.data, state.location) : null), [byProduct.data, state.location])
  const matrixRows = useMemo(() => (matrix ? matrix.rows.map(matrixSupplyRow) : []), [matrix])
  // FBA v3 X05 (lane F): the rows' supply status (Table, Matrix and Cards alike), the ladder bar's counts and the Status
  // filter (`supply=`); the filter itself narrows the list reads above.
  const supply = useStockSupply({ rows: table ? rows : matrixRows, query, navigate, enabled: canView && canSupply, stamp: list.updatedAt, invalidationTypes: INVALIDATE, match })
  const phoneStatus = useCallback((r: OverviewRow) => (canSupply ? <SupplyPhonePill store={supply.store} row={r} /> : null), [supply.store, canSupply])
  // A ticked family stands for its sizes (ST-3): the size rows the page would show for it, once read.
  const sizesOf = useCallback((parentId: string) => {
    const children = kids[parentId]
    if (!children) return undefined
    const parentSku = products.data?.items.find((p) => p.id === parentId)?.sku ?? null
    return children.filter((c) => !c.isParent).flatMap((c) => productRows(c, { locations: state.location, parentSku }))
  }, [kids, products.data, state.location])
  const readSizes = useCallback(async (ids: readonly string[]) => { await Promise.all(ids.map((id) => loadKids(id))) }, [loadKids])
  usePublishProductList('Overview', rows) // ST-4: the product window's ▲▼ walk these rows

  // ── The product window's address (`?product=<sku>`; the window itself is ST-4) ──
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, query ? `${PATH}?${query}` : PATH, sku), [query])

  // ── Set the count (S01b): one press, one keyed write; the 409 and other refusals in their own words ──
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const undo = useCallback(async (row: OverviewRow, before: number, saved: number) => {
    if (!row.locationId) return
    const t = { productId: row.productId, locationId: row.locationId }
    const answer = await sendCount(undoPayload(t, before, saved), undoKeyName(t))
    if (answer.kind === 'saved') toast(`${row.sku} put back to ${before}`, 'success')
    else if (answer.kind === 'stale') setConflict({ kind: 'undoStale', ...undoStaleWords(row.sku, before, saved, answer.current) })
    else if (answer.kind === 'refused') setConflict({ kind: 'refused', title: answer.sentence, line: `${row.sku}: the undo was not saved (${answer.code}).` })
    else setConflict({ kind: 'unknown', title: answer.sentence })
    refreshAll()
  }, [toast, refreshAll])
  const save = useCallback(async (row: OverviewRow, seen: number, value: number, reasonId: string): Promise<CountAnswer> => {
    if (!row.locationId) return { kind: 'refused', code: 'NO_LOCATION', sentence: 'This row has no own shelf.' }
    const t = { productId: row.productId, locationId: row.locationId }
    const where = `${row.locationCode ?? ''} · ${row.sku}`
    const answer = await sendCount(countPayload(t, seen, value, reasonId), countKeyName(t))
    if (answer.kind === 'saved') {
      setConflict(null)
      toast(
        <span className={s.headerEnd}>
          {savedWords(where, seen, value, reasonId)}
          <Button size="sm" variant="quiet" onClick={() => void undo(row, seen, value)}>Undo</Button>
        </span>,
        'success',
        { duration: UNDO_MS },
      )
    } else if (answer.kind === 'stale') {
      const words = staleWords(where, seen, value, answer.current)
      setConflict({ kind: 'stale', title: words.title, line: answer.sentence ? `${words.line} ${answer.sentence}` : words.line, row, value, current: answer.current, reasonId })
    } else if (answer.kind === 'refused') {
      setConflict({ kind: 'refused', title: answer.sentence, line: `${where}: nothing was saved (${answer.code}).` })
    } else {
      setConflict({ kind: 'unknown', title: answer.sentence })
    }
    refreshAll()
    return answer
  }, [toast, undo, refreshAll])
  const setAnyway = useCallback(async (c: Extract<Conflict, { kind: 'stale' }>) => {
    if (c.current == null) return
    setConflict(null)
    await save(c.row, c.current, c.value, c.reasonId)
  }, [save])

  // ── The grid ──
  const apiRef = useRef<GridApi<OverviewRow> | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  // null = the person picked no columns: then the ones that stand whole on this screen show, the others wait in "Columns".
  const [picked, setPicked] = useState<string[] | null>(null)
  const [fitting, setFitting] = useState<string[]>(DEFAULT_VISIBLE)
  const visible = picked ?? fitting
  const [density, setDensity] = useState<GridDensityName>('compact')
  const pickedRef = useRef(picked)
  pickedRef.current = picked
  const densityRef = useRef(density)
  densityRef.current = density
  const columnDefs = useMemo(() => {
    const byId = new Map(OVERVIEW_COLUMNS.map((c) => [c.colId as string, c]))
    const product = byId.get('product')!
    const shown = visible.filter((id) => id !== 'product' && (canSupply || id !== 'status')).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
      .map((c) => (c.colId === 'status' ? supplyStatusColumn(c, supply.store) : c))
    return [product, ...shown, byId.get('menu')!]
  }, [visible, supply.store, canSupply])
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<OverviewRow>['onSelectionChanged']>>((e) => {
    setTicked(new Set(e.api.getSelectedRows().map((r) => r.id)))
  }, [])
  const clearTicks = useCallback(() => { liveApi()?.deselectAll(); setTicked(new Set()) }, [liveApi])

  const ctxRef = useRef<OverviewGridContext>(null as unknown as OverviewGridContext)
  ctxRef.current = {
    heldReason: countHeld, save, tree: tree.control, productHref, now,
    abcHref: (sku) => `/fulfillment/replenishment?search=${encodeURIComponent(sku)}`,
    menu: (row) => [
      { id: 'open', label: 'Open the product', href: productHref(row.sku) },
      { id: 'adjust', label: 'Adjust stock…', disabled: true, description: IN_WINDOW },
      { id: 'transfer', label: 'Transfer…', disabled: true, description: 'Open the product, then press Move. Or make a transfer in Stock › Transfers.' },
      { id: 'reserve', label: 'Reserve…', disabled: true, description: IN_WINDOW },
      { id: 'moves', label: 'See movements', href: stockHref('movements', { q: row.sku }) },
    ],
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  useEffect(() => { liveApi()?.refreshCells({ force: true }) }, [countHeld, liveApi])

  // Views (S01c): a view keeps the filters, the sort, the layout, the columns and the density. The address stays the
  // state: nothing is restored on load; a saved default view lands only on a bare address (a link with filters wins).
  const binding = useRef(false)
  const gridState = useGridState<ViewPage>({
    surface: 'stock-overview',
    baseUrl: getBackendUrl(),
    autoRestore: false,
    getPageState: () => { const { page: _page, ...view } = stateRef.current; return { ...view, columns: pickedRef.current ?? DEFAULT_VISIBLE, density: densityRef.current } },
    applyPageState: (view) => {
      if (binding.current || !view || typeof view !== 'object') return
      const { columns, density: d, ...params } = view
      if (Array.isArray(columns) && columns.length) {
        const known = columns.filter((c) => DEFAULT_VISIBLE.includes(c))
        setPicked(known.join() === DEFAULT_VISIBLE.join() ? null : known)
      }
      if (d) setDensity(d)
      setState((q) => parseOverviewParams(serializeOverviewParams({ ...q, ...params, page: 1 })))
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const [gridReady, setGridReady] = useState(false)
  const onGridReady = useCallback((e: GridReadyEvent<OverviewRow>) => {
    apiRef.current = e.api
    binding.current = true
    try { bindState.current(e.api) } finally { binding.current = false }
    setGridReady(true)
  }, [])
  // The name takes the free space first. A width the person (or a saved view) gave the column stays.
  const autoProduct = useRef(PRODUCT_MIN)
  const gridWidth = useRef(0)
  const fitProduct = useCallback((api: GridApi<OverviewRow>) => {
    const product = api.getColumn('product')
    if (!product || !gridWidth.current || ![PRODUCT_MIN, autoProduct.current].includes(product.getActualWidth())) return
    const others = api.getAllDisplayedColumns().filter((c) => c !== product)
      .reduce((a, c) => a + (c.getFlex() ? c.getMinWidth() : c.getActualWidth()), 0)
    autoProduct.current = productWidth(gridWidth.current, others)
    api.setColumnWidths([{ key: 'product', newWidth: autoProduct.current }])
  }, [])
  const onGridSizeChanged = useCallback<NonNullable<NexusGridProps<OverviewRow>['onGridSizeChanged']>>((e) => {
    if (Math.abs(e.clientWidth - gridWidth.current) < 2) return
    gridWidth.current = e.clientWidth
    const beside = e.api.getAllDisplayedColumns().filter((c) => c.getColId() === 'menu' || c.getColId() === 'ag-Grid-SelectionColumn').reduce((a, c) => a + c.getActualWidth(), 0)
    const next = columnsThatFit(e.clientWidth, beside)
    setFitting((now) => (now.join() === next.join() ? now : next))
    fitProduct(e.api)
  }, [fitProduct])
  useEffect(() => { const api = liveApi(); if (api) fitProduct(api) }, [columnDefs, fitProduct, liveApi])
  const bare = useRef(!hasOverviewState(query))
  const landed = useRef(false)
  const { loaded: viewsLoaded, defaultView, apply: applyView } = gridState
  useEffect(() => {
    if (landed.current || !viewsLoaded || (table && !phone && !gridReady)) return
    landed.current = true
    if (bare.current && defaultView) applyView(defaultView)
  }, [viewsLoaded, defaultView, applyView, gridReady, table, phone])
  const canSaveViews = authStatus !== 'authed' || has('products.edit')

  const onRowClicked = useCallback<NonNullable<NexusGridProps<OverviewRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, select, .ag-selection-checkbox, .nds-detailpop, .nds-menu')) return
    if (e.data) router.push(productHref(e.data.sku), { scroll: false })
  }, [router, productHref])

  // ── Search (typed, then the address after a pause) ──
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: draft.trim(), page: 1 })), 300)
    return () => window.clearTimeout(t)
  }, [draft, setState])

  // ── Keys ──
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
    { key: 'r', label: 'Refresh', run: () => refreshAll() },
    { key: 'Escape', label: 'Clear the ticks', run: clearTicks },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [
    { keyLabel: '/', label: 'Search' },
    { keyLabel: '↑ ↓', label: 'Move' },
    { keyLabel: 'Enter', label: 'Open the product' },
    { keyLabel: 'Tab', label: 'To the count' },
    { keyLabel: 'r', label: 'Refresh' },
    { keyLabel: 'Esc', label: 'Clear the ticks' },
  ]

  // ── Export ──
  const exportRows = useCallback((which: readonly OverviewRow[], suffix?: string) => {
    downloadCsv(csvFileName('stock-overview', { filtered, suffix }), toCsv(which, csvColumns((r) => supplyCsvWords(supply.store.view(r)))))
  }, [filtered, supply.store])

  // ── Toolbar ──
  const dimensions: FilterDimension[] = [
    {
      key: 'location', label: 'Location', kind: 'multiselect', allLabel: 'All warehouses',
      options: warehouses.map((w) => ({ value: w.code, label: w.code, searchText: `${w.code} ${w.name}` })),
      value: state.location, onChange: (location) => setState((q) => ({ ...q, location, page: 1 })),
      heldReason: warehouses.length ? null : 'Reading the warehouses…',
    },
    ...(canSupply ? [supply.dimension] : []),
    {
      key: 'abc', label: 'ABC', kind: 'multiselect', options: ABC_CLASSES.map((v) => ({ value: v, label: v })),
      value: state.abc, onChange: (abc) => setState((q) => ({ ...q, abc: ABC_CLASSES.filter((v) => abc.includes(v)), page: 1 })),
    },
    {
      key: 'fulfilment', label: 'Fulfilment', kind: 'multiselect', options: FULFILMENT_METHODS.map((v) => ({ value: v, label: v })),
      value: state.fulfilment, onChange: (f) => setState((q) => ({ ...q, fulfilment: FULFILMENT_METHODS.filter((v) => f.includes(v)), page: 1 })),
    },
  ]
  const sortChip = {
    options: OVERVIEW_SORTS.map((v) => ({ value: v, label: SORT_WORDS[v].label, short: SORT_WORDS[v].short })),
    value: state.sort,
    onChange: (v: string) => setState((q) => ({ ...q, sort: (OVERVIEW_SORTS as readonly string[]).includes(v) ? (v as OverviewSort) : 'product' })),
  }
  const searchBox = (
    <GridSearchSlot>
      <Input
        ref={searchRef}
        type="search"
        size="sm"
        aria-label="Search SKU, product name or ASIN"
        placeholder="SKU, product or ASIN"
        leadingIcon={<Search size={13} aria-hidden />}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
    </GridSearchSlot>
  )
  const layoutSwitch = (
    <SegmentedControl
      size="sm"
      ariaLabel="Layout"
      options={LAYOUTS.map((l) => ({ value: l.id, label: l.label }))}
      value={state.layout}
      onChange={(v) => setState((q) => ({ ...q, layout: v as OverviewLayout, page: 1 }))}
    />
  )
  const total = list.data?.total ?? null
  const countWords = total == null ? undefined : <><b>{total.toLocaleString('en-GB')}</b> {total === 1 ? 'product' : 'products'}{filtered ? (total === 1 ? ' matches' : ' match') : ''}</>
  const n = ticked.size
  const tickedRows = useMemo(() => rows.filter((r) => ticked.has(r.id)), [rows, ticked])
  const bulk = useStockBulk({
    ticked: tickedRows,
    sizesOf,
    readSizes,
    locations: (locations.data?.locations ?? []).filter((l) => l.isActive !== false),
    held: bulkHeld,
    phone,
    productHref,
    onExport: (which) => exportRows(which, 'ticked'),
    onWritten: refreshAll,
    onClear: clearTicks,
  })
  const toolbar = n > 0 && table ? (
    <GridToolbar count={bulk.words} right={bulk.end}>
      <GridSelectionActions>{bulk.actions}</GridSelectionActions>
    </GridToolbar>
  ) : (
    <>
      <GridToolbar
        count={countWords}
        right={(
          <>
            {layoutSwitch}
            <AreaToolbarEnd
              views={gridState}
              viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : canSaveViews ? null : needsPermission('Edit products', 'save views')}
              columns={canSupply ? COLUMN_SPECS : COLUMN_SPECS.filter((c) => c.key !== 'status')}
              defaultVisible={fitting}
              visible={visible}
              onColumns={(next) => { setPicked(next.join() === fitting.join() ? null : next); gridState.markDirty() }}
              waiting={picked || !table ? [] : COLUMN_SPECS.filter((c) => !fitting.includes(c.key)).map((c) => c.label)}
              density={density}
              onDensity={(d) => { setDensity(d); gridState.markDirty() }}
              onExport={() => exportRows(rows)}
              exportHeldReason={!table ? 'Export reads the Table layout' : rows.length ? null : 'No rows to export'}
            />
          </>
        )}
      >
        {searchBox}
      </GridToolbar>
      <div className={s.filterRow}>
        <FilterBar layout="chips" dimensions={dimensions} sort={sortChip} onClear={clearAll} activeCount={filtersOn} />
      </div>
    </>
  )
  const footer = (
    <AreaGridFooter
      offset={(state.page - 1) * state.pageSize}
      pageSize={state.pageSize}
      total={total}
      onPage={(offset) => setState((q) => ({ ...q, page: Math.floor(offset / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
      hints={keyHints}
    />
  )

  // ── States (S14) ──
  const noRows = filtered
    ? { title: 'No products match', message: 'Clear the filters to see every product.', action: { label: 'Clear filters', onClick: clearAll } }
    : { title: 'No products yet', message: 'Add products in the catalog, or import a stock file.' }
  const noWarehouse = locations.data != null && warehouses.length === 0
  let body
  if (list.readFailed) {
    body = <div className={s.emptyCentre}><ReadError thing="the stock" error={READ_WORDS} shown={false} onRetry={refreshAll} reading={reading} /></div>
  } else if (!list.data) {
    body = <GridLoadingOverlay rows={6} />
  } else if (state.layout === 'matrix' && matrix) {
    body = matrix.rows.length ? <OverviewMatrix view={matrix} ctx={ctxRef} store={canSupply ? supply.store : null} /> : <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  } else if (state.layout === 'cards' && matrix) {
    body = matrix.rows.length ? <OverviewCards view={matrix} productHref={productHref} store={canSupply ? supply.store : null} /> : <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  } else if (rows.length === 0) {
    body = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  } else {
    body = (
      <NexusGrid<OverviewRow>
        fill
        rows="two-line"
        density={density}
        {...tree.gridProps}
        columnDefs={columnDefs}
        defaultColDef={OVERVIEW_DEFAULT_COLDEF}
        context={context}
        rowSelection={SELECTION}
        noRowsOverlayComponent={GridNoRowsOverlay}
        noRowsOverlayComponentParams={noRows}
        suppressCellFocus={false}
        onGridReady={onGridReady}
        onGridSizeChanged={onGridSizeChanged}
        onSelectionChanged={onSelectionChanged}
        onRowClicked={onRowClicked}
      />
    )
  }
  const ignores = !table ? matrixIgnores(state) : null

  // ── Phone (S01P) ──
  const phoneState = list.readFailed ? body : products.data && rows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null
  const phoneSheet = (
    <OverviewPhone
      rows={list.readFailed ? [] : products.data ? tree.list : null}
      tree={tree.cardTree}
      statusOf={phoneStatus}
      ctx={ctxRef.current}
      productHref={productHref}
      count={(
        <span className={s.phoneMeta}>
          <span>{countWords}{state.sort !== 'product' ? ` · ${SORT_WORDS[state.sort].short}` : ' · A–Z'}</span>
          <LiveNote updatedAt={list.updatedAt} live={connected} failed={list.refreshFailed} reading={reading} onRefresh={refreshAll} phone />
        </span>
      )}
      search={(
        <Input
          type="search"
          touch
          fieldClassName={s.phoneSearch}
          aria-label="Search SKU, product name or ASIN"
          placeholder="Search"
          leadingIcon={<Search size={15} aria-hidden />}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      )}
      tools={<FilterBar layout="inline" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />}
      state={phoneState}
      selected={[...ticked]}
      onSelect={(ids) => setTicked(new Set(ids))}
      actions={bulk.actions}
    />
  )

  // ── Header ──
  const actions = (
    <span className={s.headerEnd}>
      {chip && sync.data && <SyncChip chip={chip} status={sync.data} push={push.data} now={now} phone={phone} />}
      {phone
        ? <RefreshButton phone reading={reading} onRefresh={refreshAll} />
        : <LiveNote updatedAt={list.updatedAt} live={connected} failed={list.refreshFailed} reading={reading} onRefresh={refreshAll} />}
    </span>
  )

  if (!canView) {
    return (
      <StockFrame kind="page" title="Overview" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}>
          <EmptyState title="You cannot see the stock" description={needsPermission('See stock', 'see the stock')} />
        </div>
      </StockFrame>
    )
  }

  if (noWarehouse) {
    const where = stockLink('locations')
    return (
      <StockFrame kind="page" title="Overview" subtitle={phone ? undefined : SUBTITLE} actions={actions}>
        <div className={s.emptyCentre}>
          <EmptyState
            title="No warehouse yet"
            description="Stock lives on the shelves of your own warehouses. Add the first one; Amazon FBA and Shopify are read apart."
            action={where ? <Button variant="primary" asChild><Link href={where}>Add a warehouse</Link></Button> : undefined}
          />
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="sheet" title="Overview" subtitle={phone ? undefined : SUBTITLE} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {conflict?.kind === 'stale' && (
            <Banner
              tone="danger"
              title={conflict.title}
              action={<>
                <Button size="sm" touch={phone} onClick={() => { setConflict(null); refreshAll() }} heldReason={reading ? 'Reading…' : null}><RotateCw size={13} aria-hidden /> Load the new numbers</Button>
                {conflict.current != null && (
                  <Button size="sm" touch={phone} variant="danger-outline" heldReason={countHeld} onClick={() => void setAnyway(conflict)}>{`Set ${conflict.value} anyway`}</Button>
                )}
              </>}
            >
              <p className={s.conflictLine}>{conflict.line}</p>
            </Banner>
          )}
          {(conflict?.kind === 'undoStale' || conflict?.kind === 'refused') && (
            <Banner tone="danger" title={conflict.title} onDismiss={() => setConflict(null)}>{conflict.line}</Banner>
          )}
          {conflict?.kind === 'unknown' && (
            <Banner
              tone="warning"
              title={conflict.title}
              action={<Button size="sm" touch={phone} onClick={() => { setConflict(null); refreshAll() }}>Load the new numbers</Button>}
            />
          )}
          {list.refreshFailed && <RefreshFailedBanner thing="the stock" error={READ_WORDS} at={list.updatedAt} onRetry={refreshAll} reading={reading} />}
          <OverviewTiles
            kpis={kpis.data}
            warehouses={warehouseCodes}
            chips={chips}
            readFailed={kpis.readFailed}
            phone={phone}
            supply={{
              ladder: canSupply && <StockSupplyLadder counts={supply.counts} state={supply.countsState} filter={supply.filter} onToggle={supply.toggle} phone={phone} />,
              desk: <SupplyDeskChip count={supply.desk} />,
              deskItem: supplyDeskItem(supply.desk),
            }}
          />
          {phone && phoneSheet}
          {phone && products.data && (
            <AreaGridFooter
              offset={(state.page - 1) * state.pageSize}
              pageSize={state.pageSize}
              total={total}
              onPage={(offset) => setState((q) => ({ ...q, page: Math.floor(offset / q.pageSize) + 1 }))}
              onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
            />
          )}
        </div>
        {bulk.dialogs}
        {canView && (look === PARENT_UNITS || look === DELETED_UNITS) && <ParentUnits key={look} on={look === PARENT_UNITS ? 'parent' : 'deleted'} phone={phone} held={countHeld} onClose={closeLook} onWritten={refreshAll} />}
        {!phone && (
          <div className={s.sheet}>
            <GridCard dock toolbar={toolbar} footer={footer}>
              {ignores && <p className={s.note} role="note">{ignores}</p>}
              {match.note && <p className={s.note} role="note">{match.note}</p>}
              {body}
            </GridCard>
          </div>
        )}
      </div>
    </StockFrame>
  )
}
