'use client'

/**
 * ISR v2 ST-8 — Stock › Counts (`/fulfillment/stock/counts`; boards S07Counts, S07sCountsStates). Was `/cycle-count`.
 *
 *   Header   "Counts", the board's subtitle; right: "Updated 10:42 · live" + Refresh, Auto-schedule, New count (primary)
 *   Tiles    In progress · Drafts · Due for a count (at the due list's location, by class) · Completed · 30 d (net booked)
 *   Tabs     All · Open · Completed · Cancelled with their totals (`?tab=`)
 *   Sheet    Count · Location · Lines (bar + words) · Booked · Status · Last step · Continue / Start / Open; search,
 *            Location and Started chips in the address; Views · Columns · Export CSV; the one grid footer.
 *   Due      "Due for a count" at a location (the ABC cadence, server setting): 6 shown, Show all; "Start an auto count of
 *            these N" = the scheduler now (safe to press twice: an open auto count there opens instead).
 *   Phone    tiles in one row, tabs, the card list, the due list's first rows.
 *
 * Writes (New count, Auto-schedule, Start) send ONE keyed write per press; a refusal keeps the server's words. The
 * nightly scheduler (02:30) makes the same auto count by itself. Counts change no stock until a line is applied.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarClock, Play, Plus, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, MetricStrip, Tabs, useNarrow, useToast, type Metric } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, csvFileName, downloadCsv, toCsv, useGridShortcuts, useGridState,
  type GridApi, type GridDensityName, type GridShortcut, type NexusGridProps,
  type ColDef,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Select, Tag } from '@/design-system/primitives'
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
import { isChildNote } from '../../_ui/table/childRows'
import { useChildRows } from '../../_ui/table/useChildRows'
import { useLazyChildren } from '../../_ui/table/useLazyChildren'
import { StockFrame } from '../_shell/StockShell'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { stockHref } from '../_lib/stockRoutes'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { usePublishProductList } from '../_window/productList'
import { autoSchedule, countsListPath, createCount, duePath, LOCATIONS_PATH, readCount, readCountMovements, readLiveLevels, startCount } from './countsApi'
import {
  BookedWords, COUNTS_COLUMNS, COUNTS_COLUMN_SPECS, COUNTS_DEFAULT_COLDEF, COUNTS_DEFAULT_VISIBLE, DUE_COLUMNS, DUE_DEFAULT_COLDEF, LinesBar, countIdOf,
  type CountsGridContext, type DueGridContext, type DueRowView,
} from './countsColumns'
import { NewCountDialog, type Warehouse } from './CountsDialogs'
import {
  COUNT_TABS, STARTED, STARTED_WORDS, TAB_WORDS, cadenceWords, clearedCounts, countLines, countRow, countTiles, countsFiltersOn, dueMix, dueRows,
  filterCounts, inTab, lineCountWords, newCountRefusal, parseCountsParams, refusalWords, serializeCountsParams, signed, tabCounts,
  type CountMovement, type CountRow, type CountTab, type CountsAnswer, type CountsParams, type DueAnswer, type LiveLevel, type Started,
} from './countsModel'
import s from './counts.module.css'

const PATH = stockHref('counts')
const SUBTITLE = 'Count shelves, see the difference, apply it against live stock.'
const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'stock.transferred', 'inventory.stock_changed', 'inbound.received']
const ROW_ID = (r: CountRow) => r.id
const HAS_LINES = (r: CountRow) => r.lines > 0
const LINES_WORDS = (r: CountRow) => `${r.lines} ${r.lines === 1 ? 'line' : 'lines'}`
const NAME_OF = (r: CountRow) => `${r.name} at ${r.locationCode}`
const DUE_ROW_ID: NonNullable<NexusGridProps<DueRowView>['getRowId']> = (p) => p.data.productId
const READ_WORDS = 'The counts read did not answer. Nothing was changed.'
const DUE_SHOWN = 6
const DAY = 86_400_000
const CSV: Array<{ header: string; value: (r: CountRow) => string | number }> = [
  { header: 'Count', value: (r) => r.name }, { header: 'Location', value: (r) => r.locationCode }, { header: 'Lines', value: (r) => r.lines },
  { header: 'Applied', value: (r) => r.mix.applied }, { header: 'Counted', value: (r) => r.mix.counted }, { header: 'Ignored', value: (r) => r.mix.ignored },
  { header: 'Open', value: (r) => r.mix.open }, { header: 'Booked', value: (r) => (r.booked == null ? '' : r.booked) }, { header: 'Status', value: (r) => r.statusWords },
  { header: 'Last step', value: (r) => r.lastStep }, { header: 'Made', value: (r) => r.createdAt },
]
const CARD_COLUMNS: ColDef<CountRow>[] = [
  // The value names the card (its link, its tick box); without one the card falls back to the record id.
  { colId: 'name', headerName: 'Count', valueGetter: (p) => p.data && (p.data.line ? p.data.name : p.data.more ? 'Open the count' : `${p.data.name} · ${p.data.locationCode}`) }, { colId: 'status', headerName: 'Status' }, { colId: 'lines', headerName: 'Lines' },
  { colId: 'step', headerName: 'Last step' }, { colId: 'act', headerName: 'Action' },
]

interface LocationsAnswer { locations: Array<{ id: string; code: string; name?: string | null; type: string; isActive?: boolean; skuCount?: number | null }> }
interface ViewPage extends Partial<Omit<CountsParams, 'page'>> { columns?: string[]; density?: GridDensityName }

const isoDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function CountsScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const writeHeld = authStatus === 'loading' ? 'Checking your access…'
    : authStatus !== 'authed' || has('stock.count') ? null : needsPermission('Stock: count', 'make, start and apply counts')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseCountsParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: CountsParams) => CountsParams) => {
    const next = serializeCountsParams(update(stateRef.current), queryRef.current)
    if (next === queryRef.current) return
    router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
  }, [router])
  const filtersOn = countsFiltersOn(state)
  const clearAll = useCallback(() => setState(clearedCounts), [setState])
  const countHref = useCallback((id: string) => `${PATH}/${encodeURIComponent(id)}`, [])

  // ── Reads ──
  const { connected } = useListingEvents(canView && streamsEnabled())
  const list = useAreaLive<CountsAnswer>({ url: canView ? countsListPath() : null, stream: 'none', invalidationTypes: INVALIDATE })
  const locations = usePolledList<LocationsAnswer>({ url: canView ? LOCATIONS_PATH : null, intervalMs: 120_000 })
  const warehouses: Warehouse[] = useMemo(() => (locations.data?.locations ?? []).filter((l) => l.type === 'WAREHOUSE' && l.isActive !== false)
    .map((l) => ({ id: l.id, code: l.code, name: l.name ?? null, skuCount: l.skuCount ?? null })), [locations.data])
  const [dueCode, setDueCode] = useState<string | null>(null)
  const dueAt = dueCode ?? warehouses.find((w) => w.code === 'IT-MAIN')?.code ?? warehouses[0]?.code ?? null
  const due = useAreaLive<DueAnswer>({ url: canView && dueAt ? duePath(dueAt) : null, stream: 'none', invalidationTypes: INVALIDATE, intervalMs: 60_000 })
  const dueLoc = warehouses.find((w) => w.code === dueAt) ?? null

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t) }, [])

  // The ledger's count movements (Booked, net 30 d): from the oldest count shown, at least 30 days back.
  const counts = list.data?.counts ?? null
  const ledgerFrom = useMemo(() => {
    const oldest = (counts ?? []).reduce((t, c) => Math.min(t, new Date(c.createdAt).getTime()), Date.now() - 30 * DAY)
    return isoDay(oldest)
  }, [counts])
  const [ledger, setLedger] = useState<{ moves: CountMovement[]; since: number } | null>(null)
  useEffect(() => {
    if (!counts) return
    const ctl = new AbortController()
    void readCountMovements({ from: ledgerFrom }, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return
      // A cut read covers only the newest rows: then no count's number is claimed (Booked "—").
      setLedger(r && !r.cut ? { moves: r.moves, since: new Date(`${ledgerFrom}T00:00:00`).getTime() } : null)
    })
    return () => ctl.abort()
  }, [counts, ledgerFrom, list.updatedAt])
  const booked = useMemo(() => {
    if (!ledger) return null
    const m = new Map<string, number>()
    for (const x of ledger.moves) if (x.referenceType === 'CycleCount' && x.referenceId) m.set(x.referenceId, (m.get(x.referenceId) ?? 0) + x.change)
    return m
  }, [ledger])
  const net30 = useMemo(() => (ledger ? ledger.moves.filter((x) => now - new Date(x.createdAt).getTime() <= 30 * DAY).reduce((t, x) => t + x.change, 0) : null), [ledger, now])

  // Names and photos of the due products: the due read carries them (SK-4a); an older API sends SKUs only, then they
  // are read from the location's stock.
  const dueCarriesNames = !!due.data && (due.data.due.length === 0 || due.data.due[0].name !== undefined)
  const [dueNames, setDueNames] = useState<Map<string, LiveLevel> | null>(null)
  useEffect(() => {
    if (!dueLoc || !due.data || dueCarriesNames) return
    const ctl = new AbortController()
    void readLiveLevels(dueLoc.id, ctl.signal).then((m) => { if (!ctl.signal.aborted) setDueNames(m) })
    return () => ctl.abort()
  }, [dueLoc?.id, due.updatedAt, dueCarriesNames]) // eslint-disable-line react-hooks/exhaustive-deps

  const refreshAll = useCallback(() => { list.refresh(); due.refresh(); locations.refetch() }, [list, due, locations])

  // ── Rows ──
  const allRows = useMemo(() => (counts ? counts.map((c) => countRow(c, now, booked, ledger?.since ?? null)) : null), [counts, now, booked, ledger])
  const filtered = useMemo(() => (allRows ? filterCounts(allRows, state, now) : null), [allRows, state, now])
  const tabRows = useMemo(() => (filtered ? filtered.filter((r) => inTab(r, state.tab)) : null), [filtered, state.tab])
  const offset = tabRows && (state.page - 1) * state.pageSize < tabRows.length ? (state.page - 1) * state.pageSize : 0
  const rows = useMemo(() => (tabRows ? tabRows.slice(offset, offset + state.pageSize) : []), [tabRows, offset, state.pageSize])
  const totals = filtered ? tabCounts(filtered) : null
  const dueList: DueRowView[] = useMemo(() => (due.data ? dueRows(due.data, now).map((d) => ({ ...d, title: d.name ?? dueNames?.get(d.productId)?.name ?? d.sku, thumbnailUrl: d.thumbnailUrl ?? dueNames?.get(d.productId)?.thumbnailUrl ?? null })) : []), [due.data, now, dueNames])
  const [dueAll, setDueAll] = useState(false)
  const dueShown = dueAll ? dueList : dueList.slice(0, DUE_SHOWN)
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, query ? `${PATH}?${query}` : PATH, sku), [query])
  usePublishProductList('Due for a count', useMemo(() => dueShown.map((d) => ({ sku: d.sku, productId: d.productId, parentId: null, title: d.title })), [dueShown]))

  // ── Writes: one press, one keyed write ──
  const [refusal, setRefusal] = useState<string | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [newRefusal, setNewRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const runAuto = useCallback(async (code: string | null, limit = 100) => {
    if (busy) return
    setBusy('auto')
    try {
      const a = await autoSchedule(code, limit)
      if (!a.ok) { setRefusal(refusalWords('Auto-schedule', a)); return }
      setRefusal(null)
      const r = a.body?.result
      if (r?.sessionId) {
        toast(`Auto count made at ${code ?? 'the main warehouse'}: ${r.itemCount} ${r.itemCount === 1 ? 'line' : 'lines'}`, 'success')
        router.push(countHref(r.sessionId))
        return
      }
      const open = (allRows ?? []).find((x) => x.open && x.auto && (!code || x.locationCode === code))
      if (open) { toast(`An auto count is already open at ${open.locationCode}: opened it`, 'success'); router.push(countHref(open.id)); return }
      toast(`Nothing is due at ${code ?? 'the main warehouse'} now`, 'success')
      refreshAll()
    } finally { setBusy(null) }
  }, [busy, allRows, toast, router, countHref, refreshAll])
  const runNew = useCallback(async (locationId: string, name: string | null) => {
    const code = warehouses.find((w) => w.id === locationId)?.code ?? 'This location'
    const a = await createCount(locationId, name)
    if (!a.ok || !a.body?.count?.id) { setNewRefusal(a.ok ? 'The count was made but its id did not come back: refresh the list.' : newCountRefusal(code, a)); refreshAll(); return }
    setNewOpen(false)
    setNewRefusal(null)
    toast(`Count made at ${code}: every level there is noted. Start it when you are at the shelf.`, 'success')
    router.push(countHref(a.body.count.id))
  }, [warehouses, toast, router, countHref, refreshAll])
  const runStart = useCallback(async (row: CountRow) => {
    if (busy) return
    setBusy(`start:${row.id}`)
    try {
      const a = await startCount(row.id)
      if (!a.ok) { setRefusal(refusalWords('Start', a)); refreshAll(); return }
      router.push(countHref(row.id))
    } finally { setBusy(null) }
  }, [busy, router, countHref, refreshAll])

  // ── The grids ──
  const apiRef = useRef<GridApi<CountRow> | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [visible, setVisible] = useState<string[]>(COUNTS_DEFAULT_VISIBLE)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const densityRef = useRef(density)
  densityRef.current = density
  const columnDefs = useMemo(() => COUNTS_COLUMNS.filter((c) => c.colId === 'name' || c.colId === 'action' || visible.includes(c.colId as string)), [visible])
  // ── A count's lines: read when it opens, again with the page ──
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const { childrenOf: readLines, failed: linesFailed, load: loadLines } = useLazyChildren<CountRow>(async (id) => {
    const row = rowsRef.current.find((r) => r.id === id)
    const count = row ? await readCount(id) : null
    return row && count ? countLines(row, count) : null
  }, 'The lines did not load.')
  const tree = useChildRows<CountRow>({
    rows, rowId: ROW_ID, hasChildren: HAS_LINES,
    childrenOf: useCallback((r: CountRow) => readLines(r.id), [readLines]),
    failed: useCallback((r: CountRow) => linesFailed(r.id), [linesFailed]),
    load: (r) => void loadLines(r.id), refreshKey: list.updatedAt, linesWords: LINES_WORDS, nameOf: NAME_OF,
  })
  const ctxRef = useRef<CountsGridContext>(null as unknown as CountsGridContext)
  ctxRef.current = { tree: tree.control, productHref, countHref, held: writeHeld ?? (busy ? 'Another write is running…' : null), onStart: (r) => void runStart(r) }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  useEffect(() => { const a = apiRef.current; if (a && !a.isDestroyed()) a.refreshCells({ columns: ['action'], force: true }) }, [writeHeld, busy])
  const dueCtxRef = useRef<DueGridContext>(null as unknown as DueGridContext)
  dueCtxRef.current = { productHref, abcHref: (sku) => `/fulfillment/replenishment?search=${encodeURIComponent(sku)}` }
  const dueContext = useMemo(() => ({ ref: dueCtxRef }), [])

  const binding = useRef(false)
  const gridState = useGridState<ViewPage>({
    surface: 'stock-counts',
    baseUrl: getBackendUrl(),
    autoRestore: false,
    getPageState: () => { const { page: _p, ...view } = stateRef.current; return { ...view, columns: visibleRef.current, density: densityRef.current } },
    applyPageState: (view) => {
      if (binding.current || !view || typeof view !== 'object') return
      const { columns, density: d, ...params } = view
      if (Array.isArray(columns) && columns.length) setVisible(columns.filter((c) => COUNTS_DEFAULT_VISIBLE.includes(c)))
      if (d) setDensity(d)
      setState((q) => parseCountsParams(serializeCountsParams({ ...q, ...params, page: 1 })))
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const onGridReady = useCallback<NonNullable<NexusGridProps<CountRow>['onGridReady']>>((e) => {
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

  /** A line opens its product, a count (or "Open the count") the count; a note opens nothing. */
  const openRow = useCallback((r: CountRow) => {
    if (isChildNote(r)) return
    if (r.line) router.push(productHref(r.line.sku), { scroll: false })
    else router.push(countHref(countIdOf(r)))
  }, [router, countHref, productHref])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<CountRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, select')) return
    if (e.data) openRow(e.data)
  }, [openRow])

  // ── Search ──
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: draft.trim(), page: 1 })), 300)
    return () => window.clearTimeout(t)
  }, [draft, setState])

  // ── Keys (S07: / Search · J Next row · K Previous row · Enter Open the count · N New count · Esc Close) ──
  const move = (step: number) => {
    const a = apiRef.current
    if (!a || a.isDestroyed() || rows.length === 0) return
    const at = a.getFocusedCell()?.rowIndex ?? -1
    const next = Math.max(0, Math.min(tree.list.length - 1, at + step))
    a.ensureIndexVisible(next)
    a.setFocusedCell(next, 'name')
  }
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
    { key: 'j', label: 'Next row', run: () => move(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => move(-1), repeat: true },
    { key: 'Enter', label: 'Open the count', run: () => { const a = apiRef.current; const i = a?.getFocusedCell()?.rowIndex; if (i != null && tree.list[i]) openRow(tree.list[i]) } },
    { key: 'r', label: 'Refresh', run: () => refreshAll() },
    { key: 'n', label: 'New count', run: () => { if (!writeHeld) setNewOpen(true) } },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [
    { keyLabel: '/', label: 'Search' }, { keyLabel: 'J', label: 'Next row' }, { keyLabel: 'K', label: 'Previous row' },
    { keyLabel: 'Enter', label: 'Open the count' }, { keyLabel: 'N', label: 'New count' }, { keyLabel: 'R', label: 'Refresh' }, { keyLabel: 'Esc', label: 'Close' },
  ]

  // ── Tiles and tabs ──
  const tiles = allRows ? countTiles(allRows, now, net30) : null
  const dash = '—'
  const metrics: Metric[] = [
    { label: 'In progress', value: tiles ? String(tiles.inProgress.n) : dash, hint: tiles?.inProgress.first ? `${tiles.inProgress.first.name} ${tiles.inProgress.first.locationCode} · ${tiles.inProgress.first.mix.applied + tiles.inProgress.first.mix.ignored} of ${tiles.inProgress.first.lines} lines` : 'none running', accent: 'var(--nds-primary)', onClick: () => setState((q) => ({ ...q, tab: 'open', page: 1 })) },
    { label: 'Drafts', value: tiles ? String(tiles.drafts.n) : dash, hint: tiles?.drafts.first ? `${tiles.drafts.first.locationCode} · not started` : 'none waiting', onClick: () => setState((q) => ({ ...q, tab: 'open', page: 1 })) },
    { label: 'Due for a count', value: due.data ? String(due.data.count) : dash, hint: due.data ? `at ${due.data.locationCode}${dueList.length ? ` · ${dueMix(dueList)}` : ''}` : undefined, accent: 'var(--nds-warning)', onClick: () => document.getElementById('counts-due')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
    { label: 'Completed · 30 d', value: tiles ? String(tiles.completed30.n) : dash, hint: tiles ? (tiles.completed30.net == null ? 'net booked: not read' : `net ${signed(tiles.completed30.net)} ${Math.abs(tiles.completed30.net) === 1 ? 'unit' : 'units'} booked`) : undefined, onClick: () => setState((q) => ({ ...q, tab: 'completed', page: 1 })), active: state.tab === 'completed' },
  ]
  const tabs = <Tabs ariaLabel="Counts by state" size="lg" overflow="scroll" touch={phone} tabs={COUNT_TABS.map((t) => ({ id: t, label: TAB_WORDS[t], count: totals ? totals[t] : null }))} active={state.tab} onChange={(id) => setState((q) => ({ ...q, tab: id as CountTab, page: 1 }))} />

  // ── Toolbar ──
  const codes = useMemo(() => [...new Set([...(allRows ?? []).map((r) => r.locationCode), ...warehouses.map((w) => w.code)])].sort(), [allRows, warehouses])
  const dimensions: FilterDimension[] = [
    { key: 'location', label: 'Location', kind: 'multiselect', options: codes.map((c) => ({ value: c, label: c })), value: state.location, onChange: (location) => setState((q) => ({ ...q, location, page: 1 })), heldReason: codes.length ? null : 'Reading the locations…' },
    { key: 'started', label: 'Started', kind: 'multiselect', options: STARTED.map((v) => ({ value: v, label: STARTED_WORDS[v] })), value: state.started ? [state.started] : [], onChange: (v) => setState((q) => ({ ...q, started: (v[v.length - 1] as Started | undefined) ?? null, page: 1 })) },
  ]
  const exportRows = () => downloadCsv(csvFileName(`stock-counts-${state.tab}`, { filtered: filtersOn > 0 }), toCsv(tabRows ?? [], CSV))
  const total = tabRows ? tabRows.length : null
  const toolbar = (
    <>
      <GridToolbar
        right={(
          <AreaToolbarEnd
            views={gridState}
            viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : canSaveViews ? null : needsPermission('Edit products', 'save views')}
            columns={COUNTS_COLUMN_SPECS}
            defaultVisible={COUNTS_DEFAULT_VISIBLE}
            visible={visible}
            onColumns={(next) => { setVisible(next); gridState.markDirty() }}
            density={density}
            onDensity={(d) => { setDensity(d); gridState.markDirty() }}
            onExport={exportRows}
            exportHeldReason={tabRows && tabRows.length ? null : 'No rows to export'}
          />
        )}
      >
        <GridSearchSlot>
          <Input ref={searchRef} type="search" size="sm" aria-label="Search a count or a location" placeholder="Search a count or a location" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
        </GridSearchSlot>
      </GridToolbar>
      <div className={s.filterRow}>
        <FilterBar layout="chips" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />
      </div>
    </>
  )
  const footer = (hints: boolean) => (
    <AreaGridFooter
      offset={offset}
      pageSize={state.pageSize}
      total={total}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
      hints={hints ? keyHints : null}
    />
  )

  // ── States (S07s) ──
  const reading = list.loading
  const autoButton = (wide: boolean) => (
    <Button size="sm" touch={phone} heldReason={writeHeld ?? (busy === 'auto' ? 'Making the auto count…' : busy ? 'Another write is running…' : null)} title={`Auto-schedule: one ABC count at ${dueAt ?? 'the main warehouse'}; if one is open already, it opens that one`} onClick={() => void runAuto(dueAt)}>
      <CalendarClock size={14} aria-hidden />{wide ? ' Auto-schedule' : null}
    </Button>
  )
  const newButton = (wide: boolean) => (
    <Button variant="primary" size="sm" touch={phone} aria-label="New count" heldReason={writeHeld ?? (warehouses.length ? null : 'No own warehouse to count.')} onClick={() => { setNewRefusal(null); setNewOpen(true) }}>
      <Plus size={14} aria-hidden />{wide ? ' New count' : null}
    </Button>
  )
  const noRows = filtersOn
    ? { title: 'No count matches', message: `Nothing ${state.tab === 'all' ? '' : `${TAB_WORDS[state.tab].toLowerCase()} `}matches these filters.`, action: { label: 'Clear filters', onClick: clearAll } }
    : state.tab === 'all'
      ? { title: 'No counts yet', message: `${due.data?.count ? `${due.data.count} products at ${due.data.locationCode} are due by their ABC class. ` : ''}Start an auto count, or count one location.` }
      : { title: `Nothing ${TAB_WORDS[state.tab].toLowerCase()}`, message: 'Counts show here once they reach this state.' }
  let body
  if (list.readFailed) body = <div className={s.emptyCentre}><ReadError thing="the counts" error={READ_WORDS} shown={false} onRetry={refreshAll} reading={reading} /></div>
  else if (!tabRows) body = <GridLoadingOverlay rows={5} />
  else if (rows.length === 0) {
    body = (
      <div className={s.emptyCentre}>
        {!filtersOn && state.tab === 'all'
          ? <EmptyState title={noRows.title} description={noRows.message} action={<span className={s.actions}>{autoButton(true)}{newButton(true)}</span>} />
          : <GridNoRowsOverlay {...noRows} />}
      </div>
    )
  } else body = (
    <NexusGrid<CountRow>
      rows="two-line"
      density={density}
      domLayout="autoHeight"
      {...tree.gridProps}
      columnDefs={columnDefs}
      defaultColDef={COUNTS_DEFAULT_COLDEF}
      context={context}
      suppressCellFocus={false}
      onGridReady={onGridReady}
      onRowClicked={onRowClicked}
    />
  )

  const dueHead = (
    <div className={s.dueHead}>
      <h2 className={s.dueTitle}>Due for a count</h2>
      <Select size="sm" touch={phone} aria-label="Due at location" value={dueAt ?? ''} onChange={(e) => { setDueCode(e.target.value); setDueAll(false) }}>
        {warehouses.map((w) => <option key={w.id} value={w.code}>{w.code}</option>)}
      </Select>
      <span className={s.dueWords}>{due.data ? `${due.data.count} ${due.data.count === 1 ? 'product' : 'products'} · ${cadenceWords(due.data.cadenceDays)} (server setting)` : due.readFailed ? 'The due list did not answer.' : 'Reading…'}</span>
      <span className={s.dueEnd}>
        {dueList.length > DUE_SHOWN && <Button size="sm" variant="quiet" onClick={() => setDueAll((v) => !v)} title={`${DUE_SHOWN} shown here: A first, then most overdue`}>{dueAll ? `Show ${DUE_SHOWN}` : `Show all ${dueList.length}`}</Button>}
        <Button size="sm" variant="primary" touch={phone} title="Makes one ABC count here from the due list; safe to press twice"
          heldReason={writeHeld ?? (busy === 'auto' ? 'Making the auto count…' : busy ? 'Another write is running…' : dueList.length ? null : 'Nothing is due here.')}
          onClick={() => void runAuto(dueAt, dueList.length)}>
          <Play size={13} aria-hidden /> {`Start an auto count of these ${dueList.length}`}
        </Button>
      </span>
    </div>
  )

  // ── Header ──
  const actions = (
    <span className={s.headerEnd}>
      {phone
        ? <><RefreshButton phone reading={reading} onRefresh={refreshAll} />{autoButton(false)}{newButton(false)}</>
        : <><LiveNote updatedAt={list.updatedAt} live={connected} failed={list.refreshFailed} reading={reading} onRefresh={refreshAll} />{autoButton(true)}{newButton(true)}</>}
    </span>
  )
  const banners = (
    <>
      {refusal && <ConflictBanner sentence={refusal} onReload={() => { setRefusal(null); refreshAll() }} reading={reading} />}
      {list.refreshFailed && <RefreshFailedBanner thing="the counts" error={READ_WORDS} at={list.updatedAt} onRetry={refreshAll} reading={reading} />}
      {writeHeld && authStatus === 'authed' && <Banner tone="info" title="View only">You can see counts and their results. Counting, applying and starting need the Stock: count permission.</Banner>}
    </>
  )
  const dialogs = newOpen && (
    <NewCountDialog warehouses={warehouses} initial={dueLoc?.id ?? null} refusal={newRefusal} onClose={() => setNewOpen(false)} onMake={runNew} />
  )

  if (!canView) {
    return (
      <StockFrame kind="page" title="Counts" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}><EmptyState title="You cannot see the stock" description={needsPermission('See stock', 'see counts')} /></div>
      </StockFrame>
    )
  }

  if (phone) {
    const fields = {
      name: { role: 'title' as const, draw: (r: CountRow) => (r.line ? r.name : r.more ? 'Open the count' : <span>{r.name} · {r.locationCode}</span>) },
      status: { role: 'aside' as const, draw: (r: CountRow) => (r.more ? null : <Tag tone={r.statusTone}>{r.statusWords}</Tag>) },
      lines: { role: 'field' as const, draw: (r: CountRow) => (r.line ? lineCountWords(r.line) : r.more ? null : <span className={s.linesCell}><LinesBar row={r} small /></span>) },
      step: { role: 'subtitle' as const, draw: (r: CountRow) => <span className={s.sub}>{r.line ? r.line.sku : r.more ? r.name : r.lastStep}{r.booked ? <> · booked <BookedWords booked={r.booked} /></> : null}</span> },
      act: {
        role: 'actions' as const,
        draw: (r: CountRow) => (r.line || r.more ? null : r.status === 'DRAFT'
          ? <Button touch heldReason={writeHeld ?? (busy ? 'Another write is running…' : null)} onClick={() => void runStart(r)}>Start</Button>
          : r.status === 'IN_PROGRESS' ? <Button asChild touch variant="primary"><Link href={countHref(r.id)}>Continue</Link></Button> : null),
      },
    }
    return (
      <StockFrame kind="sheet" title="Counts" actions={actions}>
        <div ref={hostRef} className={s.page}>
          <div className={s.above}>
            {banners}
            <div className={s.phoneTiles}><MetricStrip metrics={metrics} /></div>
            {tabs}
            <GridCardList<CountRow>
              touch
              label="Counts"
              rows={list.readFailed ? [] : tabRows ? tree.list : null}
              rowId={ROW_ID}
              tree={tree.cardTree}
              photo={(r) => (r.line ? { src: r.line.thumbnailUrl } : null)}
              columns={CARD_COLUMNS}
              fields={fields}
              hrefOf={(r) => (r.line ? productHref(r.line.sku) : countHref(countIdOf(r)))}
              linkAs={Link}
              count={<span className={s.phoneMeta}>{total == null ? '—' : `${total} ${total === 1 ? 'count' : 'counts'}`} · <LiveNote updatedAt={list.updatedAt} live={connected} failed={list.refreshFailed} reading={reading} onRefresh={refreshAll} phone /></span>}
              search={<Input type="search" touch aria-label="Search a count or a location" placeholder="Search" leadingIcon={<Search size={15} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />}
              tools={<FilterBar layout="inline" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />}
              state={list.readFailed ? body : tabRows && rows.length === 0 ? body : null}
            />
            {tabRows && footer(false)}
            <section id="counts-due" className={s.phoneCard} aria-label="Due for a count">
              {dueHead}
              <ul className={s.phoneList}>
                {dueShown.map((d) => (
                  <li key={d.productId}>
                    <Link href={productHref(d.sku)} scroll={false} className={s.phoneRow}>
                      <span className={s.phoneRowMain}><b>{d.title}</b><span className={s.sub}>{d.sku} · {d.abc ?? 'no class'} · every {d.everyDays} d</span></span>
                      <span className={s.overdueWords}>{d.overdueDays == null ? 'never' : `${d.overdueDays} d`}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          {dialogs}
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="sheet" title="Counts" subtitle={SUBTITLE} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {banners}
          <MetricStrip metrics={metrics} />
        </div>
        <div className={s.sheet}>
          <GridCard toolbar={<>{tabs}{toolbar}</>} footer={footer(true)}>{body}</GridCard>
          <section id="counts-due" aria-label="Due for a count">
            <GridCard toolbar={dueHead}>
              {due.readFailed
                ? <div className={s.emptyCentre}><ReadError thing="the due list" error="The due list did not answer. Nothing was changed." shown={false} onRetry={due.refresh} reading={due.loading} /></div>
                : !due.data ? <GridLoadingOverlay rows={4} />
                  : dueShown.length === 0 ? <div className={s.emptyCentre}><GridNoRowsOverlay title="Nothing is due" message={`Every product at ${due.data.locationCode} was counted inside its ABC cadence.`} /></div>
                    : <NexusGrid<DueRowView> rows="two-line" density="compact" domLayout="autoHeight" rowData={dueShown} getRowId={DUE_ROW_ID} columnDefs={DUE_COLUMNS} defaultColDef={DUE_DEFAULT_COLDEF} context={dueContext} />}
            </GridCard>
          </section>
          <p className={s.note}>The nightly scheduler (02:30) makes the same auto count by itself. Counts change no stock until a line is applied.</p>
        </div>
        {dialogs}
      </div>
    </StockFrame>
  )
}
