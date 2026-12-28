'use client'

/**
 * ISR v2 IN-13 — Inbound › Problems (`/fulfillment/inbound/problems`; boards I34 Problems, I34P phone, I35 Acknowledged,
 * I36 Disputed, I37 Closed). A sheet page in the Inbound frame, built as Arrivals:
 *
 *   Header      "Problems" + subtitle; right: the live note + Refresh, Add problem… (picks the shipment, then its window's
 *               Problems tab adds it: one write path)
 *   Above grid  the five tiles (Open · At stake · Oldest open · Disputed · Closed 30 d), the tabs (Open · Disputed ·
 *               Closed · All; New and Acknowledged are chips of Open), the two bar lists of open problems (by reason; by
 *               supplier, a click filters)
 *   Toolbar     search · Reason · Supplier · Sort · Clear | Views · Columns · Export CSV; ticks → Selected n of N · €,
 *               Acknowledge · Resolve n… · Dispute… · Waive… (Reopen… on Closed) · Supplier report (PDF, IN-14) · Clear
 *   Grid        `problemColumns`; a row opens its shipment's Problems tab (`?shipment=<id>&tab=problems`)
 *   Footer      the area footer "1–6 of 6" · pager · 25/50/100/200 · "?" keys
 *
 * Writes: one row → PATCH …/discrepancies/:id with the status shown (the window's `statusBody`; 409 STATUS_CHANGED → the
 * server's sentence + Load the new numbers); several → POST …/discrepancies/bulk-status, a row moved meanwhile is skipped
 * and named. Money: € first (× the shipment's rate), the foreign amount small.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle, FileText, Lock, Plus, RefreshCw, Search } from 'lucide-react'
import { BarList } from '@/design-system/charts/bar-list'
import { Banner, EmptyState, Field, MetricStrip, Modal, Tabs, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, NexusGrid, SelectionLabel,
  csvFileName, downloadCsv, gridSelection, toCsv, useGridShortcuts, useGridState,
  type GridApi, type GridDensityName, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, RadioCard, SegmentedControl, Select, Textarea } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { withLock } from '../../../_shared/hidden/Hidden'
import { usePageRouter } from '../../_area/pageRouter'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { withWindow } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { readAnswerWords, thrownWords } from '../../_lib/readErrorWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { arrivalsKeyHints, liveNoteWords } from '../_arrivals/arrivalsModel'
import { NO_ACCESS, isNoAccess, readErrorOf } from '../_arrivals/arrivalsExtras'
import { OPEN_STATUSES, SHIPMENT_WINDOW } from '../_lib/inboundParams'
import { INBOUND_ROOT } from '../_lib/inboundRoutes'
import { InboundFrame } from '../_shell/InboundShell'
import { PROBLEM_REASONS, statusBody } from '../_window/problemsModel'
import { ProblemCards } from './ProblemCards'
import { reportPick, scorecardSuppliers } from './reportModel'
import { Scorecard } from './Scorecard'
import { SupplierReport } from './SupplierReport'
import { ArrivedBanner, ReadOnlyBanner } from './States'
import { PROBLEM_COLUMN_SPECS, PROBLEM_DEFAULT_COLUMNS, problemColumns, type ProblemVerbs } from './problemsColumns'
import {
  CSV_COLUMNS, PAGE_MOVE_WORDS, answerOf, bulkBody, bulkWords, clearProblemFilters, emptyWords, euros, foreignShipments, hasProblemFilters,
  mergeOpen, moveHeld, movable, parseProblemsParams, problemRow, problemsApiQueries, reasonBars, reopenBody, rowLine, selectionWords,
  serializeProblemsParams, stakeOf, stakeSaid, supplierBars, tabOf, tabTotalOf, tilesOf, arrivedProblems,
  type PageMove, type ProblemKpis, type ProblemRow, type ProblemSort, type ProblemsAnswer, type ProblemsParams, type ProblemStatusPick,
} from './problemsModel'
import s from './problems.module.css'

const PATH = `${INBOUND_ROOT}/problems`
const API = '/api/fulfillment/inbound/discrepancies'
const EVENTS: InvalidationType[] = ['inbound.discrepancy', 'inbound.received', 'inbound.updated']
const MANAGE = needsPermission('Manage inbound', 'change problems')
const SAVE_VIEWS = needsPermission('Edit products', 'save views')
const CHECKING = 'Checking your access…'
const WORKING = 'Working…'
const SUBTITLE = 'What went wrong with goods coming in: short, damaged, wrong, late or over cost. Track each one with the supplier until it is closed.'
const DENSITY_KEY = 'inbound.problems.density'
const SEARCH_DEBOUNCE_MS = 300
const ROW_ID: NonNullable<NexusGridProps<ProblemRow>['getRowId']> = (p) => p.data.id
const SELECTION = gridSelection<ProblemRow>({ selectAll: 'currentPage' }) as NexusGridProps<ProblemRow>['rowSelection']
const LOADING_PARAMS = { rows: 6 }
const SORT_OPTIONS = [
  { value: 'age', label: 'Oldest first' },
  { value: 'reported', label: 'Newest first' },
  { value: 'cost', label: 'Most at stake' },
  { value: 'qty', label: 'Most units' },
]
const TABS: Array<{ id: 'open' | 'disputed' | 'closed' | 'all'; label: string }> = [
  { id: 'open', label: 'Open' }, { id: 'disputed', label: 'Disputed' }, { id: 'closed', label: 'Closed' }, { id: 'all', label: 'All' },
]

/** The phone (board I34P): Open · Disputed · Closed. */
const PHONE_TABS = TABS.slice(0, 3)

