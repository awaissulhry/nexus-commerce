'use client'

/**
 * ISR v2 IN-2 — Inbound › Arrivals (`/fulfillment/inbound`, boards I01 Expected · I02 Receiving · I03 In transit · I04 Done
 * · I05 All · I07 Late). A sheet page in the Inbound frame (IN-1): the shell draws the flow strip, whose nodes ARE the stage
 * switch (`?stage=`, `?late=1`); this page draws the rest.
 *
 *   Header        "Arrivals" + subtitle; right: the live note "Updated 10:42 · live" + Refresh (Addendum 1), the scan box
 *                 (PO, reference, tracking, SKU: one match opens the shipment, else the words search All stages), Receive
 *                 and New inbound
 *   Above grid    the Arriving bar (ETA parts; Late = the strip's Late filter) beside the Today bar (GET …/inbound/kpis)
 *   Toolbar       search · Type · Warehouse · Supplier · ETA (· Status on All) · Sort · Clear · Trash · n | Views · Columns ·
 *                 Export CSV; ticks → bulk bar: Mark arrived · Mark in transit · Move to trash… · Cancel… · Clear (`bulkStatus`:
 *                 one request for each shipment, at the version its row showed; the units are counted one shipment at a time,
 *                 on the Receive desk); in Trash: Restore n
 *   Grid          `arrivalsColumns`; a row (or Enter) opens the shipment (`?shipment=<id>`); its chevron opens its product lines
 *                 as rows in the same columns (look/TABLE-RULES.md)
 *   Footer        the ONE area footer "1–25 of 63" · pager · 25/50/100/200 · "?" keys
 *   States        loading (grid overlay) · empty per stage · "No shipments match" + Clear filters · read failed (ReadError,
 *                 Try again) · refresh failed (RefreshFailedBanner)
 *
 * Everything the list shows is in the address (inboundParams: stage, status, late, trash, q, view, warehouse, supplier, eta,
 * type, sort, page, pageSize), so a reload, a bookmark or a shared link opens the same list. Live: the inbound event
 * stream + a 30 s poll + a read on focus (useAreaLive).
 *
 * `?shipment=` opens THE shipment window (IN-5), mounted once in InboundShell; this page publishes its rows for the window's
 * ▲▼ (`_window/shipmentList`). `?new=1` opens New inbound (IN-4, `_create/NewInboundDialog`); made, its window opens.
 * Until the receive desk (IN-7) takes it, Receive opens the old scan receive.
 *
 * X07 (FBA v3, Lane S): the urgent tag beside the type tag (`_lib/UrgentTag`), the "Urgent n" chip FIRST in the filter row
 * (`?urgent=1`; n = one more list read with urgent=1, pageSize=1), "Urgent first, then ETA" in Sort (default stays ETA), and
 * a read on `supply.status_changed` (lane F's useSupplyStatusChanged). Supply status off / failed (`urgentRead`): its
 * words in a banner, the chip without a number (never a made-up 0).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { ArchiveRestore, Ban, Inbox, Lock, PackageCheck, Plus, RefreshCw, ScanLine, Search, Trash2, Truck } from 'lucide-react'
import { Banner, EmptyState, Modal, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, NexusGrid, SelectionLabel,
  csvFileName, downloadCsv, toCsv, useGridShortcuts, useGridState,
  type GridApi, type GridDensityName, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { usePageRouter } from '../../_area/pageRouter'
import { workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { useSupplyStatusChanged } from '../../_area/supply/useSupplyLive'
import { parseWindowParam, withWindow } from '../../_area/window/windowParam'
import { PURGE_HELD, PURGE_PERMISSION, needsPermission } from '../../_lib/heldWords'
import { readAnswerWords, thrownWords } from '../../_lib/readErrorWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { childRowSelection, useChildRows } from '../../_ui/table/useChildRows'
import { NewInboundDialog } from '../_create/NewInboundDialog'
import { usePublishShipmentList, type ShipmentList } from '../_window/shipmentList'
import {
  ETA_PARTS, INBOUND_STATUSES, OPEN_GROUP, OPEN_STATUSES, SHIPMENT_WINDOW, arrivalsApiQuery, hasLegacyArrivalsKeys, parseArrivalsParams, receiveHref,
  serializeArrivalsParams, type ArrivalsParams, type ArrivalsSort, type EtaPart, type InboundTypeFilter, type StatusPick,
} from '../_lib/inboundParams'
import { INBOUND_ROOT } from '../_lib/inboundRoutes'
import { urgentChipLabel, urgentReadOf, urgentReadWords } from '../_lib/urgentModel'
import { InboundFrame } from '../_shell/InboundShell'
import { qcHref as qcPage } from '../_qc/qcModel'
import { ArrivalsBars } from './ArrivalsBars'
import { ArrivalsCards } from './ArrivalsCards'
import { BulkStatusDialog } from './BulkStatusDialog'
import { ARRIVALS_COLUMN_SPECS, ARRIVALS_DEFAULT_COLUMNS, arrivalsColumns, type ArrivalVerbs } from './arrivalsColumns'
import {
  ARRIVALS_CSV_COLUMNS, ARRIVALS_SORT_OPTIONS, ETA_PART_WORDS, STATUS_WORDS, TYPE_WORDS, arrivalsKeyHints, arrivingSelected,
  clearArrivalsFilters, countWords, emptyWords, hasArrivalsFilters, hasLines, isLineRow, kpisFrom, lineRows, linesWords, liveNoteWords,
  pressArriving, senderWords, shipmentOf, shipmentTitle, trashKeptWords, trashSplit, type ArrivalRow, type ArrivalSheetRow, type ArrivalsAnswer,
} from './arrivalsModel'
import {
  NO_ACCESS, PHONE_CARDS, PURGE_WORD, binAnswerOf, filteredWords, isNoAccess, moreCardsWords, purgeBlock, purgeKeptWords, readErrorOf,
  refusedSentence,
} from './arrivalsExtras'
import { MOVE_WORDS, NO_ANSWER, moveAnswer, moveAsks, moveBody, moveHeld, moveSplit, type BulkMove, type MoveOutcome, type MoveSplit } from './bulkStatus'
import { useOldViewsOnce } from './useOldViewsOnce'
import s from './arrivals.module.css'

const SEARCH_DEBOUNCE_MS = 300
/** The filters behind "More filters" on the desktop toolbar (board X07). */
const FOLDED = new Set(['warehouse', 'supplier', 'eta'])
const STAGE_NAME: Record<ArrivalsParams['stage'], string> = { expected: 'Expected', 'in-transit': 'In transit', receiving: 'Receiving', done: 'Done', all: 'All' }
const LIST_PATH = '/api/fulfillment/inbound'
const KPIS_PATH = '/api/fulfillment/inbound/kpis'
const EVENTS: InvalidationType[] = ['inbound.created', 'inbound.updated', 'inbound.received', 'inbound.discrepancy', 'inbound.cancelled']
const MANAGE = needsPermission('Manage inbound', 'change inbound shipments')
const CHECKING = 'Checking your access…'
const WORKING = 'Working…'
const SAVE_VIEWS = needsPermission('Edit products', 'save views')
const SCAN_PLACEHOLDER = 'Scan PO, reference, tracking or SKU'
const SEARCH_PLACEHOLDER = 'Search ref, PO, SKU, tracking'
const DENSITY_KEY = 'inbound.arrivals.density'
const PO_LIST = '/fulfillment/replenishment/purchase-orders'
const SUBTITLE = 'Deliveries we expect from suppliers and from our own manufacturing'

