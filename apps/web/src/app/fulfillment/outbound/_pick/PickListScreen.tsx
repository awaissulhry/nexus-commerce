'use client'

/**
 * Outbound › Pick lists (`/fulfillment/outbound/pick-list`, plan U4; boards O11PickLists, O11PickListsPhone, O12Batches,
 * O13Batch, O13BatchPhone, O13bAutoGroup, O14EmptyCap).
 * A floor screen: one walk list, big rows, as few taps as possible.
 *
 *   Above the card   a refresh error, the "oldest 500" notice, the tabs To pick · Picked · Batches (each with its count
 *                    once read), and — with more than one warehouse — the warehouse switch
 *   Card (GridCard)  the count and the search, or the ticked rows' count, "Mark n shipments picked" and Clear;
 *                    "Batches by order shape" and "Mark all N picked" on the right; a row per warehouse · bin · SKU in walk order, its chevron opens
 *                    the shipments behind it; the pager with the ONE key hint
 *   Mark (all) picked  orders among them that a person must look at first are named in one question, with their reason (pickAsks)
 *   Batches tab      the batch list with its status chips, Batches by order shape and New batch (BatchesTab,
 *                    ShapeBatchesModal, NewBatchModal)
 *   One batch        `?batch=<id>` opens it over the page (BatchDetail: a DetailModal; J / K walk the open batches)
 *   Phone            the floor walk (PickFloor): next bin, scan to tick, every bin a floor row, Mark all; with `?batch=`
 *                    that batch's pile instead (O13BatchPhone)
 *
 * Tick rows (tap a row, its box, or x); "Mark picked" sends every shipment whose rows are all ticked, one call each.
 * Who picked is the signed-in person (the API reads the session). The page reads itself again every minute, when the
 * window gets the focus, and when another tab says shipments changed. The tab, warehouse and search are in the address;
 * `?order=` opens the order popup. The Batches tab reads its list each time the page reads (`readTick`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Inbox, ListChecks, PackagePlus, Printer, RefreshCw, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, Tabs, ToastProvider, useActionConfirm, useNarrow, useToast } from '@/design-system/components'
import { EndState } from '@/design-system/components/EndState'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, GridSheetFooter, NexusGrid,
  SelectionLabel, gridSelection, selectionColumn, useGridShortcuts, type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Input, SegmentedControl } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { aloneKeys, useScanGuard } from '../_lib/useScanGuard'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { usePageKeys } from '@/lib/page-keys'
import { PageRowsSelectionHeader } from '@/app/_shared/page-selection/PageRowsSelectionHeader'
import { rowsInSight } from '@/app/_shared/page-selection/rowsInSight'
import { usePageRouter } from '../../_area/pageRouter'
import { OutboundFrame } from '../_shell/OutboundShell'
import { orderHref } from '../_lib/orderParam'
import { keyHintWords } from '../../_lib/keyHintWords'
import { whenWords } from '../../_lib/whenWords'
import { outboundHref } from '../_lib/outboundRoutes'
import { readRefusal } from '../_lib/shipmentAnswer'
import { CountConfirm } from '../_ui/CountConfirm'
import { ScanBox } from '../_ui/ScanBox'
import { batchListPath } from './batchApi'
import { BatchDetail } from './BatchDetail'
import { parseBatchParam, withBatch, type FrozenShapes } from './batchDetailModel'
import { BATCH_PERMISSION } from './batchModel'
import { ShapeBatchesModal } from './ShapeBatchesModal'
import { ProgressLine, WalkStrip } from './WalkParts'
import { allPickedWords, emptyToPickWords, pickProgressView, pickedTodayFrom, walkView } from './walkModel'
import { pickScan } from './pickScan'
import { BatchesTab } from './BatchesTab'
import { PickFloor } from './PickFloor'
import { CHEVRON_COL, PICK_DEFAULT_COLDEF, ShipmentsDetail, pickColumns, type PickGridContext } from './pickColumns'
import { usePaper } from './Paper'
import { pickPaper } from './pickPaper'
import {
  MARK_ALL_TITLE, PICK_BATCH_COUNT_QUERY, PICK_GESTURE_HINTS, PICK_LIMIT, PICK_POLL_MS, PICK_TABS, allShipments, isTruncated,
  markAllAsk, markAllHeldReason, markAllWord, markHeldReason, markResultWords, markWord, parsePickParams, phoneTitle, pickApiQuery, pickLines,
  pickTabDef, pickTabs, readErrorWords, scanTick, searchLines, serializePickParams, shipmentsToMark, showsWarehouse, tickedWords,
  lineStamp, liveTicks, pickAsks, shipmentWord, ticksToKeep, visibleWarehouses, waitingWords, warehouseChoices,
  type PickBatchCountsAnswer, type PickLine, type PickListAnswer, type PickParams, type PickShipment, type PickTab,
} from './pickModel'
import s from './pick.module.css'
import { asSentence } from '../../_lib/sentence'
import { ReadError } from '../../_ui/ReadError'

const PICK_PATH = outboundHref('pickLists')
const SEARCH_DEBOUNCE_MS = 250

/* ── stable grid options (GDS decision 12) ── */
const ROW_ID: NonNullable<NexusGridProps<PickLine>['getRowId']> = (p) => p.data.key
/** The box in the head ticks the page in sight; "Mark all" is the button for every page. */
const SELECTION = { ...gridSelection<PickLine>(), headerCheckbox: false } as NexusGridProps<PickLine>['rowSelection']
const SELECTION_COLUMN = { ...selectionColumn, headerComponent: PageRowsSelectionHeader }
const IS_MASTER = () => true

