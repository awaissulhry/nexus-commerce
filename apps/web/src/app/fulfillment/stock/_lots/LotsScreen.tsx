'use client'

/**
 * ISR v2 ST-9 — Stock › Lots & recalls (`/fulfillment/stock/lots`; boards S08, S08b, S08P, S08s). Replaces the old Lots
 * page (LotsClient) and the old Recalls pages (`/recalls`, `/recalls/[id]`): one page, three views (`?view=`).
 *
 *   Header   Lots / Recalls / Serials; right: "Updated 10:42 · live" + Refresh, New lot, Open a recall (danger outline)
 *   Views    Lots 41 · Recalls 1 open · Serials 18 (tabs; on the phone a View select)
 *   Lots     tiles (within 30 d · within 90 d · recalled · active lots), the expiry-notice note, the sheet (search, Expires,
 *            Product, Received, Clear, Active only; Views · Columns · Export CSV; the one grid footer) — recalled first,
 *            then soonest expiry (FEFO); a lot with an open recall is always listed, even used up (ST-1 §6.3) — then the
 *            Recall lookup (`?trace=`: a lot, a supplier lot or a SKU).
 *   Recalls  Open · Closed · All, the sheet, the recall panel (`?recall=`, L5) with Release reservations… (a DS confirm
 *            that lists them: the old page used the browser's confirm) and Close recall. The opener and closer are the
 *            signed-in person (the old page sent nobody).
 *   Serials  search + Status, the sheet; Trace opens the serial's lot in the lookup.
 *   Phone    View select, two tiles, search + Filters, cards with Trace, "Scan a lot" (S08P).
 *
 * Every read and write address is in lotsApi.ts. Writes: one press, one keyed command; Lots: manage to write.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, ScanLine, Search, ShieldAlert, Waypoints } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, MetricStrip, Tabs, useNarrow, useToast, type Metric } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, csvFileName, downloadCsv, toCsv, useGridShortcuts, useGridState,
  type ColDef, type GridApi, type GridDensityName, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Select, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { windowHref } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { StockFrame } from '../_shell/StockShell'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { stockHref } from '../_lib/stockRoutes'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { usePublishProductList } from '../_window/productList'
import {
  LOTS_READ_CAP, OPEN_RECALLS_URL, SERIALS_URL, closeRecall, lotsUrl, recallsUrl, releaseReservations,
  type LotsAnswer, type RecallsAnswer, type SerialsAnswer,
} from './lotsApi'
import {
  ExpiryWords, LOTS_DEFAULT_COLDEF, LOT_COLUMNS, LotStatusTag, RECALL_COLUMNS, SERIAL_COLUMNS, UnitsLeft, columnSpecs, type LotsGridContext,
} from './lotsColumns'
import { NewLotDialog, OpenRecallDialog, ReleaseDialog } from './LotsDialogs'
import {
  EXPIRES_CHOICES, EXPIRES_WORDS, LOTS_VIEWS, RECALL_STATUSES, RECEIVED_CHOICES, SERIAL_STATES, SERIAL_WORDS, VIEW_WORDS,
  clearedLots, dayWords, openedWords, filterLots, findLots, lotFiltersOn, lotRows, lotTiles, parseLotsParams, recallRef, recallRow,
  serialRow, serializeLotsParams, unitsWords,
  type ExpiresChoice, type LotRow, type LotsParams, type LotsView, type ReceivedChoice, type RecallRow, type RecallStatus, type SerialRow, type SerialState,
} from './lotsModel'
import { RecallPanel, TraceCards, useLotTrace } from './TracePanels'
import s from './lots.module.css'

const PATH = stockHref('lots')
const SUBTITLE = 'Expiry, recalls and serials: where every lot came from and where it went.'
const INVALIDATE: InvalidationType[] = ['inbound.received', 'inbound.discrepancy', 'stock.adjusted', 'stock.transferred']
const READ_WORDS = 'The lots read did not answer. Check the connection, then try again.'
const STATUS_WORDS: Record<RecallStatus, string> = { open: 'Open', closed: 'Closed', all: 'All' }
const LOT_CSV: Array<{ header: string; value: (r: LotRow) => string | number }> = [
  { header: 'Lot', value: (r) => r.lotNumber }, { header: 'Supplier lot', value: (r) => r.supplierLot ?? '' }, { header: 'SKU', value: (r) => r.sku },
  { header: 'Product', value: (r) => r.title }, { header: 'Units left', value: (r) => r.left }, { header: 'Units received', value: (r) => r.of },
  { header: 'Received', value: (r) => r.receivedAt.slice(0, 10) }, { header: 'Expires', value: (r) => r.expiresAt?.slice(0, 10) ?? '' }, { header: 'Status', value: (r) => r.status },
]
const RECALL_CSV: Array<{ header: string; value: (r: RecallRow) => string | number }> = [
  { header: 'Recall', value: (r) => r.ref }, { header: 'SKU', value: (r) => r.sku }, { header: 'Lot', value: (r) => r.lotNumber }, { header: 'Reason', value: (r) => r.reason },
  { header: 'Opened', value: (r) => r.openedAt.slice(0, 10) }, { header: 'Opened by', value: (r) => r.openedBy ?? '' }, { header: 'Closed', value: (r) => r.closedAt?.slice(0, 10) ?? '' },
  { header: 'Closed by', value: (r) => r.closedBy ?? '' }, { header: 'Status', value: (r) => (r.open ? 'Open' : 'Closed') },
]
const SERIAL_CSV: Array<{ header: string; value: (r: SerialRow) => string | number }> = [
  { header: 'Serial', value: (r) => r.serial }, { header: 'SKU', value: (r) => r.sku }, { header: 'Lot', value: (r) => r.lotNumber ?? '' },
  { header: 'Status', value: (r) => r.stateWord }, { header: 'Where / order', value: (r) => r.where },
]

const ROW_ID = (p: { data: { id: string } }) => p.data.id
const LOT_ROW_CLASS = (p: { data?: LotRow }) => (p.data?.status === 'recalled' ? s.rowRecalled : undefined)

const RECALL_CARD_COLS: ColDef<RecallRow>[] = [
  { colId: 'ref', headerName: 'Recall', valueGetter: (p) => (p.data ? `${p.data.ref} · ${p.data.lotNumber}` : '') },
  ...['status', 'product', 'reason', 'opened', 'close'].map((colId) => ({ colId, headerName: colId === 'close' ? '' : colId })),
]
const SERIAL_CARD_COLS: ColDef<SerialRow>[] = ['serial', 'state', 'product', 'where', 'trace'].map((colId) => ({ colId, headerName: colId === 'trace' ? '' : colId }))

interface SheetView { columns?: string[]; density?: GridDensityName }

/** One sheet's Views · Columns · density (each view keeps its own). */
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

