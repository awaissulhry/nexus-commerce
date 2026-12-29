'use client'

/**
 * ISR v2 ST-5 — Stock › Reserved (`/fulfillment/stock/reserved`; boards S05Holds, S05HoldsPhone, S14States). Was the
 * Reservations tab (`/fulfillment/stock/reservations` now redirects here). "Reserved" here; "On hold" is Inbound's QC.
 *
 *   Header   "Reserved", the board's subtitle; right: "Updated 10:42 · live" + Refresh, "New reservation" (primary)
 *   Tiles    Reserved units · For orders · Manual and promotion · Damaged and quarantine · Expired, not released
 *   Tabs     Active · Expired (past its end, not released: the old page had no chip) · Consumed · Released · All, with
 *            their totals (`?kind=`)
 *   Sheet    Kind · Source · For (made by hand: by whom, and the note) · Product · Where · Units · Ends (ticks) · State ·
 *            Action; search, Kind, Location, Product and Source chips in the address, on every tab; Views · Columns · Export
 *            CSV (every row that matches, not only the page); the one grid footer. Release (a person's hold,
 *            with a confirm) and Write off (damaged / quarantined) send ONE write per press with its Idempotency-Key; a
 *            refusal (pool_hold 409, ALREADY_SETTLED …) keeps the server's words in one banner + "Load the new numbers".
 *   Phone    the card list with the countdown; Select → tick boxes → the bottom bar "Release reservations".
 *
 * The open reservations (Active, Expired) are read whole, every page by cursor (the old page stopped at 200), so their
 * filters, tiles and counts are exact. Consumed / Released / All page by cursor on the server, which filters them there.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, MetricStrip, Tabs, useNarrow, useToast, type Metric } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, NexusGrid, csvFileName, downloadCsv,
  gridSelection, toCsv, useGridShortcuts, useGridState,
  type ColDef, type GridApi, type GridDensityName, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'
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
import { cursorStep } from '../_movements/movementsModel'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { stockLink } from '../_overview/overviewLinks'
import { usePublishProductList } from '../_window/productList'
import { FILE_CAP, FILE_FULL, OPEN_READ_CAP, readRest, readSettled, releaseHold, writeOffHold, type WriteAnswer } from './reservedApi'
import { EndsWords, RESERVED_COLUMNS, RESERVED_COLUMN_SPECS, RESERVED_DEFAULT_COLDEF, RESERVED_DEFAULT_VISIBLE, type ReservedGridContext } from './reservedColumns'
import { ConfirmDialog, NewReservationDialog } from './ReservedDialogs'
import {
  KIND_IDS, KIND_WORDS, OPEN_TABS, RESERVED_TABS, SOURCE_IDS, SOURCE_WORDS, TAB_WORDS, clearedReserved, openRows, parseReservedParams,
  refusalWords, reservationsQuery, reservedFiltersOn, reservedRow, reservedTiles, serializeReservedParams, unitsWords,
  type ApiReservation, type KindId, type ReservationsAnswer, type ReservedParams, type ReservedRow, type ReservedTab,
} from './reservedModel'
import s from './reserved.module.css'
import { orderAddress } from '../../../orders/_window/orderTabs'

const PATH = stockHref('reserved')
const SUBTITLE = 'Units kept back from sale: for orders, by hand, for promotions, damaged'
const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'stock.transferred', 'inventory.stock_changed', 'inbound.received']
const ROW_ID: NonNullable<NexusGridProps<ReservedRow>['getRowId']> = (p) => p.data.id
// The tick rule sits in the selection itself: the grid does not read its own `isRowSelectable` beside one.
const SELECTION = gridSelection<ReservedRow>({ selectAll: 'filtered', isRowSelectable: (n) => !!n.data?.canRelease }) as NexusGridProps<ReservedRow>['rowSelection']
const READ_WORDS = 'The reservations read did not answer. Check the connection, then try again.'
const CSV: Array<{ header: string; value: (r: ReservedRow) => string | number }> = [
  { header: 'Kind', value: (r) => r.kindWord }, { header: 'Source', value: (r) => r.source }, { header: 'For', value: (r) => [r.forWords, r.forLine].filter(Boolean).join(' · ') },
  { header: 'SKU', value: (r) => r.sku }, { header: 'Product', value: (r) => r.title }, { header: 'Where', value: (r) => r.where },
  { header: 'Units', value: (r) => r.units }, { header: 'Ends', value: (r) => r.expiresAt }, { header: 'State', value: (r) => r.stateWord },
]

interface LocationsAnswer { locations: Array<{ id: string; code: string; type: string; isActive?: boolean }> }
interface ViewPage extends Partial<Omit<ReservedParams, 'page'>> { columns?: string[]; density?: GridDensityName }
type Pending =
  | { kind: 'release'; rows: ReservedRow[] }
  | { kind: 'writeOff'; row: ReservedRow }
  | { kind: 'new' }

const CARD_COLUMNS: ColDef<ReservedRow>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.title ?? '' },
  { colId: 'kind', headerName: 'Kind' },
  { colId: 'ends', headerName: 'Ends' },
  { colId: 'where', headerName: 'SKU · where' },
  { colId: 'for', headerName: 'For' },
  { colId: 'act', headerName: 'Action' },
]

export function ReservedScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const writeHeld = authStatus === 'loading' ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'release or make reservations')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseReservedParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: ReservedParams) => ReservedParams) => {
    const next = serializeReservedParams(update(stateRef.current), queryRef.current)
    if (next === queryRef.current) return
    router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
  }, [router])
  const open = OPEN_TABS.includes(state.kind)
  const filtersOn = reservedFiltersOn(state)
  const clearAll = useCallback(() => setState(clearedReserved), [setState])

  // ── Reads: the open set whole; the settled tab paged; each tab's total ──
  const { connected } = useListingEvents(canView && streamsEnabled())
  const first = useAreaLive<ReservationsAnswer>({ url: canView ? `/api/stock/reservations?${reservationsQuery('active', 200, null)}` : null, stream: 'none', invalidationTypes: INVALIDATE })
  const [rest, setRest] = useState<{ rows: ApiReservation[]; cut: boolean } | null>(null)
  const [restFailed, setRestFailed] = useState(false)
  useEffect(() => {
    const f = first.data
    if (!f) return
    if (!f.nextCursor) { setRest({ rows: [], cut: false }); return }
    const ctl = new AbortController()
    void readRest(f, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return
      if (r) { setRest(r); setRestFailed(false) } else setRestFailed(true)
    })
    return () => ctl.abort()
  }, [first.data, first.updatedAt])
  const openAll = useMemo(() => (first.data ? [...first.data.reservations, ...(rest?.rows ?? [])].map(reservedRow) : null), [first.data, rest])
  const openComplete = !!first.data && (!first.data.nextCursor || rest != null)

  const totalUrl = (tab: ReservedTab) => (canView ? `/api/stock/reservations?${reservationsQuery(tab, 1, null)}` : null)
  const consumedTotal = useAreaLive<ReservationsAnswer>({ url: totalUrl('consumed'), stream: 'none', invalidationTypes: INVALIDATE, intervalMs: 60_000 })
  const releasedTotal = useAreaLive<ReservationsAnswer>({ url: totalUrl('released'), stream: 'none', invalidationTypes: INVALIDATE, intervalMs: 60_000 })
  const allTotal = useAreaLive<ReservationsAnswer>({ url: totalUrl('all'), stream: 'none', invalidationTypes: INVALIDATE, intervalMs: 60_000 })

  // The settled tab: one server page at a time, by cursor (the cursor after N rows learnt as pages are read).
  const offset = (state.page - 1) * state.pageSize
  const known = useRef<{ sig: string; map: Map<number, string | null> }>({ sig: '', map: new Map([[0, null]]) })
  const sig = reservationsQuery(state.kind, state.pageSize, null, state)
  if (known.current.sig !== sig) known.current = { sig, map: new Map([[0, null]]) }
  const [, setTick] = useState(0)
  const step = cursorStep(known.current.map, offset, 200)
  const [walkFailed, setWalkFailed] = useState(false)
  useEffect(() => {
    if (open || !canView || step.ready) return
    const ctl = new AbortController()
    const at = sig
    void (async () => {
      try {
        const res = await fetch(`${getBackendUrl()}/api/stock/reservations?${reservationsQuery(stateRef.current.kind, step.step, step.cursor, stateRef.current)}`, { cache: 'no-store', signal: ctl.signal })
        if (!res.ok) { setWalkFailed(true); return }
        const body = (await res.json()) as ReservationsAnswer
        if (known.current.sig !== at) return
        if (!body.nextCursor) { setState((q) => ({ ...q, page: 1 })); return }
        known.current.map.set(step.from + step.step, body.nextCursor)
        setWalkFailed(false)
        setTick((t) => t + 1)
      } catch { if (!ctl.signal.aborted) setWalkFailed(true) }
    })()
    return () => ctl.abort()
  }, [open, canView, step.ready, step.ready ? 0 : step.from, step.ready ? 0 : step.step, sig, setState]) // eslint-disable-line react-hooks/exhaustive-deps
  // A filtered tab's own number (the tabs keep the number of all): the first page brings it, another page asks with one row.
  const matching = useAreaLive<ReservationsAnswer>({
    url: !open && canView && filtersOn > 0 && offset > 0 ? `/api/stock/reservations?${reservationsQuery(state.kind, 1, null, state)}` : null, stream: 'none', invalidationTypes: INVALIDATE,
  })
  const settled = useAreaLive<ReservationsAnswer>({
    url: !open && canView && step.ready ? `/api/stock/reservations?${reservationsQuery(state.kind, state.pageSize, step.cursor, state)}` : null,
    stream: 'none', invalidationTypes: INVALIDATE,
  })
  useEffect(() => {
    const next = settled.data?.nextCursor
    // The newest answer wins: right after a filter changed, the rows of the old one still stand here.
    if (next) known.current.map.set(offset + state.pageSize, next)
  }, [settled.data, offset, state.pageSize])

  const locations = usePolledList<LocationsAnswer>({ url: canView ? '/api/stock/locations' : null, intervalMs: 120_000 })
  const warehouses = useMemo(() => (locations.data?.locations ?? []).filter((l) => l.type === 'WAREHOUSE' && l.isActive !== false), [locations.data])

  const refreshAll = useCallback(() => {
    setWalkFailed(false); setRestFailed(false)
    first.refresh(); settled.refresh(); matching.refresh(); consumedTotal.refresh(); releasedTotal.refresh(); allTotal.refresh(); locations.refetch()
  }, [first, settled, matching, consumedTotal, releasedTotal, allTotal, locations])

  // ── The clock: Ends ticks every 30 s ──
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t) }, [])

  // ── Rows of the tab ──
  const tabRows = useMemo(() => (open ? (openAll ? openRows(openAll, state) : null) : settled.data ? settled.data.reservations.map(reservedRow) : null), [open, openAll, state, settled.data])
  const rows = useMemo(() => (open && tabRows ? tabRows.slice(offset < tabRows.length ? offset : 0, (offset < tabRows.length ? offset : 0) + state.pageSize) : tabRows ?? []), [open, tabRows, offset, state.pageSize])
  const rowsOffset = open && tabRows && offset >= tabRows.length ? 0 : offset
  const activeCount = openAll?.filter((r) => r.state === 'active').length ?? null
  const expiredCount = openAll?.filter((r) => r.state === 'expired').length ?? null
  const total = open ? (openComplete && tabRows ? tabRows.length : null) : offset === 0 ? settled.data?.total ?? null : filtersOn > 0 ? matching.data?.total ?? null : (state.kind === 'consumed' ? consumedTotal : state.kind === 'released' ? releasedTotal : allTotal).data?.total ?? null
  usePublishProductList('Reserved', useMemo(() => rows.filter((r) => r.sku !== '—').map((r) => ({ sku: r.sku, productId: r.productId, parentId: null, title: r.title })), [rows]))
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, query ? `${PATH}?${query}` : PATH, sku), [query])

  // ── Writes: one press, one keyed write; refusals keep the server's words ──
  const [pending, setPending] = useState<Pending | null>(null)
  const [refusal, setRefusal] = useState<{ title: string; line: string; more?: string[] } | null>(null)
  const runRelease = useCallback(async (list: ReservedRow[]) => {
    const failed: Array<{ row: ReservedRow; a: WriteAnswer }> = []
    let units = 0
    for (const row of list) {
      const a = await releaseHold(row.id)
      if (a.ok) units += row.units
      else failed.push({ row, a })
    }
    setPending(null)
    if (failed.length === 0) {
      setRefusal(null)
      toast(list.length === 1 ? `${unitsWords(units)} of ${list[0].sku} released` : `${list.length} reservations released · ${unitsWords(units)} back to Available`, 'success')
    } else if (failed.length === 1 && list.length === 1) {
      setRefusal(refusalWords('release', failed[0].a.code, failed[0].a.error))
    } else {
      setRefusal({
        title: `${list.length - failed.length} of ${list.length} released · ${failed.length} not released`,
        line: 'Nothing else was changed.',
        more: failed.map(({ row, a }) => { const w = refusalWords('release', a.code, a.error); return `${row.sku} at ${row.where}: ${w.title}` }),
      })
    }
    liveApi()?.deselectAll()
    setTicked([])
    refreshAll()
  }, [toast, refreshAll]) // eslint-disable-line react-hooks/exhaustive-deps
  const runWriteOff = useCallback(async (row: ReservedRow) => {
    const a = await writeOffHold(row.id)
    setPending(null)
    if (a.ok) { setRefusal(null); toast(`${unitsWords(row.units)} of ${row.sku} written off`, 'success') }
    else setRefusal(refusalWords('writeOff', a.code, a.error))
    refreshAll()
  }, [toast, refreshAll])
  const placed = useCallback((a: WriteAnswer, words: string) => {
    setPending(null)
    if (a.ok) { setRefusal(null); toast(words, 'success') }
    else setRefusal({ title: a.error ?? 'Not reserved', line: 'Nothing was reserved.' })
    refreshAll()
  }, [toast, refreshAll])

  // ── The grid ──
  const apiRef = useRef<GridApi<ReservedRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const hostRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [visible, setVisible] = useState<string[]>(RESERVED_DEFAULT_VISIBLE)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const densityRef = useRef(density)
  densityRef.current = density
  const columnDefs = useMemo(() => RESERVED_COLUMNS.filter((c) => c.colId === 'product' || c.colId === 'action' || visible.includes(c.colId as string)), [visible])
  const ctxRef = useRef<ReservedGridContext>(null as unknown as ReservedGridContext)
  ctxRef.current = {
    now, productHref, held: writeHeld,
    orderHref: (id) => orderAddress(id),
    transferHref: (number) => stockLink('transfers', { transfer: number }) ?? '/fulfillment/stock/transfers',
    onRelease: (row) => setPending({ kind: 'release', rows: [row] }),
    onWriteOff: (row) => setPending({ kind: 'writeOff', row }),
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  useEffect(() => { liveApi()?.refreshCells({ columns: ['ends', 'action'], force: true }) }, [now, writeHeld, liveApi])
  const [ticked, setTicked] = useState<string[]>([])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<ReservedRow>['onSelectionChanged']>>((e) => setTicked(e.api.getSelectedRows().map((r) => r.id)), [])

  const binding = useRef(false)
  const gridState = useGridState<ViewPage>({
    surface: 'stock-reserved',
    baseUrl: getBackendUrl(),
    autoRestore: false,
    getPageState: () => { const { page: _p, ...view } = stateRef.current; return { ...view, columns: visibleRef.current, density: densityRef.current } },
    applyPageState: (view) => {
      if (binding.current || !view || typeof view !== 'object') return
      const { columns, density: d, ...params } = view
      if (Array.isArray(columns) && columns.length) setVisible(columns.filter((c) => RESERVED_DEFAULT_VISIBLE.includes(c)))
      if (d) setDensity(d)
      setState((q) => parseReservedParams(serializeReservedParams({ ...q, ...params, page: 1 })))
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const onGridReady = useCallback<NonNullable<NexusGridProps<ReservedRow>['onGridReady']>>((e) => {
    apiRef.current = e.api
    binding.current = true
    try { bindState.current(e.api) } finally { binding.current = false }
  }, [])
  const bare = useRef(query === '')
  const landed = useRef(false)
  const { loaded: viewsLoaded, defaultView, apply: applyView } = gridState
  useEffect(() => {
    if (landed.current || !viewsLoaded) return
    landed.current = true
    if (bare.current && defaultView) applyView(defaultView)
  }, [viewsLoaded, defaultView, applyView])
  const canSaveViews = authStatus !== 'authed' || has('products.edit')

  const onRowClicked = useCallback<NonNullable<NexusGridProps<ReservedRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, select, .ag-selection-checkbox')) return
    if (e.data && e.data.sku !== '—') router.push(productHref(e.data.sku), { scroll: false })
  }, [router, productHref])

  // ── Search ──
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
    { key: 'n', label: 'New reservation', run: () => { if (!writeHeld) setPending({ kind: 'new' }) } },
    { key: 'Escape', label: 'Clear the ticks', run: () => { liveApi()?.deselectAll(); setTicked([]) } },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [
    { keyLabel: '/', label: 'Search' }, { keyLabel: '↑ ↓', label: 'Move' }, { keyLabel: 'Enter', label: 'Open the product' },
    { keyLabel: 'n', label: 'New reservation' }, { keyLabel: 'r', label: 'Refresh' }, { keyLabel: 'Esc', label: 'Clear the ticks' },
  ]

  // ── Tiles and tabs ──
  const tiles = openAll && openComplete ? reservedTiles(openAll) : null
  const dash = '—'
  const metrics: Metric[] = [
    { label: 'Reserved units', value: tiles ? tiles.units.toLocaleString('en-GB') : dash, hint: 'own stock and holds, all locations' },
    { label: 'For orders', value: tiles ? tiles.forOrders.units.toLocaleString('en-GB') : dash, hint: tiles ? (tiles.forOrders.orders ? `${tiles.forOrders.orders} ${tiles.forOrders.orders === 1 ? 'order' : 'orders'}` : `${tiles.forOrders.rows} ${tiles.forOrders.rows === 1 ? 'reservation' : 'reservations'}`) : undefined, accent: 'var(--nds-primary)', onClick: () => setState((q) => ({ ...q, kind: 'active', type: ['order'], page: 1 })), active: state.type.length === 1 && state.type[0] === 'order' },
    { label: 'Manual and promotion', value: tiles ? tiles.manual.units.toLocaleString('en-GB') : dash, hint: tiles ? `${tiles.manual.rows} ${tiles.manual.rows === 1 ? 'row' : 'rows'}` : undefined, onClick: () => setState((q) => ({ ...q, kind: 'active', type: ['manual', 'promotion'], page: 1 })) },
    { label: 'Damaged and quarantine', value: tiles ? tiles.damaged.toLocaleString('en-GB') : dash, hint: 'not for sale', accent: 'var(--nds-warning)', onClick: () => setState((q) => ({ ...q, kind: 'active', type: ['damaged', 'quarantine'], page: 1 })) },
    { label: 'Expired, not released', value: tiles ? tiles.expired.toLocaleString('en-GB') : dash, hint: 'release them', accent: 'var(--nds-danger)', onClick: () => setState((q) => ({ ...q, kind: 'expired', page: 1 })), active: state.kind === 'expired' },
  ]
  const tabCount = (t: ReservedTab): number | null => (t === 'active' ? (openComplete ? activeCount : null) : t === 'expired' ? (openComplete ? expiredCount : null)
    : (t === 'consumed' ? consumedTotal : t === 'released' ? releasedTotal : allTotal).data?.total ?? null)
  const tabs = <Tabs ariaLabel="Reservations by state" size="lg" overflow="scroll" touch={phone} tabs={RESERVED_TABS.map((t) => ({ id: t, label: TAB_WORDS[t], count: tabCount(t) }))} active={state.kind} onChange={(id) => setState((q) => ({ ...q, kind: id as ReservedTab, page: 1 }))} />

  // ── Toolbar ──
  // The SKUs to pick from: the open ones on Active and Expired, the ones of this page on the settled tabs (the search finds the others).
  const skus = useMemo(() => [...new Set([...(open ? openAll ?? [] : rows).filter((r) => r.sku !== '—').map((r) => r.sku), ...(state.q && !open ? [state.q] : [])])].sort(), [open, openAll, rows, state.q])
  const dimensions: FilterDimension[] = [
    {
      key: 'type', label: 'Kind', kind: 'multiselect', options: KIND_IDS.map((k) => ({ value: k, label: KIND_WORDS[k] })),
      value: state.type, onChange: (v) => setState((q) => ({ ...q, type: KIND_IDS.filter((k) => v.includes(k)) as KindId[], page: 1 })),
    },
    {
      key: 'location', label: 'Location', kind: 'multiselect', options: warehouses.map((w) => ({ value: w.code, label: w.code })),
      value: state.location, onChange: (location) => setState((q) => ({ ...q, location, page: 1 })),
      heldReason: warehouses.length ? null : 'Reading the warehouses…',
    },
    {
      key: 'product', label: 'Product', kind: 'multiselect', searchable: true, options: skus.map((v) => ({ value: v, label: v })),
      value: state.q && skus.includes(state.q) ? [state.q] : [], onChange: (v) => setState((q) => ({ ...q, q: v[v.length - 1] ?? '', page: 1 })),
      heldReason: skus.length ? null : 'Nothing reserved to pick from.',
    },
    {
      key: 'source', label: 'Source', kind: 'multiselect', options: SOURCE_IDS.map((id) => ({ value: id, label: SOURCE_WORDS[id] })),
      value: state.source, onChange: (v) => setState((q) => ({ ...q, source: SOURCE_IDS.filter((id) => v.includes(id)), page: 1 })),
    },
  ]
  // The open rows are all here; a settled tab shows one page, so its file reads them all.
  const [filing, setFiling] = useState(false)
  const exportRows = async () => {
    setFiling(true)
    try {
      downloadCsv(csvFileName(`stock-reserved-${state.kind}`, { filtered: filtersOn > 0 }), toCsv(open ? tabRows ?? [] : (await readSettled(state)).map(reservedRow), CSV))
    } catch (e) {
      toast(`The file did not come: ${e instanceof Error ? e.message : String(e)}`, 'danger')
    } finally { setFiling(false) }
  }
  const fileHeld = filing ? 'Preparing the file…' : !tabRows?.length ? 'No rows to export' : !open && (total ?? 0) > FILE_CAP ? FILE_FULL : null
  const words = (n: number | null) => (n == null ? undefined : <><b>{n.toLocaleString('en-GB')}</b> {TAB_WORDS[state.kind].toLowerCase()}{filtersOn ? ' match' : ''}</>)
  const selectedRows = useMemo(() => rows.filter((r) => r.canRelease && ticked.includes(r.id)), [rows, ticked])
  const releaseTicked = (
    <Button size="sm" touch={phone} variant="primary" heldReason={writeHeld ?? (selectedRows.length ? null : 'Tick reservations you made by hand.')} onClick={() => setPending({ kind: 'release', rows: selectedRows })}>
      {`Release ${selectedRows.length} ${selectedRows.length === 1 ? 'reservation' : 'reservations'}`}
    </Button>
  )
  const toolbar = ticked.length > 0 && !phone ? (
    <GridToolbar count={<><b>{ticked.length}</b> ticked</>} right={<Button size="sm" onClick={() => { liveApi()?.deselectAll(); setTicked([]) }}>Clear</Button>}>
      <GridSelectionActions>{releaseTicked}</GridSelectionActions>
    </GridToolbar>
  ) : (
    <>
      <GridToolbar
        count={words(total)}
        right={(
          <AreaToolbarEnd
            views={gridState}
            viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : canSaveViews ? null : needsPermission('Edit products', 'save views')}
            columns={RESERVED_COLUMN_SPECS}
            defaultVisible={RESERVED_DEFAULT_VISIBLE}
            visible={visible}
            onColumns={(next) => { setVisible(next); gridState.markDirty() }}
            density={density}
            onDensity={(d) => { setDensity(d); gridState.markDirty() }}
            onExport={() => void exportRows()}
            exportHeldReason={fileHeld}
          />
        )}
      >
        <GridSearchSlot>
          <Input ref={searchRef} type="search" size="sm" aria-label="Search SKU, product or order number" placeholder="Search SKU, order number" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
        </GridSearchSlot>
      </GridToolbar>
      <div className={s.filterRow}>
        <FilterBar layout="chips" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />
      </div>
    </>
  )
  const footer = (hints: boolean) => (
    <AreaGridFooter
      offset={rowsOffset}
      pageSize={state.pageSize}
      total={total}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
      hints={hints ? keyHints : null}
    />
  )

  // ── States (S14) ──
  const readFailed = open ? first.readFailed || (restFailed && !rest) : settled.readFailed || (walkFailed && !settled.data)
  const reading = first.loading || settled.loading || (!open && !step.ready && !walkFailed)
  const newButton = <Button variant="primary" size="sm" touch={phone} heldReason={writeHeld ?? (warehouses.length ? null : 'No own warehouse to reserve at.')} onClick={() => setPending({ kind: 'new' })}><Plus size={14} aria-hidden /> New reservation</Button>
  const noRows = filtersOn
    ? { title: 'No reservations match', message: 'Clear the filters to see every reservation.', action: { label: 'Clear filters', onClick: clearAll } }
    : state.kind === 'active'
      ? { title: 'Nothing reserved', message: 'Every unit on the shelves can be sold. Orders reserve units by themselves.' }
      : state.kind === 'expired'
        ? { title: 'Nothing expired', message: 'Every open reservation is still inside its time.' }
        : { title: `Nothing ${TAB_WORDS[state.kind].toLowerCase()}`, message: 'Reservations show here once they are settled.' }
  const listRead = open ? first : settled
  let body
  if (readFailed) body = <div className={s.emptyCentre}><ReadError thing="the reservations" error={READ_WORDS} shown={false} onRetry={refreshAll} reading={reading} /></div>
  else if (!tabRows || (open && !openComplete)) body = <GridLoadingOverlay rows={6} />
  else if (rows.length === 0) body = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  else body = (
    <NexusGrid<ReservedRow>
      fill
      rows="two-line"
      density={density}
      rowData={rows}
      getRowId={ROW_ID}
      columnDefs={columnDefs}
      defaultColDef={RESERVED_DEFAULT_COLDEF}
      context={context}
      rowSelection={SELECTION}
      suppressCellFocus={false}
      onGridReady={onGridReady}
      onSelectionChanged={onSelectionChanged}
      onRowClicked={onRowClicked}
    />
  )

  // ── Header ──
  const actions = (
    <span className={s.headerEnd}>
      {phone
        ? <>
            <RefreshButton phone reading={reading} onRefresh={refreshAll} />
            <Button touch variant="primary" aria-label="New reservation" heldReason={writeHeld ?? (warehouses.length ? null : 'No own warehouse to reserve at.')} onClick={() => setPending({ kind: 'new' })}><Plus size={16} aria-hidden /></Button>
          </>
        : <LiveNote updatedAt={listRead.updatedAt} live={connected} failed={listRead.refreshFailed} reading={reading} onRefresh={refreshAll} />}
      {!phone && newButton}
    </span>
  )
  const banners = (
    <>
      {refusal && (refusal.more
        ? <Banner tone="danger" title={refusal.title} onDismiss={() => setRefusal(null)} action={<Button size="sm" onClick={() => { setRefusal(null); refreshAll() }}>Load the new numbers</Button>}><ul className={s.refusals}>{refusal.more.map((m) => <li key={m}>{m}</li>)}</ul></Banner>
        : <ConflictBanner sentence={`${refusal.title} ${refusal.line}`} onReload={() => { setRefusal(null); refreshAll() }} reading={reading} />)}
      {listRead.refreshFailed && <RefreshFailedBanner thing="the reservations" error={READ_WORDS} at={listRead.updatedAt} onRetry={refreshAll} reading={reading} />}
      {open && rest?.cut && <Banner tone="info" title={`Showing the newest ${OPEN_READ_CAP.toLocaleString('en-GB')} open reservations`}>Older open reservations are not in these numbers. To find one, use the tab All: its filters read every reservation.</Banner>}
    </>
  )
  const dialogs = pending && (
    pending.kind === 'new'
      ? <NewReservationDialog warehouses={warehouses} onClose={() => setPending(null)} onDone={placed} />
      : pending.kind === 'writeOff'
        ? <ConfirmDialog
            danger
            title={`Write off ${unitsWords(pending.row.units)}?`}
            subtitle={`${pending.row.sku} at ${pending.row.where} (${pending.row.kindWord.toLowerCase()}): the units leave stock as a write-off, at cost. This cannot be undone here.`}
            confirm="Write off" cancel="Keep reserved" busyWords="Writing off…"
            onConfirm={() => runWriteOff(pending.row)} onClose={() => setPending(null)} />
        : <ConfirmDialog
            title={pending.rows.length === 1 ? `Release ${unitsWords(pending.rows[0].units)}?` : `Release ${pending.rows.length} reservations?`}
            subtitle={pending.rows.length === 1
              ? `${pending.rows[0].sku} at ${pending.rows[0].where}${pending.rows[0].kind === 'order' ? `, kept for ${pending.rows[0].forWords}` : ''}: ${pending.rows[0].units === 1 ? 'it goes' : 'they go'} back to Available at once, and the channels are told.`
              : `${unitsWords(pending.rows.reduce((t, r) => t + r.units, 0))} go back to Available at once, and the channels are told.`}
            confirm="Release" cancel="Keep reserved" busyWords="Releasing…"
            onConfirm={() => runRelease(pending.rows)} onClose={() => setPending(null)} />
  )

  if (!canView) {
    return (
      <StockFrame kind="page" title="Reserved" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}><EmptyState title="You cannot see the stock" description={needsPermission('See stock', 'see reserved stock')} /></div>
      </StockFrame>
    )
  }

  if (phone) {
    const fields = {
      kind: { role: 'field' as const, draw: (r: ReservedRow) => <Tag tone="neutral">{r.kindWord}</Tag> },
      ends: { role: 'aside' as const, draw: (r: ReservedRow) => <EndsWords row={r} now={now} /> },
      where: { role: 'subtitle' as const, draw: (r: ReservedRow) => <span className="nds-cell-sub">{r.sku} · {r.where} · <b>{unitsWords(r.units)}</b></span> },
      for: { role: 'subtitle' as const, draw: (r: ReservedRow) => <span className={s.cardLine}>{r.forWords}{r.forLine ? ` · ${r.forLine}` : ''}</span> },
      act: {
        role: 'actions' as const,
        hideWhileSelecting: true,
        draw: (r: ReservedRow) => (r.canRelease || r.canWriteOff ? (
          <span className={s.actions}>
            {r.canRelease && <Button touch heldReason={writeHeld} onClick={() => setPending({ kind: 'release', rows: [r] })}>Release</Button>}
            {r.canWriteOff && <Button touch variant="quiet" heldReason={writeHeld} onClick={() => setPending({ kind: 'writeOff', row: r })}>Write off</Button>}
          </span>
        ) : null),
      },
    }
    return (
      <StockFrame kind="sheet" title="Reserved" actions={actions}>
        <div ref={hostRef} className={s.page}>
          <div className={s.above}>
            {banners}
            {tabs}
            <GridCardList<ReservedRow>
              touch
              className={s.phoneList}
              label="Reserved"
              rows={readFailed ? [] : tabRows && (!open || openComplete) ? rows : null}
              rowId={(r) => r.id}
              columns={CARD_COLUMNS}
              fields={fields}
              hrefOf={(r) => (r.sku === '—' ? null : productHref(r.sku))}
              linkAs={Link}
              count={(
                <span className={s.phoneMeta}>
                  <span>{words(total)}</span>
                  <LiveNote updatedAt={listRead.updatedAt} live={connected} failed={listRead.refreshFailed} reading={reading} onRefresh={refreshAll} phone />
                </span>
              )}
              search={<Input type="search" touch fieldClassName={s.phoneSearch} aria-label="Search SKU, product or order number" placeholder="Search" leadingIcon={<Search size={15} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />}
              tools={<FilterBar layout="inline" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />}
              state={readFailed ? body : tabRows && rows.length === 0 && (!open || openComplete) ? <GridNoRowsOverlay {...noRows} /> : null}
              isRowSelectable={(r) => (r.canRelease ? null : r.settlesBy ?? 'Only a reservation made by hand can be released here.')}
              selection={{ selected: ticked, onChange: setTicked, actions: releaseTicked }}
            />
            {tabRows && footer(false)}
          </div>
          {dialogs}
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="sheet" title="Reserved" subtitle={SUBTITLE} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {banners}
          <MetricStrip metrics={metrics} />
          {tabs}
        </div>
        <div className={s.sheet}>
          <GridCard dock toolbar={toolbar} footer={footer(true)}>{body}</GridCard>
        </div>
        {dialogs}
      </div>
    </StockFrame>
  )
}