/** The Pack button of the phone and a batch: Pack home. */
const packHomeHref = (): string => outboundHref('pack')

interface Read<T> { data: T | null; error: string | null }
interface Reads { toPick: Read<PickListAnswer>; picked: Read<PickListAnswer>; batches: Read<PickBatchCountsAnswer> }
const NOTHING_READ: Reads = { toPick: { data: null, error: null }, picked: { data: null, error: null }, batches: { data: null, error: null } }

async function readJson<T>(path: string, signal: AbortSignal): Promise<Read<T>> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal })
    const body = await res.json().catch(() => null) as (T & { error?: unknown }) | null
    if (!res.ok) return { data: null, error: readErrorWords(res.status, body) }
    return { data: body, error: null }
  } catch (e) {
    if (signal.aborted) throw e
    return { data: null, error: e instanceof Error ? e.message : 'The pick list could not be read.' }
  }
}

/** A failed read keeps the rows it had (and says so). */
function keep<T>(prev: Read<T>, next: Read<T>): Read<T> {
  return next.error && prev.data ? { data: prev.data, error: next.error } : next
}

export default function PickListScreen() {
  return (
    <ToastProvider>
      <PickList />
    </ToastProvider>
  )
}

function PickList() {
  const router = usePageRouter()
  const search = useSearchParams()
  const { toast } = useToast()
  const { status: authStatus, has, user } = useAuth()
  const canPick = authStatus !== 'authed' || has('inventory.adjust')
  const narrow = useNarrow()

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parsePickParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  // A write that changes nothing is not sent: a late one (the search's debounce) must never put back an address another
  // click just changed (the scan box opening an order).
  const setState = useCallback((update: (q: PickParams) => PickParams) => {
    const now = stateRef.current
    const next = update(now)
    if (next.tab === now.tab && next.warehouse === now.warehouse && next.q.trim() === now.q.trim()) return
    router.replace(`${PICK_PATH}${serializePickParams(next, queryRef.current)}`, { scroll: false })
  }, [router])

  // ── Reads: both lists (each tab's count) and the batch counts, in one go ──
  const [reads, setReads] = useState<Reads>(NOTHING_READ)
  const [reading, setReading] = useState(false)
  const [pickedToday, setPickedToday] = useState<number | null>(null)
  // The open batch's code, for the crumb "… › Pick lists › B-0912" (BatchDetail says it once read).
  const [batchCode, setBatchCode] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  // Each read of the page bumps it: the Batches tab reads its list with the page.
  const [readTick, setReadTick] = useState(0)
  const load = useCallback(async () => {
    abort.current?.abort()
    setReadTick((t) => t + 1)
    const controller = new AbortController()
    abort.current = controller
    setReading(true)
    try {
      const [toPick, picked, batches, today] = await Promise.all([
        readJson<PickListAnswer>(`/api/fulfillment/pick-list?${pickApiQuery('to-pick')}`, controller.signal),
        readJson<PickListAnswer>(`/api/fulfillment/pick-list?${pickApiQuery('picked')}`, controller.signal),
        readJson<PickBatchCountsAnswer>(batchListPath(PICK_BATCH_COUNT_QUERY), controller.signal),
        // The progress ring's "picked today" (visual pass P1 §3.2); a failed read keeps the last count, never shows 0.
        readJson<unknown>('/api/fulfillment/outbound/today', controller.signal),
      ])
      if (controller.signal.aborted) return
      setReads((prev) => ({ toPick: keep(prev.toPick, toPick), picked: keep(prev.picked, picked), batches: keep(prev.batches, batches) }))
      setPickedToday((prev) => pickedTodayFrom(today.data) ?? prev)
    } catch {
      // Aborted: a newer read is on its way.
    } finally {
      if (abort.current === controller) setReading(false)
    }
  }, [])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { void load() }, PICK_POLL_MS)
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); abort.current?.abort() }
  }, [load])
  useInvalidationChannel(['shipment.created', 'shipment.updated', 'shipment.deleted'], () => { void load() })

  // ── One batch (`?batch=<id>`) and Batches by order shape ──
  const batchId = parseBatchParam(query)
  const showBatch = useCallback((id: string | null) => {
    const next = withBatch(queryRef.current, id)
    router.replace(`${PICK_PATH}${next ? `?${next}` : ''}`, { scroll: false })
  }, [router])
  const closeBatch = useCallback(() => showBatch(null), [showBatch])
  const [shaping, setShaping] = useState(false)
  // Batches by order shape: a group whose Create was not sure, kept for the page session (never two batches).
  const [shapeFrozen, setShapeFrozen] = useState<FrozenShapes>({})
  const shapesMade = useCallback((made: { code: string }[]) => {
    setShaping(false)
    toast(`${made.map((b) => b.code).join(' and ')} created`, 'success')
    setState((q) => ({ ...q, tab: 'batches' }))
    void load()
  }, [toast, setState, load])
  const shapesHeld = canPick ? undefined : BATCH_PERMISSION

  const listTab = state.tab === 'picked' ? 'picked' : 'to-pick'
  const onBatches = state.tab === 'batches'
  const onToPick = state.tab === 'to-pick'
  const current = narrow ? reads.toPick : reads[listTab === 'picked' ? 'picked' : 'toPick']
  const answer = current.data
  const failed = !!current.error && !answer
  const warehouses = useMemo(() => visibleWarehouses(answer, state.warehouse), [answer, state.warehouse])
  const allRows = useMemo(() => pickLines(warehouses), [warehouses])
  const choices = useMemo(() => warehouseChoices(answer), [answer])

  // ── Search (typed here, kept in the address a moment later) ──
  const [searchDraft, setSearchDraft] = useState(state.q)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => { setSearchDraft((d) => (d.trim() === state.q ? d : state.q)) }, [state.q])
  useEffect(() => {
    if (searchDraft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => {
      if (searchDraft.trim() === stateRef.current.q) return
      setState((q) => ({ ...q, q: searchDraft }))
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [searchDraft, setState])
  const rows = useMemo(() => searchLines(allRows, searchDraft), [allRows, searchDraft])

  // The header scan box (P1 §2d, board O11): matches the rows read here; a hit opens the order popup over this page,
  // "Filter the pick list by …" puts the words in the search.
  const scanLinesRef = useRef(allRows)
  scanLinesRef.current = allRows
  const scanScope = useMemo(() => pickScan({
    lines: () => scanLinesRef.current,
    setQuery: (words) => { setSearchDraft(words); setState((q) => ({ ...q, q: words })) },
    hrefFor: (orderId) => orderHref(`${PICK_PATH}${queryRef.current ? `?${queryRef.current}` : ''}`, orderId),
  }), [setState])

  // ── Grid ──
  const apiRef = useRef<GridApi<PickLine> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const showWarehouse = showsWarehouse(warehouses)
  // In the column defs, not an effect: the grid has the column right from its first paint and on every tab switch.
  const columnDefs = useMemo(() => pickColumns(showWarehouse, listTab === 'picked'), [showWarehouse, listTab])
  const ctxRef = useRef<PickGridContext>({ orderLink: () => '', showBatch: true })
  ctxRef.current = {
    orderLink: (orderId) => orderHref(`${PICK_PATH}${query ? `?${query}` : ''}`, orderId),
    showBatch: onToPick,
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const [pager, setPager] = useState({ page: 1, pageCount: 1, pageSize: 50 })
  /** Ticks stay when a person turns the page: how many of them are not in sight. */
  const [elsewhere, setElsewhere] = useState(0)
  const countElsewhere = useCallback((api: GridApi<PickLine>) => {
    setElsewhere(api.getSelectedNodes().length - rowsInSight(api).filter((node) => node.isSelected()).length)
  }, [])
  const readPager = useCallback((api: GridApi<PickLine>) => {
    countElsewhere(api)
    setPager({ page: api.paginationGetCurrentPage() + 1, pageCount: Math.max(1, api.paginationGetTotalPages()), pageSize: api.paginationGetPageSize() })
  }, [countElsewhere])
  const onGridReady = useCallback((e: GridReadyEvent<PickLine>) => {
    apiRef.current = e.api
    readPager(e.api)
  }, [readPager])
  const onPaginationChanged = useCallback<NonNullable<NexusGridProps<PickLine>['onPaginationChanged']>>((e) => readPager(e.api), [readPager])
  // A tick is kept by the row's key AND what the row held when it was ticked (lineStamp): a read every minute, on focus
  // or after another screen's change can add a shipment to a row with the same key, and that tick must not mark it.
  const [tickStamps, setTickStamps] = useState<ReadonlyMap<string, string>>(new Map())
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<PickLine>['onSelectionChanged']>>((e) => {
    setTickStamps((prev) => new Map(e.api.getSelectedRows().map((r) => [r.key, prev.get(r.key) ?? lineStamp(r)] as const)))
    countElsewhere(e.api)
  }, [countElsewhere])
  const ticked = useMemo(() => liveTicks(tickStamps, allRows), [tickStamps, allRows])
  // A tick that no longer holds is taken off the grid too (so the box and the count agree).
  useEffect(() => {
    if (ticked.size === tickStamps.size) return
    const api = liveApi()
    for (const key of tickStamps.keys()) if (!ticked.has(key)) api?.getRowNode(key)?.setSelected(false)
    setTickStamps((prev) => new Map([...prev].filter(([key]) => ticked.has(key))))
  }, [ticked, tickStamps, liveApi])
  const clearTicks = useCallback(() => { liveApi()?.deselectAll(); setTickStamps(new Map()) }, [liveApi])
  // Another tab or warehouse is another list: nothing stays ticked from the old one.
  useEffect(() => { clearTicks() }, [state.tab, state.warehouse, clearTicks])

  const toggleRow = useCallback((key: string) => {
    const node = liveApi()?.getRowNode(key)
    node?.setSelected(!node.isSelected())
  }, [liveApi])
  // A tap anywhere on the row ticks it (a big target for a glove or a thumb); a link or button in it still works.
  // A CELL click, not a row click: AG sends both after the click, and by then the chevron has redrawn its icon, so the
  // event's target is no longer in the page and `closest('button')` cannot see it. The column can: the chevron's cell
  // only opens and closes the shipments, and the shipments row under it (full width, no cells) never ticks.
  const onCellClicked = useCallback<NonNullable<NexusGridProps<PickLine>['onCellClicked']>>((e) => {
    if (e.column.getColId() === CHEVRON_COL || e.node.detail) return
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, .ag-selection-checkbox')) return
    if (e.data) toggleRow(e.data.key)
  }, [toggleRow])

  // ── Mark picked (the ticked rows) and Mark all ──
  const plan = useMemo(() => shipmentsToMark(warehouses, ticked), [warehouses, ticked])
  const everyShipment = useMemo(() => allShipments(warehouses), [warehouses])
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  // The phone's ticks follow the same rule (key + stamp).
  const [floorStamps, setFloorStamps] = useState<ReadonlyMap<string, string>>(new Map())
  const floorTicked = useMemo(() => liveTicks(floorStamps, allRows), [floorStamps, allRows])
  const toggleFloor = useCallback((key: string, on?: boolean) => {
    const line = allRows.find((l) => l.key === key)
    setFloorStamps((prev) => {
      const next = new Map([...prev].filter(([k]) => floorTicked.has(k)))
      if (on ?? !next.has(key)) { if (line) next.set(key, lineStamp(line)) } else next.delete(key)
      return next
    })
  }, [allRows, floorTicked])
  const rowsRef = useRef(allRows)
  rowsRef.current = allRows
  const tickedRef = useRef({ grid: ticked, floor: floorTicked })
  tickedRef.current = { grid: ticked, floor: floorTicked }
  const [scanNote, setScanNote] = useState<{ tone: 'success' | 'danger'; words: string } | null>(null)
  // A mark that something refused: a Banner with one line per shipment (as the batch's O14e), until the next mark or ×.
  const [markRefused, setMarkRefused] = useState<{ tone: 'warning' | 'danger'; title: string; lines: string[] } | null>(null)
  /** The parcels of the last mark: "Undo" takes the mark away while they are not packed. */
  const [marked, setMarked] = useState<{ ids: string[]; words: string } | null>(null)
  const send = useCallback(async (shipments: readonly PickShipment[], waiting: number, all: boolean) => {
    if (shipments.length === 0 || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setMarked(null)
    let done = 0
    const picked: string[] = []
    const failures: { orderRef: string; reason: string; shipmentId: string }[] = []
    try {
      // One call per shipment, one after the other: the API moves each through the state table on its own.
      for (const shipment of shipments) {
        try {
          const res = await fetch(`${getBackendUrl()}/api/fulfillment/pick-list/${shipment.shipmentId}/picked`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
          })
          if (res.ok) { done += 1; picked.push(shipment.shipmentId) }
          else failures.push({ orderRef: shipment.orderRef, shipmentId: shipment.shipmentId, reason: await readRefusal(res, 'mark it picked') })
        } catch (e) {
          failures.push({ orderRef: shipment.orderRef, shipmentId: shipment.shipmentId, reason: e instanceof Error ? e.message : 'no answer' })
        }
      }
      const words = markResultWords(done, failures, waiting, all)
      if (words.banner) setMarkRefused({ tone: words.tone === 'danger' ? 'danger' : 'warning', title: words.words, lines: words.banner.lines })
      else { setMarkRefused(null); if (picked.length === 0) toast(words.words, words.tone) }
      if (picked.length > 0) setMarked({ ids: picked, words: words.banner ? `${picked.length} marked picked` : words.words })
      if (done > 0) emitInvalidation({ type: 'shipment.updated', meta: { count: done } })
      // The rows of a refused shipment stay ticked (to try again); every other tick clears.
      const refused = new Set(failures.map((f) => f.shipmentId))
      const lines = rowsRef.current
      const keepGrid = ticksToKeep(lines, tickedRef.current.grid, refused)
      const keepFloor = ticksToKeep(lines, tickedRef.current.floor, refused)
      const api = liveApi()
      api?.forEachNode((node) => { if (node.isSelected() && node.data && !keepGrid.has(node.data.key)) node.setSelected(false) })
      setTickStamps((prev) => new Map([...prev].filter(([key]) => keepGrid.has(key))))
      setFloorStamps((prev) => new Map([...prev].filter(([key]) => keepFloor.has(key))))
      void load()
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [toast, liveApi, load])
  // Orders among them that a person must look at first: one question names each with its reason (the same one that counts the rows not ticked).
  const [askMark, setAskMark] = useState<{ list: readonly PickShipment[]; left: number; all: boolean } | null>(null)
  const markTicked = useCallback(() => {
    const press = { list: plan.complete, left: plan.partial.length, all: false }
    if (pickAsks(press.list).rows.length > 0) setAskMark(press)
    else void send(press.list, press.left, press.all)
  }, [send, plan])
  const confirm = useActionConfirm()
  const notTicked = allRows.length - (narrow ? floorTicked : ticked).size
  const markAll = useCallback(async () => {
    if (pickAsks(everyShipment).rows.length > 0) { setAskMark({ list: everyShipment, left: 0, all: true }); return }
    if (notTicked > 0 && !(await confirm.ask(markAllAsk(everyShipment.length, notTicked)))) return
    void send(everyShipment, 0, true)
  }, [send, everyShipment, notTicked, confirm])
  const askMarkRows = pickAsks(askMark?.list ?? [])
  const answerMark = (list: readonly PickShipment[]) => { const press = askMark; setAskMark(null); if (press) void send(list, press.left, press.all) }
  const markQuestion = (
    <CountConfirm
      open={!!askMark}
      verb="Mark"
      count={askMark?.list.length ?? 0}
      noun="shipment"
      title={`Mark ${askMark?.all ? 'all ' : ''}${shipmentWord(askMark?.list.length ?? 0)} picked?`}
      asides={askMark?.all && notTicked > 0 ? markAllAsk(askMark.list.length, notTicked).consequences : undefined}
      waits={{ rows: askMarkRows.rows, onLeaveOut: () => answerMark(askMarkRows.rest) }}
      onConfirm={() => answerMark(askMark?.list ?? [])}
      onCancel={() => setAskMark(null)}
    />
  )
  /** Takes the last mark back, a parcel at a time; one that is packed meanwhile stays picked, and that is said. */
  const undoMark = useCallback(async () => {
    if (!marked || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    const stay: string[] = []
    try {
      for (const id of marked.ids) {
        const ok = await fetch(`${getBackendUrl()}/api/fulfillment/pick-list/${encodeURIComponent(id)}/not-picked`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((res) => res.ok, () => false)
        if (!ok) stay.push(id)
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
    setMarked(null)
    const back = marked.ids.length - stay.length
    toast(stay.length ? `${back} taken back. ${stay.length} ${stay.length === 1 ? 'is' : 'are'} packed already and ${stay.length === 1 ? 'stays' : 'stay'} picked.` : 'Taken back: they are to pick again.', stay.length ? 'warning' : 'success')
    if (back > 0) emitInvalidation({ type: 'shipment.updated', meta: { count: back } })
    void load()
  }, [marked, toast, load])
  const held = markHeldReason(plan, { canPick, busy })
  const allHeld = markAllHeldReason(everyShipment.length, { canPick, busy })

  // ── Keys (ONE info glyph left of the pager lists them) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const focusedRow = useCallback((): PickLine | null => {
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
    const step = by < 0 ? -1 : 1
    let index = cell ? cell.rowIndex + by : 0
    // Skip the shipments rows under an open row (AG's detail nodes carry the master's data): j / k walk the bins.
    while (index >= 0 && index < count && api.getDisplayedRowAtIndex(index)?.detail) index += step
    if (index < 0 || index >= count) return
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'bin')
  }, [liveApi])
  const setTab = useCallback((id: string) => setState((q) => ({ ...q, tab: id as PickTab })), [setState])
  const shortcuts: GridShortcut[] = [
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'x', label: 'Tick the row', run: () => { const r = focusedRow(); if (r) toggleRow(r.key) }, disabled: !onToPick },
    { key: 'p', label: 'Mark picked', run: markTicked, disabled: !onToPick ? 'Not on this tab' : held ?? false },
    { key: 'r', label: 'Refresh', run: () => void load() },
    ...PICK_TABS.map((t) => ({ key: t.key, label: t.label, run: () => setTab(t.id) })),
    { key: 'Escape', label: 'Clear the ticks', run: clearTicks, disabled: !onToPick },
  ]
  // A scan while nothing has the focus: no letter of the code is a key (06-11).
  const alone = useScanGuard({ enabled: !narrow })
  const hints = useGridShortcuts(hostRef, aloneKeys(alone, shortcuts), { enabled: !narrow, fromPage: true })
  const keyHints = useMemo(() => [...keyHintWords(hints, PICK_TABS.map((t) => t.key)), ...(onToPick ? PICK_GESTURE_HINTS : [])], [hints, onToPick])
  usePageKeys(narrow ? null : keyHints)

  // ── Words ──
  const tabs = useMemo(() => pickTabs({ toPick: reads.toPick.data, picked: reads.picked.data, batches: reads.batches.data }).map((t) => ({
    id: t.id, label: t.title ? <span title={t.title}>{t.label}</span> : t.label, count: t.count,
  })), [reads])
  const def = pickTabDef(listTab)
  // Visual pass (board O11): the list's units and shipments moved into the progress line; the footer says the rows.
  const listWords = `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`
  const count = onToPick && ticked.size ? tickedWords(ticked.size, rows.length, plan.complete.length, elsewhere) : undefined
  // The ring is one count on both tabs: picked today of (picked today + To pick's shipments, same warehouse filter).
  const toPickShipments = useMemo(() => (reads.toPick.data ? allShipments(visibleWarehouses(reads.toPick.data, state.warehouse)).length : null), [reads.toPick.data, state.warehouse])
  const progress = useMemo(() => pickProgressView(pickedToday, listTab, allRows, everyShipment.length, toPickShipments), [pickedToday, listTab, allRows, everyShipment.length, toPickShipments])
  const walk = useMemo(() => (onToPick ? walkView(allRows, ticked) : null), [onToPick, allRows, ticked])
  // A walk-strip bin: the grid goes to its row (its page, scrolled into view) and the row gets the focus.
  const goToRow = useCallback((key: string) => {
    const api = liveApi()
    const node = api?.getRowNode(key)
    if (!api || !node || node.rowIndex == null) return
    const size = api.paginationGetPageSize()
    const page = Math.floor(node.rowIndex / size)
    if (page !== api.paginationGetCurrentPage()) api.paginationGoToPage(page)
    api.ensureNodeVisible(node, 'middle')
    api.setFocusedCell(node.rowIndex, 'bin')
  }, [liveApi])
  const noRowsParams = useMemo(() => ({
    title: 'No row matches',
    message: 'Clear the search to see the whole walk list.',
    action: { label: 'Clear search', onClick: () => setSearchDraft('') },
  }), [])

  const truncated = isTruncated(answer)
  const waiting = onToPick ? waitingWords(answer) : null
  // An open batch prints its own sheet (BatchDetail.tsx).
  const paper = usePaper(() => (narrow || onBatches || batchId || allRows.length === 0 ? null : pickPaper({
    tab: def.label, rows, all: allRows.length, search: searchDraft, printedAt: whenWords(Date.now()),
    left: [truncated ? `This is not all: only the oldest ${PICK_LIMIT} shipments are on it` : null, waiting],
  })))
  const notices = (
    <>
      {/* R-V1: data shown → one warning banner "Could not refresh the pick list" · Try again. */}
      {answer && <ReadError thing="the pick list" error={current.error} shown onRetry={() => void load()} reading={reading} />}
      {marked && (
        <Banner tone="success" title={marked.words} onDismiss={() => setMarked(null)}
          action={<Button size="sm" touch={narrow} onClick={() => void undoMark()} heldReason={busy ? 'Working…' : null}>Undo</Button>}>
          Pack says now that they are ready.
        </Banner>
      )}
      {markRefused && (
        <Banner
          tone={markRefused.tone}
          title={markRefused.title}
          onDismiss={() => setMarkRefused(null)}
          action={<Button asChild size="sm" touch={narrow}><Link href={outboundHref('shipQueue')}>Open the ship queue</Link></Button>}
        >
          {markRefused.lines.map((l) => <div key={l}>{l}</div>)}
        </Banner>
      )}
      {waiting && (
        <Banner tone="info" title={waiting} action={<Button asChild size="sm" touch={narrow}><Link href={outboundHref('shipments', { tab: 'label_to_buy' })}>Show them</Link></Button>}>
          The buyer was asked something, or somebody holds the order. They come back by themselves.
        </Banner>
      )}
      {truncated && (
        <Banner tone="warning" title={`Showing the oldest ${PICK_LIMIT} shipments`}>
          Pick these first; the newer ones show once these move on.
        </Banner>
      )}
    </>
  )

  const shipQueueLink = <Button asChild size="sm" touch={narrow}><Link href={outboundHref('shipQueue')}>Open the ship queue</Link></Button>
  const errorCard = (
    <GridCard>
      <ReadError thing="the pick list" error={asSentence(current.error) || 'Nexus did not answer.'} shown={false} onRetry={() => void load()} reading={reading} />
    </GridCard>
  )
  const loadingCard = <GridCard><GridLoadingOverlay rows={5} /></GridCard>
  const allPicked = allPickedWords(pickedToday)
  const allPickedEnd = allPicked ? (
    <EndState
      title={allPicked}
      body={`Every shipment on To pick is picked. The ${pickedToday} picked today wait on Pack.`}
      headingLevel={2}
      focusOnMount={false}
      actions={[{ label: 'Open Pack', href: packHomeHref(), variant: 'primary' }, { label: 'Open the ship queue', href: outboundHref('shipQueue') }]}
    />
  ) : null

  // ── Phone: the floor walk (To pick) ──
  const batchView = batchId ? (
    <BatchDetail
      batchId={batchId}
      narrow={narrow}
      canAdjust={canPick}
      me={user ? { id: user.id, displayName: user.displayName } : null}
      readTick={readTick}
      onGo={showBatch}
      onClose={closeBatch}
      onChanged={() => void load()}
      orderLink={(orderId) => orderHref(`${PICK_PATH}${query ? `?${query}` : ''}`, orderId)}
      packHref={packHomeHref()}
      onShown={setBatchCode}
    />
  ) : null
  const batchCrumb = batchId && batchCode ? batchCode : undefined
  const shapes = (
    <>
      <ShapeBatchesModal open={shaping} onClose={() => setShaping(false)} toPick={reads.toPick.data} pageWarehouse={state.warehouse} canCreate={canPick}
        frozen={shapeFrozen} onFrozen={setShapeFrozen} onCreated={shapesMade} onReread={load} />
      {confirm.element}
      {markQuestion}
    </>
  )

  if (narrow && batchView) {
    return (
      // Board O13BatchPhone: the batch code is the page title (the crumb trail ends with it too).
      <OutboundFrame kind="sheet" title={batchCode ?? 'Batch'} crumb={batchCrumb}>
        <div className={s.phone}>{batchView}</div>
      </OutboundFrame>
    )
  }
  if (narrow) {
    const floorLines = allRows
    const onScan = (code: string) => {
      const hit = scanTick(floorLines, floorTicked, code)
      if (hit.kind === 'ticked') toggleFloor(hit.key, true)
      setScanNote({ tone: hit.kind === 'ticked' ? 'success' : 'danger', words: hit.words })
    }
    return (
      <OutboundFrame kind="sheet" title="Pick lists" actions={<Button size="sm" touch asChild><Link href={packHomeHref()}>Pack</Link></Button>}>
        <div className={s.phone}>
          {(current.error && answer) || truncated || waiting || markRefused || marked ? <div className={s.phoneNotices}>{notices}</div> : null}
          {failed ? <div className={s.phoneNotices}>{errorCard}</div> : !answer ? <div className={s.phoneNotices}>{loadingCard}</div> : allRows.length === 0 ? (
            <div className={s.phoneNotices}>
              {/* Same data, same answer as the desktop (audit V): picked today earns the all-clear and its way to Pack. */}
              {allPickedEnd ?? <GridCard>
                <EmptyState icon={<Inbox size={20} aria-hidden />} title={PICK_TABS[0].empty} description={PICK_TABS[0].emptyHint} action={shipQueueLink} />
              </GridCard>}
            </div>
          ) : (
            <PickFloor
              title={phoneTitle(warehouses)}
              lines={floorLines}
              ticked={floorTicked}
              note={scanNote}
              onScan={onScan}
              onToggle={(key) => toggleFloor(key)}
              // Pack stands beside the title: with two rows of buttons at the bottom the next bin was below them.
              actions={[
                { id: 'all', label: markAllWord(everyShipment.length), icon: <ListChecks aria-hidden />, onPress: () => void markAll(), heldReason: allHeld ?? null },
              ]}
            />
          )}
        </div>
        {confirm.element}
        {markQuestion}
      </OutboundFrame>
    )
  }

  // ── Desktop ──
  const bulk = onToPick && ticked.size > 0 ? (
    <GridSelectionActions>
      <Button size="sm" variant="primary" onClick={markTicked} heldReason={held}>
        <CheckCircle2 size={13} aria-hidden /> <SelectionLabel>{markWord(plan.complete.length)}</SelectionLabel>
      </Button>
      <Button size="sm" variant="link" touch={narrow} onClick={clearTicks}>Clear</Button>
    </GridSelectionActions>
  ) : null
  const markAllButton = onToPick && ticked.size === 0 && everyShipment.length > 0 ? (
    <Button size="sm" variant="primary" onClick={() => void markAll()} heldReason={allHeld} title={allHeld ? undefined : MARK_ALL_TITLE}>
      <ListChecks size={13} aria-hidden /> {markAllWord(everyShipment.length)}
    </Button>
  ) : null
  const toolbarRight = onToPick ? (
    <>
      <Button size="sm" onClick={() => setShaping(true)} heldReason={shapesHeld}>
        <PackagePlus size={13} aria-hidden /> Batches by order shape
      </Button>
      {markAllButton}
    </>
  ) : markAllButton

  let card
  if (onBatches) {
    card = (
      <BatchesTab
        toPick={reads.toPick.data}
        me={user ? { id: user.id, displayName: user.displayName } : null}
        canCreate={canPick}
        readTick={readTick}
        onChanged={() => void load()}
        keyHints={keyHints}
        onOpen={showBatch}
        onShapes={() => setShaping(true)}
      />
    )
  } else if (failed) {
    // Board O14g / O14f: the state cards keep the 16 px page inset, as the empty states (audit V).
    card = <div className={s.end}>{errorCard}</div>
  } else if (!answer) {
    card = <div className={s.end}>{loadingCard}</div>
  } else if (allRows.length === 0) {
    // Board O14EmptyCap: an empty To pick after shipments were picked today earns the all-clear, its way on is Pack; with
    // none picked today the plain empty state stays ("0 shipments to pick · 0 picked today").
    card = onToPick && allPickedEnd ? <div className={s.end}>{allPickedEnd}</div> : (
      <GridCard dock toolbar={<GridToolbar count={onToPick ? emptyToPickWords(pickedToday) : '0 rows'} />} footer={<GridSheetFooter count={null} hints={keyHints} />}>
        <EmptyState icon={<Inbox size={20} aria-hidden />} title={def.empty} description={def.emptyHint} action={shipQueueLink} />
      </GridCard>
    )
  } else {
    card = (
      <GridCard
        dock
        toolbar={(
          <GridToolbar count={count} right={toolbarRight}>
            {bulk ?? (
              <GridSearchSlot>
                <Input
                  ref={searchRef}
                  size="sm"
                  type="search"
                  aria-label="Search SKU, product, bin or order number"
                  placeholder="Search SKU, bin or order"
                  leadingIcon={<Search size={13} aria-hidden />}
                  value={searchDraft}
                  onChange={(e) => setSearchDraft(e.target.value)}
                />
              </GridSearchSlot>
            )}
          </GridToolbar>
        )}
        // The DS's one sheet footer (round 2, L2): the list's words, the pages with rows per page (more than one only), `?`.
        footer={(
          <GridSheetFooter
            count={listWords}
            hints={keyHints}
            pager={{
              page: pager.page, pageCount: pager.pageCount, pageSize: pager.pageSize,
              onPage: (n) => liveApi()?.paginationGoToPage(n - 1),
              onPageSize: (n) => { liveApi()?.setGridOption('paginationPageSize', n); liveApi()?.paginationGoToPage(0) },
            }}
          />
        )}
      >
        <NexusGrid<PickLine>
          key={listTab}
          fill
          rows="two-line"
          rowData={rows}
          getRowId={ROW_ID}
          columnDefs={columnDefs}
          defaultColDef={PICK_DEFAULT_COLDEF}
          context={context}
          rowSelection={onToPick ? SELECTION : undefined}
          selectionColumnDef={SELECTION_COLUMN}
          masterDetail
          isRowMaster={IS_MASTER}
          detailCellRenderer={ShipmentsDetail}
          detailRowAutoHeight
          pagination
          paginationPageSize={pager.pageSize}
          suppressPaginationPanel
          onPaginationChanged={onPaginationChanged}
          noRowsOverlayComponent={GridNoRowsOverlay}
          noRowsOverlayComponentParams={noRowsParams}
          suppressCellFocus={false}
          onGridReady={onGridReady}
          onSelectionChanged={onSelectionChanged}
          onCellClicked={onToPick ? onCellClicked : undefined}
        />
      </GridCard>
    )
  }

  return (
    <OutboundFrame
      kind="sheet"
      title="Pick lists"
      crumb={batchCrumb}
      subtitle="Walk the bins once: every shipment's units on one list"
      actions={(
        <>
          <ScanBox scope={scanScope} />
          <Button size="sm" onClick={paper.print} heldReason={onBatches || allRows.length === 0 ? 'Nothing to print' : undefined}>
            <Printer size={13} aria-hidden /> Print
          </Button>
          <Button size="sm" onClick={() => void load()} heldReason={reading ? 'Reading…' : undefined}>
            <RefreshCw size={13} aria-hidden /> Refresh
          </Button>
        </>
      )}
    >
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {!onBatches && notices}
          <div className={s.noPrint}>
            <Tabs ariaLabel="Pick lists" tabs={tabs} active={state.tab} onChange={setTab} overflow="scroll" />
          </div>
          {!onBatches && answer && allRows.length > 0 && (
            <div className={s.noPrint}>
              <ProgressLine view={progress} label="Shipments picked today">
                {walk && <WalkStrip walk={walk} onGo={goToRow} />}
              </ProgressLine>
            </div>
          )}
          {!onBatches && choices.length > 0 && (
            <div className={s.noPrint}>
              <SegmentedControl
                ariaLabel="Warehouse"
                options={choices}
                value={choices.some((c) => c.value === state.warehouse) ? state.warehouse : 'all'}
                onChange={(warehouse) => setState((q) => ({ ...q, warehouse }))}
                overflow="scroll"
              />
            </div>
          )}
        </div>
        {card}
      </div>
      {batchView}
      {shapes}
      {paper.element}
    </OutboundFrame>
  )
}