export function LotsScreen() {
  const router = useRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has, user } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const writeHeld = authStatus === 'loading' ? 'Checking your access…'
    : authStatus !== 'authed' || has('lots.manage') ? null : needsPermission('Lots: manage', 'open recalls, make lots or change serials')
  const actor = user?.displayName || user?.email || null

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseLotsParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: LotsParams) => LotsParams) => {
    const next = serializeLotsParams(update(stateRef.current), queryRef.current)
    if (next === queryRef.current) return
    router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
  }, [router])
  const view = state.view

  // ── Reads ──
  const { connected } = useInboundEvents()
  const lots = useAreaLive<LotsAnswer>({ url: canView ? lotsUrl(state.all) : null, stream: 'none', invalidationTypes: INVALIDATE })
  const openRecalls = useAreaLive<RecallsAnswer>({ url: canView ? OPEN_RECALLS_URL : null, stream: 'none', invalidationTypes: INVALIDATE })
  const allRecalls = useAreaLive<RecallsAnswer>({ url: canView ? recallsUrl('all') : null, stream: 'none', invalidationTypes: INVALIDATE, intervalMs: view === 'recalls' ? 30_000 : 120_000 })
  const serials = useAreaLive<SerialsAnswer>({ url: canView ? SERIALS_URL : null, stream: 'none', invalidationTypes: INVALIDATE, intervalMs: view === 'serials' ? 30_000 : 120_000 })
  const refreshAll = useCallback(() => { lots.refresh(); openRecalls.refresh(); allRecalls.refresh(); serials.refresh() }, [lots, openRecalls, allRecalls, serials])

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t) }, [])

  // ── Rows ──
  const allLots = useMemo(() => (lots.data && openRecalls.data ? lotRows(lots.data.items, openRecalls.data.items, now) : null), [lots.data, openRecalls.data, now])
  const lotList = useMemo(() => (allLots ? filterLots(allLots, state, now) : null), [allLots, state, now])
  const recallList = useMemo(() => (allRecalls.data ? allRecalls.data.items.map(recallRow).sort((a, b) => Number(b.open) - Number(a.open) || (a.openedAt < b.openedAt ? 1 : -1)) : null), [allRecalls.data])
  const recallCounts = { open: recallList?.filter((r) => r.open).length ?? null, closed: recallList?.filter((r) => !r.open).length ?? null, all: recallList?.length ?? null }
  const recallShown = useMemo(() => recallList?.filter((r) => state.status === 'all' || (state.status === 'open') === r.open) ?? null, [recallList, state.status])
  const serialList = useMemo(() => {
    if (!serials.data) return null
    const q = state.q.toLowerCase()
    return serials.data.items.map((x) => serialRow(x, now)).filter((r) => (!q || [r.serial, r.sku, r.title, r.lotNumber ?? ''].some((v) => v.toLowerCase().includes(q))) && (!state.state.length || state.state.includes(r.state as SerialState)))
  }, [serials.data, state.q, state.state, now])
  const tabRows: Array<LotRow | RecallRow | SerialRow> | null = view === 'lots' ? lotList : view === 'recalls' ? recallShown : serialList
  const offset = (state.page - 1) * state.pageSize
  const rowsOffset = tabRows && offset >= tabRows.length ? 0 : offset
  const rows = useMemo(() => (tabRows ?? []).slice(rowsOffset, rowsOffset + state.pageSize), [tabRows, rowsOffset, state.pageSize])
  usePublishProductList(VIEW_WORDS[view], useMemo(() => rows.map((r) => ({ sku: r.sku, productId: r.productId, parentId: null, title: r.title })), [rows]))
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, query ? `${PATH}?${query}` : PATH, sku), [query])
  const recallHref = useCallback((id: string) => `${PATH}?${serializeLotsParams({ ...stateRef.current, view: 'recalls', recall: id, status: 'all', page: 1 }, '')}`, [])

  // ── The trace (Recall lookup / Scan a lot) and the recall panel ──
  const matches = useMemo(() => (allLots && state.trace ? findLots(allLots, state.trace) : []), [allLots, state.trace])
  const traced = matches.length === 1 ? matches[0] : null
  const trace = useLotTrace(view === 'lots' ? traced?.id ?? null : null, lots.updatedAt ?? 0)
  const recall = useMemo(() => recallList?.find((r) => r.id === state.recall) ?? null, [recallList, state.recall])
  const recallTrace = useLotTrace(view === 'recalls' ? recall?.lotId ?? null : null, allRecalls.updatedAt ?? 0)
  const [traceDraft, setTraceDraft] = useState(state.trace)
  useEffect(() => { setTraceDraft(state.trace) }, [state.trace])
  const traceRef = useRef<HTMLDivElement | null>(null)
  const onTrace = useCallback((term: string) => {
    setState((q) => ({ ...q, view: 'lots', trace: term }))
    window.setTimeout(() => traceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }, [setState])

  // ── Writes ──
  type Pending = { kind: 'recall' } | { kind: 'lot' } | { kind: 'release'; row: RecallRow }
  const [pending, setPending] = useState<Pending | null>(null)
  const [notice, setNotice] = useState<{ title: string; line: string; recallId?: string } | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [closing, setClosing] = useState<string | null>(null)
  const runClose = useCallback(async (row: RecallRow) => {
    if (closing) return
    setClosing(row.id)
    const a = await closeRecall(row.id, actor)
    setClosing(null)
    if (a.ok) { setRefusal(null); toast(a.body?.alreadyClosed ? `${row.ref} was already closed` : `${row.ref} closed · FEFO picks ${row.lotNumber} again`, 'success') }
    else setRefusal(`${row.ref} was not closed: ${a.error ?? 'no answer'}`)
    refreshAll()
  }, [closing, actor, toast, refreshAll])
  const runRelease = useCallback(async (row: RecallRow) => {
    const a = await releaseReservations(row.id, actor)
    setPending(null)
    if (a.ok) { setRefusal(null); toast(`${a.body?.released ?? 0} reservations on ${row.sku} released`, 'success') }
    else setRefusal(`The reservations on ${row.sku} were not released: ${a.error ?? 'no answer'}`)
    refreshAll()
  }, [actor, toast, refreshAll])
  const held = writeHeld ?? (closing ? 'Closing…' : null)

  // ── Sheets ──
  const lotSheet = useSheet<LotRow>('stock-lots', LOT_COLUMNS)
  const recallSheet = useSheet<RecallRow>('stock-recalls', RECALL_COLUMNS)
  const serialSheet = useSheet<SerialRow>('stock-serials', SERIAL_COLUMNS)
  const sheet = view === 'lots' ? lotSheet : view === 'recalls' ? recallSheet : serialSheet
  const ctxRef = useRef<LotsGridContext>(null as unknown as LotsGridContext)
  ctxRef.current = { now, productHref, recallHref, held, onTrace, onClose: (r) => void runClose(r) }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const apiRef = useRef<GridApi<unknown> | null>(null)
  useEffect(() => { if (apiRef.current && !apiRef.current.isDestroyed()) apiRef.current.refreshCells({ force: true }) }, [now, held])
  const onLotGrid = useCallback((e: { api: GridApi<LotRow> }) => { apiRef.current = e.api as GridApi<unknown>; lotSheet.onGridReady(e) }, [lotSheet.onGridReady]) // eslint-disable-line react-hooks/exhaustive-deps
  const onRecallGrid = useCallback((e: { api: GridApi<RecallRow> }) => { apiRef.current = e.api as GridApi<unknown>; recallSheet.onGridReady(e) }, [recallSheet.onGridReady]) // eslint-disable-line react-hooks/exhaustive-deps
  const onSerialGrid = useCallback((e: { api: GridApi<SerialRow> }) => { apiRef.current = e.api as GridApi<unknown>; serialSheet.onGridReady(e) }, [serialSheet.onGridReady]) // eslint-disable-line react-hooks/exhaustive-deps
  const recallRowClass = useCallback((p: { data?: RecallRow }) => (p.data?.id === stateRef.current.recall ? s.rowPicked : undefined), [])
  useEffect(() => { if (apiRef.current && !apiRef.current.isDestroyed()) apiRef.current.redrawRows() }, [state.recall])
  const onRecallClicked = useCallback<NonNullable<NexusGridProps<RecallRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button')) return
    if (e.data) setState((q) => ({ ...q, recall: e.data!.id }))
  }, [setState])

  // ── Search ──
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: draft.trim(), page: 1 })), 300)
    return () => window.clearTimeout(t)
  }, [draft, setState])

  // ── Keys ──
  const hostRef = useRef<HTMLDivElement | null>(null)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
    { key: 'r', label: 'Refresh', run: () => refreshAll() },
    { key: 'n', label: 'New lot', run: () => { if (!writeHeld) setPending({ kind: 'lot' }) } },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [{ keyLabel: '/', label: 'Search' }, { keyLabel: '↑ ↓', label: 'Move' }, { keyLabel: 'n', label: 'New lot' }, { keyLabel: 'r', label: 'Refresh' }]

  // ── Tiles, views ──
  const tiles = allLots ? lotTiles(allLots) : null
  const dash = '—'
  const metrics: Metric[] = [
    { label: 'Expire within 30 d', value: tiles ? String(tiles.within30.lots) : dash, hint: tiles ? (tiles.within30.units.length ? `${tiles.within30.units.join(' + ')} units · FEFO picks them first` : 'none') : undefined, accent: 'var(--nds-warning)', onClick: () => setState((q) => ({ ...q, view: 'lots', expires: '30', page: 1 })), active: state.expires === '30' },
    { label: 'Expire within 90 d', value: tiles ? String(tiles.within90.lots) : dash, hint: tiles ? unitsWords(tiles.within90.units) : undefined, onClick: () => setState((q) => ({ ...q, view: 'lots', expires: '90', page: 1 })), active: state.expires === '90' },
    { label: 'Recalled', value: tiles ? String(tiles.recalled.lots) : dash, hint: tiles?.recalled.first ? `${tiles.recalled.first.lotNumber} · ${unitsWords(tiles.recalled.first.left)} on our shelf` : 'none open', accent: 'var(--nds-danger)', onClick: () => setState((q) => ({ ...q, view: 'recalls', status: 'open', page: 1 })) },
    { label: 'Active lots', value: tiles ? String(tiles.active.lots) : dash, hint: tiles ? `${unitsWords(tiles.active.units)} · ${tiles.active.noExpiryProducts} ${tiles.active.noExpiryProducts === 1 ? 'product has' : 'products have'} no expiry` : undefined },
  ]
  const viewCount = (v: LotsView) => (v === 'lots' ? allLots?.filter((r) => r.left > 0).length ?? null : v === 'recalls' ? null : serials.data?.items.length ?? null)
  const viewTabs = (
    <Tabs ariaLabel="Lots, recalls and serials" size="lg"
      tabs={LOTS_VIEWS.map((v) => ({ id: v, label: v === 'recalls' && recallCounts.open != null ? <>Recalls <span className={s.tabCount}>{recallCounts.open} open</span></> : VIEW_WORDS[v], count: viewCount(v) }))}
      active={view} onChange={(id) => setState((q) => ({ ...q, view: id as LotsView, page: 1, q: '', recall: id === 'recalls' ? q.recall : '' }))} />
  )

  // ── Toolbar ──
  const skus = useMemo(() => [...new Set((allLots ?? []).map((r) => r.sku))].sort(), [allLots])
  const lotDims: FilterDimension[] = [
    { key: 'expires', label: 'Expires', kind: 'listbox', options: EXPIRES_CHOICES.map((e) => ({ value: e, label: EXPIRES_WORDS[e] })), value: state.expires, onChange: (v) => setState((q) => ({ ...q, expires: v as ExpiresChoice | '', page: 1 })) },
    { key: 'sku', label: 'Product', kind: 'multiselect', searchable: true, options: skus.map((v) => ({ value: v, label: v })), value: state.sku, onChange: (sku) => setState((q) => ({ ...q, sku, page: 1 })), heldReason: skus.length ? null : 'No lots to pick from.' },
    { key: 'received', label: 'Received', kind: 'listbox', options: RECEIVED_CHOICES.map((d) => ({ value: d, label: `Last ${d} days` })), value: state.received, onChange: (v) => setState((q) => ({ ...q, received: v as ReceivedChoice | '', page: 1 })) },
    { key: 'active', label: 'Active only', kind: 'toggle', value: !state.all, onChange: (v) => setState((q) => ({ ...q, all: !v, page: 1 })) },
  ]
  const serialDims: FilterDimension[] = [
    { key: 'state', label: 'Status', kind: 'multiselect', options: SERIAL_STATES.map((v) => ({ value: v, label: SERIAL_WORDS[v] })), value: state.state, onChange: (v) => setState((q) => ({ ...q, state: v as SerialState[], page: 1 })) },
  ]
  const filtersOn = view === 'lots' ? lotFiltersOn(state) : view === 'serials' ? (state.q ? 1 : 0) + (state.state.length ? 1 : 0) : 0
  const clearAll = () => setState(clearedLots)
  const total = tabRows?.length ?? null
  const unit = view === 'lots' ? 'lots' : view === 'recalls' ? 'recalls' : 'serials'
  const exportRows = () => {
    if (!tabRows) return
    const name = csvFileName(`stock-${unit}`, { filtered: filtersOn > 0 })
    if (view === 'lots') downloadCsv(name, toCsv(tabRows as LotRow[], LOT_CSV))
    else if (view === 'recalls') downloadCsv(name, toCsv(tabRows as RecallRow[], RECALL_CSV))
    else downloadCsv(name, toCsv(tabRows as SerialRow[], SERIAL_CSV))
  }
  const countWords = total == null ? undefined : <><b>{total.toLocaleString('en-GB')}</b> {unit}{filtersOn ? ' match' : ''}{view === 'lots' ? ' · recalled first, then soonest expiry (FEFO)' : view === 'serials' ? ' · Available → Reserved → Shipped → Returned · Disposed' : ''}</>
  const toolbarEnd = (
    <AreaToolbarEnd
      views={sheet.gridState as never}
      viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : authStatus !== 'authed' || has('products.edit') ? null : needsPermission('Edit products', 'save views')}
      columns={sheet.specs} defaultVisible={sheet.all} visible={sheet.visible}
      onColumns={(next) => { sheet.setVisible(next); sheet.gridState.markDirty() }}
      density={sheet.density} onDensity={(d) => { sheet.setDensity(d); sheet.gridState.markDirty() }}
      onExport={exportRows} exportHeldReason={tabRows && tabRows.length ? null : 'No rows to export'}
    />
  )
  const searchBox = view !== 'recalls' && (
    <GridSearchSlot>
      <Input ref={searchRef} type="search" size="sm" aria-label={view === 'lots' ? 'Search a lot, supplier lot or SKU' : 'Search a serial'} placeholder={view === 'lots' ? 'Search a lot, supplier lot or SKU' : 'Search a serial'} leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
    </GridSearchSlot>
  )
  const statusTabs = view === 'recalls' && (
    <Tabs ariaLabel="Recalls by status" tabs={RECALL_STATUSES.map((v) => ({ id: v, label: STATUS_WORDS[v], count: recallCounts[v] }))} active={state.status} onChange={(id) => setState((q) => ({ ...q, status: id as RecallStatus, page: 1 }))} />
  )
  const toolbar = (
    <>
      <GridToolbar count={countWords} right={toolbarEnd}>{searchBox}{statusTabs}</GridToolbar>
      {view !== 'recalls' && <div className={s.filterRow}><FilterBar layout="chips" dimensions={view === 'lots' ? lotDims : serialDims} onClear={clearAll} activeCount={filtersOn} /></div>}
    </>
  )
  const footer = (hints: boolean) => (
    <AreaGridFooter offset={rowsOffset} pageSize={state.pageSize} total={total}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))} hints={hints ? keyHints : null} />
  )

  // ── States (S08s) ──
  const listRead = view === 'lots' ? lots : view === 'recalls' ? allRecalls : serials
  const readFailed = listRead.readFailed || (view === 'lots' && openRecalls.readFailed)
  const reading = lots.loading || allRecalls.loading || serials.loading
  const noRows = filtersOn
    ? view === 'lots' && state.expires === '30' && lotFiltersOn(state) === 1 && tiles
      ? { title: 'Nothing expires within 30 days', message: `Good news. ${tiles.within90.lots} ${tiles.within90.lots === 1 ? 'lot expires' : 'lots expire'} within 90 days.`, action: { label: 'Show within 90 d', onClick: () => setState((q) => ({ ...q, expires: '90', page: 1 })) } }
      : { title: `No ${unit} match`, message: 'Clear the filters to see every one.', action: { label: 'Clear filters', onClick: clearAll } }
    : view === 'lots'
      ? { title: 'No lots yet', message: 'Lots are made when a receipt names one (Inbound). Stock without a lot is still counted; it just has no expiry or trace.', action: writeHeld ? undefined : { label: 'New lot', onClick: () => setPending({ kind: 'lot' }) } }
      : view === 'recalls'
        ? { title: state.status === 'closed' ? 'No closed recalls' : 'No open recalls', message: 'A recall stops FEFO from picking a lot.' }
        : { title: 'No serials kept', message: 'Serials are kept when a receipt records them.' }
  let body
  if (readFailed) body = <div className={s.emptyCentre}><ReadError thing={`the ${unit}`} error={listRead.error ?? READ_WORDS} shown={false} onRetry={refreshAll} reading={reading} /></div>
  else if (!tabRows) body = <GridLoadingOverlay rows={6} />
  else if (rows.length === 0) body = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  else if (view === 'lots') body = <NexusGrid<LotRow> fill rows="two-line" density={lotSheet.density} rowData={rows as LotRow[]} getRowId={ROW_ID} columnDefs={lotSheet.columnDefs} defaultColDef={LOTS_DEFAULT_COLDEF} context={context} suppressCellFocus={false} onGridReady={onLotGrid} getRowClass={LOT_ROW_CLASS} />
  else if (view === 'recalls') body = <NexusGrid<RecallRow> domLayout="autoHeight" rows="two-line" density={recallSheet.density} rowData={rows as RecallRow[]} getRowId={ROW_ID} columnDefs={recallSheet.columnDefs} defaultColDef={LOTS_DEFAULT_COLDEF} context={context} suppressCellFocus={false} onGridReady={onRecallGrid} onRowClicked={onRecallClicked} getRowClass={recallRowClass} />
  else body = <NexusGrid<SerialRow> fill rows="two-line" density={serialSheet.density} rowData={rows as SerialRow[]} getRowId={ROW_ID} columnDefs={serialSheet.columnDefs} defaultColDef={LOTS_DEFAULT_COLDEF} context={context} suppressCellFocus={false} onGridReady={onSerialGrid} />

  // ── Header ──
  const title = VIEW_WORDS[view]
  const openRecallButton = <Button size="sm" touch={phone} variant="danger-outline" aria-label={phone ? 'Open a recall' : undefined} heldReason={writeHeld} onClick={() => setPending({ kind: 'recall' })}><ShieldAlert size={14} aria-hidden />{!phone && ' Open a recall'}</Button>
  const actions = (
    <span className={s.headerEnd}>
      {phone ? <RefreshButton phone reading={reading} onRefresh={refreshAll} /> : <LiveNote updatedAt={listRead.updatedAt} live={connected} failed={listRead.refreshFailed} reading={reading} onRefresh={refreshAll} />}
      {!phone && view === 'lots' && <Button size="sm" heldReason={writeHeld} onClick={() => setPending({ kind: 'lot' })}><Plus size={14} aria-hidden /> New lot</Button>}
      {openRecallButton}
    </span>
  )
  const banners = (
    <>
      {notice && (
        <Banner tone="info" title={notice.title} onDismiss={() => setNotice(null)} action={notice.recallId ? <Button size="sm" asChild><Link href={recallHref(notice.recallId)}>Open {recallRef(notice.recallId)}</Link></Button> : undefined}>{notice.line}</Banner>
      )}
      {refusal && <ConflictBanner sentence={refusal} onReload={() => { setRefusal(null); refreshAll() }} reading={reading} />}
      {listRead.refreshFailed && <RefreshFailedBanner thing={`the ${unit}`} error={listRead.error ?? READ_WORDS} at={listRead.updatedAt} onRetry={refreshAll} reading={reading} />}
      {view === 'lots' && lots.data && lots.data.items.length >= LOTS_READ_CAP && <Banner tone="info" title={`Showing the first ${LOTS_READ_CAP} lots by expiry`}>Lots that expire later are not in these numbers. Narrow by product to see them.</Banner>}
    </>
  )
  const expiryNote = view === 'lots' && !phone && (
    <Banner tone="info" title="Expiry notices to a person are switched off">The nightly check (06:30) finds lots that expire within 30 days. Sending it as a notice waits for the Owner’s switch; this list is the same check, live.</Banner>
  )
  const traceChoices = matches.length > 1 && (
    <div className={s.choices} role="group" aria-label="Lots of this SKU">
      <span className={s.sub}>{matches.length} lots match “{state.trace}”:</span>
      {matches.map((m) => <Button key={m.id} size="sm" touch={phone} onClick={() => setState((q) => ({ ...q, trace: m.lotNumber }))}>{m.lotNumber}</Button>)}
    </div>
  )
  const traceMissing = state.trace && allLots && matches.length === 0 && (
    <Banner tone="info" title={`No lot ${state.trace}`}>Check the label; a supplier lot (e.g. {allLots.find((r) => r.supplierLot)?.supplierLot ?? 'SUP-HX-0921'}) or a SKU also works.</Banner>
  )
  const traceSection = view === 'lots' && (
    <section ref={traceRef} className={s.lookup} aria-label={phone ? 'Trace by phone' : 'Recall lookup'}>
      <h2 className={s.lookupTitle}>{phone ? 'Scan a lot' : 'Recall lookup'} {!phone && <span className={s.sub}>Type a lot, a supplier lot or a SKU: see where it came from and where every unit went.</span>}</h2>
      <form className={s.lookupForm} onSubmit={(e) => { e.preventDefault(); setState((q) => ({ ...q, trace: traceDraft.trim() })) }}>
        <Input type="search" touch={phone} aria-label="Trace a lot, a supplier lot or a SKU" placeholder={phone ? 'Scan or type a lot' : 'LOT-2411'} leadingIcon={phone ? <ScanLine size={15} aria-hidden /> : <Search size={13} aria-hidden />} value={traceDraft} onChange={(e) => setTraceDraft(e.target.value)} />
        {!phone && <Button type="submit" variant="primary" size="sm"><Waypoints size={13} aria-hidden /> Trace</Button>}
      </form>
      {traceChoices}
      {traceMissing}
      {traced && <TraceCards read={trace} recallId={traced.recallId} recallReason={traced.recallId ? openRecalls.data?.items.find((r) => r.id === traced.recallId)?.reason ?? null : null} recallHref={recallHref} now={now} />}
    </section>
  )
  const panel = view === 'recalls' && recall && (
    <RecallPanel recall={recall} read={recallTrace} held={held} now={now} onRelease={() => setPending({ kind: 'release', row: recall })} onClose={() => void runClose(recall)} />
  )
  const pageNote = view === 'lots'
    ? 'Lots are made at receiving (Inbound). New lot is for stock that came in before lots were kept.'
    : view === 'recalls' ? 'Open and Close are safe to press twice. The opener and closer are the signed-in person.' : 'Serial changes come from orders, returns and receiving.'
  const dialogs = pending && (
    pending.kind === 'recall'
      ? <OpenRecallDialog actor={actor} onClose={() => setPending(null)} onDone={({ recall: r, alreadyOpen }) => {
          setPending(null)
          if (alreadyOpen) setNotice({ title: `${r.lot?.lotNumber ?? 'This lot'} already has an open recall`, line: `${recallRef(r.id)}, opened ${dayWords(r.openedAt, Date.now())}${r.openedBy ? ` by ${r.openedBy}` : ''}. Nothing new was made.`, recallId: r.id })
          else { toast(`${recallRef(r.id)} opened · FEFO no longer picks ${r.lot?.lotNumber ?? 'the lot'}`, 'success'); setState((q) => ({ ...q, view: 'recalls', status: 'open', recall: r.id, page: 1 })) }
          refreshAll()
        }} />
      : pending.kind === 'lot'
        ? <NewLotDialog onClose={() => setPending(null)} onDone={(lot) => { setPending(null); toast(`${lot.lotNumber} saved`, 'success'); refreshAll() }} />
        : <ReleaseDialog recall={{ id: pending.row.id, lotNumber: pending.row.lotNumber }} sku={pending.row.sku} productId={pending.row.productId} onClose={() => setPending(null)} onConfirm={() => runRelease(pending.row)} />
  )

  if (!canView) {
    return (
      <StockFrame kind="page" title="Lots" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}><EmptyState title="You cannot see the stock" description={needsPermission('See stock', 'see lots and recalls')} /></div>
      </StockFrame>
    )
  }

  if (phone) {
    const cardCols: ColDef<LotRow>[] = [{ colId: 'lot', headerName: 'Lot' }, { colId: 'status', headerName: 'Status' }, { colId: 'product', headerName: 'Product' }, { colId: 'units', headerName: 'Units' }, { colId: 'expires', headerName: 'Expires' }, { colId: 'trace', headerName: '' }]
    const ctx = ctxRef.current
    const fields = {
      lot: { role: 'title' as const, draw: (r: LotRow) => <span className={s.mono}>{r.lotNumber}</span> },
      status: { role: 'aside' as const, draw: (r: LotRow) => <LotStatusTag row={r} ctx={ctx} /> },
      product: { role: 'subtitle' as const, draw: (r: LotRow) => <span className={s.twoLine}><Link href={productHref(r.sku)} className="nds-cell-title-link" scroll={false}>{r.title}</Link><span className={s.sub}>{r.sku}</span></span> },
      units: { role: 'field' as const, label: '', draw: (r: LotRow) => <UnitsLeft left={r.left} of={r.of} /> },
      expires: { role: 'field' as const, label: '', draw: (r: LotRow) => <ExpiryWords row={r} now={now} /> },
      trace: { role: 'footer' as const, draw: (r: LotRow) => <Button touch block onClick={() => onTrace(r.lotNumber)}><Waypoints size={15} aria-hidden /> Trace</Button> },
    }
    const phoneTiles: Metric[] = [{ ...metrics[0], label: 'Within 30 d', hint: undefined }, { ...metrics[2], hint: undefined }]
    return (
      <StockFrame kind="sheet" title={title} actions={<span className={s.headerEnd}>{openRecallButton}</span>}>
        <div ref={hostRef} className={s.page}>
          <div className={s.above}>
            {banners}
            <label className={s.viewPick}>
              <span className={s.label}>View</span>
              <Select touch value={view} onChange={(e) => setState((q) => ({ ...q, view: e.target.value as LotsView, page: 1, q: '' }))} aria-label="View">
                {LOTS_VIEWS.map((v) => <option key={v} value={v}>{VIEW_WORDS[v]}{viewCount(v) != null ? ` · ${viewCount(v)}` : v === 'recalls' && recallCounts.open != null ? ` · ${recallCounts.open} open` : ''}</option>)}
              </Select>
            </label>
            {view === 'lots' && <div className={s.phoneTiles}><MetricStrip metrics={phoneTiles} /></div>}
            {view === 'lots' ? (
              <GridCardList<LotRow>
                touch className={s.phoneList} label="Lots"
                rows={readFailed ? [] : tabRows ? (rows as LotRow[]) : null}
                rowId={(r) => r.id} columns={cardCols} fields={fields} linkAs={Link}
                count={<span className={s.phoneMeta}><span>{total == null ? '' : <><b>{rows.length}</b> of {total} · recalled first</>}</span><LiveNote updatedAt={lots.updatedAt} live={connected} failed={lots.refreshFailed} reading={reading} onRefresh={refreshAll} phone /></span>}
                search={<Input type="search" touch aria-label="Lot or SKU" placeholder="Lot or SKU" leadingIcon={<Search size={15} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />}
                tools={<FilterBar layout="inline" dimensions={lotDims} onClear={clearAll} activeCount={filtersOn} />}
                state={readFailed ? body : tabRows && rows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
              />
            ) : view === 'recalls' ? <>
              {statusTabs}
              <GridCardList<RecallRow>
                touch className={s.phoneList} label="Recalls"
                rows={readFailed ? [] : tabRows ? (rows as RecallRow[]) : null}
                rowId={(r) => r.id} columns={RECALL_CARD_COLS} linkAs={Link} hrefOf={(r) => recallHref(r.id)}
                fields={{
                  ref: { role: 'title', draw: (r) => <span className={s.mono}>{r.ref} · {r.lotNumber}</span> },
                  status: { role: 'aside', draw: (r) => <Tag tone={r.open ? 'danger' : 'neutral'}>{r.open ? 'Open' : 'Closed'}</Tag> },
                  product: { role: 'subtitle', draw: (r) => <span className={s.twoLine}><span>{r.title}</span><span className={s.sub}>{r.sku}</span></span> },
                  reason: { role: 'field', label: 'Reason', draw: (r) => `“${r.reason}”` },
                  opened: { role: 'field', label: 'Opened', draw: (r) => openedWords(r, now) },
                  close: { role: 'footer', draw: (r) => (r.open ? <Button touch block heldReason={held} onClick={() => void runClose(r)}>Close recall</Button> : null) },
                }}
                state={readFailed ? body : tabRows && rows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
              />
            </> : (
              <GridCardList<SerialRow>
                touch className={s.phoneList} label="Serials"
                rows={readFailed ? [] : tabRows ? (rows as SerialRow[]) : null}
                rowId={(r) => r.id} columns={SERIAL_CARD_COLS} linkAs={Link}
                search={<Input type="search" touch aria-label="Search a serial" placeholder="Search a serial" leadingIcon={<Search size={15} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />}
                tools={<FilterBar layout="inline" dimensions={serialDims} onClear={clearAll} activeCount={filtersOn} />}
                fields={{
                  serial: { role: 'title', draw: (r) => <span className={s.mono}>{r.serial}</span> },
                  state: { role: 'aside', draw: (r) => <Tag tone={r.state === 'RETURNED' ? 'warning' : r.state === 'AVAILABLE' || r.state === 'RESERVED' ? 'info' : 'neutral'}>{r.stateWord}</Tag> },
                  product: { role: 'subtitle', draw: (r) => <span className={s.sub}>{r.sku}{r.lotNumber ? ` · ${r.lotNumber}` : ''}</span> },
                  where: { role: 'field', label: 'Where / order', draw: (r) => r.where },
                  trace: { role: 'footer', draw: (r) => (r.lotNumber ? <Button touch block onClick={() => onTrace(r.lotNumber!)}><Waypoints size={15} aria-hidden /> Trace</Button> : null) },
                }}
                state={readFailed ? body : tabRows && rows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
              />
            )}
            {tabRows && footer(false)}
            {panel}
            {traceSection}
            <p className={s.pageNote}>{pageNote}</p>
          </div>
          {dialogs}
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="sheet" title={title} subtitle={SUBTITLE} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {viewTabs}
          {banners}
          {view === 'lots' && <MetricStrip metrics={metrics} />}
          {expiryNote}
        </div>
        <div className={s.sheet}>
          <GridCard dock={view === 'lots' || view === 'serials'} toolbar={toolbar} footer={footer(true)}>{body}</GridCard>
        </div>
        <div className={s.below}>
          {panel}
          {traceSection}
          <p className={s.pageNote}>{pageNote}</p>
        </div>
        {dialogs}
      </div>
    </StockFrame>
  )
}