const rowIdOf = (r: ArrivalSheetRow) => r.id
/** Every bulk action takes shipments: a line has no tick box (look/TABLE-RULES.md, rule 6). */
const SELECTION = childRowSelection<ArrivalSheetRow>({ selectAll: 'currentPage', canTick: (r) => !isLineRow(r) }) as NexusGridProps<ArrivalSheetRow>['rowSelection']
const LOADING_PARAMS = { rows: 6 }
const REF_COLUMNS = ['shipment', 'flags', 'actions']

/**
 * What a saved view keeps: the filters, never the page, an open shipment or the trash (board I07b). X07 `urgent` is optional:
 * views saved before it (and the old page's, `oldViews`) have none, and they open with the Urgent chip off.
 */
type ViewState = Pick<ArrivalsParams, 'stage' | 'statuses' | 'sort' | 'late' | 'q' | 'warehouse' | 'supplier' | 'eta' | 'type' | 'pageSize'> & { urgent?: boolean }

/** Receive (and the phone's scan icon) opens the Receive desk: a scan there finds its open line on any shipment (I20). */
const RECEIVE_DESK = receiveHref()

/** The filters a landing address names: a saved view or the remembered state may apply only on a clean address. */
const cleanLanding = (query: string) => serializeArrivalsParams(parseArrivalsParams(query)) === ''

export default function ArrivalsClient() {
  return (
    <ToastProvider>
      <Arrivals />
    </ToastProvider>
  )
}