interface MoveResult { ok: boolean; conflict?: string }

type ViewState = Pick<ProblemsParams, 'status' | 'reason' | 'supplier' | 'q' | 'sort' | 'pageSize'>

const cleanLanding = (query: string) => serializeProblemsParams(parseProblemsParams(query), '') === ''

export default function ProblemsClient() {
  return (
    <ToastProvider>
      <Problems />
    </ToastProvider>
  )
}

/** A list read of the discrepancies route (live: the inbound stream + a 30 s poll). */
function useProblemsRead(query: string | null) {
  const poll = usePolledList<unknown>({ url: query === null ? null : `${API}?${query}`, intervalMs: 30_000, invalidationTypes: EVENTS })
  return { answer: useMemo(() => answerOf(poll.data), [poll.data]), poll }
}

function Problems() {
  const router = usePageRouter()
  const search = useSearchParams()
  const { toast } = useToast()
  const narrow = useNarrow()
  const { status: authStatus, has, user } = useAuth()
  const checking = authStatus === 'loading'
  const canManage = authStatus !== 'authed' || has('inbound.manage')
  const canSaveViews = authStatus !== 'authed' || has('products.edit')
  const meId = user?.id ?? null

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseProblemsParams(query), [query])
  const stateRef = useRef(state)
  stateRef.current = state
  const queryRef = useRef(query)
  queryRef.current = query
  const go = useCallback((qs: string) => router.replace(qs ? `${PATH}?${qs}` : PATH, { scroll: false }), [router])
  const setState = useCallback((update: (q: ProblemsParams) => ProblemsParams) => {
    go(serializeProblemsParams(update(stateRef.current), queryRef.current))
  }, [go])

  // ── Reads: the grid (one or two), every open problem (tiles, bars), disputed and recently closed (tiles), kpis ──
  const api = problemsApiQueries(state)
  const first = useProblemsRead(api.queries[0])
  const second = useProblemsRead(api.queries[1] ?? null)
  const openNew = useProblemsRead('tab=open&page=1&pageSize=200')
  const openAck = useProblemsRead('tab=ack&page=1&pageSize=200')
  const disputedRead = useProblemsRead('tab=disputed&page=1&pageSize=200')
  const closedRead = useProblemsRead('tab=closed&sort=reported&page=1&pageSize=200')
  const kpisLive = useAreaLive<ProblemKpis>({ url: `${API}/kpis`, stream: 'none', invalidationTypes: EVENTS, intervalMs: 60_000 })
  const stream = useInboundEvents()

  const answer: ProblemsAnswer | null = api.merged ? mergeOpen([first.answer, second.answer], state) : first.answer
  const pollError = first.poll.error ?? (api.merged ? second.poll.error : null)
  const readError = readErrorOf(pollError)
  const failed = pollError !== null && !answer
  const refreshFailed = pollError !== null && !!answer
  const noAccess = failed && isNoAccess(readError)
  const errorWords = readError?.words ?? 'Nexus did not answer.'
  const updatedAt = first.poll.lastFetchedAt
  const loading = first.poll.loading

  // ── Rates: the list sends each shipment's currency, not its rate; read the rate of each foreign shipment once ──
  const [rates, setRates] = useState<Map<string, string | null>>(() => new Map())
  const allItems = useMemo(() => [answer, openNew.answer, openAck.answer, disputedRead.answer, closedRead.answer].flatMap((a) => a?.items ?? []), [answer, openNew.answer, openAck.answer, disputedRead.answer, closedRead.answer])
  const wanted = useMemo(() => foreignShipments(allItems).filter((id) => !rates.has(id)), [allItems, rates])
  useEffect(() => {
    if (wanted.length === 0) return
    let live = true
    void Promise.all(wanted.map(async (id) => {
      try {
        const res = await fetch(`${getBackendUrl()}/api/fulfillment/inbound/${encodeURIComponent(id)}`, { cache: 'no-store' })
        const body = res.ok ? ((await res.json()) as { exchangeRate?: string | number | null }) : null
        return [id, body?.exchangeRate == null ? null : String(body.exchangeRate)] as const
      } catch {
        return [id, null] as const
      }
    })).then((pairs) => { if (live) setRates((m) => new Map([...m, ...pairs])) })
    return () => { live = false }
  }, [wanted])

  const now = updatedAt ?? Date.now()
  const rows = useMemo(() => (answer?.items ?? []).map((p) => problemRow(p, rates, now, meId)), [answer, rates, now, meId])
  const total = answer?.total ?? null
  const openRows = useMemo(() => (openNew.answer && openAck.answer ? [...openNew.answer.items, ...openAck.answer.items].map((p) => problemRow(p, rates, now, meId)) : null), [openNew.answer, openAck.answer, rates, now, meId])
  const disputedRows = useMemo(() => disputedRead.answer?.items.map((p) => problemRow(p, rates, now, meId)) ?? null, [disputedRead.answer, rates, now, meId])
  const closedRows = useMemo(() => closedRead.answer?.items.map((p) => problemRow(p, rates, now, meId)) ?? null, [closedRead.answer, rates, now, meId])
  const counts = openNew.answer?.tabCounts ?? null
  const tiles = useMemo(() => tilesOf({ counts, kpis: kpisLive.data ?? null, open: openRows, disputed: disputedRows, closed: closedRows, now }), [counts, kpisLive.data, openRows, disputedRows, closedRows, now])
  const byReason = useMemo(() => (openRows ? reasonBars(openRows) : []), [openRows])
  const bySupplier = useMemo(() => (openRows ? supplierBars(openRows) : []), [openRows])
  const openStake = openRows ? stakeOf(openRows) : null

  const refreshAll = useCallback(() => {
    first.poll.refetch(); second.poll.refetch(); openNew.poll.refetch(); openAck.poll.refetch(); disputedRead.poll.refetch(); closedRead.poll.refetch(); kpisLive.refresh()
  }, [first.poll, second.poll, openNew.poll, openAck.poll, disputedRead.poll, closedRead.poll, kpisLive])
  const refreshRef = useRef(refreshAll)
  refreshRef.current = refreshAll

  // ── Suppliers (the filter) ──
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }> | null>(null)
  useEffect(() => {
    let live = true
    fetch(`${getBackendUrl()}/api/fulfillment/suppliers`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).then((b) => { if (live) setSuppliers(b?.items ?? []) }).catch(() => { if (live) setSuppliers([]) })
    return () => { live = false }
  }, [])

  // ── Search ──
  const [searchDraft, setSearchDraft] = useState(state.q)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => { setSearchDraft((d) => (d.trim() === state.q ? d : state.q)) }, [state.q])
  useEffect(() => {
    if (searchDraft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: searchDraft.trim(), page: 1 })), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [searchDraft, setState])

  // ── The shipment window over the list, on its Problems tab ──
  const shipmentHref = useCallback((id: string) => `${PATH}?${withWindow(SHIPMENT_WINDOW, queryRef.current, id, undefined, 'problems')}`, [])
  const openShipment = useCallback((id: string) => go(withWindow(SHIPMENT_WINDOW, queryRef.current, id, undefined, 'problems')), [go])

  // ── Writes ──
  const [running, setRunning] = useState(false)
  const [conflict, setConflict] = useState<string | null>(null)
  const [ask, setAsk] = useState<{ rows: ProblemRow[]; to: PageMove } | null>(null)
  const [askConflict, setAskConflict] = useState<string | null>(null)
  const [reportFor, setReportFor] = useState<{ shipmentId: string; supplier: string | null } | null>(null)
  const held = !canManage ? MANAGE : checking ? CHECKING : running ? WORKING : null
  const heldRef = useRef<string | null>(held)
  heldRef.current = held

  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const apiRef = useRef<GridApi<ProblemRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const clearSelection = useCallback(() => { setSelectedIds([]); liveApi()?.deselectAll() }, [liveApi])
  const listKey = api.queries.join('|')
  useEffect(() => { clearSelection() }, [listKey, clearSelection])
  const selected = useMemo(() => rows.filter((r) => selectedIds.includes(r.id)), [rows, selectedIds])
  // The dialog's rows as the list shows them now: after "Load the new numbers" each goes with its new status.
  const askRows = useMemo(() => (ask ? ask.rows.map((r) => rows.find((x) => x.id === r.id) ?? r) : []), [ask, rows])

  // ── I39 "Live · a new problem arrived": a re-read of the New list that brings a problem the page did not have ──
  const [arrivals, setArrivals] = useState<ProblemRow[]>([])
  const seenNew = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!openRows || !openNew.answer) return
    const fresh = arrivedProblems(seenNew.current, openRows)
    seenNew.current = new Set([...(seenNew.current ?? []), ...openRows.map((r) => r.id)])
    if (fresh.length) setArrivals((a) => [...fresh.filter((f) => !a.some((x) => x.id === f.id)), ...a])
  }, [openRows, openNew.answer])

  // ── I49: the scorecard's suppliers, once every list it needs is read; re-read when the problems change ──
  const scoreSuppliers = useMemo(() => (openRows && disputedRows && closedRows ? scorecardSuppliers(openRows, [...disputedRows, ...closedRows]) : null), [openRows, disputedRows, closedRows])
  const [scoreVersion, setScoreVersion] = useState(0)

  /** Moves rows from the status each one shows. One row: PATCH (409 = the banner); several: bulk-status (skips named). */
  const move = useCallback(async (picked: ProblemRow[], to: PageMove, note = ''): Promise<MoveResult> => {
    const rowsToMove = movable(picked, to)
    if (rowsToMove.length === 0 || heldRef.current) return { ok: false }
    setRunning(true)
    setConflict(null)
    try {
      if (rowsToMove.length === 1) {
        const r = rowsToMove[0]
        const body = to === 'REPORTED' ? reopenBody(r.status, note) : statusBody(r.status, to, note)
        const res = await fetch(`${getBackendUrl()}${API}/${encodeURIComponent(r.id)}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        })
        // I39 "409 · single problem moved meanwhile": the caller shows the server's sentence (a dialog keeps the note).
        if (res.status === 409) { const words = await readAnswerWords(res); refreshRef.current(); return { ok: false, conflict: words } }
        if (!res.ok) { toast(await readAnswerWords(res), 'danger'); return { ok: false } }
        toast(`${r.reason} on ${r.shipmentName}: ${PAGE_MOVE_WORDS[to].done}.`, 'success')
      } else {
        const res = await fetch(`${getBackendUrl()}${API}/bulk-status`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bulkBody(rowsToMove, to, note)),
        })
        if (!res.ok) { toast(await readAnswerWords(res), 'danger'); return { ok: false } }
        const words = bulkWords(await res.json().catch(() => null), to, new Map(rowsToMove.map((r) => [r.id, `${r.shipmentName} · ${r.reason}`])))
        toast(words.done, 'success')
        if (words.skipped) setConflict(words.skipped)
      }
      emitInvalidation({ type: 'inbound.discrepancy', meta: { count: rowsToMove.length } })
      clearSelection()
      refreshRef.current()
      setScoreVersion((v) => v + 1)
      return { ok: true }
    } catch (e) {
      toast(thrownWords(e), 'danger')
      return { ok: false }
    } finally {
      setRunning(false)
    }
  }, [toast, clearSelection])

  const act = useCallback((row: ProblemRow, to: PageMove, asks: boolean) => {
    if (asks) setAsk({ rows: [row], to })
    else void move([row], to).then((r) => { if (r.conflict) setConflict(r.conflict) })
  }, [move])

  // ── Grid ──
  const hostRef = useRef<HTMLDivElement>(null)
  const verbs = useMemo<ProblemVerbs>(() => ({ shipmentHref, act, get held() { return heldRef.current } }), [shipmentHref, act])
  const verbsRef = useRef<ProblemVerbs>(verbs)
  verbsRef.current = verbs
  const tab = tabOf(state)
  const notes = tab !== 'open'
  const columnDefs = useMemo(() => problemColumns(verbsRef, notes), [notes])
  useEffect(() => { liveApi()?.refreshCells({ columns: ['shipment', 'actions'], force: true }) }, [query, held, liveApi])

  const [density, setDensity] = useState<GridDensityName>('compact')
  useEffect(() => {
    const v = window.localStorage.getItem(DENSITY_KEY)
    if (v === 'compact' || v === 'comfortable' || v === 'spacious') setDensity(v as GridDensityName)
  }, [])
  const changeDensity = useCallback((d: GridDensityName) => {
    setDensity(d)
    try { window.localStorage.setItem(DENSITY_KEY, d) } catch { /* private mode */ }
  }, [])

  const landing = useRef(query)
  const restoring = useRef<'no' | 'first' | 'again'>('no')
  const boundBefore = useRef(false)
  const gridState = useGridState<ViewState>({
    surface: 'inbound-problems',
    baseUrl: getBackendUrl(),
    getPageState: () => {
      const { status, reason, supplier, q, sort, pageSize } = stateRef.current
      return { status, reason, supplier, q, sort, pageSize }
    },
    applyPageState: (view) => {
      if (restoring.current === 'again') return
      if (restoring.current === 'first' && !cleanLanding(landing.current)) return
      setState((q) => parseProblemsParams(serializeProblemsParams({ ...q, ...view, page: 1 })))
    },
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const [shown, setShown] = useState<string[]>([...PROBLEM_DEFAULT_COLUMNS])
  const readShown = useCallback((a: GridApi<ProblemRow>) => {
    setShown((a.getAllDisplayedColumns() ?? []).map((c) => c.getColId()).filter((id) => PROBLEM_DEFAULT_COLUMNS.includes(id)))
  }, [])
  const onGridReady = useCallback((e: GridReadyEvent<ProblemRow>) => {
    apiRef.current = e.api
    restoring.current = boundBefore.current ? 'again' : 'first'
    boundBefore.current = true
    try { bindState.current(e.api) } finally { restoring.current = 'no' }
    readShown(e.api)
  }, [readShown])
  const onColumns = useCallback((next: string[]) => {
    const a = liveApi()
    if (!a) return
    const hidden = PROBLEM_DEFAULT_COLUMNS.filter((id) => !next.includes(id))
    a.applyColumnState({ state: [...next, ...hidden].map((colId) => ({ colId, hide: hidden.includes(colId) })), applyOrder: true })
    readShown(a)
  }, [liveApi, readShown])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<ProblemRow>['onSelectionChanged']>>((e) => {
    setSelectedIds(e.api.getSelectedRows().map((r) => r.id))
  }, [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<ProblemRow>['onRowClicked']>>((e) => {
    const target = e.event?.target as HTMLElement | null
    if (target?.closest('a, button, input, [role="checkbox"]')) return
    if (e.data) openShipment(e.data.item.shipment.id)
  }, [openShipment])

  // ── Export ──
  const exportCsv = useCallback(() => {
    const picked = selected.length ? selected : rows
    if (picked.length === 0) return
    downloadCsv(csvFileName('inbound-problems', { suffix: state.status, filtered: selected.length > 0 || hasProblemFilters(state) }), toCsv(picked, CSV_COLUMNS))
    toast(`${picked.length} ${picked.length === 1 ? 'problem' : 'problems'} exported.`, 'success')
  }, [selected, rows, state, toast])

  // ── Keys ──
  const focusedRow = useCallback((): ProblemRow | null => {
    const a = liveApi()
    const cell = a?.getFocusedCell()
    return cell && a ? a.getDisplayedRowAtIndex(cell.rowIndex)?.data ?? null : null
  }, [liveApi])
  const moveFocus = useCallback((by: number) => {
    const a = liveApi()
    if (!a) return
    const count = a.getDisplayedRowCount()
    if (count === 0) return
    const cell = a.getFocusedCell()
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    a.ensureIndexVisible(index)
    a.setFocusedCell(index, cell?.column ?? 'reason')
  }, [liveApi])
  const [addOpen, setAddOpen] = useState(false)
  const dialogOpen = !!ask || addOpen || /(^|&)shipment=/.test(query)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: () => searchRef.current?.focus() },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'x', label: 'Tick the row', run: () => { const r = focusedRow(); const node = r ? liveApi()?.getRowNode(r.id) : null; node?.setSelected(!node.isSelected()) } },
    { key: 'Enter', label: 'Open the shipment', run: () => { const r = focusedRow(); if (r) openShipment(r.item.shipment.id) } },
    { key: 'Escape', label: 'Clear the ticks', run: clearSelection },
  ]
  const hints = useGridShortcuts(hostRef, shortcuts, { enabled: !dialogOpen && !narrow, fromPage: true })
  const keyHints = useMemo(() => arrivalsKeyHints(hints), [hints])

  // ── Filters ──
  const dimensions = useMemo<FilterDimension[]>(() => [
    {
      key: 'reason', label: 'Reason', kind: 'listbox', placeholder: 'Every reason',
      options: [{ value: '', label: 'Every reason' }, ...PROBLEM_REASONS.map((r) => ({ value: r.code, label: r.word }))],
      value: state.reason,
      onChange: (next) => setState((q) => ({ ...q, reason: next, page: 1 })),
    },
    {
      key: 'supplier', label: 'Supplier', kind: 'listbox', placeholder: 'Every supplier', searchable: true,
      options: [{ value: '', label: 'Every supplier' }, ...(suppliers ?? []).map((x) => ({ value: x.id, label: x.name }))],
      value: state.supplier, heldReason: suppliers === null ? 'Reading the suppliers…' : null,
      onChange: (next) => setState((q) => ({ ...q, supplier: next, page: 1 })),
    },
  ], [state.reason, state.supplier, suppliers, setState])
  const sortChip = useMemo(() => ({ options: SORT_OPTIONS, value: state.sort, onChange: (next: string) => setState((q) => ({ ...q, sort: next as ProblemSort, page: 1 })) }), [state.sort, setState])
  const filtered = hasProblemFilters(state)
  const activeCount = (state.q ? 1 : 0) + (state.reason ? 1 : 0) + (state.supplier ? 1 : 0)
  const clearAll = useCallback(() => { setSearchDraft(''); setState(clearProblemFilters) }, [setState])
  const pickStatus = useCallback((status: ProblemStatusPick) => setState((q) => ({ ...q, status, page: 1 })), [setState])

  // ── Header ──
  const liveWords = failed && updatedAt == null ? 'Not read' : liveNoteWords(updatedAt, stream.connected)
  const refreshButton = (
    <Button size="sm" variant="quiet" className={narrow ? `icon ${s.phoneIcon}` : 'icon'} touch={narrow} aria-label="Refresh" title="Refresh" onClick={refreshAll} heldReason={loading && !answer ? 'Reading…' : undefined}>
      <RefreshCw size={narrow ? 18 : 14} aria-hidden />
    </Button>
  )
  const liveNote = (
    <span className={s.live} role="status" aria-live="polite">
      <span className={s.liveDot} data-live={stream.connected ? 'true' : 'false'} aria-hidden />
      {liveWords}
    </span>
  )
  const headerActions = narrow ? (
    <>
      {refreshButton}
      <Button size="sm" variant="quiet" className={`icon ${s.phoneIcon}`} touch aria-label="Add problem" title="Add problem" onClick={() => setAddOpen(true)} heldReason={held}>
        <Plus size={18} aria-hidden />
      </Button>
    </>
  ) : (
    <>
      {liveNote}
      {refreshButton}
      <Button size="sm" variant="primary" onClick={() => setAddOpen(true)} heldReason={held}><Plus size={13} aria-hidden /> Add problem…</Button>
    </>
  )

  // ── Above the grid ──
  const tabCounts = counts ? { open: counts.open + counts.ack, disputed: counts.disputed, closed: counts.closed, all: counts.all } : null
  const tabsBar = (
    <Tabs
      ariaLabel="Problems by status"
      tabs={(narrow ? PHONE_TABS : TABS).map((t) => ({ id: t.id, label: t.label, count: tabCounts ? tabCounts[t.id] : null }))}
      active={tab}
      onChange={(id) => pickStatus(id as ProblemStatusPick)}
      size="lg"
      overflow="scroll"
      touch={narrow}
      idBase="problems"
    />
  )
  const openChips = tab === 'open' && counts && !narrow ? (
    <span className={s.chips}>
      <SegmentedControl
        ariaLabel="Which open problems"
        size="sm"
        value={state.status}
        options={[
          { value: 'open', label: `All open · ${counts.open + counts.ack}` },
          { value: 'new', label: `New · ${counts.open}` },
          { value: 'ack', label: `Acknowledged · ${counts.ack}` },
        ]}
        onChange={(v) => pickStatus(v as ProblemStatusPick)}
      />
    </span>
  ) : null
  const metrics = tiles.map((t) => ({
    label: t.label, value: withLock(t.value), hint: t.hint, title: t.status ? `Show ${t.label.toLowerCase()}` : undefined,
    onClick: t.status ? () => pickStatus(t.status!) : undefined,
    active: t.id === 'open' ? state.status === 'open' : t.id === 'disputed' ? state.status === 'disputed' : t.id === 'closed' ? state.status === 'closed' : false,
  }))
  const reasonList = (
    <div>
      <p className={s.barHead}>{narrow ? 'By reason' : 'Open problems by reason'} <span>{openRows ? `${openRows.length} open · ${stakeSaid(openStake!.cents, 'at stake')}` : 'Reading…'}</span></p>
      <BarList label="Open problems by reason" format={(n) => String(n)} items={byReason} onPick={(id) => setState((q) => ({ ...q, status: 'open', reason: q.reason === id ? '' : id, page: 1 }))} active={state.reason || null} />
    </div>
  )
  const supplierList = (
    <div>
      <p className={s.barHead}>Open problems by supplier <span>click one to filter</span></p>
      <BarList label="Open problems by supplier" format={(n) => String(n)} items={bySupplier} onPick={(id) => setState((q) => ({ ...q, status: 'open', supplier: q.supplier === id ? '' : id, page: 1 }))} active={state.supplier || null} />
    </div>
  )

  // ── Bulk ──
  const bulkMoves: PageMove[] = tab === 'closed' ? ['REPORTED'] : ['ACKNOWLEDGED', 'RESOLVED', 'DISPUTED', 'WAIVED']
  const bulkLabel = (to: PageMove, n: number) => (to === 'ACKNOWLEDGED' ? 'Acknowledge' : to === 'RESOLVED' ? `Resolve ${n}…` : to === 'DISPUTED' ? 'Dispute…' : to === 'WAIVED' ? 'Waive…' : `Reopen ${n}…`)
  const runBulk = (to: PageMove) => (to === 'ACKNOWLEDGED' ? void move(selected, to).then((r) => { if (r.conflict) setConflict(r.conflict) }) : setAsk({ rows: movable(selected, to), to }))
  const bulkActions = selected.length === 0 ? null : (
    <GridSelectionActions>
      <span className={s.bulkSum}>Selected {selectionWords(selected, total)}</span>
      {bulkMoves.map((to, i) => (
        <Button key={to} size="sm" variant={i === 0 ? 'primary' : 'secondary'} onClick={() => runBulk(to)} heldReason={held ?? moveHeld(selected, to)}>
          <SelectionLabel>{bulkLabel(to, movable(selected, to).length)}</SelectionLabel>
        </Button>
      ))}
      <Button size="sm" onClick={() => { const p = reportPick(selected); if (p.shipmentId) setReportFor({ shipmentId: p.shipmentId, supplier: p.supplier }) }} heldReason={reportPick(selected).held}><FileText size={13} aria-hidden /> <SelectionLabel>Supplier report (PDF)</SelectionLabel></Button>
      <Button size="sm" variant="link" onClick={clearSelection}>Clear</Button>
    </GridSelectionActions>
  )

  // ── States ──
  const tabTotal = tabTotalOf(state, counts)
  const readOnly = authStatus === 'authed' && !canManage
  const countWords = failed ? 'Not read' : total === null ? 'Reading…' : filtered && total === 0 && tabTotal ? `0 of ${tabTotal}` : `${total} ${total === 1 ? 'problem' : 'problems'}`
  const count = readOnly && total !== null ? `${countWords} · read only` : countWords
  const empty = emptyWords(state, filtered, tabTotal)
  const noRowsParams = useMemo(() => (filtered
    ? { title: empty.title, message: empty.hint, action: { label: 'Clear filters', onClick: clearAll } }
    : { title: empty.title, message: empty.hint }), [filtered, empty.title, empty.hint, clearAll])
  const noAccessState = <EmptyState icon={<Lock size={20} aria-hidden />} title={NO_ACCESS.title} description={NO_ACCESS.hint} />
  const readFailedState = <ReadError thing="the problems list" error={`${errorWords} Nothing was changed.`} shown={false} onRetry={refreshAll} reading={loading} />
  const emptyState = (
    <EmptyState
      icon={<AlertTriangle size={20} aria-hidden />}
      title={empty.title}
      description={empty.hint}
      action={filtered
        ? <Button variant="secondary" touch={narrow} onClick={clearAll}>Clear filters</Button>
        : state.status === 'open' || state.status === 'new' ? <Button variant="secondary" touch={narrow} onClick={() => setAddOpen(true)} heldReason={held}><Plus size={13} aria-hidden /> Add problem…</Button> : undefined}
    />
  )
  const offset = (state.page - 1) * state.pageSize
  const footer = (
    <AreaGridFooter
      offset={offset}
      pageSize={state.pageSize}
      total={total}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
      hints={narrow ? null : keyHints}
    />
  )

  const searchBox = (phone: boolean) => (
    <Input
      ref={searchRef}
      size={phone ? undefined : 'sm'}
      type="search"
      fieldClassName={phone ? s.phoneSearch : undefined}
      aria-label="Search reference, PO number, SKU or words"
      placeholder={phone ? 'Ref, PO or SKU' : 'Search ref, PO, SKU, words'}
      leadingIcon={<Search size={phone ? 15 : 13} aria-hidden />}
      value={searchDraft}
      onChange={(e) => setSearchDraft(e.target.value)}
    />
  )

  const phoneBulk = (
    <>
      <span className={s.bulkSum}>{selectionWords(selected, total)}</span>
      {bulkMoves.slice(0, 2).map((to, i) => (
        <Button key={to} touch variant={i === 0 ? 'primary' : 'secondary'} onClick={() => runBulk(to)} heldReason={held ?? moveHeld(selected, to)}>{bulkLabel(to, movable(selected, to).length)}</Button>
      ))}
    </>
  )

  return (
    <InboundFrame kind="sheet" title="Problems" subtitle={narrow ? undefined : SUBTITLE} actions={headerActions}>
      <div ref={hostRef} className={narrow ? `${s.page} ${s.phonePage}` : s.page}>
        <div className={s.above}>
          <RefreshFailedBanner thing="the problems" error={refreshFailed ? errorWords : null} at={updatedAt} onRetry={refreshAll} reading={loading} />
          <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refreshAll() }} reading={loading} />
          {readOnly && !noAccess && <ReadOnlyBanner />}
          <ArrivedBanner
            rows={arrivals}
            touch={narrow}
            onShow={() => { setArrivals([]); setSearchDraft(''); setState((q) => ({ ...clearProblemFilters(q), status: 'new', sort: 'reported', page: 1 })) }}
            onDismiss={() => setArrivals([])}
          />
          {!noAccess && <MetricStrip size="sm" metrics={narrow ? metrics.slice(0, 3) : metrics} />}
          {!noAccess && tabsBar}
          {!noAccess && openChips}
          {!noAccess && tab === 'open' && !narrow && <div className={s.bars}>{reasonList}{supplierList}</div>}
          {!noAccess && tab === 'open' && narrow && reasonList}
          {!noAccess && !narrow && <Scorecard suppliers={scoreSuppliers} version={scoreVersion} />}
        </div>

        {narrow ? (
          <>
            <ProblemCards
              rows={failed ? [] : answer ? rows : null}
              verbs={verbs}
              count={failed ? 'Not read' : total !== null ? `${total} ${state.status === 'open' ? 'open' : total === 1 ? 'problem' : 'problems'} · ${SORT_OPTIONS.find((o) => o.value === state.sort)?.label.toLowerCase()}` : undefined}
              meta={!failed ? <span className={s.phoneMeta}>{liveNote}</span> : null}
              search={searchBox(true)}
              tools={<FilterBar layout="inline" dimensions={dimensions} onClear={activeCount > 0 ? clearAll : undefined} activeCount={activeCount} />}
              state={noAccess ? noAccessState : failed ? readFailedState : answer && rows.length === 0 ? emptyState : null}
              selected={selectedIds}
              onSelect={setSelectedIds}
              actions={phoneBulk}
            />
            {answer && total !== null && total > state.pageSize && footer}
          </>
        ) : noAccess ? (
          <div className={s.stateBox}>{noAccessState}</div>
        ) : (
          <GridCard
            dock
            toolbar={(
              <GridToolbar
                count={count}
                right={(
                  <AreaToolbarEnd
                    views={gridState}
                    viewsHeldReason={checking ? CHECKING : canSaveViews ? null : SAVE_VIEWS}
                    columns={PROBLEM_COLUMN_SPECS}
                    defaultVisible={PROBLEM_DEFAULT_COLUMNS}
                    visible={shown}
                    onColumns={onColumns}
                    density={density}
                    onDensity={changeDensity}
                    onExport={exportCsv}
                    exportHeldReason={rows.length === 0 ? 'No problems to export' : null}
                  />
                )}
              >
                {bulkActions ?? (
                  <>
                    <GridSearchSlot>{searchBox(false)}</GridSearchSlot>
                    <FilterBar layout="chips" dimensions={dimensions} sort={sortChip} onClear={activeCount > 0 ? clearAll : undefined} activeCount={activeCount} />
                  </>
                )}
              </GridToolbar>
            )}
            footer={footer}
          >
            {failed ? (
              <div className={s.stateBox}>{readFailedState}</div>
            ) : answer && rows.length === 0 && !filtered ? (
              <div className={s.stateBox}>{emptyState}</div>
            ) : (
              <GridDensityProvider value={density}>
                <NexusGrid<ProblemRow>
                  key={notes ? 'notes' : 'open'}
                  fill
                  rows="media"
                  rowData={rows}
                  getRowId={ROW_ID}
                  columnDefs={columnDefs}
                  rowSelection={SELECTION}
                  initialState={gridState.initialState}
                  loading={!answer}
                  loadingOverlayComponent={GridLoadingOverlay}
                  loadingOverlayComponentParams={LOADING_PARAMS}
                  noRowsOverlayComponent={GridNoRowsOverlay}
                  noRowsOverlayComponentParams={noRowsParams}
                  suppressCellFocus={false}
                  onGridReady={onGridReady}
                  onSelectionChanged={onSelectionChanged}
                  onRowClicked={onRowClicked}
                />
              </GridDensityProvider>
            )}
          </GridCard>
        )}
      </div>

      {ask && (
        <MoveDialog
          rows={askRows}
          to={ask.to}
          held={held}
          conflict={askConflict}
          onReload={() => { setAskConflict(null); refreshAll() }}
          onClose={() => { setAsk(null); setAskConflict(null) }}
          onSend={async (to, note) => {
            const r = await move(askRows, to, note)
            if (r.ok) setAsk(null)
            else if (r.conflict) setAskConflict(r.conflict)
          }}
        />
      )}
      {reportFor && <SupplierReport shipmentId={reportFor.shipmentId} supplierName={reportFor.supplier} onClose={() => setReportFor(null)} />}
      {addOpen && <AddProblemPicker onClose={() => setAddOpen(false)} onPick={(id) => { setAddOpen(false); openShipment(id) }} />}
    </InboundFrame>
  )
}

/**
 * Resolve… / Dispute… / Waive… / Reopen… over one or more problems (boards I35, I36, I37). Resolve asks how it ended
 * (Resolved = the supplier made it good · Waived = we let it go). A dispute and a waive need a note. A reopen can say why: the
 * reason stands in the history of the problem, and every earlier note stays there too.
 */
function MoveDialog({ rows, to: first, held, conflict, onReload, onClose, onSend }: {
  rows: ProblemRow[]; to: PageMove; held: string | null; conflict: string | null; onReload: () => void; onClose: () => void
  onSend: (to: PageMove, note: string) => Promise<void>
}) {
  const [to, setTo] = useState<PageMove>(first)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const words = PAGE_MOVE_WORDS[to]
  const n = rows.length
  const sum = stakeOf(rows)
  const suppliers = Array.from(new Set(rows.map((r) => r.supplier).filter(Boolean)))
  const missing = words.note === 'required' && !note.trim()
  const things = `${n} ${n === 1 ? 'problem' : 'problems'}`
  const title = to === 'DISPUTED' ? `Dispute ${things} with the supplier` : to === 'REPORTED' ? `Reopen ${things}` : `${first === 'RESOLVED' ? 'Resolve' : words.verb} ${things}`
  const subtitle = to === 'REPORTED'
    ? 'It goes back to Open and counts again in the tiles'
    : `${euros(sum.cents)}${suppliers.length ? ` · ${suppliers.length === 1 ? 'with' : 'with'} ${suppliers.join(' and ')}` : ''}`
  const go = async () => {
    if (missing || busy) return
    setBusy(true)
    await onSend(to, note)
    setBusy(false)
  }
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={title}
      subtitle={subtitle}
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void go()} heldReason={held ?? (busy ? 'Working…' : missing ? 'Write the note first.' : null)}>
            {to === 'DISPUTED' ? 'Mark disputed' : to === 'REPORTED' ? 'Reopen' : `${words.verb} ${n}`}
          </Button>
        </>
      )}
    >
      <div className={s.dialog}>
        {conflict && (
          <Banner tone="warning" title={conflict} action={<Button size="sm" variant="secondary" onClick={onReload}>Load the new numbers</Button>}>
            Your note was not saved; it is still in the box. Load the new numbers, then save again.
          </Banner>
        )}
        <ul className={s.dialogList}>{rows.map((r) => <li key={r.id}>{rowLine(r)}</li>)}</ul>
        {first === 'RESOLVED' && (
          <div role="radiogroup" aria-label="How it ended" className={s.dialog}>
            <span className={s.barHead}>How it ended <span>Resolved = the supplier made it good. Waive = we let it go.</span></span>
            <RadioCard name="ended" value="RESOLVED" checked={to === 'RESOLVED'} selected={to === 'RESOLVED'} onChange={() => setTo('RESOLVED')} title="Resolved" description="Credit note, replacement or refund" />
            <RadioCard name="ended" value="WAIVED" checked={to === 'WAIVED'} selected={to === 'WAIVED'} onChange={() => setTo('WAIVED')} title="Waived" description="No claim: a note says why" />
          </div>
        )}
        {to === 'DISPUTED' && (
          <p className={s.info}><b>Nexus does not tell the supplier.</b> It keeps the dispute and its note. Send the supplier report (PDF) from your own mail, or write to the supplier in the messages of the order.</p>
        )}
        {to === 'REPORTED' && n === 1 && rows[0].steps.some((x) => x.note) && (
          <div>
            <p className={s.barHead}>What was written before <span>it stays</span></p>
            <ul className={s.dialogList}>{rows[0].steps.filter((x) => x.note).map((x) => <li key={x.id}>{x.what}: {x.note}</li>)}</ul>
          </div>
        )}
        {to === 'REPORTED' ? (
          <Field label="Why is it open again? (optional)" hint="It stands in the history of each problem, with the time. The earlier notes stay.">
            <Textarea data-autofocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} limit={2000} />
          </Field>
        ) : (
          <Field label={words.note === 'required' ? 'Resolution note *' : 'Resolution note (optional)'} hint="Saved on each problem with the time; it shows in Closed and on the shipment's Problems tab. Earlier notes stay in its history.">
            <Textarea data-autofocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} limit={2000} />
          </Field>
        )}
        <p className={s.muted}>Each problem is moved from the status you see now. If someone moved one meanwhile, it is skipped and named; the others go through.</p>
      </div>
    </Modal>
  )
}

/** Add problem…: a problem belongs to a shipment; pick it, and its window's Problems tab adds it (the one write path). */
function AddProblemPicker({ onClose, onPick }: { onClose: () => void; onPick: (shipmentId: string) => void }) {
  const [list, setList] = useState<Array<{ id: string; name: string }> | null>(null)
  const [picked, setPicked] = useState('')
  useEffect(() => {
    let live = true
    fetch(`${getBackendUrl()}/api/fulfillment/inbound?page=1&pageSize=200&sortBy=updatedAt&sortDir=desc&status=${encodeURIComponent(OPEN_STATUSES.join(','))}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { items?: Array<{ id: string; reference?: string | null; purchaseOrder?: { poNumber?: string | null; supplier?: { name?: string | null } | null } | null; supplier?: { name?: string | null } | null }> } | null) => {
        if (!live) return
        const items = (b?.items ?? []).map((x) => ({
          id: x.id,
          name: [x.reference?.trim() || (x.purchaseOrder?.poNumber ? `Expected from ${x.purchaseOrder.poNumber}` : 'Shipment'), x.purchaseOrder?.supplier?.name ?? x.supplier?.name].filter(Boolean).join(' · '),
        }))
        setList(items)
        setPicked(items[0]?.id ?? '')
      })
      .catch(() => { if (live) setList([]) })
    return () => { live = false }
  }, [])
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Add a problem"
      subtitle="A problem belongs to a shipment: pick it, then add the problem on its Problems tab."
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => onPick(picked)} heldReason={list === null ? 'Reading the shipments…' : picked ? null : 'No shipment to pick'}>Open its Problems tab</Button>
        </>
      )}
    >
      <div className={s.dialog}>
      <Field label="Shipment" htmlFor="add-problem-shipment">
        <Select id="add-problem-shipment" data-autofocus value={picked} onChange={(e) => setPicked(e.target.value)}>
          {list === null ? <option value="">Reading…</option> : list.length === 0 ? <option value="">No shipments</option> : null}
          {(list ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>
      </Field>
      <p className={s.muted}>The shipment opens over this list. Close it to come back here.</p>
      <Link href={INBOUND_ROOT} className={s.muted}>Or find it in Arrivals</Link>
      </div>
    </Modal>
  )
}
