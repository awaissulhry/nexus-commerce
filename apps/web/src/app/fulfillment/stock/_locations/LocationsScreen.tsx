'use client'

/**
 * ISR v2 ST-17 — Stock › Locations (`/fulfillment/stock/locations`; boards S12, S12b, S12P). Replaces the old Locations
 * page (LocationsClient) and the old Shopify locations tab: one page, three views (`?view=`).
 *
 *   Header     "Updated 10:42 · live" + Refresh, New location
 *   Views      Locations 4 · Shopify locations 2 · Bins 86 (tabs)
 *   Locations  "Where the units are" (own units by warehouse; FBA and the Shopify mirror apart, never added), the sheet
 *              (search, Type, Active, Clear; Views · Columns · Export CSV; the one grid footer). Edit = New location's
 *              dialog: code and type fixed, address clearable, the honest switch-off guard. FBA rows are read only.
 *   Shopify    Discover (safe to run again; its errors are said, never "complete" on a failure), the mirror switch per
 *              location (Off asks first), SKUs, units. Read only: Shopify's number, never added.
 *   Bins       per own warehouse (`?at=`): New bin, Edit, switch on/off (refused while units remain), Move units… (one
 *              product, bin to bin, any product of the bin; stock totals do not change), how many units are in a bin,
 *              and the SKUs with units in no bin (GET /stock/bins/unbinned, each opens the product window).
 *   Phone      tabs, the bar, search + Filters, cards (Edit · Bins), New location at the bottom (S12P).
 *
 * Every read and write address is in locationsApi.ts. Writes: one press, one keyed command; Adjust stock to write,
 * Transfer stock to move units between bins.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Boxes, Pencil, Plus, Printer, RefreshCw, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { StageBar, type StageSegment } from '@/design-system/charts/stage-bar'
import { Banner, EmptyState, Tabs, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, csvFileName, downloadCsv, toCsv, useGridShortcuts, useGridState,
  type ColDef, type GridApi, type GridDensityName, type GridShortcut,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Select, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { needsPermission } from '../../_lib/heldWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { StockFrame } from '../_shell/StockShell'
import { stockHref } from '../_lib/stockRoutes'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { windowHref } from '../../_area/window/windowParam'
import { LiveNote } from '../_overview/OverviewHeader'
import { newRun } from '../_overview/bulkApi'
import { LOCATIONS_URL, SHOPIFY_URL, WAREHOUSES_URL, discoverShopify, patchBin, readBins, readUnbinned, switchOffBin, switchShopify } from './locationsApi'
import { BIN_COLUMNS, LOCATIONS_DEFAULT_COLDEF, LOCATION_COLUMNS, SHOPIFY_COLUMNS, columnSpecs, type LocationsGridContext } from './locationsColumns'
import { BinLabelsDialog } from './BinLabels'
import { BinDialog, LocationDialog, MoveUnitsDialog, ShopifyOffDialog } from './LocationsDialogs'
import {
  ACTIVE_CHOICES, ACTIVE_WORDS, LIST_TYPES, LOCATIONS_VIEWS, TYPE_WORDS, VIEW_WORDS, binCover, binRows, binWarehouses, clearedLocations,
  discoverWords, filterBins, filterLocations, locationFiltersOn, locationRows, parseLocationsParams, serializeLocationsParams, shopifyRows,
  unbinnedWords, whereSplit,
  type ActiveChoice, type ApiBin, type ApiDiscover, type ApiLocation, type ApiShopifyLocation, type ApiUnbinned, type ApiWarehouse, type BinRow, type ListType,
  type LocationRow, type LocationsParams, type LocationsView, type ShopifyRow,
} from './locationsModel'
import s from './locations.module.css'

const PATH = stockHref('locations')
const SUBTITLE = 'Your warehouses, Amazon FBA and Shopify locations, and the bins inside a warehouse.'
const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'stock.transferred', 'inbound.received']
const READ_WORDS = 'The locations read did not answer. Check the connection, then try again.'
const TONES = ['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6'] as const
const ROW_ID = (p: { data: { id: string } }) => p.data.id
const LOCATION_CSV: Array<{ header: string; value: (r: LocationRow) => string | number }> = [
  { header: 'Code', value: (r) => r.code }, { header: 'Name', value: (r) => r.name }, { header: 'Type', value: (r) => r.typeWord },
  { header: 'Address', value: (r) => r.address ?? '' }, { header: 'Active', value: (r) => (r.isActive ? 'Yes' : 'No') },
  { header: 'On hand', value: (r) => r.onHand }, { header: 'Reserved', value: (r) => (r.type === 'AMAZON_FBA' ? '' : r.reserved) },
  { header: 'Available', value: (r) => (r.type === 'AMAZON_FBA' ? '' : r.available) }, { header: 'Bins', value: (r) => r.bins ?? '' },
  { header: 'Sync routes', value: (r) => r.routes.words },
]

interface SheetView { columns?: string[]; density?: GridDensityName }

/** The Locations sheet's Views · Columns · density. */
function useSheet<T>(surface: string, cols: readonly ColDef<T>[]) {
  const specs = useMemo(() => columnSpecs(cols), [cols])
  const all = useMemo(() => specs.map((c) => c.key), [specs])
  const [visible, setVisible] = useState<string[]>(all)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const ref = useRef({ visible, density })
  ref.current = { visible, density }
  const gridState = useGridState<SheetView>({
    surface, baseUrl: getBackendUrl(), autoRestore: false,
    getPageState: () => ({ columns: ref.current.visible, density: ref.current.density }),
    applyPageState: (v) => {
      if (!v || typeof v !== 'object') return
      if (Array.isArray(v.columns) && v.columns.length) setVisible(v.columns.filter((c) => all.includes(c)))
      if (v.density) setDensity(v.density)
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const columnDefs = useMemo(() => cols.filter((c) => c.lockVisible || visible.includes(c.colId as string)), [cols, visible])
  const bind = useRef(gridState.bind)
  bind.current = gridState.bind
  const onGridReady = useCallback((e: { api: GridApi<T> }) => { bind.current(e.api) }, [])
  return { gridState, specs, all, visible, setVisible, density, setDensity, columnDefs, onGridReady }
}

/** Every bin of each own warehouse, read again whenever the locations are (`stamp`) or on `refresh`. */
function useBins(ids: readonly string[], stamp: number | null) {
  const key = ids.join(',')
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<{ data: Map<string, ApiBin[]> | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: false })
  useEffect(() => {
    if (stamp == null) return
    if (!key) { setState({ data: new Map(), error: null, loading: false }); return }
    const ctl = new AbortController()
    setState((x) => ({ ...x, loading: true }))
    readBins(key.split(','), ctl.signal)
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((e: unknown) => { if (!ctl.signal.aborted) setState((x) => ({ ...x, error: e instanceof Error ? e.message : String(e), loading: false })) })
    return () => ctl.abort()
  }, [key, stamp, tick])
  const refresh = useCallback(() => setTick((t) => t + 1), [])
  return { ...state, refresh }
}

/** SK-4a — the SKUs at one warehouse with units in no bin, read again with the bins (`stamp`). null = not read. */
function useUnbinned(locationId: string | null, stamp: unknown) {
  const [data, setData] = useState<{ at: string; read: ApiUnbinned } | null>(null)
  useEffect(() => {
    if (!locationId || stamp == null) return
    const ctl = new AbortController()
    readUnbinned(locationId, ctl.signal)
      .then((read) => { if (!ctl.signal.aborted) setData({ at: locationId, read }) })
      .catch(() => { if (!ctl.signal.aborted) setData(null) })
    return () => ctl.abort()
  }, [locationId, stamp])
  return data && data.at === locationId ? data.read : null
}

type Pending =
  | { kind: 'location'; row: LocationRow | null; active?: boolean }
  | { kind: 'shopifyOff'; row: ShopifyRow }
  | { kind: 'bin'; row: BinRow | null }
  | { kind: 'move'; row: BinRow }
  | { kind: 'labels'; rows: readonly BinRow[] }

export function LocationsScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const writeHeld = authStatus === 'loading' ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'change locations and bins')
  const moveHeldWords = authStatus === 'loading' ? 'Checking your access…'
    : authStatus !== 'authed' || has('stock.transfer') ? null : needsPermission('Transfer stock', 'move units between bins')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseLocationsParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: LocationsParams) => LocationsParams) => {
    const next = serializeLocationsParams(update(stateRef.current), queryRef.current)
    if (next === queryRef.current) return
    router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
  }, [router])
  const view = state.view

  // ── Reads ──
  const locations = useAreaLive<{ locations: ApiLocation[] }>({ url: canView ? LOCATIONS_URL : null, stream: 'none', invalidationTypes: INVALIDATE })
  const warehouses = useAreaLive<{ items: ApiWarehouse[] }>({ url: canView ? WAREHOUSES_URL : null, stream: 'none', intervalMs: 120_000 })
  const shopify = useAreaLive<{ locations: ApiShopifyLocation[]; discoverHeld?: string | null }>({ url: canView ? SHOPIFY_URL : null, stream: 'none', intervalMs: view === 'shopify' ? 30_000 : 120_000 })
  const apiLocations = locations.data?.locations ?? null
  const warehouseList = warehouses.data?.items ?? (warehouses.readFailed ? [] : null)
  const baseRows = useMemo(() => (apiLocations && warehouseList ? locationRows(apiLocations, warehouseList, null) : null), [apiLocations, warehouseList])
  const binIds = useMemo(() => (baseRows ? binWarehouses(baseRows).map((r) => r.id) : []), [baseRows])
  const bins = useBins(binIds, baseRows ? locations.updatedAt ?? 0 : null)
  const refreshAll = useCallback(() => { locations.refresh(); warehouses.refresh(); shopify.refresh(); bins.refresh() }, [locations, warehouses, shopify, bins])

  // ── Rows ──
  const binCounts = useMemo(() => (bins.data ? new Map([...bins.data].map(([id, list]) => [id, list.length])) : null), [bins.data])
  const allRows = useMemo(() => (apiLocations && warehouseList ? locationRows(apiLocations, warehouseList, binCounts) : null), [apiLocations, warehouseList, binCounts])
  const listed = useMemo(() => (allRows ? filterLocations(allRows, state) : null), [allRows, state])
  const split = useMemo(() => (apiLocations ? whereSplit(apiLocations) : null), [apiLocations])
  const shopRows = useMemo(() => (shopify.data ? shopifyRows(shopify.data.locations) : null), [shopify.data])
  const binHomes = useMemo(() => (allRows ? binWarehouses(allRows) : []), [allRows])
  const binHome = binHomes.find((r) => r.code === state.at) ?? binHomes.find((r) => r.isActive) ?? binHomes[0] ?? null
  const homeBins = useMemo(() => (binHome && bins.data ? binRows(bins.data.get(binHome.id) ?? []) : null), [binHome, bins.data])
  const unbinned = useUnbinned(binHome?.id ?? null, bins.data)
  const binList = useMemo(() => (homeBins ? filterBins(homeBins, state.bq) : null), [homeBins, state.bq])
  const activeBins = bins.data ? [...bins.data.values()].reduce((t, list) => t + list.filter((b) => b.isActive).length, 0) : null

  const tabRows: Array<LocationRow | BinRow> | null = view === 'bins' ? binList : listed
  const offset = (state.page - 1) * state.pageSize
  const rowsOffset = tabRows && offset >= tabRows.length ? 0 : offset
  const rows = useMemo(() => (tabRows ?? []).slice(rowsOffset, rowsOffset + state.pageSize), [tabRows, rowsOffset, state.pageSize])

  // ── Writes ──
  const [pending, setPending] = useState<Pending | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [discover, setDiscover] = useState<ApiDiscover | null>(null)
  const [running, setRunning] = useState<string | null>(null)
  const held = writeHeld ?? (running ? 'Saving…' : null)
  const done = useCallback((words: string) => { setPending(null); setRefusal(null); toast(words, 'success'); refreshAll() }, [toast, refreshAll])

  const runDiscover = useCallback(async () => {
    if (held) return
    setRunning('discover')
    const a = await discoverShopify(newRun())
    setRunning(null)
    if (a.ok && a.body) { setRefusal(null); setDiscover(a.body) }
    else setRefusal(`Discover did not finish: ${a.error ?? 'no answer'}`)
    refreshAll()
  }, [held, refreshAll])

  const runShopify = useCallback(async (row: ShopifyRow, on: boolean) => {
    setRunning(row.id)
    const a = await switchShopify(newRun(), row.id, on)
    setRunning(null)
    setPending(null)
    if (a.ok) { setRefusal(null); toast(`Mirror ${on ? 'on' : 'off'} at ${row.name}`, 'success') }
    else setRefusal(`The mirror at ${row.name} was not switched ${on ? 'on' : 'off'}: ${a.error ?? 'no answer'}`)
    refreshAll()
  }, [toast, refreshAll])

  const runBinSwitch = useCallback(async (row: BinRow, on: boolean) => {
    if (held) return
    setRunning(row.id)
    const a = on ? await patchBin(newRun(), row.id, { isActive: true }) : await switchOffBin(newRun(), row.id)
    setRunning(null)
    if (a.ok) { setRefusal(null); toast(`Bin ${row.code} switched ${on ? 'on' : 'off'}`, 'success') }
    else setRefusal(`Bin ${row.code} was not switched ${on ? 'on' : 'off'}: ${a.error ?? 'no answer'}`)
    refreshAll()
  }, [held, toast, refreshAll])

  // ── Sheets ──
  const sheet = useSheet<LocationRow>('stock-locations', LOCATION_COLUMNS)
  const ctxRef = useRef<LocationsGridContext>(null as unknown as LocationsGridContext)
  ctxRef.current = {
    held, moveHeld: moveHeldWords ?? (running ? 'Saving…' : null), routesHref: stockHref('syncControl'),
    onEdit: (row, active) => setPending({ kind: 'location', row, active }),
    onShopifySwitch: (row, on) => (on ? void runShopify(row, true) : setPending({ kind: 'shopifyOff', row })),
    onBinEdit: (row) => setPending({ kind: 'bin', row }),
    onBinSwitch: (row, on) => void runBinSwitch(row, on),
    onBinMove: (row) => setPending({ kind: 'move', row }),
    onBinLabel: (row) => setPending({ kind: 'labels', rows: [row] }),
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const apiRef = useRef<GridApi<unknown> | null>(null)
  useEffect(() => { if (apiRef.current && !apiRef.current.isDestroyed()) apiRef.current.refreshCells({ force: true }) }, [held, running])
  const onLocationGrid = useCallback((e: { api: GridApi<LocationRow> }) => { apiRef.current = e.api as GridApi<unknown>; sheet.onGridReady(e) }, [sheet.onGridReady]) // eslint-disable-line react-hooks/exhaustive-deps
  const onLocationKey = useCallback((e: { event?: Event | null; data?: LocationRow }) => {
    if ((e.event as KeyboardEvent | null)?.key !== 'Enter' || !e.data?.editable || ctxRef.current.held) return
    setPending({ kind: 'location', row: e.data })
  }, [])
  const onOtherGrid = useCallback((e: { api: GridApi<unknown> }) => { apiRef.current = e.api }, [])

  // ── Search ──
  const searchRef = useRef<HTMLInputElement | null>(null)
  const draftKey = view === 'bins' ? 'bq' : 'q'
  const [draft, setDraft] = useState(state[draftKey])
  useEffect(() => { setDraft(stateRef.current[draftKey]) }, [state.q, state.bq, draftKey])
  useEffect(() => {
    if (draft.trim() === stateRef.current[draftKey]) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, [draftKey]: draft.trim(), page: 1 })), 300)
    return () => window.clearTimeout(t)
  }, [draft, draftKey, setState])

  // ── Keys ──
  const hostRef = useRef<HTMLDivElement | null>(null)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
    { key: 'r', label: 'Refresh', run: () => refreshAll() },
    { key: 'n', label: 'New location', run: () => { if (!writeHeld) setPending({ kind: 'location', row: null }) } },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [{ keyLabel: '/', label: 'Search' }, { keyLabel: '↑ ↓', label: 'Move' }, { keyLabel: 'Enter', label: 'Edit' }, { keyLabel: 'n', label: 'New location' }, { keyLabel: 'r', label: 'Refresh' }]

  // ── Views ──
  const counts: Record<LocationsView, number | null> = { locations: allRows?.length ?? null, shopify: shopRows?.length ?? null, bins: activeBins }
  const pickView = (id: LocationsView) => setState((q) => ({ ...q, view: id, page: 1 }))
  const viewTabs = (
    <Tabs ariaLabel="Locations, Shopify locations and bins" size="lg" overflow={phone ? 'scroll' : undefined} touch={phone}
      tabs={LOCATIONS_VIEWS.map((v) => ({ id: v, label: VIEW_WORDS[v], count: counts[v] }))} active={view} onChange={(id) => pickView(id as LocationsView)} />
  )

  // ── Where the units are ──
  const segments: StageSegment[] = (split?.parts ?? []).map((p, i) => ({ id: p.id, label: p.code, value: p.units, tone: TONES[i % TONES.length] }))
  const whereBar = split && split.own > 0 && (
    <StageBar label="Where the units are" title="Where the units are" noun="units" segments={segments} phone="grid"
      summary={<><b>{split.own.toLocaleString('en-GB')}</b> own units{!phone && (split.fba || split.mirror) ? ` · ${[split.fba ? `FBA ${split.fba.toLocaleString('en-GB')}` : null, split.mirror ? `Shopify mirror ${split.mirror.toLocaleString('en-GB')}` : null].filter(Boolean).join(' and ')} apart, never added` : ''}</>} />
  )

  // ── Locations toolbar ──
  const typesHere = useMemo(() => LIST_TYPES.filter((t) => t !== 'CHANNEL_RESERVED' || allRows?.some((r) => r.type === t)), [allRows])
  const dims: FilterDimension[] = [
    { key: 'type', label: 'Type', kind: 'multiselect', options: typesHere.map((t) => ({ value: t, label: TYPE_WORDS[t] })), value: state.type, onChange: (v) => setState((q) => ({ ...q, type: v as ListType[], page: 1 })) },
    { key: 'active', label: 'Active', kind: 'multiselect', options: ACTIVE_CHOICES.map((a) => ({ value: a, label: ACTIVE_WORDS[a] })), value: state.active, onChange: (v) => setState((q) => ({ ...q, active: v as ActiveChoice[], page: 1 })) },
  ]
  const filtersOn = locationFiltersOn(state)
  const clearAll = () => setState(clearedLocations)
  const total = tabRows?.length ?? null
  const exportRows = () => {
    if (!listed) return
    downloadCsv(csvFileName('stock-locations', { filtered: filtersOn > 0 }), toCsv(listed, LOCATION_CSV))
  }
  const toolbarEnd = (
    <AreaToolbarEnd
      views={sheet.gridState as never}
      viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : authStatus !== 'authed' || has('products.edit') ? null : needsPermission('Edit products', 'save views')}
      columns={sheet.specs} defaultVisible={sheet.all} visible={sheet.visible}
      onColumns={(next) => { sheet.setVisible(next); sheet.gridState.markDirty() }}
      density={sheet.density} onDensity={(d) => { sheet.setDensity(d); sheet.gridState.markDirty() }}
      onExport={exportRows} exportHeldReason={listed && listed.length ? null : 'No rows to export'}
    />
  )
  const searchInput = (touch: boolean) => (
    <Input ref={touch ? undefined : searchRef} type="search" size={touch ? undefined : 'sm'} touch={touch} aria-label={view === 'bins' ? 'Search bin or SKU' : 'Search code or address'}
      placeholder={view === 'bins' ? 'Search bin or SKU' : touch ? 'Search code' : 'Search code or address'} leadingIcon={<Search size={touch ? 15 : 13} aria-hidden />}
      value={draft} onChange={(e) => setDraft(e.target.value)} />
  )
  const countWords = total == null ? undefined : <><b>{total.toLocaleString('en-GB')}</b> {total === 1 ? 'location' : 'locations'}{filtersOn ? ' match' : ''}</>
  const toolbar = (
    <>
      <GridToolbar count={countWords} right={toolbarEnd}><GridSearchSlot>{searchInput(false)}</GridSearchSlot></GridToolbar>
      <div className={s.filterRow}><FilterBar layout="chips" dimensions={dims} onClear={clearAll} activeCount={filtersOn} /></div>
    </>
  )
  const footer = (hints: boolean) => (
    <AreaGridFooter offset={rowsOffset} pageSize={state.pageSize} total={total}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))} hints={hints ? keyHints : null} />
  )

  // ── States ──
  const readFailed = locations.readFailed
  const reading = locations.loading || shopify.loading || bins.loading
  const noRows = filtersOn
    ? { title: 'No locations match', message: 'Clear the filters to see every one.', action: { label: 'Clear filters', onClick: clearAll } }
    : { title: 'No locations yet', message: 'A location is where units are kept: a warehouse of your own, or Amazon FBA.', action: writeHeld ? undefined : { label: 'New location', onClick: () => setPending({ kind: 'location', row: null }) } }
  const readErrorBox = <div className={s.emptyCentre}><ReadError thing="the locations" error={locations.error ?? READ_WORDS} shown={false} onRetry={refreshAll} reading={reading} /></div>

  const banners = (
    <>
      {refusal && <ConflictBanner sentence={refusal} onReload={() => { setRefusal(null); refreshAll() }} reading={reading} />}
      {locations.refreshFailed && <RefreshFailedBanner thing="the locations" error={locations.error ?? READ_WORDS} at={locations.updatedAt} onRetry={refreshAll} reading={reading} />}
      {warehouses.readFailed && !readFailed && <Banner tone="warning" title="Could not read the warehouse addresses">{warehouses.error ?? 'Try again.'} The rest of the page is up to date.</Banner>}
      {bins.error && !readFailed && <Banner tone="warning" title="Could not read the bins" action={<Button size="sm" onClick={bins.refresh}>Try again</Button>}>{bins.error}</Banner>}
    </>
  )

  // ── Shopify card ──
  const discovered = discover ? discoverWords(discover) : null
  const shopifyCard = (
    <section className={s.card} aria-labelledby="shopify-title">
      <div className={s.cardHead}>
        <div>
          <h2 className={s.cardTitle} id="shopify-title">Shopify locations</h2>
          <p className={s.pageNote}>Discover is safe to run again: it only adds what is new.</p>
        </div>
        <Button size="sm" touch={phone} heldReason={held ?? shopify.data?.discoverHeld ?? null} onClick={() => void runDiscover()}><RefreshCw size={14} aria-hidden /> Discover</Button>
      </div>
      {discovered && (
        <Banner tone={discovered.tone} title={discovered.title} onDismiss={() => setDiscover(null)}>
          {discovered.lines.length > 0 && <ul className={s.errorList}>{discovered.lines.map((l) => <li key={l}>{l}</li>)}</ul>}
        </Banner>
      )}
      {shopify.readFailed
        ? <ReadError thing="the Shopify locations" error={shopify.error ?? READ_WORDS} shown={false} onRetry={shopify.refresh} reading={shopify.loading} />
        : !shopRows ? <GridLoadingOverlay rows={2} />
          : shopRows.length === 0 ? <GridNoRowsOverlay title="No Shopify locations yet" message={shopify.data?.discoverHeld ?? 'Discover reads them from the connected Shopify store.'} />
            : phone
              ? <GridCardList<ShopifyRow> touch className={s.phoneList} label="Shopify locations" rows={shopRows} rowId={(r) => r.id} linkAs={Link}
                  columns={[{ colId: 'name', headerName: 'Location' }, { colId: 'mirror', headerName: 'Mirror' }, { colId: 'units', headerName: 'Units' }, { colId: 'looked', headerName: 'From Shopify' }, { colId: 'switch', headerName: '' }]}
                  fields={{
                    name: { role: 'title', draw: (r) => r.name },
                    mirror: { role: 'aside', draw: (r) => <Tag tone={r.isActive ? 'success' : 'neutral'}>{r.isActive ? 'On' : 'Off'}</Tag> },
                    units: { role: 'field', label: 'Units', draw: (r) => `${r.units.toLocaleString('en-GB')} · ${r.skus} SKUs` },
                    looked: { role: 'subtitle', draw: (r) => r.reported },
                    switch: { role: 'footer', draw: (r) => <Button touch block heldReason={held} onClick={() => ctxRef.current.onShopifySwitch(r, !r.isActive)}>{r.isActive ? 'Switch off' : 'Switch on'}</Button> },
                  }} />
              : <div className={s.cardGrid}><NexusGrid<ShopifyRow> domLayout="autoHeight" rows="two-line" density="compact" rowData={shopRows} getRowId={ROW_ID} columnDefs={SHOPIFY_COLUMNS} defaultColDef={LOCATIONS_DEFAULT_COLDEF} context={context} suppressCellFocus={false} onGridReady={onOtherGrid as never} /></div>}
      <p className={s.pageNote}>Mirror only: Shopify&rsquo;s number, read only, shown apart, never added. Switching a mirror off asks first; nothing changes on Shopify.</p>
    </section>
  )

  // ── Bins card ──
  // Every active bin the search shows, on all its pages.
  const labelled = (binList ?? []).filter((b) => b.isActive)
  const cover = binHome && homeBins ? binCover(binHome.onHand, homeBins) : null
  const otherBins = binHomes.filter((r) => r.id !== binHome?.id).map((r) => `${bins.data?.get(r.id)?.filter((b) => b.isActive).length ?? 0} at ${r.code}`)
  const binsCard = (
    <section className={s.card} aria-labelledby="bins-title">
      <div className={s.cardHead}>
        <div>
          <h2 className={s.cardTitle} id="bins-title">Bins{binHome ? ` · ${binHome.code}` : ''}</h2>
          {homeBins && <p className={s.pageNote}>{homeBins.filter((b) => b.isActive).length} active bins{otherBins.length ? ` · ${otherBins.join(' · ')}` : ''}</p>}
        </div>
      </div>
      {binHomes.length === 0 && allRows
        ? <GridNoRowsOverlay title="No warehouse of your own" message="Bins sit inside a warehouse. Make a warehouse first." />
        : <>
          <div className={s.cardTools}>
            <Select size={phone ? undefined : 'sm'} touch={phone} aria-label="Warehouse" value={binHome?.code ?? ''} onChange={(e) => setState((q) => ({ ...q, at: e.target.value, page: 1, bq: '' }))}>
              {binHomes.map((r) => <option key={r.id} value={r.code}>{r.code}{r.isActive ? '' : ' (off)'}</option>)}
            </Select>
            <span className={s.grow}>{searchInput(phone)}</span>
            <span className={s.spacer} />
            <Button size="sm" touch={phone} heldReason={!binList ? 'Reading the bins…' : labelled.length ? null : 'No active bin is shown.'} onClick={() => setPending({ kind: 'labels', rows: labelled })}><Printer size={14} aria-hidden /> Print labels…</Button>
            <Button size="sm" touch={phone} variant="primary" heldReason={held ?? (binHome ? null : 'Pick a warehouse.')} onClick={() => setPending({ kind: 'bin', row: null })}><Plus size={14} aria-hidden /> New bin</Button>
          </div>
          {bins.error && !homeBins
            ? <ReadError thing="the bins" error={bins.error} shown={false} onRetry={bins.refresh} reading={bins.loading} />
            : !binList ? <GridLoadingOverlay rows={4} />
              : binList.length === 0
                ? <GridNoRowsOverlay {...(state.bq ? { title: 'No bins match', message: 'Clear the search to see every bin.', action: { label: 'Clear search', onClick: () => setState((q) => ({ ...q, bq: '' })) } } : { title: `No bins at ${binHome?.code ?? 'this warehouse'} yet`, message: 'A bin is a shelf place inside the warehouse: receiving and picking can name it.' })} />
                : phone
                  ? <GridCardList<BinRow> touch className={s.phoneList} label="Bins" rows={rows as BinRow[]} rowId={(r) => r.id} linkAs={Link}
                      columns={[{ colId: 'bin', headerName: 'Bin' }, { colId: 'active', headerName: 'Active' }, { colId: 'zone', headerName: 'Zone' }, { colId: 'units', headerName: 'Units' }, { colId: 'acts', headerName: '' }]}
                      fields={{
                        bin: { role: 'title', draw: (r) => <span className={s.mono}>{r.code}</span> },
                        active: { role: 'aside', draw: (r) => <Tag tone={r.isActive ? 'success' : 'neutral'}>{r.isActive ? 'Active' : 'Off'}</Tag> },
                        zone: { role: 'subtitle', draw: (r) => r.where },
                        units: { role: 'field', label: 'Units', draw: (r) => `${r.units.toLocaleString('en-GB')} · ${r.skus} SKUs` },
                        acts: { role: 'footer', draw: (r) => <span className={s.cardButtons}>
                          <Button touch heldReason={held} onClick={() => setPending({ kind: 'bin', row: r })}><Pencil size={15} aria-hidden /> Edit</Button>
                          <Button touch aria-label={`Print the label of bin ${r.code}`} onClick={() => setPending({ kind: 'labels', rows: [r] })}><Printer size={15} aria-hidden /> Label…</Button>
                          {r.isActive
                            ? <Button touch heldReason={moveHeldWords ?? (r.units > 0 ? null : 'This bin is empty.')} onClick={() => setPending({ kind: 'move', row: r })}>Move units…</Button>
                            : <Button touch heldReason={held} onClick={() => void runBinSwitch(r, true)}>Switch on</Button>}
                        </span> },
                      }} />
                  : <div className={s.cardGrid}><NexusGrid<BinRow> domLayout="autoHeight" density="compact" rowData={rows as BinRow[]} getRowId={ROW_ID} columnDefs={BIN_COLUMNS} defaultColDef={LOCATIONS_DEFAULT_COLDEF} context={context} suppressCellFocus={false} onGridReady={onOtherGrid as never} /></div>}
          {binList && binList.length > 0 && footer(!phone)}
          {cover && cover.onHand > 0 && (
            <StageBar variant="meter" size="sm" label={`Units in a bin at ${binHome?.code}`} max={cover.onHand}
              segments={[{ id: 'in', label: 'in a bin', value: Math.min(cover.inBins, cover.onHand), tone: 'good' }]}
              words={<span><b>{cover.inBins.toLocaleString('en-GB')}</b> of {cover.onHand.toLocaleString('en-GB')} units are in a bin{cover.loose ? <> · <b>{cover.loose.toLocaleString('en-GB')}</b> {cover.loose === 1 ? 'has' : 'have'} no bin</> : ''}</span>}
              wordsText={`${cover.inBins} of ${cover.onHand} units are in a bin, ${cover.loose} have no bin`} />
          )}
          {unbinned && unbinned.items.length > 0 && (() => {
            const { shown, more } = unbinnedWords(unbinned.items)
            const back = `${PATH}?${search.toString()}`
            return (
              <p className={s.pageNote}>
                No bin:{' '}
                {shown.map((u, i) => (
                  <span key={`${u.productId}:${u.variationId ?? ''}`}>
                    {i > 0 && ' · '}
                    {u.sku ? <Link href={windowHref(PRODUCT_WINDOW, back, u.sku)} scroll={false} title={u.name ?? u.sku}>{u.sku}</Link> : (u.name ?? '—')}{' '}
                    <b>{u.loose.toLocaleString('en-GB')}</b>
                  </span>
                ))}
                {more > 0 && ` · and ${more} more`}
              </p>
            )
          })()}
        </>}
    </section>
  )

  // ── Dialogs ──
  const binLocation = binHome ? { id: binHome.id, code: binHome.code } : null
  const dialogs = pending && (
    pending.kind === 'location'
      ? <LocationDialog row={pending.row} startActive={pending.active} onClose={() => setPending(null)} onDone={done} />
      : pending.kind === 'shopifyOff'
        ? <ShopifyOffDialog row={pending.row} onClose={() => setPending(null)} onConfirm={() => runShopify(pending.row, false)} />
        : pending.kind === 'bin' && binLocation
          ? <BinDialog row={pending.row} location={binLocation} onClose={() => setPending(null)} onDone={done} />
          : pending.kind === 'move' && binLocation && homeBins
            ? <MoveUnitsDialog from={pending.row} bins={homeBins} location={binLocation} onClose={() => setPending(null)} onDone={done} />
            : pending.kind === 'labels' && binLocation
              ? <BinLabelsDialog title={pending.rows.length === 1 ? 'Print a bin label' : 'Print bin labels'} bins={pending.rows.map((b) => ({ id: b.id, code: b.code, zone: b.zone, name: b.name, warehouse: binLocation.code }))} onClose={() => setPending(null)} />
              : null
  )

  // ── Header ──
  // On the phone the bar makes it as wide as the page; `block` would put its words to the left.
  const newButton = (touch?: boolean) => (
    <Button size={touch ? undefined : 'sm'} touch={touch} variant="primary" heldReason={writeHeld} onClick={() => setPending({ kind: 'location', row: null })}>
      <Plus size={14} aria-hidden /> New location
    </Button>
  )
  const live = <LiveNote updatedAt={locations.updatedAt} live={false} failed={locations.refreshFailed} reading={reading} onRefresh={refreshAll} phone={phone} />
  const pageNote = (
    <p className={s.pageNote}>
      Shopify locations are switched on the Shopify locations tab (this list refuses them). Built-in locations cannot be changed.
      Sync routes are edited in <Link className="nds-cell-title-link" href={stockHref('syncControl')}>Stock sync › Routes &amp; policies</Link>.
    </p>
  )

  if (!canView) {
    return (
      <StockFrame kind="page" title="Locations" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}><EmptyState title="You cannot see the stock" description={needsPermission('See stock', 'see the locations')} /></div>
      </StockFrame>
    )
  }

  if (phone) {
    const cardCols: ColDef<LocationRow>[] = ['code', 'active', 'type', 'available', 'routes', 'note', 'acts'].map((colId) => ({ colId, headerName: colId === 'acts' || colId === 'note' ? '' : colId }))
    const fields = {
      code: { role: 'title' as const, draw: (r: LocationRow) => <span className={s.mono}>{r.code}</span> },
      active: { role: 'aside' as const, draw: (r: LocationRow) => <Tag tone={r.isActive ? 'info' : 'neutral'}>{r.isActive ? 'Active' : 'Off'}</Tag> },
      type: { role: 'subtitle' as const, draw: (r: LocationRow) => r.typeWord },
      available: { role: 'field' as const, label: 'Available', draw: (r: LocationRow) => (r.type === 'AMAZON_FBA' ? <span>— of {r.onHand.toLocaleString('en-GB')} on hand</span> : <span><b>{r.available.toLocaleString('en-GB')}</b> of {r.onHand.toLocaleString('en-GB')} on hand</span>) },
      routes: { role: 'field' as const, label: 'Sync routes', draw: (r: LocationRow) => r.routes.words },
      note: { role: 'field' as const, label: '', draw: (r: LocationRow) => (r.type === 'AMAZON_FBA' ? <span className={s.muted}>Amazon-managed, read only</span> : !r.editable ? <span className={s.muted}>Read only</span> : null) },
      acts: { role: 'footer' as const, draw: (r: LocationRow) => (r.editable ? <span className={s.cardButtons}>
        <Button touch heldReason={held} onClick={() => setPending({ kind: 'location', row: r })}><Pencil size={15} aria-hidden /> Edit</Button>
        {r.type === 'WAREHOUSE' && <Button touch variant="quiet" onClick={() => setState((q) => ({ ...q, view: 'bins', at: r.code, page: 1, bq: '' }))}><Boxes size={15} aria-hidden /> Bins</Button>}
      </span> : null) },
    }
    return (
      <StockFrame kind="page" title="Locations">
        <div ref={hostRef} className={s.page}>
          {viewTabs}
          {banners}
          {view === 'locations' && <>
            {whereBar}
            <GridCardList<LocationRow>
              touch className={s.phoneList} label="Locations"
              rows={readFailed ? [] : listed ? (rows as LocationRow[]) : null}
              rowId={(r) => r.id} columns={cardCols} fields={fields} linkAs={Link}
              count={<span className={s.phoneMeta}><span>{total == null ? '' : <><b>{total}</b> {total === 1 ? 'location' : 'locations'}</>}</span>{live}</span>}
              search={searchInput(true)}
              tools={<FilterBar layout="inline" dimensions={dims} onClear={clearAll} activeCount={filtersOn} />}
              state={readFailed ? readErrorBox : listed && rows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
            />
            {listed && listed.length > state.pageSize && footer(false)}
          </>}
          {view === 'shopify' && shopifyCard}
          {view === 'bins' && (readFailed ? readErrorBox : binsCard)}
          <div className={s.phoneBar}>{newButton(true)}</div>
          {dialogs}
        </div>
      </StockFrame>
    )
  }

  const actions = <span className={s.headerEnd}>{live}{newButton()}</span>
  let body
  if (readFailed) body = readErrorBox
  else if (!listed) body = <GridLoadingOverlay rows={4} />
  else if (rows.length === 0) body = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  else body = <NexusGrid<LocationRow> domLayout="autoHeight" rows="two-line" density={sheet.density} rowData={rows as LocationRow[]} getRowId={ROW_ID} columnDefs={sheet.columnDefs} defaultColDef={LOCATIONS_DEFAULT_COLDEF} context={context} suppressCellFocus={false} onGridReady={onLocationGrid}
    onCellKeyDown={onLocationKey} />

  return (
    <StockFrame kind="page" title="Locations" subtitle={SUBTITLE} actions={actions}>
      <div ref={hostRef} className={s.page}>
        {viewTabs}
        {banners}
        {view === 'locations' && <>
          {whereBar}
          <GridCard toolbar={toolbar} footer={footer(true)}>{body}</GridCard>
          {pageNote}
        </>}
        {view === 'shopify' && shopifyCard}
        {view === 'bins' && (readFailed ? readErrorBox : binsCard)}
        {dialogs}
      </div>
    </StockFrame>
  )
}