function Arrivals() {
  const router = usePageRouter()
  const search = useSearchParams()
  const business = workspaceFromPath(usePathname() ?? '/')
  const { toast } = useToast()
  const narrow = useNarrow()
  const { status: authStatus, has } = useAuth()
  const checking = authStatus === 'loading'
  const canManage = authStatus !== 'authed' || has('inbound.manage')
  const canSaveViews = authStatus !== 'authed' || has('products.edit')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseArrivalsParams(query), [query])
  const stateRef = useRef(state)
  stateRef.current = state
  const queryRef = useRef(query)
  queryRef.current = query
  const go = useCallback((qs: string) => router.replace(qs ? `${INBOUND_ROOT}?${qs}` : INBOUND_ROOT, { scroll: false }), [router])
  const setState = useCallback((update: (q: ArrivalsParams) => ArrivalsParams) => {
    go(serializeArrivalsParams(update(stateRef.current), queryRef.current))
  }, [go])

  // Old keys (the 12-09 page, the PO page's ?shipmentId=) are rewritten once to the new spelling.
  const win = parseWindowParam(SHIPMENT_WINDOW, query)
  useEffect(() => {
    let qs = query
    if (hasLegacyArrivalsKeys(qs)) qs = serializeArrivalsParams(parseArrivalsParams(qs), qs)
    if (win.legacy?.value && !win.id) qs = withWindow(SHIPMENT_WINDOW, qs, win.legacy.value)
    if (qs !== query) go(qs)
  }, [query, win.id, win.legacy?.value, go])
  const openId = win.id ?? win.legacy?.value ?? null

  // ── Reads: the list (live), the bars (kpis), the trash count, the filter lists ──
  const listUrl = `${LIST_PATH}?${arrivalsApiQuery(state)}`
  // The list's own live read (the inbound stream + a 30 s poll + focus), as useAreaLive, with the server's words kept for
  // the states (I08: "Nexus answered 503.", a 403 = no permission). NEED lane S: useAreaLive to expose its `error`.
  const stream = useInboundEvents()
  const poll = usePolledList<ArrivalsAnswer>({ url: listUrl, intervalMs: 30_000, invalidationTypes: EVENTS })
  const list = {
    data: poll.data, updatedAt: poll.lastFetchedAt, live: stream.connected, loading: poll.loading, refresh: poll.refetch,
    refreshFailed: poll.error !== null && poll.data !== null, readFailed: poll.error !== null && poll.data === null,
  }
  const readError = readErrorOf(poll.error)
  // usePolledList keeps the last answer while a new address is read: rows of another filter are never shown as this one's.
  const [shownUrl, setShownUrl] = useState<string | null>(null)
  const listUrlRef = useRef(listUrl)
  listUrlRef.current = listUrl
  useEffect(() => { if (list.data) setShownUrl(listUrlRef.current) }, [list.data])
  const answer = list.data && shownUrl === listUrl ? list.data : null
  const rows = useMemo(() => answer?.items ?? [], [answer])
  const total = answer?.total ?? null
  // The window's ▲▼ walk this page's rows in the order shown, named after the tab ("Receiving · 3 of 22", Addendum 1).
  const shownList = useMemo<ShipmentList | null>(() => (answer ? {
    name: state.trash ? 'Trash' : STAGE_NAME[state.stage],
    rows: answer.items.map((r) => ({ id: r.id, title: shipmentTitle(r), sender: senderWords(r) })),
    offset: (answer.page - 1) * answer.pageSize, total: answer.total,
  } : null), [answer, state.trash, state.stage])
  usePublishShipmentList(shownList)
  // Nothing of this address on screen and its read failed (an older answer of another filter does not count).
  const failed = list.readFailed || (list.refreshFailed && !answer)
  const noAccess = failed && isNoAccess(readError)
  const errorWords = readError?.words ?? 'Nexus did not answer.'

  const kpisLive = useAreaLive<unknown>({ url: KPIS_PATH, stream: 'none', invalidationTypes: EVENTS, intervalMs: 60_000 })
  const kpis = useMemo(() => (kpisLive.data ? kpisFrom(kpisLive.data) : null), [kpisLive.data])
  const trashLive = useAreaLive<{ total?: number }>({ url: `${LIST_PATH}?deleted=true&page=1&pageSize=1`, stream: 'none', invalidationTypes: EVENTS, intervalMs: 0 })
  const trashCount = typeof trashLive.data?.total === 'number' ? trashLive.data.total : null
  // X07 — the Urgent chip's number: the same list with urgent=1 (every page; the server counts), one row asked for. The
  // supply status off or failed → the server ignored urgent=1 (urgentRead says why): no number, never its total.
  const urgentUrl = `${LIST_PATH}?${arrivalsApiQuery({ ...state, urgent: true, sort: 'eta', page: 1, pageSize: 1 })}`
  const urgentLive = useAreaLive<{ total?: number; urgentRead?: unknown }>({ url: urgentUrl, stream: 'none', invalidationTypes: EVENTS, intervalMs: 60_000 })
  const urgentNote = urgentReadOf(answer) ?? urgentReadOf(urgentLive.data)
  const urgentCount = !urgentNote && urgentLive.data && !urgentReadOf(urgentLive.data) && typeof urgentLive.data.total === 'number' ? urgentLive.data.total : null

  const [warehouses, setWarehouses] = useState<Array<{ id: string; code: string; name: string }> | null>(null)
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }> | null>(null)
  useEffect(() => {
    let live = true
    fetch(`${getBackendUrl()}/api/fulfillment/warehouses`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).then((b) => { if (live) setWarehouses(b?.items ?? []) }).catch(() => { if (live) setWarehouses([]) })
    fetch(`${getBackendUrl()}/api/fulfillment/suppliers?activeOnly=true`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).then((b) => { if (live) setSuppliers(b?.items ?? []) }).catch(() => { if (live) setSuppliers([]) })
    return () => { live = false }
  }, [])

  const refreshList = poll.refetch
  const refreshAll = useCallback(() => { refreshList(); kpisLive.refresh(); trashLive.refresh(); urgentLive.refresh() }, [refreshList, kpisLive, trashLive, urgentLive])
  const refreshRef = useRef(refreshAll)
  refreshRef.current = refreshAll
  // X07 — a SKU's supply status changed (lane F's live hint): the tags, the Urgent number and the urgent order read again.
  useSupplyStatusChanged({ enabled: !noAccess, onEvent: () => { refreshList(); urgentLive.refresh() } })

  // ── Search (debounced into the address) ──
  const [searchDraft, setSearchDraft] = useState(state.q)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => { setSearchDraft((d) => (d.trim() === state.q ? d : state.q)) }, [state.q])
  useEffect(() => {
    if (searchDraft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: searchDraft.trim(), page: 1 })), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [searchDraft, setState])

  // ── The shipment over the list (`?shipment=`) ──
  const shipmentHref = useCallback((id: string) => {
    const qs = withWindow(SHIPMENT_WINDOW, queryRef.current, id)
    return `${INBOUND_ROOT}?${qs}`
  }, [])
  const openShipment = useCallback((id: string) => go(withWindow(SHIPMENT_WINDOW, queryRef.current, id)), [go])
  const qcHref = qcPage()

  // ── Grid ──
  const hostRef = useRef<HTMLDivElement>(null)
  const apiRef = useRef<GridApi<ArrivalSheetRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const restoreRef = useRef<(row: ArrivalRow) => void>(() => {})
  const purgeRef = useRef<(row: ArrivalRow) => void>(() => {})
  const heldRef = useRef<string | null>(null)
  const purgeHeldRef = useRef<string | null>(null)
  const verbs = useMemo<ArrivalVerbs>(() => ({
    shipmentHref, open: openShipment, qcHref, scoped: (href) => workspaceHref(business, href), trash: state.trash, mayReceive: canManage,
    restore: (row) => restoreRef.current(row), purge: (row) => purgeRef.current(row), get held() { return heldRef.current }, get purgeHeld() { return purgeHeldRef.current },
  }), [shipmentHref, openShipment, qcHref, business, state.trash, canManage])
  const verbsRef = useRef<ArrivalVerbs>(verbs)
  verbsRef.current = verbs
  const done = state.stage === 'done'
  // All and Done show closed rows: Status carries the pill and its "Closed short −n" tag (boards I04, I05).
  const closedRows = done || state.stage === 'all'
  // A shipment opens to its product lines (they come with the list). A phone draws the first cards only.
  const [allCards, setAllCards] = useState(false)
  useEffect(() => { setAllCards(false) }, [listUrl])
  const cardRows = useMemo(() => (allCards ? rows : rows.slice(0, PHONE_CARDS)), [allCards, rows])
  const tree = useChildRows<ArrivalSheetRow>({
    rows: narrow ? cardRows : rows, rowId: rowIdOf, hasChildren: hasLines, childrenOf: lineRows, linesWords, nameOf: (r) => shipmentTitle(shipmentOf(r)),
  })
  const { control } = tree
  const columnDefs = useMemo(() => arrivalsColumns(verbsRef, control, done, closedRows, state.trash), [control, done, closedRows, state.trash])
  useEffect(() => { liveApi()?.refreshCells({ columns: REF_COLUMNS, force: true }) }, [query, state.trash, liveApi])

  const [density, setDensity] = useState<GridDensityName>('compact')
  useEffect(() => {
    const v = window.localStorage.getItem(DENSITY_KEY)
    if (v === 'compact' || v === 'comfortable' || v === 'spacious') setDensity(v as GridDensityName)
  }, [])
  const changeDensity = useCallback((d: GridDensityName) => {
    setDensity(d)
    try { window.localStorage.setItem(DENSITY_KEY, d) } catch { /* private mode: the choice lasts this visit */ }
  }, [])

  const landing = useRef(query)
  const restoring = useRef<'no' | 'first' | 'again'>('no')
  const boundBefore = useRef(false)
  const gridState = useGridState<ViewState>({
    surface: 'inbound-arrivals',
    baseUrl: getBackendUrl(),
    getPageState: () => {
      const { stage, statuses, sort, late, urgent, q, warehouse, supplier, eta, type, pageSize } = stateRef.current
      return { stage, statuses, sort, late, urgent, q, warehouse, supplier, eta, type, pageSize }
    },
    // A view's filters go back through the address parser (a bad value cannot get in). The default view and the
    // remembered state apply once, on a clean address only: a deep link always wins (kept from the old page).
    applyPageState: (view) => {
      if (restoring.current === 'again') return
      if (restoring.current === 'first' && !cleanLanding(landing.current)) return
      setState((q) => parseArrivalsParams(serializeArrivalsParams({ ...q, ...view, urgent: view.urgent ?? false, trash: false, page: 1, newInbound: false })))
    },
  })
  // The old Inbound page's saved views become Arrivals views on the first visit (IN-15, lead ruling 507).
  useOldViewsOnce(getBackendUrl(), authStatus === 'authed' && canSaveViews, gridState)
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const [shown, setShown] = useState<string[]>([...ARRIVALS_DEFAULT_COLUMNS])
  const readShown = useCallback((api: GridApi<ArrivalSheetRow>) => {
    setShown((api.getAllDisplayedColumns() ?? []).map((c) => c.getColId()).filter((id) => ARRIVALS_DEFAULT_COLUMNS.includes(id)))
  }, [])
  const onGridReady = useCallback((e: GridReadyEvent<ArrivalSheetRow>) => {
    apiRef.current = e.api
    restoring.current = boundBefore.current ? 'again' : 'first'
    boundBefore.current = true
    try { bindState.current(e.api) } finally { restoring.current = 'no' }
    readShown(e.api)
  }, [readShown])
  const onColumns = useCallback((next: string[]) => {
    const api = liveApi()
    if (!api) return
    const hidden = ARRIVALS_DEFAULT_COLUMNS.filter((id) => !next.includes(id))
    api.applyColumnState({ state: [...next, ...hidden].map((colId) => ({ colId, hide: hidden.includes(colId) })), applyOrder: true })
    readShown(api)
  }, [liveApi, readShown])

  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<ArrivalSheetRow>['onSelectionChanged']>>((e) => {
    setSelectedIds(e.api.getSelectedRows().map((r) => r.id))
  }, [])
  const clearSelection = useCallback(() => { setSelectedIds([]); liveApi()?.deselectAll() }, [liveApi])
  useEffect(() => { clearSelection() }, [listUrl, clearSelection])
  const selected = useMemo(() => rows.filter((r) => selectedIds.includes(r.id)), [rows, selectedIds])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<ArrivalSheetRow>['onRowClicked']>>((e) => {
    const target = e.event?.target as HTMLElement | null
    if (target?.closest('a, button, input, [role="checkbox"]')) return
    if (e.data) openShipment(shipmentOf(e.data).id)
  }, [openShipment])

  // ── Move to trash (I02) / Restore / Delete permanently (I06) ──
  const [running, setRunning] = useState(false)
  const [trashAsk, setTrashAsk] = useState<ArrivalRow[] | null>(null)
  const [purgeAsk, setPurgeAsk] = useState<ArrivalRow[] | null>(null)
  const [purgeTyped, setPurgeTyped] = useState('')
  // A write the server refused or partly kept (a 409, or shipments that received stock meanwhile): ONE banner (I08).
  const [conflict, setConflict] = useState<string | null>(null)
  const held = !canManage ? MANAGE : checking ? CHECKING : running ? WORKING : undefined
  // Deleting for good is its own right; the API refuses it to everybody else.
  const purgeHeld = held ?? (authStatus !== 'authed' || has(PURGE_PERMISSION) ? undefined : PURGE_HELD)
  heldRef.current = held ?? null
  purgeHeldRef.current = purgeHeld ?? null
  useEffect(() => { liveApi()?.refreshCells({ columns: ['actions'], force: true }) }, [held, purgeHeld, canManage, liveApi])
  const flipBin = useCallback(async (verb: 'bulk-soft-delete' | 'bulk-restore' | 'bulk-hard-delete', picked: ArrivalRow[]) => {
    if (picked.length === 0) return
    setRunning(true)
    setConflict(null)
    try {
      const res = await fetch(`${getBackendUrl()}${LIST_PATH}/${verb}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: picked.map((r) => r.id) }),
      })
      if (res.status === 409) { setConflict(await readAnswerWords(res)); return }
      if (!res.ok) { toast(await readAnswerWords(res), 'danger'); return }
      const answer = binAnswerOf(await res.json().catch(() => null))
      const n = answer.changed
      const things = (k: number) => `${k} ${k === 1 ? 'shipment' : 'shipments'}`
      if (verb === 'bulk-soft-delete') {
        const names = new Map(picked.map((r) => [r.id, shipmentTitle(r)]))
        const sentence = refusedSentence(answer.refused, n, names)
        if (sentence) setConflict(sentence)
        else if (n > 0) toast(`${things(n)} moved to trash.`, 'success')
      } else if (verb === 'bulk-restore') {
        if (n > 0) toast(`${things(n)} restored.`, 'success')
        if (n < picked.length) toast(`${things(picked.length - n)} had already left the trash.`, 'warning')
      } else {
        if (n > 0) toast(`${things(n)} deleted permanently.`, 'success')
        const kept = purgeKeptWords(picked.length, answer)
        if (kept) toast(kept, 'warning')
      }
      if (n > 0) emitInvalidation({ type: 'inbound.updated', meta: { count: n } })
      clearSelection()
      refreshRef.current()
    } catch (e) {
      toast(thrownWords(e), 'danger')
    } finally {
      setRunning(false)
    }
  }, [toast, clearSelection])
  // ── One new status for the ticked shipments: one request each, so one that cannot move never stops the others ──
  const [moveAsk, setMoveAsk] = useState<{ to: BulkMove; split: MoveSplit } | null>(null)
  const moveMany = useCallback(async (to: BulkMove, picked: readonly ArrivalRow[], reason?: string) => {
    if (picked.length === 0) return
    setRunning(true)
    setConflict(null)
    const outcomes: MoveOutcome[] = []
    for (const row of picked) {
      try {
        const res = await fetch(`${getBackendUrl()}${LIST_PATH}/${encodeURIComponent(row.id)}/transition`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(moveBody(row, to, reason)),
        })
        outcomes.push({ row, refused: res.ok ? null : await readAnswerWords(res) })
      } catch {
        outcomes.push({ row, refused: NO_ANSWER })
      }
    }
    const answer = moveAnswer(to, outcomes)
    if (answer.refused) setConflict(answer.refused)
    if (answer.done) toast(answer.done, 'success')
    emitInvalidation({ type: to === 'CANCELLED' ? 'inbound.cancelled' : 'inbound.updated', meta: { count: outcomes.length } })
    clearSelection()
    refreshRef.current()
    setRunning(false)
  }, [toast, clearSelection])
  const askMove = (to: BulkMove) => {
    const split = moveSplit(selected, to)
    if (moveAsks(split, to)) setMoveAsk({ to, split })
    else void moveMany(to, split.go)
  }
  const moveButton = (to: BulkMove) => ({ onClick: () => askMove(to), heldReason: held ?? moveHeld(moveSplit(selected, to), to) ?? undefined })
  restoreRef.current = (row) => { void flipBin('bulk-restore', [row]) }
  purgeRef.current = (row) => { setPurgeTyped(''); setPurgeAsk([row]) }

  // ── Export ──
  const exportCsv = useCallback(() => {
    const picked = selected.length ? selected : rows
    if (picked.length === 0) return
    downloadCsv(csvFileName('inbound-arrivals', { suffix: state.trash ? 'trash' : state.late ? 'late' : state.stage, filtered: selected.length > 0 || hasArrivalsFilters(state) }), toCsv(picked, ARRIVALS_CSV_COLUMNS))
    toast(`${picked.length} ${picked.length === 1 ? 'shipment' : 'shipments'} exported.`, 'success')
  }, [selected, rows, state, toast])

  // ── Keys (one info icon in the footer) ──
  const focusedRow = useCallback((): ArrivalSheetRow | null => {
    const api = liveApi()
    const cell = api?.getFocusedCell()
    return cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data ?? null : null
  }, [liveApi])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    if (!api) return
    const count = api.getDisplayedRowCount()
    if (count === 0) return
    const cell = api.getFocusedCell()
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'shipment')
  }, [liveApi])
  const dialogOpen = !!openId || state.newInbound || !!trashAsk || !!purgeAsk || !!moveAsk
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: () => searchRef.current?.focus() },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'x', label: 'Tick the row', run: () => { const r = focusedRow(); const node = r && !isLineRow(r) ? liveApi()?.getRowNode(r.id) : null; node?.setSelected(!node.isSelected()) } },
    { key: 'Enter', label: 'Open the shipment', run: () => { const r = focusedRow(); if (r) openShipment(shipmentOf(r).id) } },
    { key: 'Escape', label: 'Clear the ticks', run: clearSelection },
  ]
  const hints = useGridShortcuts(hostRef, shortcuts, { enabled: !dialogOpen && !narrow, fromPage: true })
  const names = useMemo(() => ({
    warehouses: new Map((warehouses ?? []).map((w) => [w.id, w.code])),
    suppliers: new Map((suppliers ?? []).map((x) => [x.id, x.name])),
  }), [warehouses, suppliers])
  const keyHints = useMemo(() => arrivalsKeyHints(hints), [hints])

  // ── Filters ──
  const typeCounts = kpis?.typeCounts
  const statusCounts = kpis?.statusCounts
  const dimensions = useMemo<FilterDimension[]>(() => {
    const dims: FilterDimension[] = [
      // X07: Urgent first in the row (a toggle chip: pressed = ?urgent=1).
      {
        key: 'urgent', label: urgentChipLabel(urgentCount), kind: 'toggle', value: state.urgent,
        onChange: (next) => setState((q) => ({ ...q, urgent: next, page: 1 })),
      },
      {
        key: 'type', label: 'Type', kind: 'listbox', placeholder: 'All types',
        options: [{ value: '', label: 'All types' }, ...(['SUPPLIER', 'MANUFACTURING', 'TRANSFER', 'FBA'] as const).map((t) => ({ value: t, label: TYPE_WORDS[t], count: typeCounts?.[t] }))],
        value: state.type[0] ?? '',
        onChange: (next) => setState((q) => ({ ...q, type: next ? [next as InboundTypeFilter] : [], page: 1 })),
      },
      {
        key: 'warehouse', label: 'Warehouse', kind: 'multiselect', allLabel: 'All warehouses',
        options: (warehouses ?? []).map((w) => ({ value: w.id, label: w.code, searchText: `${w.code} ${w.name}` })),
        value: state.warehouse, heldReason: warehouses === null ? 'Reading the warehouses…' : warehouses.length === 0 ? 'No warehouses to pick' : null,
        onChange: (next) => setState((q) => ({ ...q, warehouse: [...next], page: 1 })),
      },
      {
        key: 'supplier', label: 'Supplier', kind: 'multiselect', allLabel: 'All suppliers', searchable: true,
        options: [{ value: 'own', label: 'Own manufacturing' }, ...(suppliers ?? []).map((x) => ({ value: x.id, label: x.name }))],
        value: state.supplier, heldReason: suppliers === null ? 'Reading the suppliers…' : null,
        onChange: (next) => setState((q) => ({ ...q, supplier: [...next], page: 1 })),
      },
      {
        key: 'eta', label: 'ETA', kind: 'multiselect', allLabel: 'Any ETA',
        options: ETA_PARTS.map((p) => ({ value: p, label: ETA_PART_WORDS[p].label, count: kpis?.arriving?.parts[p] })),
        value: state.eta,
        onChange: (next) => setState((q) => ({ ...q, eta: ETA_PARTS.filter((p) => next.includes(p)) as EtaPart[], page: 1 })),
      },
    ]
    if (state.stage === 'all') {
      const open = statusCounts ? OPEN_STATUSES.reduce((n, st) => n + (statusCounts[st] ?? 0), 0) : undefined
      dims.push({
        key: 'status', label: 'Status', kind: 'multiselect', allLabel: 'Every status',
        options: [
          { value: OPEN_GROUP, label: `Open (${OPEN_STATUSES.length})`, count: open },
          ...INBOUND_STATUSES.map((st) => ({ value: st, label: STATUS_WORDS[st].label, count: statusCounts?.[st] })),
        ],
        value: state.statuses,
        onChange: (next) => setState((q) => ({ ...q, statuses: next as StatusPick[], page: 1 })),
      })
    }
    return dims
  }, [state, setState, warehouses, suppliers, typeCounts, statusCounts, kpis, urgentCount])
  // X07 (board): one toolbar line at 1440 — Urgent, Type (and All stages' Status) stay chips; Warehouse, Supplier and ETA
  // fold behind "More filters". The phone keeps every field in its one Filters sheet.
  const chipDimensions = useMemo(() => dimensions.filter((d) => !FOLDED.has(d.key)), [dimensions])
  const moreFilters = useMemo(() => ({ dimensions: dimensions.filter((d) => FOLDED.has(d.key)) }), [dimensions])
  const sortChip = useMemo(() => ({
    options: ARRIVALS_SORT_OPTIONS, value: state.sort, onChange: (next: string) => setState((q) => ({ ...q, sort: next as ArrivalsSort, page: 1 })),
  }), [state.sort, setState])
  const filtered = hasArrivalsFilters(state)
  const activeCount = (state.q ? 1 : 0) + (state.urgent ? 1 : 0) + (state.type.length ? 1 : 0) + state.warehouse.length + state.supplier.length + state.eta.length + state.statuses.length
  const clearAll = useCallback(() => { setSearchDraft(''); setState(clearArrivalsFilters) }, [setState])

  // ── Scan box: one match opens the shipment, else the words search All stages ──
  const [scan, setScan] = useState('')
  const [scanning, setScanning] = useState(false)
  const runScan = useCallback(async () => {
    const q = scan.trim()
    if (!q) return
    setScanning(true)
    try {
      const res = await fetch(`${getBackendUrl()}${LIST_PATH}?search=${encodeURIComponent(q)}&page=1&pageSize=2`, { cache: 'no-store' })
      const body = res.ok ? (await res.json()) as ArrivalsAnswer : null
      setScan('')
      if (body && body.total === 1 && body.items[0]) { openShipment(body.items[0].id); return }
      setSearchDraft(q)
      setState((st) => ({ ...st, stage: 'all', late: false, trash: false, q, page: 1 }))
    } catch {
      setSearchDraft(q)
      setState((st) => ({ ...st, stage: 'all', late: false, trash: false, q, page: 1 }))
    } finally {
      setScanning(false)
    }
  }, [scan, openShipment, setState])
  const onScanKey = (e: ReactKeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); void runScan() } }

  // ── Header ──
  const liveWords = failed && list.updatedAt == null ? 'Not read' : liveNoteWords(list.updatedAt, list.live)
  const refreshButton = (
    <Button size="sm" variant="quiet" className={narrow ? `icon ${s.phoneIcon}` : 'icon'} touch={narrow} aria-label="Refresh" title="Refresh" onClick={refreshAll} heldReason={list.loading && !list.data ? 'Reading…' : undefined}>
      <RefreshCw size={narrow ? 18 : 14} aria-hidden />
    </Button>
  )
  const newInbound = () => setState((q) => ({ ...q, newInbound: true }))
  // A phone (board I40, Addendum 1): three 44 px icons — Refresh, Scan (the scan receive), New inbound; the live note
  // sits above the cards, beside Select.
  const headerActions = narrow ? (
    <>
      {refreshButton}
      <Button size="sm" variant="quiet" className={`icon ${s.phoneIcon}`} touch asChild>
        <Link href={RECEIVE_DESK} aria-label="Scan to receive" title="Scan to receive"><ScanLine size={18} aria-hidden /></Link>
      </Button>
      <Button size="sm" variant="quiet" className={`icon ${s.phoneIcon}`} touch aria-label="New inbound" title="New inbound" onClick={newInbound} heldReason={held}>
        <Plus size={18} aria-hidden />
      </Button>
    </>
  ) : (
    <>
      <span className={s.live} role="status" aria-live="polite">
        <span className={s.liveDot} data-live={list.live ? 'true' : 'false'} aria-hidden />
        {liveWords}
      </span>
      {refreshButton}
      <span className={s.scan}>
        <Input
          size="sm"
          type="search"
          aria-label="Scan or type a PO, reference, tracking number or SKU"
          placeholder={SCAN_PLACEHOLDER}
          leadingIcon={<ScanLine size={13} aria-hidden />}
          value={scan}
          onChange={(e) => setScan(e.target.value)}
          onKeyDown={onScanKey}
          disabled={scanning}
        />
      </span>
      {canManage ? <Button size="sm" asChild><Link href={RECEIVE_DESK}><ScanLine size={13} aria-hidden /> Receive</Link></Button>
        : <Button size="sm" heldReason={MANAGE}><ScanLine size={13} aria-hidden /> Receive</Button>}
      <Button size="sm" variant="primary" onClick={newInbound} heldReason={held}><Plus size={13} aria-hidden /> New inbound</Button>
    </>
  )

  // ── Toolbar ──
  const trashButton = (
    <Button
      size="sm"
      variant="quiet"
      touch={narrow}
      active={state.trash}
      aria-pressed={state.trash}
      title={state.trash ? 'Back to the arrivals' : 'Open the trash'}
      onClick={() => setState((q) => ({ ...q, trash: !q.trash, late: false, page: 1 }))}
    >
      <Trash2 size={13} aria-hidden /> {`Trash${trashCount !== null ? ` · ${trashCount}` : ''}`}
    </Button>
  )
  const bulkActions = selected.length === 0 ? null : (
    <GridSelectionActions>
      {state.trash ? (
        <>
          <Button size="sm" variant="primary" onClick={() => void flipBin('bulk-restore', selected)} heldReason={held}>
            <ArchiveRestore size={13} aria-hidden /> <SelectionLabel>Restore {selected.length}</SelectionLabel>
          </Button>
          <Button size="sm" variant="danger-outline" onClick={() => { setPurgeTyped(''); setPurgeAsk(selected) }} heldReason={purgeHeld}>
            <Trash2 size={13} aria-hidden /> <SelectionLabel>Delete permanently…</SelectionLabel>
          </Button>
        </>
      ) : (
        <>
          <Button size="sm" variant="primary" {...moveButton('ARRIVED')}><PackageCheck size={13} aria-hidden /> <SelectionLabel>{MOVE_WORDS.ARRIVED.button}</SelectionLabel></Button>
          <Button size="sm" {...moveButton('IN_TRANSIT')}><Truck size={13} aria-hidden /> <SelectionLabel>{MOVE_WORDS.IN_TRANSIT.button}</SelectionLabel></Button>
          <Button size="sm" onClick={() => setTrashAsk(selected)} heldReason={held}><Trash2 size={13} aria-hidden /> <SelectionLabel>Move to trash…</SelectionLabel></Button>
          <Button size="sm" {...moveButton('CANCELLED')}><Ban size={13} aria-hidden /> <SelectionLabel>{MOVE_WORDS.CANCELLED.button}</SelectionLabel></Button>
        </>
      )}
      <Button size="sm" variant="link" onClick={clearSelection}>Clear</Button>
    </GridSelectionActions>
  )
  const count = selected.length ? `${selected.length} ticked` : failed ? 'Not read' : total !== null ? countWords(total, false) : 'Reading…'
  const empty = emptyWords(state, filtered)
  const emptyHint = filtered ? filteredWords(state, names) : empty.hint
  const noRowsParams = useMemo(() => (filtered
    ? { title: empty.title, message: emptyHint, action: { label: 'Clear filters', onClick: clearAll } }
    : { title: empty.title, message: emptyHint }), [filtered, empty.title, emptyHint, clearAll])
  // Expected with nothing in it (board I08): the two ways a shipment gets here.
  const emptyActions = state.stage === 'expected' && !state.trash && !state.late ? (
    <span className={s.emptyActions}>
      <Button size="sm" touch={narrow} onClick={newInbound} heldReason={held}><Plus size={13} aria-hidden /> New inbound</Button>
      <Button size="sm" touch={narrow} variant="link" asChild><Link href={PO_LIST}>Open Purchase orders</Link></Button>
    </span>
  ) : undefined
  const noAccessState = <EmptyState icon={<Lock size={20} aria-hidden />} title={NO_ACCESS.title} description={NO_ACCESS.hint} />
  const readFailedState = <ReadError thing="the arrivals" error={errorWords} shown={false} onRetry={refreshAll} reading={list.loading} />
  const emptyState = <EmptyState icon={state.trash ? <Trash2 size={20} aria-hidden /> : <Inbox size={20} aria-hidden />} title={empty.title} description={emptyHint} action={emptyActions} />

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

  const split = trashAsk ? trashSplit(trashAsk) : null
  const purgeable = purgeAsk ? purgeAsk.filter((r) => !purgeBlock(r)) : []
  const purgeKept = purgeAsk ? purgeAsk.filter((r) => !!purgeBlock(r)) : []

  // ── A phone (I40 / I40b): the cards ──
  const moreCards = answer ? moreCardsWords(rows.length, cardRows.length) : null
  const phoneBulk = (
    <>
      <span className={s.bulkCount}>{selected.length} ticked</span>
      {state.trash ? (
        <>
          <Button touch variant="primary" onClick={() => void flipBin('bulk-restore', selected)} heldReason={held}>Restore {selected.length}</Button>
          <Button touch variant="danger-outline" onClick={() => { setPurgeTyped(''); setPurgeAsk(selected) }} heldReason={purgeHeld}>Delete permanently…</Button>
        </>
      ) : (
        <>
          <Button touch variant="primary" {...moveButton('ARRIVED')}>{MOVE_WORDS.ARRIVED.button}</Button>
          <Button touch onClick={() => setTrashAsk(selected)} heldReason={held}>Move to trash…</Button>
        </>
      )}
    </>
  )
  const cards = narrow ? (
    <ArrivalsCards
      key={state.trash ? 'trash' : 'arrivals'}
      rows={failed ? [] : answer ? tree.list : null}
      tree={tree.cardTree}
      verbs={verbs}
      count={failed ? 'Not read' : total !== null ? countWords(total, false) : undefined}
      meta={(
        <span className={s.phoneMeta}>
          {!failed && <span className={s.live} role="status" aria-live="polite"><span className={s.liveDot} data-live={list.live ? 'true' : 'false'} aria-hidden />{liveWords}</span>}
          {trashButton}
        </span>
      )}
      search={(
        <Input
          ref={searchRef}
          type="search"
          fieldClassName={s.phoneSearch}
          aria-label="Search reference, PO number, SKU or tracking number"
          placeholder="Ref, PO or SKU"
          leadingIcon={<Search size={15} aria-hidden />}
          value={searchDraft}
          onChange={(e) => setSearchDraft(e.target.value)}
        />
      )}
      tools={<FilterBar layout="inline" dimensions={dimensions} onClear={activeCount > 0 ? clearAll : undefined} activeCount={activeCount} />}
      state={noAccess ? noAccessState : failed ? readFailedState : answer && rows.length === 0 ? emptyState : null}
      selected={selectedIds}
      onSelect={(ids) => setSelectedIds(ids)}
      actions={phoneBulk}
      more={moreCards ? { label: moreCards, onMore: () => setAllCards(true) } : null}
      sort={state.sort}
      onSort={(sort) => setState((q) => ({ ...q, sort, page: 1 }))}
    />
  ) : null

  return (
    <InboundFrame kind="sheet" title="Arrivals" subtitle={SUBTITLE} actions={headerActions}>
      <div ref={hostRef} className={narrow ? `${s.page} ${s.phonePage}` : s.page}>
        <div className={s.above}>
          <RefreshFailedBanner thing="the arrivals" error={list.refreshFailed && answer ? errorWords : null} at={list.updatedAt} onRetry={refreshAll} reading={list.loading} />
          <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refreshAll() }} reading={list.loading} />
          {urgentNote && !noAccess && (
            <Banner tone={urgentNote.state === 'FAILED' ? 'warning' : 'info'} title={urgentNote.state === 'FAILED' ? 'Urgent SKUs not read' : 'Urgent SKUs are off'}>
              {urgentReadWords(urgentNote)}
            </Banner>
          )}
          {/* The Arriving and Today bars: Expected, In transit and the Late filter (boards I01, I03, I07; not on I02, I04, I05). */}
          {!state.trash && !noAccess && (state.late || state.stage === 'expected' || state.stage === 'in-transit') && (
            <ArrivalsBars
              kpis={kpis}
              failed={kpisLive.readFailed || (!!kpisLive.data && !kpis?.arriving)}
              todayFailed={kpisLive.readFailed || (!!kpisLive.data && !kpis?.today)}
              selected={arrivingSelected(state)}
              onSelect={(id) => setState((q) => pressArriving(q, id))}
              phone={narrow}
            />
          )}
        </div>

        {narrow ? (
          <>
            {cards}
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
                    columns={ARRIVALS_COLUMN_SPECS}
                    defaultVisible={ARRIVALS_DEFAULT_COLUMNS}
                    visible={shown}
                    onColumns={onColumns}
                    density={density}
                    onDensity={changeDensity}
                    onExport={exportCsv}
                    exportHeldReason={rows.length === 0 ? 'No shipments to export' : null}
                  />
                )}
              >
                {bulkActions ?? (
                  <>
                    <GridSearchSlot compact>
                      <Input
                        ref={searchRef}
                        size="sm"
                        type="search"
                        aria-label="Search reference, PO number, SKU or tracking number"
                        placeholder={SEARCH_PLACEHOLDER}
                        leadingIcon={<Search size={13} aria-hidden />}
                        value={searchDraft}
                        onChange={(e) => setSearchDraft(e.target.value)}
                      />
                    </GridSearchSlot>
                    <FilterBar layout="chips" dimensions={chipDimensions} more={moreFilters} sort={sortChip} onClear={activeCount > 0 ? clearAll : undefined} activeCount={activeCount} />
                    {trashButton}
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
                <NexusGrid<ArrivalSheetRow>
                  key={state.trash ? 'trash' : 'arrivals'}
                  fill
                  rows="media"
                  {...tree.gridProps}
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

      {purgeAsk && (
        <Modal
          open
          onClose={() => setPurgeAsk(null)}
          size="md"
          title={`Delete ${purgeAsk.length} ${purgeAsk.length === 1 ? 'shipment' : 'shipments'} permanently?`}
          subtitle="This cannot be undone: the shipment, its lines and its files are gone. A purchase order stays as it is."
          footer={(
            <>
              <Button size="sm" onClick={() => setPurgeAsk(null)}>Keep {purgeAsk.length === 1 ? 'it' : 'them'}</Button>
              <Button
                size="sm"
                variant="danger"
                heldReason={purgeHeld ?? (purgeable.length === 0 ? 'None of them can be deleted' : purgeTyped.trim() !== PURGE_WORD ? `Type ${PURGE_WORD} to confirm` : undefined)}
                onClick={() => { const picked = purgeable; setPurgeAsk(null); void flipBin('bulk-hard-delete', picked) }}
              >
                <Trash2 size={13} aria-hidden /> Delete {purgeable.length} permanently
              </Button>
            </>
          )}
        >
          {purgeKept.length > 0 && (
            <Banner tone="warning" title={`${purgeKept.length} of the ${purgeAsk.length} cannot be deleted`}>
              {purgeKept.map((r) => purgeBlock(r)).join(' ')}
            </Banner>
          )}
          {purgeable.length > 0 && (
            <>
              <p className={s.dialogText}>{purgeable.map(shipmentTitle).join(', ')} {purgeable.length === 1 ? 'is' : 'are'} deleted for good.</p>
              <Input
                autoFocus
                aria-label={`Type ${PURGE_WORD} to confirm`}
                placeholder={`Type ${PURGE_WORD}`}
                value={purgeTyped}
                onChange={(e) => setPurgeTyped(e.target.value)}
              />
            </>
          )}
        </Modal>
      )}
      {moveAsk && (
        <BulkStatusDialog
          to={moveAsk.to}
          split={moveAsk.split}
          held={held ?? null}
          onClose={() => setMoveAsk(null)}
          onGo={(reason) => { const { to, split: asked } = moveAsk; setMoveAsk(null); void moveMany(to, asked.go, reason) }}
        />
      )}
      {trashAsk && split && (
        <Modal
          open
          onClose={() => setTrashAsk(null)}
          size="md"
          title={`Move ${trashAsk.length} ${trashAsk.length === 1 ? 'shipment' : 'shipments'} to trash?`}
          subtitle="They stay in the trash until you delete them for good. Restore brings them back as they were."
          footer={(
            <>
              <Button size="sm" onClick={() => setTrashAsk(null)}>{split.kept.length ? (trashAsk.length === 2 ? 'Keep both' : 'Keep them') : 'Keep them'}</Button>
              <Button
                size="sm"
                variant="primary"
                heldReason={held ?? (split.movable.length === 0 ? 'None of them can go to trash' : undefined)}
                onClick={() => { const picked = split.movable; setTrashAsk(null); void flipBin('bulk-soft-delete', picked) }}
              >
                <Trash2 size={13} aria-hidden /> Move {split.movable.length} to trash
              </Button>
            </>
          )}
        >
          {split.kept.length > 0 && (
            <Banner tone="warning" title={`${split.kept.length} of the ${trashAsk.length} cannot go to trash`}>
              {split.kept.map(trashKeptWords).join(' ')}
            </Banner>
          )}
          {split.movable.length > 0 && (
            <p className={s.dialogText}>
              {split.movable.map(shipmentTitle).join(', ')} {split.movable.length === 1 ? 'moves' : 'move'} to trash. A purchase order stays as it is.
            </p>
          )}
        </Modal>
      )}
      {state.newInbound && (
        <NewInboundDialog
          open
          warehouses={warehouses}
          suppliers={suppliers}
          held={held ?? null}
          onClose={() => setState((q) => ({ ...q, newInbound: false }))}
          onCreated={(id) => { go(withWindow(SHIPMENT_WINDOW, serializeArrivalsParams({ ...stateRef.current, newInbound: false }, queryRef.current), id)); refreshAll() }}
        />
      )}
    </InboundFrame>
  )
}
