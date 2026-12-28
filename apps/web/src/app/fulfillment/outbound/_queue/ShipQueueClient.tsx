'use client'

/**
 * Outbound › Ship queue (`/fulfillment/outbound`, plan U2, P3 §3.1): every order we still have to ship from our own
 * warehouses, in four tabs the server counts (Outbound T5):
 *
 *   Ready to ship       no shipment yet, stock covers every line
 *   Waiting for stock   no shipment yet, a line is short (or has no product linked)
 *   On hold             the order's shipment is held, or a person holds the order before it has one (release it to ship)
 *   Snoozed             put aside until a time; it comes back by itself
 *
 *   Above the grid (scrolls away)  the carrier onboarding banner, the tabs, the Due bar (its chips filter by ship-by)
 *                                  beside the Today bar (GET /outbound/today; QueueBars, visual pass P1 §3.1)
 *   Grid (GridCard dock, fill)     one API page at a time; real multi-select (an order that a person must look at first says
 *                                  why in its row and starts without its tick, useAskTicks); ticking the whole page offers "Select all
 *                                  N matching" (O02d: the bulk then reads every matching order, 200 a page, and acts in
 *                                  calls of 200); the bulk bar (O04): Create n shipments · Hold (the window of Orders; its
 *                                  toast has Undo) · Release · Snooze until… · Wake · Clear; Waiting for stock adds Ship what
 *                                  we have (part shipment: the rest waits on hold) and has no Carrier · rate column;
 *                                  Export CSV / Export ticked at the right; the row's own action (a short row on every
 *                                  tab but On hold also offers Ship what we have, O03); a row (or Enter) opens the
 *                                  order. A create that left orders without a shipment opens the bulk result (the API's
 *                                  reasons, "Retry n failed" for only those).
 *   Empty / error (O05)            the earned "All ready orders out · n shipped today" when parcels left today, else
 *                                  "Nothing to ship — all caught up" (+ "Show waiting for stock (n)"), "No orders match"
 *                                  + Clear filters, the skeleton, R-V1's read error / refresh banner (`_ui/ReadError`)
 *   Footer                         the pager, and ONE info icon with the keys
 *   Phone (≤ 760 px)               board O02ShipQueuePhone: scan and refresh as icons by the title (scan opens the box), the banners, scrolling tabs, the
 *                                  Due bar (chips scroll sideways) and a one-line Today, then the DS card list (QueueCards) instead of the grid — search,
 *                                  "Filters (n)", Select → ticks → Create n shipments / Hold / Release / Snooze… / Clear; each
 *                                  card's own buttons are the grid's Action cell; the pager only past one page; no keys
 *
 * Columns (board O02ShipQueue): Order · Buyer · Ship to · Items · Stock · Value · Ship by · Carrier · rate · Action.
 * On hold rows have a shipment: their rate is read in one bulk-rates call per 50 (once per page answer). After Create
 * shipment for ONE order, a "Shipment created" banner (O02b) reads its cheapest rate and offers Buy label · €x through
 * the order popup's own keyed purchase (same Idempotency intent as the Parcels tab, so a second press never buys twice).
 *
 * Everything the page shows is in the address (tab, urgency, channel, market, q, sort, page, pageSize), so a reload,
 * a bookmark or a shared link opens the same view. Mutations: the call, then a fresh read, then the server's own count
 * in a toast. A row opens its order in the shell's popup (`?order=`, OrderModalHost).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BellOff, BellRing, Download, Inbox, PackagePlus, PauseCircle, PlayCircle, RefreshCw, ScanBarcode, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, Menu, Tabs, ToastProvider, useActionConfirm, useNarrow, useToast, type MenuItemDef } from '@/design-system/components'
import {
  GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, GridPager, GridSearchSlot, GridSheetFooter, GridSelectionActions, GridViewsMenu, NexusGrid,
  SelectAllMatching, SelectionLabel, csvFileName, downloadCsv, gridSelection, pickGridState, toCsv, useGridShortcuts, useGridState,
  type GridApi, type GridReadyEvent, type GridState, type GridShortcut, type GridStateKey, type NexusGridProps,
} from '@/design-system/grid'
import { BulkResultModal, FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { useOrderEventsRefresh, type UseOrderEventsRefreshOptions } from '@/hooks/use-order-events-refresh'
import { useSteadyBar } from '@/app/_shared/steady-bar/useSteadyBar'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { aloneKeys, useScanGuard } from '../_lib/useScanGuard'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useOutboundEvents } from '@/lib/sync/use-outbound-events'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'
import { orderHref, parseOrderParam, withOrder } from '../_lib/orderParam'
import { MoneyButton } from '../_ui/MoneyButton'
import { buyAnswer, sendKeyed } from '../_order/ParcelsTab'
import type { Rate } from '../_order/parcelsModel'
import { BANNER_START, BUYING, bannerReducer, bannerView, buyRequest, createdShipmentOf, type BannerEvent, type BannerShipment, type BannerState } from './createdBanner'
import { NOT_PAID_CODE, notPaidAsk, paidOrNot } from '../_lib/notPaid'
import { isPaidLabelHold, paidLabelAsk } from '../_lib/paidLabel'
import { usePublishOrderList } from '../_lib/orderList'
import { SCAN_LABEL, queueScan } from '../_lib/scan'
import { OutboundFrame } from '../_shell/OutboundShell'
import { readAnswerWords, thrownWords } from '../../_lib/readErrorWords'
import { ReadError } from '../../_ui/ReadError'
import { ScanBox } from '../_ui/ScanBox'
import { useAskTicks } from '../_ui/useAskTicks'
import { waitForYou } from '../_lib/askFirst'
import { HoldWindow, type HoldPress } from '../../../orders/_window/HoldWindow'
import type { HoldPlan } from '../../../orders/_window/holdModel'
import { UndoWords } from '../../../insights/_parts/UndoWords'
import { OUTBOUND_ROOT, outboundHref } from '../_lib/outboundRoutes'
import {
  OUTBOUND_SHIPMENTS, SHIP_QUEUE_PAGE_SIZES, clearFilters, hasFilters, parseShipQueueParams, rememberedViewUnderAddress, serializeShipQueueParams,
  type ShipQueueParams, type ShipQueueSort, type ShipQueueTab, type Urgency,
} from '../_lib/outboundParams'
import { actionWidthToSet, partShipShown, rateWidthToSet, shipQueueColumns, stockWidthToSet, type RowVerbs } from './queueColumns'
import {
  REST_HERE, CHANNEL_LABEL, SHIP_QUEUE_CSV_COLUMNS, SNOOZE_CHOICES, TAB_DEFS, URGENCY_DEFS, carrierBanner, createResultWords, partShipConfirm, partShipResultWords,
  queueOrderList, shipQueueApiQuery, skipWords, snoozeUntil, tabActions, tabCount, tabDef, toggleUrgency, urgencyCount, verbResultWords,
  PHONE_HIDDEN, chunk, failedRates, heldRateIds, phoneHideLeftover, queuePersistKeys, marketOptions, mergeRates, needsCarrier, cardCountWords, orderCountWords, queueKeyHints,
  sameHeldRows, type BulkRate, type OrderPrice, type PriceRead, type QueueAnswer, type QueueOrder, type QueueVerb, type Skipped, type SnoozeChoice,
} from './queueModel'
import { PartShipButton } from './PartShipButton'
import { amazonLate, holdWords, planOf, runHold, undoHold } from './holdRun'
import { QueueCards } from './QueueCards'
import { EndState } from '@/design-system/components/EndState'
import { usePageKeys } from '@/lib/page-keys'
import { QueueBars, type TodayRead } from './QueueBars'
import { earnedAllClear, todayFrom } from './queueBarsModel'
import {
  BULK_VERB_WORDS, NO_CREATE, NO_VERB, addCreateAnswer, addVerbAnswer, allMatchingHolds, bulkChunks, bulkCreateLabel, countChangedAsk, createResult, matchingQuery, oneRun,
  rateColumnShown, retryOrders, uniqueOrders, verbFailedWords, waitingOffer, type BulkVerbWords, type CreateTally, type ResultKind,
} from './bulkModel'
import s from './queue.module.css'

const SEARCH_DEBOUNCE_MS = 300
const MANAGE = "You need 'Manage outbound' to change the ship queue."
/** The access is still being read: a writing verb waits for it rather than offering what may be refused. */
const CHECKING = 'Checking your access…'
const WORKING = 'Working…'
/** Saving a view writes `/api/saved-views`, which needs 'Edit products' (board O02c: held, the views still apply). */
const SAVE_VIEWS = "You need 'Edit products' to save views."
const NOUN = { one: 'order', other: 'orders' }
const SORT_OPTIONS: { value: ShipQueueSort; label: string; short: string }[] = [
  { value: 'ship-by-asc', label: 'Ship by, soonest first', short: 'Ship by ↑' },
  { value: 'value-desc', label: 'Value, highest first', short: 'Value ↓' },
  { value: 'age-desc', label: 'Age, oldest first', short: 'Age ↓' },
]
/** The order events that can change the queue (the order bus, `/api/orders/events`). */
const ORDER_EVENTS: NonNullable<UseOrderEventsRefreshOptions['eventTypes']> = ['order.created', 'order.updated', 'order.cancelled']
const KNOWN_CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE', 'MANUAL']

/* ── stable grid options (GDS decision 12) ── */
const ROW_ID: NonNullable<NexusGridProps<QueueOrder>['getRowId']> = (p) => p.data.id
const SELECTION = gridSelection<QueueOrder>({ selectAll: 'currentPage' }) as NexusGridProps<QueueOrder>['rowSelection']
const LOADING_PARAMS = { rows: 6 }
/** The cells that read page state through the verbs ref (redrawn when it changes). */
const REF_COLUMNS = ['order', 'stock', 'rate', 'action']

/** What a saved view keeps besides the columns: the filters, never the page or an open order. */
type ViewState = Pick<ShipQueueParams, 'tab' | 'urgency' | 'channel' | 'market' | 'q' | 'sort' | 'pageSize'>

/** `ratesAt`: the answer the On hold rates on screen were read for (`at`, or an earlier one an order event left standing). */
interface Loaded { key: string; data: QueueAnswer | null; error: string | null; at: number; ratesAt: number }
/**
 * The last Create (or Ship what we have) that left orders without a shipment: its tally and the orders it asked for
 * (Retry sends only the failed, through the same verb).
 */
interface CreateResult { kind: ResultKind; tally: CreateTally; asked: QueueOrder[] }

/** The open "Hold" window: its orders, what a hold does to each, and what went wrong at the last press. */
interface Holding { orders: QueueOrder[]; plan: HoldPlan; problem: string | null }

/** The "Shipment created" banner (O02b): which create it belongs to, and its state (`createdBanner.ts`). */
interface Created { gen: number; orderId: string; ref: string; state: BannerState }

/** The same view on screen: the tab and filters of two addresses, the page number aside. */
/**
 * After `scrollIntoView`, the frame's pinned band (sticky) can still cover the element's top: scroll its scroller back
 * by what the band hides, plus a 10 px gap, so the whole banner (title, Open in Shipments, ×) is on screen.
 */
function uncoverFromPinnedBand(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  let cover: Element | null = document.elementFromPoint(r.left + r.width / 2, Math.max(r.top, 0) + 1)
  while (cover && !el.contains(cover) && !['sticky', 'fixed'].includes(getComputedStyle(cover).position)) cover = cover.parentElement
  if (!cover || el.contains(cover)) return
  const hidden = cover.getBoundingClientRect().bottom - r.top
  if (hidden <= 0) return
  let scroller: HTMLElement | null = el.parentElement
  while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement
  ;(scroller ?? document.scrollingElement)?.scrollBy({ top: -(hidden + 10) })
}

function sameView(a: ShipQueueParams, b: ShipQueueParams): boolean {
  return serializeShipQueueParams({ ...a, page: 1 }) === serializeShipQueueParams({ ...b, page: 1 })
}

/** The search box's name (R-V3: "customer", as the column and the cards say). */
const SEARCH_LABEL = 'Search order number, customer, email or SKU'

/** A refused answer in the server's words (R-V1, `_lib/readErrorWords`). */
const readError = readAnswerWords

export default function ShipQueueClient() {
  return (
    <ToastProvider>
      <ShipQueue />
    </ToastProvider>
  )
}

function ShipQueue() {
  const router = usePageRouter()
  const search = useSearchParams()
  const { toast } = useToast()
  const confirm = useActionConfirm()
  const { status: authStatus, has } = useAuth()
  const canManage = authStatus !== 'authed' || has('outbound.manage')
  const canSaveViews = authStatus !== 'authed' || has('products.edit')
  const checking = authStatus === 'loading'
  // Server events (a webhook, a channel upload) re-emit into the invalidation channel below.
  useOutboundEvents()

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseShipQueueParams(query), [query])
  const stateRef = useRef(state)
  stateRef.current = state
  const queryRef = useRef(query)
  queryRef.current = query
  const setState = useCallback((update: (q: ShipQueueParams) => ShipQueueParams) => {
    // The open order (`?order=&parcel=`) stays open across a change of view.
    const open = parseOrderParam(queryRef.current)
    const next = new URLSearchParams(withOrder(serializeShipQueueParams(update(stateRef.current)), open.order, open.parcel, open.section))
    // An old `?id=<shipmentId>` waits for the shell's OrderModalHost to find its order: never dropped here.
    if (open.legacyShipment) next.set('id', open.legacyShipment)
    const query = next.toString()
    router.replace(query ? `${OUTBOUND_ROOT}?${query}` : OUTBOUND_ROOT, { scroll: false })
  }, [router])

  // ── The queue: one API page of one tab ──
  const readKey = shipQueueApiQuery(state)
  const [list, setList] = useState<Loaded | null>(null)
  const [reading, setReading] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const readKeyRef = useRef(readKey)
  readKeyRef.current = readKey
  // `keepRates` (an order event): On hold keeps its rates while its rows are the same — reading them asks the carriers live.
  const load = useCallback(async (keepRates = false) => {
    const key = readKeyRef.current
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setReading(true)
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/outbound/pending-orders?${key}`, { cache: 'no-store', signal: controller.signal })
      const error = res.ok ? null : await readError(res)
      const data = res.ok ? await res.json() as QueueAnswer : null
      if (controller.signal.aborted) return
      // A failed refresh keeps the rows it has (and says so); with no rows the error shows in the card.
      setList((prev) => {
        const shown = prev?.key === key ? prev : null
        if (error && shown?.data) return { ...shown, error }
        const at = Date.now()
        return { key, data, error, at, ratesAt: keepRates && shown?.data && data && sameHeldRows(shown.data, data) ? shown.ratesAt : at }
      })
    } catch (e) {
      if (controller.signal.aborted) return
      const error = thrownWords(e)
      setList((prev) => (prev?.key === key && prev.data ? { ...prev, error } : { key, data: null, error, at: Date.now(), ratesAt: Date.now() }))
    } finally {
      if (abort.current === controller) setReading(false)
    }
  }, [])
  useEffect(() => { void load() }, [readKey, load])
  useEffect(() => () => abort.current?.abort(), [])
  useInvalidationChannel(['shipment.created', 'shipment.updated', 'shipment.deleted', 'order.shipped'], () => { void load(); void loadToday() })

  // ── Today (GET /outbound/today): the Today bar and the earned all-clear; read with the queue, kept when a re-read fails ──
  const [today, setToday] = useState<TodayRead>({ kind: 'loading' })
  const loadToday = useCallback(async () => {
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/outbound/today`, { cache: 'no-store' })
      const t = res.ok ? todayFrom(await res.json()) : null
      setToday((prev) => (t ? { kind: 'ok', today: t } : prev.kind === 'ok' ? prev : { kind: 'failed' }))
    } catch {
      setToday((prev) => (prev.kind === 'ok' ? prev : { kind: 'failed' }))
    }
  }, [])
  useEffect(() => { void loadToday() }, [readKey, loadToday])
  const refresh = useCallback(() => { void load(); void loadToday() }, [load, loadToday])
  // A new, changed or cancelled order (any channel) shows by itself; a burst of events is one read.
  const onOrderEvent = useCallback(() => { void load(true); void loadToday() }, [load, loadToday])
  useOrderEventsRefresh(onOrderEvent, { eventTypes: ORDER_EVENTS })

  const current = list && list.key === readKey ? list : null
  const answer = current?.data ?? null
  const rows = useMemo(() => answer?.items ?? [], [answer])
  // The order popup's J / K walk this page of the tab, in the order shown.
  usePublishOrderList(useMemo(() => (answer ? queueOrderList(answer) : null), [answer]))
  const failed = !!current?.error && !answer
  // The Due bar keeps the tab's last counts while a filter re-reads (its counts do not change with the filters), so its
  // chips stay on screen and a chip pressed by the keyboard keeps the focus.
  const barsAnswer = answer ?? (list?.data && list.data.tab === state.tab ? list.data : null)

  // ── Carriers: the onboarding banner when none is connected ──
  const [carrierConnected, setCarrierConnected] = useState<boolean | null>(null)
  const [amazonConnected, setAmazonConnected] = useState<boolean | null>(null)
  // The carriers read has answered (or failed): the held rates wait for it, so no rate is asked for a row no carrier can buy.
  const [carrierRead, setCarrierRead] = useState(false)
  useEffect(() => {
    let live = true
    fetch(`${getBackendUrl()}/api/fulfillment/carriers`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { items?: { isActive: boolean }[] } | null) => { if (live && body) setCarrierConnected((body.items ?? []).some((c) => c.isActive)) })
      .catch(() => {})
      .finally(() => { if (live) setCarrierRead(true) })
    // Amazon Buy Shipping is not a Carrier row: it buys labels through the business's Amazon account (same read as the nav rail).
    fetch(`${getBackendUrl()}/api/connections`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { connections?: { channel: string; isActive: boolean }[] } | null) => {
        if (live && body) setAmazonConnected((body.connections ?? []).some((c) => c.channel === 'AMAZON' && c.isActive))
      })
      .catch(() => {})
    return () => { live = false }
  }, [])
  const banner = carrierBanner(carrierConnected, amazonConnected)
  const carrierRef = useRef(carrierConnected)
  carrierRef.current = carrierConnected

  // ── On hold: each held shipment's rate (bulk-rates, at most 50 ids a call), once per page answer ──
  const [rates, setRates] = useState<{ at: number; map: ReadonlyMap<string, BulkRate> } | null>(null)
  const heldAnswerAt = current?.data?.tab === 'held' ? current.ratesAt : null
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const heldAtRef = useRef(heldAnswerAt)
  heldAtRef.current = heldAnswerAt
  useEffect(() => {
    if (heldAnswerAt === null || !carrierRead) return
    const ids = heldRateIds(rowsRef.current, carrierRef.current)
    if (ids.length === 0) return
    const controller = new AbortController()
    const merge = (results: readonly BulkRate[]) => {
      if (controller.signal.aborted) return
      setRates((prev) => mergeRates(prev, heldAnswerAt, heldAtRef.current, results))
    }
    for (const part of chunk(ids)) {
      fetch(`${getBackendUrl()}/api/fulfillment/shipments/bulk-rates`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: part }), signal: controller.signal,
      })
        .then(async (res) => (res.ok ? ((await res.json()) as { results?: BulkRate[] }).results ?? [] : failedRates(part, await readError(res))))
        .then(merge)
        .catch((e) => merge(failedRates(part, e instanceof Error ? e.message : 'The rates could not be read.')))
    }
    return () => controller.abort()
  }, [heldAnswerAt, carrierRead])
  const rateMap = rates && rates.at === heldAnswerAt ? rates.map : null
  // ── The other tabs: a price only for the order whose "Price" was pressed (a live read of the carriers), gone with the list it stood in ──
  const [prices, setPrices] = useState<{ list: string; map: ReadonlyMap<string, PriceRead> }>({ list: '', map: new Map() })
  const listKey = current?.key ?? ''
  const askPrice = useCallback(async (id: string) => {
    const put = (read: PriceRead) => setPrices((p) => ({ list: listKey, map: new Map(p.list === listKey ? p.map : []).set(id, read) }))
    put({ state: 'reading' })
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/outbound/orders/${encodeURIComponent(id)}/rate`, { cache: 'no-store' })
      put(res.ok ? { state: 'read', price: await res.json() as OrderPrice } : { state: 'none', why: await readError(res) })
    } catch {
      put({ state: 'none', why: 'Nexus did not answer.' })
    }
  }, [listKey])
  const priceMap = prices.list === listKey ? prices.map : undefined

  // ── Search (debounced into the address) ──
  const [searchDraft, setSearchDraft] = useState(state.q)
  const searchRef = useRef<HTMLInputElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  // The address changed by something else (a saved view, Clear filters, back): the box follows; a trailing space typed
  // a moment ago stays.
  useEffect(() => { setSearchDraft((draft) => (draft.trim() === state.q ? draft : state.q)) }, [state.q])
  useEffect(() => {
    if (searchDraft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: searchDraft.trim(), page: 1 })), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [searchDraft, setState])

  // ── Grid ──
  const apiRef = useRef<GridApi<QueueOrder> | null>(null)
  // The grid unmounts while the card shows a read error; a call on its old api would warn.
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const verbsRef = useRef<RowVerbs>({
    create: () => {}, release: () => {}, wake: () => {}, partShip: () => {}, orderHref: () => OUTBOUND_ROOT, busy, heldReason: null, tab: state.tab, carrierConnected: null, rates: null,
  })
  const columnDefs = useMemo(() => shipQueueColumns(verbsRef), [])
  // A phone (≤ 760 px, board O02ShipQueuePhone) draws the card list instead of the grid (QueueCards).
  const narrow = useNarrow()
  const [scanOpen, setScanOpen] = useState(false)
  const persistKeys = useMemo(() => queuePersistKeys(state.tab), [state.tab])
  // Set only while the grid hands itself over: that is when useGridState restores the last-used view. 'first' on the
  // visit's first grid, 'again' when the grid comes back after an empty tab or a failed read (it unmounts in between).
  const restoringRef = useRef<'no' | 'first' | 'again'>('no')
  const boundBefore = useRef(false)
  // The address this visit opened with: a link's ?tab= is read from it even after the page rewrote the address.
  const landingQuery = useRef(query)
  const gridState = useGridState<ViewState>({
    surface: 'outbound-ship-queue',
    baseUrl: getBackendUrl(),
    getPageState: () => {
      const { tab, urgency, channel, market, q, sort, pageSize } = stateRef.current
      return { tab, urgency, channel, market, q, sort, pageSize }
    },
    // A view's filters, read back through the address parser (a view saved by an older page cannot set a bad value).
    // The remembered view restored when the grid comes up goes UNDER the address: a link's ?tab= wins, then the memory.
    applyPageState: (view) => {
      // The memory applies once a visit: never on a grid that comes back (it would undo the tab and filters on screen),
      // and not when the view already moved before the grid first came up (a tab clicked while the first read failed).
      const restoring = restoringRef.current
      if (restoring === 'again') return
      if (restoring === 'first' && !sameView(parseShipQueueParams(landingQuery.current), stateRef.current)) return
      const picked = restoring === 'first' ? rememberedViewUnderAddress(view, landingQuery.current) : view
      setState((q) => parseShipQueueParams(serializeShipQueueParams({ ...q, ...picked, page: 1 })))
    },
    persistKeys: persistKeys as GridStateKey[],
  })
  // The columns on screen, kept while the grid is away (an empty tab or a failed read unmounts it): the grid that comes
  // back starts from them, not from the visit's first memory, so a saved view applied since stays applied.
  const shownColumns = useRef<GridState | null>(null)
  const persistKeysRef = useRef(persistKeys)
  persistKeysRef.current = persistKeys
  const onStateUpdated = useCallback<NonNullable<NexusGridProps<QueueOrder>['onStateUpdated']>>((e) => {
    shownColumns.current = pickGridState(e.state, persistKeysRef.current as GridStateKey[])
  }, [])
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  // An older page hid these columns on a phone and remembered it: such a leftover is shown again.
  const fitPhone = useCallback((api: GridApi<QueueOrder>) => {
    const hidden = (api.getColumns() ?? []).filter((c) => !c.isVisible()).map((c) => c.getColId())
    if (phoneHideLeftover(hidden)) api.setColumnsVisible([...PHONE_HIDDEN], true)
  }, [])
  // The Action column's default width follows the tab and, on Snoozed, whether a row on the page is short (boards O02 /
  // O03: 150, Waiting 292, Snoozed 206 or 352); a width a person or a saved view set is kept (actionWidthToSet).
  const tabRef = useRef(state.tab)
  tabRef.current = state.tab
  const shortOnPage = useMemo(() => rows.some((r) => partShipShown(r, state.tab)), [rows, state.tab])
  const shortRef = useRef(shortOnPage)
  shortRef.current = shortOnPage
  // On hold the rate itself shows, so Carrier · rate widens and Action (Release alone) narrows (board O02b: 195 / 94).
  const fitAction = useCallback((api: GridApi<QueueOrder>) => {
    const widths: Array<{ colId: string; width: number }> = []
    const rate = api.getColumn('rate')
    const rateNext = rate && rate.isVisible() ? rateWidthToSet(tabRef.current, rate.getActualWidth()) : null
    if (rateNext !== null) widths.push({ colId: 'rate', width: rateNext })
    const stock = api.getColumn('stock')
    const stockNext = stock && stock.isVisible() ? stockWidthToSet(tabRef.current, stock.getActualWidth()) : null
    if (stockNext !== null) widths.push({ colId: 'stock', width: stockNext })
    const col = api.getColumn('action')
    const next = col && col.isVisible() ? actionWidthToSet(tabRef.current, col.getActualWidth(), shortRef.current) : null
    if (next !== null) widths.push({ colId: 'action', width: next })
    // applyColumnState, not setColumnWidths: AG re-flexes only the columns right of a resized one, and Action is last.
    if (widths.length) api.applyColumnState({ state: widths })
  }, [])
  // Waiting for stock has no Carrier · rate column (board O03). Only a hide this page made is undone on another tab: a
  // column a person hid stays hidden. The hide is never remembered (queuePersistKeys leaves visibility out on Waiting).
  const rateHiddenByTab = useRef(false)
  const fitRate = useCallback((api: GridApi<QueueOrder>) => {
    const col = api.getColumn('rate')
    if (!col) return
    if (!rateColumnShown(tabRef.current)) {
      if (col.isVisible()) { api.setColumnsVisible(['rate'], false); rateHiddenByTab.current = true }
    } else if (rateHiddenByTab.current) {
      rateHiddenByTab.current = false
      api.setColumnsVisible(['rate'], true)
    }
  }, [])
  const onGridReady = useCallback((e: GridReadyEvent<QueueOrder>) => {
    apiRef.current = e.api
    rateHiddenByTab.current = false
    restoringRef.current = boundBefore.current ? 'again' : 'first'
    boundBefore.current = true
    try { bindState.current(e.api) } finally { restoringRef.current = 'no' }
    fitPhone(e.api)
    fitRate(e.api)
    fitAction(e.api)
  }, [fitPhone, fitRate, fitAction])
  useEffect(() => { const api = liveApi(); if (api) { fitRate(api); fitAction(api) } }, [state.tab, fitRate, fitAction, liveApi])
  useEffect(() => { const api = liveApi(); if (api) fitAction(api) }, [shortOnPage, fitAction, liveApi])

  const [selectedIds, setSelectedIds] = useState<string[]>([])
  // "Select all N matching" (O02d) was taken: the bulk acts on every order of the tab under the filters, not the page. The orders that a
  // person must look at first are not in it (the server leaves them out): `count` can go, `waiting` more wait.
  const [taken, setTaken] = useState<{ count: number; waiting: number } | null>(null)
  const allMatching = taken !== null
  const matchAbort = useRef<AbortController | null>(null)
  const sayNone = useCallback(() => toast('Every order here waits for you first. Its row says why: tick it by hand.', 'info'), [toast])
  const { gridPress, cardPress, watchPress } = useAskTicks<QueueOrder>({ rows, ticked: selectedIds, setTicked: setSelectedIds, api: liveApi, onNone: sayNone })
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<QueueOrder>['onSelectionChanged']>>((e) => {
    if (gridPress(e)) return
    const ticked = e.api.getSelectedRows().map((r) => r.id)
    setSelectedIds(ticked)
    const canGo = rowsRef.current.filter((r) => !r.askFirst)
    if (!allMatchingHolds(e.source, canGo.filter((r) => ticked.includes(r.id)).length, canGo.length)) setTaken(null)
  }, [gridPress])
  // With "all matching" on, an order a fresh read brought in is ticked too (the bulk still asks when the number moved).
  useEffect(() => {
    const api = allMatching ? liveApi() : null
    const nodes = api ? rows.flatMap((r) => (r.askFirst ? [] : api.getRowNode(r.id) ?? [])) : []
    if (api && nodes.length > 0) api.setNodesSelected({ nodes, newValue: true })
  }, [rows, allMatching, liveApi])
  const selected = useMemo(() => rows.filter((r) => selectedIds.includes(r.id)), [rows, selectedIds])
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  // The phone's cards tick through `selectedIds` alone (no grid): Clear empties it too.
  const clearSelection = useCallback(() => { setTaken(null); setSelectedIds([]); liveApi()?.deselectAll() }, [liveApi])
  // The grid and the cards do not share ticks: a change of form starts with none.
  useEffect(() => { clearSelection() }, [narrow, clearSelection])
  // A new tab, filter or page is a new list: nothing stays ticked from the old one.
  useEffect(() => {
    liveApi()?.deselectAll()
    setSelectedIds([])
    setTaken(null)
    // A select-all read for the old list stops (a write that already started is never stopped).
    matchAbort.current?.abort()
  }, [readKey, liveApi])

  const openOrder = useCallback((id: string) => {
    const next = withOrder(queryRef.current, id)
    router.replace(`${OUTBOUND_ROOT}?${next}`, { scroll: false })
  }, [router])
  // The header scan box (P1 §2d): a hit opens the order popup over this view; "Filter the queue by …" sets the search.
  const scanScope = useMemo(() => queueScan({
    baseUrl: getBackendUrl(),
    setQuery: (words) => { setSearchDraft(words); setState((q) => ({ ...q, q: words, page: 1 })) },
    hrefFor: (orderId, parcel) => orderHref(`${OUTBOUND_ROOT}?${queryRef.current}`, orderId, parcel),
  }), [setState])
  const orderOpen = parseOrderParam(query).order !== null
  const onRowClicked = useCallback<NonNullable<NexusGridProps<QueueOrder>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, [role="dialog"], .ag-selection-checkbox, input')) return
    if (e.data) openOrder(e.data.id)
  }, [openOrder])

  // ── Verbs ──
  const [createFailed, setCreateFailed] = useState<CreateResult | null>(null)
  // The bulk result closes onto the search box: the bulk button that opened it is gone (the ticks were cleared), and the
  // focus would fall to the page.
  const closeResult = useCallback(() => {
    setCreateFailed(null)
    // On a phone in select mode the search is not drawn: the page's first control takes the focus instead.
    requestAnimationFrame(() => (searchRef.current ?? hostRef.current?.querySelector<HTMLElement>('input, button, a[href]'))?.focus())
  }, [])

  // ── "Select all N matching" (O02d): every matching order, read 200 a page under the same tab and filters ──
  const total = answer?.total ?? 0
  // Page 1, then on to the answer's own page count. A change of tab or filter aborts it ('aborted': nothing is said).
  const readMatching = useCallback(async (): Promise<{ orders: QueueOrder[]; waiting: number } | string | 'aborted'> => {
    matchAbort.current?.abort()
    const controller = new AbortController()
    matchAbort.current = controller
    const state = stateRef.current
    const pages: QueueOrder[][] = []
    let waiting = 0
    try {
      for (let page = 1, last = 1; page <= last; page++) {
        const res = await fetch(`${getBackendUrl()}/api/fulfillment/outbound/pending-orders?${matchingQuery(state, page)}`, { cache: 'no-store', signal: controller.signal })
        if (controller.signal.aborted) return 'aborted'
        if (!res.ok) return await readError(res)
        const body = (await res.json()) as QueueAnswer
        pages.push(body.items ?? [])
        waiting = body.leftOut ?? 0
        last = Math.max(1, body.totalPages ?? 1)
      }
    } catch (e) {
      if (controller.signal.aborted) return 'aborted'
      return e instanceof Error ? e.message : 'The matching orders could not be read.'
    } finally {
      if (matchAbort.current === controller) matchAbort.current = null
    }
    return controller.signal.aborted ? 'aborted' : { orders: uniqueOrders(pages), waiting }
  }, [])
  // The number the person takes with "Select all N matching": the list moves by itself, so a bulk checks against this one.
  const takeAllMatching = useCallback(async () => {
    const all = await readMatching()
    if (all === 'aborted') return
    if (typeof all === 'string') { toast(`The matching orders could not be read: ${all}`, 'danger'); return }
    // A tick was taken away while it was read: the page is not taken whole any more.
    if (rowsRef.current.some((r) => !r.askFirst && !selectedRef.current.includes(r))) return
    setTaken({ count: all.orders.length, waiting: all.waiting })
  }, [readMatching, toast])
  /**
   * What the bulk bar acts on: the ticked rows, or with "all matching" every matching order that can go, and the ones ticked by hand.
   * When that number is not the one the person saw, it asks first with the real number. Null: nothing to act on (a failed read says why; an
   * aborted read or a "no" says nothing).
   */
  const bulkTargets = useCallback(async (verb: BulkVerbWords): Promise<QueueOrder[] | null> => {
    if (!taken) return selected
    const all = await readMatching()
    if (all === 'aborted') return null
    if (typeof all === 'string') { toast(`The matching orders could not be read: ${all}`, 'danger'); return null }
    const byHand = selected.filter((r) => r.askFirst)
    if (all.orders.length + byHand.length === 0) { toast('No order matches now.', 'warning'); return null }
    const ask = countChangedAsk(taken.count, all.orders.length, verb)
    if (ask && !(await confirm.ask({ level: 'confirm', ...ask }))) return null
    return uniqueOrders([all.orders, byHand])
  }, [taken, selected, readMatching, toast, confirm])

  // ── "Shipment created" (O02b): the new shipment's rate, and Buy label through the popup's keyed purchase ──
  const [created, setCreated] = useState<Created | null>(null)
  const createdGen = useRef(0)
  const createdRef = useRef(created)
  createdRef.current = created
  const step = useCallback((gen: number, event: BannerEvent) => {
    setCreated((c) => (c && c.gen === gen ? { ...c, state: bannerReducer(c.state, event) } : c))
  }, [])
  // While a label is bought, the banner stays (its answer must be shown) and no Create runs.
  const buyingLabel = created?.state.kind === 'buying'
  const closeCreated = useCallback(() => {
    if (createdRef.current?.state.kind === 'buying') return
    createdGen.current++
    setCreated(null)
  }, [])
  const readOrderShipments = useCallback(async (orderId: string): Promise<BannerShipment[] | string> => {
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/outbound/orders/${encodeURIComponent(orderId)}`, { cache: 'no-store' })
      if (!res.ok) return await readError(res)
      return ((await res.json()) as { shipments?: BannerShipment[] }).shipments ?? []
    } catch (e) {
      return e instanceof Error ? e.message : 'Nexus did not answer.'
    }
  }, [])
  const showCreated = useCallback((row: QueueOrder) => {
    const gen = ++createdGen.current
    setCreated({ gen, orderId: row.id, ref: row.channelOrderId, state: BANNER_START })
    // No carrier can buy a non-Amazon label while Sendcloud is not connected (O06): no rate read.
    if (needsCarrier(row, carrierRef.current)) return step(gen, { type: 'no-carrier' })
    void (async () => {
      const shipments = await readOrderShipments(row.id)
      if (typeof shipments === 'string') return step(gen, { type: 'failed', why: shipments })
      step(gen, { type: 'order-read', shipments })
      // The same choice the reducer makes (newest, not cancelled, not on hold, no label); none → the reducer says why.
      const picked = createdShipmentOf(shipments)
      if (!picked) return
      try {
        const res = await fetch(`${getBackendUrl()}/api/fulfillment/shipments/${encodeURIComponent(picked.id)}/rates`, { cache: 'no-store' })
        if (!res.ok) return step(gen, { type: 'failed', why: await readError(res) })
        step(gen, { type: 'rates-read', rates: ((await res.json()) as { rates?: Rate[] }).rates ?? [] })
      } catch (e) {
        step(gen, { type: 'failed', why: e instanceof Error ? e.message : 'Nexus did not answer.' })
      }
    })()
  }, [step, readOrderShipments])
  const buyCreated = useCallback(async () => {
    const c = createdRef.current
    const req = c?.state.kind === 'offer' ? buyRequest(c.state) : null
    if (!c || !req) return
    step(c.gen, { type: 'buy' })
    let r = await sendKeyed(req.intent, 'POST', req.path, req.body)
    if ((r.body as { code?: string } | null)?.code === NOT_PAID_CODE && await confirm.ask(notPaidAsk(rows.find((x) => x.id === c.orderId)?.channelOrderId ?? null))) {
      r = await sendKeyed(`${req.intent}:not-paid-ok`, 'POST', req.path, paidOrNot(req.body, true))
    }
    const flash = buyAnswer(r, 1, rows.find((x) => x.id === c.orderId)?.channel ?? undefined)
    step(c.gen, { type: 'buy-answer', ok: r.ok, flash })
    if (r.ok) emitInvalidation({ type: 'shipment.updated', meta: { count: 1 } })
    else if (flash.reload) {
      // Not sure: read the order again; Buy holds until THIS read is back (label there → bought; else the fresh parcel).
      const shipments = await readOrderShipments(c.orderId)
      step(c.gen, typeof shipments === 'string' ? { type: 'reread-failed' } : { type: 'reread', shipments })
    }
  }, [step, readOrderShipments, rows])
  // On a phone the banner sits above a long card list: a new one is scrolled into view and takes the focus.
  const createdHost = useRef<HTMLDivElement>(null)
  const createdGenShown = created?.gen ?? null
  useEffect(() => {
    if (createdGenShown === null || !narrow) return
    const el = createdHost.current
    if (!el) return
    el.scrollIntoView({ block: 'nearest' })
    uncoverFromPinnedBand(el)
    el.focus({ preventScroll: true })
  }, [createdGenShown, narrow])
  // A new tab is a new list: the banner of the last create goes (not while its label is being bought).
  useEffect(() => { closeCreated() }, [state.tab, closeCreated])

  const withBusy = useCallback(async (ids: string[], run: () => Promise<void>) => {
    setBusy((prev) => new Set([...prev, ...ids]))
    try { await run() } finally {
      setBusy((prev) => {
        const next = new Set(prev)
        for (const id of ids) next.delete(id)
        return next
      })
    }
  }, [])

  // Create shipments for these orders, in calls of at most 200 (bulk-create). Orders left without a shipment open the
  // bulk result (O02d) with the API's own reasons; its Retry sends only those orders again.
  const doCreate = useCallback(async (orders: QueueOrder[]) => {
    const ids = orders.map((o) => o.id)
    if (ids.length === 0 || createdRef.current?.state.kind === 'buying') return
    const short = orders.filter((r) => r.stockState === 'SHORT').length
    const one = orders.length === 1 ? orders[0] : null
    if (short > 0) {
      const ok = await confirm.ask({
        level: 'confirm',
        title: `Create ${ids.length === 1 ? 'a shipment' : `${ids.length} shipments`} while stock is short?`,
        confirmLabel: ids.length === 1 ? 'Create shipment' : `Create ${ids.length} shipments`,
        consequences: [`${short} of ${ids.length} ${ids.length === 1 ? 'order is' : 'orders are'} short of stock: picking may stop on the missing units.`],
        sideEffects: ['A shipment with no label yet can be cancelled from Shipments.'],
      })
      if (!ok) return
    }
    closeCreated()
    setCreateFailed(null)
    await withBusy(ids, async () => {
      let tally = NO_CREATE
      for (const part of bulkChunks(ids)) {
        try {
          const res = await fetch(`${getBackendUrl()}/api/fulfillment/shipments/bulk-create`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderIds: part }),
          })
          if (!res.ok) tally = addCreateAnswer(tally, part, { ok: false, why: await readError(res) })
          else {
            const out = await res.json() as { created?: number; errors?: { orderId: string; reason: string }[] }
            tally = addCreateAnswer(tally, part, { ok: true, created: out.created ?? 0, errors: out.errors ?? [] })
          }
        } catch (e) {
          tally = addCreateAnswer(tally, part, { ok: false, why: e instanceof Error ? e.message : 'The shipments could not be created.' })
        }
      }
      const words = createResultWords(tally.created, tally.asked, tally.errors.length)
      toast(words.words, words.tone)
      if (tally.errors.length > 0) setCreateFailed({ kind: 'create', tally, asked: orders })
      if (tally.created > 0) emitInvalidation({ type: 'shipment.created', meta: { count: tally.created } })
      if (one && tally.created === 1) showCreated(one)
      clearSelection()
      void load()
    })
  }, [confirm, withBusy, toast, clearSelection, load, showCreated, closeCreated])

  // Part shipments — "Ship what we have" (Waiting for stock): one call per ticked order; the confirm names every short
  // line (need, have, what ships now, what stays on the order in a held parcel).
  // Every order that got no part shipment is named with the API's own reason in the bulk result (Retry: only those).
  const doPartShip = useCallback(async (orders: QueueOrder[]) => {
    const picked = orders.filter((r) => r.stockState === 'SHORT')
    if (picked.length === 0) { toast('No matching order is short of stock.', 'warning'); return }
    const label = (id: string) => picked.find((r) => r.id === id)?.channelOrderId ?? id
    const words = partShipConfirm(picked)
    const ok = await confirm.ask({ level: 'confirm', ...words })
    if (!ok) return
    const pickedIds = picked.map((r) => r.id)
    setCreateFailed(null)
    await withBusy(pickedIds, async () => {
      let done = 0
      const errors: { orderId: string; reason: string }[] = []
      for (const id of pickedIds) {
        try {
          const res = await fetch(`${getBackendUrl()}/api/fulfillment/outbound/orders/${encodeURIComponent(id)}/ship-what-we-have`, { method: 'POST' })
          if (res.ok) done++
          else errors.push({ orderId: id, reason: await readError(res) })
        } catch (e) {
          errors.push({ orderId: id, reason: e instanceof Error ? e.message : 'Nexus could not do this.' })
        }
      }
      const result = partShipResultWords(done, pickedIds.length, errors[0] ? `${label(errors[0].orderId)}: ${errors[0].reason}` : null)
      toast(result.words, result.tone)
      if (errors.length > 0) setCreateFailed({ kind: 'part', tally: { asked: pickedIds.length, created: done, errors }, asked: picked })
      if (done > 0) emitInvalidation({ type: 'shipment.created', meta: { count: done } })
      clearSelection()
      void load()
    })
  }, [confirm, withBusy, toast, clearSelection, load])

  // Release · Snooze · Wake, in calls of at most 200 order ids; one toast from the server's own counts.
  const doVerb = useCallback(async (verb: QueueVerb, orders: QueueOrder[], choice?: SnoozeChoice) => {
    const ids = orders.map((o) => o.id)
    if (ids.length === 0) return
    const until = verb === 'snooze' && choice ? snoozeUntil(choice, new Date()).toISOString() : undefined
    const label = (id: string) => orders.find((o) => o.id === id)?.channelOrderId ?? id
    // One parcel with a paid label that is not in Nexus: the person says that it is void. Among many it stays on hold, with the reason.
    const paid = verb === 'release' && orders.length === 1 && isPaidLabelHold(orders[0].hold?.reason) ? orders[0] : null
    if (paid && !(await confirm.ask(paidLabelAsk(paid.channelOrderId, paid.hold!.reason!)))) return
    await withBusy(ids, async () => {
      let tally = NO_VERB
      for (const part of bulkChunks(ids)) {
        try {
          const res = await fetch(`${getBackendUrl()}/api/fulfillment/outbound/orders/${verb}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderIds: part, ...(until ? { until } : {}), ...(paid ? { labelSettled: true } : {}) }),
          })
          tally = addVerbAnswer(tally, part, res.ok
            ? { ok: true, ...(await res.json() as { released?: number; snoozed?: number; woken?: number; until?: string; skipped?: Skipped[] }) }
            : { ok: false, why: await readError(res) })
        } catch (e) {
          tally = addVerbAnswer(tally, part, { ok: false, why: e instanceof Error ? e.message : 'Nexus could not do this.' })
        }
      }
      const failed = verbFailedWords(tally)
      if (failed && tally.changed === 0 && tally.skipped.length === 0) toast(tally.firstError ?? failed, 'danger')
      else {
        const left = new Set(tally.skipped.map((x) => x.orderId))
        const words = verbResultWords(verb, tally.changed, tally.skipped.length, tally.until, orders.filter((o) => !o.hold && !left.has(o.id)).length)
        const skipped = tally.skipped.length ? ` ${tally.skipped.slice(0, 3).map((x) => skipWords(x, label(x.orderId))).join('; ')}` : ''
        toast(`${words.words}${skipped}${failed ? ` ${failed}` : ''}`, failed ? 'warning' : words.tone)
      }
      if (verb === 'release' && tally.changed > 0) emitInvalidation({ type: 'shipment.updated', meta: { count: tally.changed } })
      clearSelection()
      void load()
    })
  }, [confirm, withBusy, toast, clearSelection, load])

  // Hold: the window of Orders for the orders of the press, then the calls. A held order stands under On hold until Release or its time.
  const [holding, setHolding] = useState<Holding | null>(null)
  const holdFrom = useRef<HTMLElement | null>(null)
  const askHold = useCallback(async (orders: QueueOrder[]) => { setHolding({ orders, plan: planOf(orders, new Date()), problem: null }) }, [])
  const doHold = useCallback(async ({ orders, plan }: Holding, press: HoldPress) => {
    setHolding((h) => h && { ...h, problem: null })
    await withBusy(orders.map((o) => o.id), async () => {
      const run = await runHold(plan, press)
      const { tone, words } = holdWords(run)
      if (run.held.length > 0) emitInvalidation({ type: 'shipment.updated', meta: { count: run.held.length } })
      // Nothing went: the window stays, with what was typed, and says why.
      if (run.held.length === 0) { setHolding((h) => h && { ...h, problem: words }); void load(); return }
      // The Undo gives back what was there: not offered when the hold took the place of a snooze or a question.
      const was = new Map(orders.map((o) => [o.id, o]))
      const free = run.held.every((id) => { const o = was.get(id); return !!o && !o.snoozedUntil && !o.wait })
      const undo = async () => {
        const wrong = await undoHold(run.held)
        emitInvalidation({ type: 'shipment.updated', meta: { count: run.held.length } })
        void load()
        return wrong
      }
      toast(free ? <UndoWords words={words} undo={undo} after={run.held.length === 1 ? 'Released. It is back in the queue.' : 'Released. They are back in the queue.'} /> : words, tone, { duration: 10_000 })
      setHolding(null)
      clearSelection()
      void load()
    })
  }, [withBusy, toast, clearSelection, load])
  /** The window closes: to the button that opened it, else to where the person stood, else to the search (on a phone the cards take the focus: Select). */
  const afterHold = useCallback((): HTMLElement | null => {
    const from = holdFrom.current
    return hostRef.current?.querySelector<HTMLElement>('[data-press="hold"]') ?? (from?.isConnected && from !== document.body ? from : searchRef.current)
  }, [])

  // ── One bulk at a time (a second press while one is open sends nothing); the verbs hold with "Working…" meanwhile ──
  const [running, setRunning] = useState(false)
  const [runner] = useState(() => oneRun(setRunning))
  const createShipments = useCallback((orders: QueueOrder[]) => runner.run(() => doCreate(orders)), [runner, doCreate])
  const shipWhatWeHave = useCallback((orders: QueueOrder[]) => runner.run(() => doPartShip(orders)), [runner, doPartShip])
  const runVerb = useCallback((verb: QueueVerb, orders: QueueOrder[], choice?: SnoozeChoice) => runner.run(() => doVerb(verb, orders, choice)), [runner, doVerb])
  /** The bulk bar's verbs: on the ticked rows, or on every matching order (read, and asked about when the count moved). */
  const onTargets = useCallback((words: BulkVerbWords, act: (orders: QueueOrder[]) => Promise<void>) => () => runner.run(async () => {
    const orders = await bulkTargets(words)
    if (orders && orders.length > 0) await act(orders)
  }), [runner, bulkTargets])
  const holdTargets = useCallback((read: () => Promise<QueueOrder[] | null>) => {
    holdFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    return runner.run(async () => { const orders = await read(); if (orders && orders.length > 0) await askHold(orders) })
  }, [runner, askHold])
  const rowOf = useCallback((id: string) => rows.filter((r) => r.id === id), [rows])

  // The row action reads the latest verbs through the ref; a busy change redraws the action cells.
  verbsRef.current = {
    create: (id) => void createShipments(rowOf(id)),
    release: (id) => void runVerb('release', rowOf(id)),
    wake: (id) => void runVerb('wake', rowOf(id)),
    partShip: (id) => void shipWhatWeHave(rowOf(id)),
    orderHref: (id) => orderHref(`${OUTBOUND_ROOT}?${queryRef.current}`, id),
    busy,
    heldReason: !canManage ? MANAGE : checking ? CHECKING : running ? WORKING : null,
    createHeld: buyingLabel ? BUYING : null,
    tab: state.tab,
    carrierConnected,
    rates: rateMap,
    prices: priceMap,
    askPrice: (id) => void askPrice(id),
  }
  useEffect(() => { liveApi()?.refreshCells({ columns: REF_COLUMNS, force: true }) }, [busy, canManage, checking, running, buyingLabel, query, carrierConnected, rateMap, priceMap, liveApi])

  const exportCsv = useCallback(() => runner.run(async () => {
    const picked = selected.length ? await bulkTargets(BULK_VERB_WORDS.export) : rows
    if (!picked || picked.length === 0) return
    downloadCsv(csvFileName('ship-queue', { suffix: state.tab, filtered: selected.length > 0 || hasFilters(state) }), toCsv(picked, SHIP_QUEUE_CSV_COLUMNS))
    toast(`${picked.length} ${picked.length === 1 ? 'order' : 'orders'} exported.`, 'success')
  }), [runner, selected, bulkTargets, rows, state, toast])

  // ── Keys (ONE info icon in the footer lists them) ──
  const focusedRow = useCallback((): QueueOrder | null => {
    const api = liveApi()
    const cell = api?.getFocusedCell()
    return cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data ?? null : null
  }, [liveApi])
  /** A key acts on what the bulk bar would (the ticked rows, or every matching order), else on the focused row. */
  const targetOrders = useCallback(async (words: BulkVerbWords): Promise<QueueOrder[]> => {
    if (selectedIds.length) return (await bulkTargets(words)) ?? []
    const r = focusedRow()
    return r ? [r] : []
  }, [selectedIds, bulkTargets, focusedRow])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    if (!api) return
    const cell = api.getFocusedCell()
    const count = api.getDisplayedRowCount()
    if (count === 0) return
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'order')
  }, [liveApi])
  const actions = tabActions(state.tab)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: () => searchRef.current?.focus() },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'x', label: 'Tick the row', run: () => { const r = focusedRow(); const node = r ? liveApi()?.getRowNode(r.id) : null; node?.setSelected(!node.isSelected()) } },
    { key: 'Enter', label: 'Open the order', run: () => { const r = focusedRow(); if (r) openOrder(r.id) } },
    // A key starts at most one run, like the buttons (the runner refuses a second while one is open).
    { key: 'c', label: 'Create shipments', run: () => void runner.run(async () => doCreate(await targetOrders(BULK_VERB_WORDS.create))), disabled: !actions.create ? 'Not on this tab' : !canManage ? MANAGE : checking ? CHECKING : running ? WORKING : buyingLabel ? BUYING : false },
    { key: 'h', label: 'Hold', run: () => void holdTargets(() => targetOrders(BULK_VERB_WORDS.hold)), disabled: !actions.hold ? 'Not on this tab' : !canManage ? MANAGE : checking ? CHECKING : running ? WORKING : false },
    { key: 'z', label: 'Snooze 1 hour', run: () => void runner.run(async () => doVerb('snooze', await targetOrders(BULK_VERB_WORDS.snooze), '1h')), disabled: !actions.snooze ? 'Not on this tab' : !canManage ? MANAGE : checking ? CHECKING : running ? WORKING : false },
    ...TAB_DEFS.map((t) => ({ key: t.key, label: t.label, run: () => setState((q) => ({ ...q, tab: t.id, page: 1 })) })),
    { key: 'Escape', label: 'Clear the ticks', run: clearSelection },
  ]
  // The keys walk the grid: none on a phone (no grid, no key hint).
  // A scan while nothing has the focus: no letter of the code is a key (06-11).
  const alone = useScanGuard({ enabled: !orderOpen && !narrow })
  useSteadyBar(hostRef, selected.length > 0)
  const hints = useGridShortcuts(hostRef, aloneKeys(alone, shortcuts), { enabled: !orderOpen && !narrow, fromPage: true })
  const keyHints = useMemo(() => queueKeyHints(hints), [hints])
  usePageKeys(narrow ? null : keyHints)

  // ── Tabs, tiles, filters ──
  const setTab = useCallback((id: string) => setState((q) => ({ ...q, tab: id as ShipQueueTab, page: 1 })), [setState])
  const tabs = useMemo(() => TAB_DEFS.map((t) => ({ id: t.id, label: t.label, count: tabCount(answer, t.id) })), [answer])
  // The Due bar's chips are the Due filter (a press adds or drops that part; Esc clears it).
  const onDue = useCallback((u: Urgency | null) => setState((q) => (u ? toggleUrgency(q, u) : { ...q, urgency: [], page: 1 })), [setState])
  const channelOptions = useMemo(() => {
    // Board V02: only the channels that have orders, each with its count (a ticked one stays, with its 0); before the
    // first read, the known channels with no count.
    const by = answer?.counts.byChannel
    const seen = new Set([...(by ? Object.keys(by).filter((c) => (by[c] ?? 0) > 0) : KNOWN_CHANNELS), ...state.channel])
    return [...seen].map((c) => ({ value: c, label: CHANNEL_LABEL[c] ?? c, count: by ? (by[c] ?? 0) : undefined }))
  }, [answer, state.channel])
  const marketChoices = useMemo(() => marketOptions(rows, state.market).map((m) => ({ value: m, label: m })), [rows, state.market])
  // Visual pass (P1 §2, board V02): the filters are chips in the grid toolbar — Channel, Market, Due — and Sort is a chip
  // at their end. Due is the same filter as the ship-by tiles (one filter, two controls).
  const dueChoices = useMemo(() => URGENCY_DEFS.map((d) => ({ value: d.id, label: d.label, count: urgencyCount(answer, d.id) ?? undefined })), [answer])
  const restHere = answer?.counts.restHere ?? 0
  const dimensions = useMemo<FilterDimension[]>(() => [
    { key: 'channel', label: 'Channel', kind: 'multiselect', allLabel: 'All channels', options: channelOptions, value: state.channel, onChange: (next) => setState((q) => ({ ...q, channel: [...next].sort(), page: 1 })) },
    { key: 'market', label: 'Market', kind: 'multiselect', allLabel: 'All markets', options: marketChoices, value: state.market, onChange: (next) => setState((q) => ({ ...q, market: [...next].sort(), page: 1 })) },
    {
      key: 'due', label: 'Due', kind: 'multiselect', allLabel: 'Any ship-by', options: dueChoices, value: state.urgency,
      onChange: (next) => setState((q) => ({ ...q, urgency: URGENCY_DEFS.map((d) => d.id).filter((id) => next.includes(id)), page: 1 })),
    },
    // Only where it says something: the rest of a part shipment, and its stock came (06-21).
    ...(state.tab === 'held' && (state.here || restHere > 0) ? [{
      key: 'here', label: 'Stock', kind: 'multiselect' as const, allLabel: 'Any', options: [{ value: 'here', label: `${REST_HERE.word} (${restHere})` }], value: state.here ? ['here'] : [],
      onChange: (next: string[]) => setState(({ here: _here, ...q }) => ({ ...q, ...(next.length ? { here: true as const } : {}), page: 1 })),
    }] : []),
  ], [state.tab, state.here, restHere, channelOptions, marketChoices, dueChoices, state.channel, state.market, state.urgency, setState])
  const sortChip = useMemo(() => ({
    options: SORT_OPTIONS, value: state.sort, onChange: (next: string) => setState((q) => ({ ...q, sort: next as ShipQueueSort, page: 1 })),
  }), [state.sort, setState])
  const filtered = hasFilters(state)
  const clearAll = useCallback(() => {
    setSearchDraft('')
    setState(clearFilters)
  }, [setState])

  // "No orders match" (a filter is on) is the grid's own empty overlay; an empty tab with no filter is the card's empty
  // state (board O05), which on Ready offers the orders that wait for stock.
  const noRowsParams = useMemo(() => (
    { title: 'No orders match', message: 'Clear a filter or the search to see more.', action: { label: 'Clear filters', onClick: clearAll } }
  ), [clearAll])
  const emptyTab = !!answer && rows.length === 0 && !filtered
  const offerWaiting = waitingOffer(state.tab, filtered, answer)
  // Board O05: an empty Ready tab after parcels left today earns the all-clear; with none shipped the plain empty state.
  const earned = answer ? earnedAllClear(state.tab, rows.length, filtered, today.kind === 'ok' ? today.today : null) : null
  const emptyTabState = earned !== null ? (
    <EndState
      title={`All ready orders out · ${earned} shipped today`}
      body="Nothing is ready to ship. Shipped today counts parcels since 00:00 Rome time."
      headingLevel={2}
      focusOnMount={false}
      actions={[
        ...(offerWaiting ? [{ label: offerWaiting, onClick: () => setTab('waiting') }] : []),
        { label: 'Open End of day', onClick: () => router.push(outboundHref('endOfDay')) },
      ]}
    />
  ) : (
    <EmptyState
      icon={<Inbox size={20} aria-hidden />}
      title={tabDef(state.tab).empty}
      description={tabDef(state.tab).emptyHint}
      action={offerWaiting ? <Button size="sm" onClick={() => setTab('waiting')}>{offerWaiting}</Button> : undefined}
    />
  )

  // ── Bulk bar ──
  const held = !canManage ? MANAGE : checking ? CHECKING : running || busy.size > 0 ? WORKING : undefined
  // Ticked by hand although a person must look at them first; the others like them are said beside the count.
  const byHand = selected.filter((r) => r.askFirst).length
  const canGo = rows.filter((r) => !r.askFirst).length
  const ticked = taken ? taken.count + byHand : selected.length
  const waiting = waitForYou((taken ? taken.waiting : rows.length - canGo) - byHand)
  const snoozeItems: MenuItemDef[] = SNOOZE_CHOICES.map((c) => ({ id: `snooze-${c.id}`, label: c.label, onSelect: () => void onTargets(BULK_VERB_WORDS.snooze, (o) => doVerb('snooze', o, c.id))() }))
  const bulkActions = selected.length === 0 ? null : (
    <GridSelectionActions>
      {actions.create && (
        <Button size="sm" variant="primary" onClick={() => void onTargets(BULK_VERB_WORDS.create, doCreate)()} heldReason={held ?? (buyingLabel ? BUYING : undefined)}>
          <PackagePlus size={13} aria-hidden /> <SelectionLabel>{bulkCreateLabel(ticked)}</SelectionLabel>
        </Button>
      )}
      {actions.partShip && (
        <PartShipButton onClick={() => void onTargets(BULK_VERB_WORDS.partShip, doPartShip)()} heldReason={held ?? (allMatching || selected.some((r) => r.stockState === 'SHORT') ? undefined : 'No ticked order is short of stock')} />
      )}
      {actions.release && (
        <Button size="sm" onClick={() => void onTargets(BULK_VERB_WORDS.release, (o) => doVerb('release', o))()} heldReason={held}>
          <PlayCircle size={13} aria-hidden /> <SelectionLabel>Release</SelectionLabel>
        </Button>
      )}
      {actions.hold && (
        <Button size="sm" data-press="hold" onClick={() => void holdTargets(() => bulkTargets(BULK_VERB_WORDS.hold))} heldReason={held}>
          <PauseCircle size={13} aria-hidden /> <SelectionLabel>Hold</SelectionLabel>
        </Button>
      )}
      {actions.snooze && (held ? (
        <Button size="sm" heldReason={held}><BellOff size={13} aria-hidden /> <SelectionLabel>Snooze</SelectionLabel></Button>
      ) : (
        <Menu label={<><BellOff size={13} aria-hidden /> <SelectionLabel>Snooze until…</SelectionLabel></>} items={snoozeItems} triggerProps={{ 'aria-label': 'Snooze the ticked orders until' }} />
      ))}
      {actions.wake && (
        <Button size="sm" onClick={() => void onTargets(BULK_VERB_WORDS.wake, (o) => doVerb('wake', o))()} heldReason={held}>
          <BellRing size={13} aria-hidden /> <SelectionLabel>Wake</SelectionLabel>
        </Button>
      )}
      <Button size="sm" variant="link" onClick={clearSelection}>Clear</Button>
    </GridSelectionActions>
  )

  // ── Pager ──
  const pageCount = Math.max(1, answer?.totalPages ?? 1)
  const onPage = useCallback((page: number) => setState((q) => ({ ...q, page })), [setState])
  const onPageSize = useCallback((pageSize: number) => setState((q) => ({ ...q, pageSize, page: 1 })), [setState])

  const count = selected.length
    ? (
      <>
        <SelectAllMatching
          ticked={selected.length - byHand} onPage={canGo} total={taken ? ticked : total > rows.length ? total : canGo} all={allMatching} noun={NOUN} onSelectAll={() => void takeAllMatching()}
          labels={{ selected: () => `Selected ${selected.length} of ${rows.length} on this page` }}
        />
        {waiting && ` · ${waiting}`}
      </>
    )
    : failed ? 'Not read' : answer ? orderCountWords(total, filtered) : 'Reading…'

  // ── Shared by the grid and the cards ──
  // R-V1: one failed-read pattern (`_ui/ReadError`): nothing shown → "Could not read the ship queue"; rows shown → one
  // warning banner "Could not refresh the ship queue" and the rows stay.
  const readFailed = <ReadError thing="the ship queue" error={current?.error ?? 'Nexus did not answer.'} shown={false} onRetry={() => void load()} reading={reading} />
  const banners = (
    <>
      {banner === 'no-carrier' && (
        <Banner tone="info" title="No carrier is connected yet">
          Shipments can be created, but labels need a carrier. Set up <InlineLink href={outboundHref('carriers')}>Carriers</InlineLink>,{' '}
          <InlineLink href={outboundHref('shippingRules')}>Shipping rules</InlineLink> and <InlineLink href={outboundHref('routing')}>Warehouse routing</InlineLink>.
        </Banner>
      )}
      {banner === 'no-sendcloud-amazon-ok' && (
        <Banner tone="info" title="Sendcloud is not connected">
          Amazon orders can still buy labels with Amazon Buy Shipping. For other orders, set up <InlineLink href={outboundHref('carriers')}>Carriers</InlineLink>,{' '}
          <InlineLink href={outboundHref('shippingRules')}>Shipping rules</InlineLink> and <InlineLink href={outboundHref('routing')}>Warehouse routing</InlineLink>.
        </Banner>
      )}
      {answer && <ReadError thing="the ship queue" error={current?.error} shown at={current?.at} onRetry={() => void load()} reading={reading} />}
      {created && (
        <div ref={createdHost} tabIndex={-1} role="group" aria-label={`Shipment created for ${created.ref}`}>
          <CreatedBanner created={created} heldReason={!canManage ? MANAGE : checking ? CHECKING : null} openOrderHref={withOrderSection(query, created.orderId)} onBuy={() => void buyCreated()} onDismiss={closeCreated} />
        </div>
      )}
    </>
  )
  const pager = (
    <GridPager
      page={state.page}
      pageCount={pageCount}
      pageSize={state.pageSize}
      pageSizes={SHIP_QUEUE_PAGE_SIZES}
      onPage={onPage}
      onPageSize={onPageSize}
      hidePageSize={narrow}
      touch={narrow}
    />
  )

  // The sheet's footer (board O02 / O05, lead RULING R2 / L2): the DS's one sheet footer — "12 orders", then the pager
  // with rows per page (only when there is more than one page) and the round `?` with the keys.
  const sheetFooter = (
    <GridSheetFooter
      count={answer ? orderCountWords(total, filtered) : 'Reading…'}
      hints={keyHints}
      pager={{ page: state.page, pageCount, pageSize: state.pageSize, pageSizes: SHIP_QUEUE_PAGE_SIZES, onPage, onPageSize }}
    />
  )

  const dialogs = (
    <>
      {createFailed && <CreateResultModal result={createFailed} heldReason={held ?? null} onClose={closeResult} onRetry={(failedIds) => {
        const again = retryOrders(failedIds, createFailed.asked)
        void (createFailed.kind === 'part' ? shipWhatWeHave(again) : createShipments(again))
      }} />}
      {holding && (
        <HoldWindow
          number={holding.orders[0]?.channelOrderId ?? ''} who={holding.orders[0]?.customerName ?? null} count={holding.plan.timed.length + holding.plan.open.length}
          shipBy={null} noParcel plan={holding.plan} amazonLate={amazonLate(holding.plan)} busy={running} problem={holding.problem} returnFocusTo={afterHold}
          onClose={() => setHolding(null)} onHold={(press) => void runner.run(() => doHold(holding, press))}
        />
      )}
      {confirm.element}
    </>
  )

  // ── Phone (≤ 760 px, board O02ShipQueuePhone): the scan box in the page, the cards instead of the grid ──
  // The board leaves out the Views menu, Export, "Select all N matching", Wake and Ship what we have in the bulk
  // bar, the Sort control (its words stand by the count) and the key hint; the cards keep the row's own buttons.
  if (narrow) {
    const sortLabel = SORT_OPTIONS.find((o) => o.value === state.sort)?.label ?? ''
    const phoneBulk = (
      <>
        {actions.create && (
          <Button variant="primary" onClick={() => void onTargets(BULK_VERB_WORDS.create, doCreate)()} heldReason={held ?? (buyingLabel ? BUYING : undefined)}>
            <PackagePlus size={15} aria-hidden /> {bulkCreateLabel(ticked)}
          </Button>
        )}
        {actions.hold && <Button data-press="hold" onClick={() => void holdTargets(() => bulkTargets(BULK_VERB_WORDS.hold))} heldReason={held}>Hold</Button>}
        {actions.release && <Button onClick={() => void onTargets(BULK_VERB_WORDS.release, (o) => doVerb('release', o))()} heldReason={held}>Release</Button>}
        {actions.snooze && (held
          ? <Button heldReason={held}>Snooze…</Button>
          : <Menu touch label="Snooze…" items={snoozeItems} triggerProps={{ 'aria-label': 'Snooze the ticked orders until' }} />)}
        <Button variant="link" onClick={clearSelection}>Clear</Button>
      </>
    )
    const cardState = failed ? readFailed : !answer || rows.length > 0 ? null : filtered ? (
      <EmptyState title="No orders match" description="Clear a filter or the search to see more." action={<Button onClick={clearAll}>Clear filters</Button>} />
    ) : emptyTabState
    return (
      <OutboundFrame
        kind="sheet"
        title="Ship queue"
        actions={(
          // Board O02ShipQueuePhone: scan and refresh as two icon buttons beside the title (44 px targets, R-V5).
          <>
            <Button size="sm" variant="quiet" className="icon" touch aria-label={SCAN_LABEL} aria-expanded={scanOpen} onClick={() => setScanOpen((o) => !o)}>
              <ScanBarcode size={18} aria-hidden />
            </Button>
            <Button size="sm" variant="quiet" className="icon" touch aria-label="Refresh" onClick={refresh} heldReason={reading ? 'Reading…' : undefined}>
              <RefreshCw size={18} aria-hidden />
            </Button>
          </>
        )}
      >
        <div ref={hostRef} className={s.phone} onClickCapture={watchPress}>
          {scanOpen && <ScanBox scope={scanScope} touch autoFocus />}
          {banners}
          <Tabs ariaLabel="Ship queue" tabs={tabs} active={state.tab} onChange={setTab} overflow="scroll" touch />
          <QueueBars phone tab={state.tab} answer={barsAnswer} failed={failed} urgency={state.urgency} onUrgency={onDue} today={today} filtered={filtered} />
          <QueueCards
            rows={failed ? [] : answer ? rows : null}
            verbs={verbsRef.current}
            count={answer ? [cardCountWords(total, filtered, sortLabel), selected.length > 0 ? waiting : null].filter(Boolean).join(' · ') : undefined}
            search={(
              <Input
                ref={searchRef}
                type="search"
                aria-label={SEARCH_LABEL}
                placeholder="Search"
                touch
                leadingIcon={<Search size={15} aria-hidden />}
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
              />
            )}
            tools={<FilterBar layout="chips" dimensions={dimensions} sort={sortChip} onClear={clearAll} activeCount={state.channel.length + state.market.length + state.urgency.length + (state.q ? 1 : 0) + (state.here ? 1 : 0)} />}
            state={cardState}
            selected={selectedIds}
            onSelect={cardPress}
            actions={phoneBulk}
          />
          {!failed && pageCount > 1 && pager}
        </div>
        {dialogs}
      </OutboundFrame>
    )
  }

  return (
    <OutboundFrame
      kind="sheet"
      title="Ship queue"
      subtitle="Orders we still have to ship from our own warehouses"
      actions={(
        <>
          <ScanBox scope={scanScope} />
          <Button size="sm" onClick={refresh} heldReason={reading ? 'Reading…' : undefined}>
            <RefreshCw size={13} aria-hidden /> Refresh
          </Button>
        </>
      )}
    >
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {banners}
          <Tabs ariaLabel="Ship queue" tabs={tabs} active={state.tab} onChange={setTab} />
          <QueueBars tab={state.tab} answer={barsAnswer} failed={failed} urgency={state.urgency} onUrgency={onDue} today={today} filtered={filtered} />
        </div>

        <GridCard
          dock
          toolbar={(
            <GridToolbar
              count={count}
              right={(
                <>
                  <GridViewsMenu views={gridState} heldReason={checking ? CHECKING : canSaveViews ? null : SAVE_VIEWS} />
                  <Button size="sm" onClick={() => void exportCsv()} heldReason={rows.length === 0 ? 'No orders on this page' : undefined}>
                    <Download size={13} aria-hidden /> {selected.length ? 'Export ticked' : 'Export CSV'}
                  </Button>
                </>
              )}
            >
              {bulkActions ?? (
                <>
                  <GridSearchSlot>
                    <Input
                      ref={searchRef}
                      size="sm"
                      type="search"
                      aria-label={SEARCH_LABEL}
                      placeholder="Search order, customer, email or SKU"
                      leadingIcon={<Search size={13} aria-hidden />}
                      value={searchDraft}
                      onChange={(e) => setSearchDraft(e.target.value)}
                    />
                  </GridSearchSlot>
                  <FilterBar layout="chips" dimensions={dimensions} sort={sortChip} onClear={clearAll} activeCount={state.channel.length + state.market.length + state.urgency.length + (state.q ? 1 : 0) + (state.here ? 1 : 0)} />
                </>
              )}
            </GridToolbar>
          )}
          footer={failed ? undefined : sheetFooter}
        >
          {failed ? readFailed : emptyTab ? emptyTabState : (
            // Compact (board O02, lead RULING R1): 40 px two-line rows with the 32 px photo, which reads the density from
            // context (a NexusGrid `density` prop sizes the rows only).
            <GridDensityProvider value="compact">
              <NexusGrid<QueueOrder>
                fill
                rows="two-line"
                rowData={rows}
                getRowId={ROW_ID}
                columnDefs={columnDefs}
                rowSelection={SELECTION}
                initialState={shownColumns.current ?? gridState.initialState}
                onStateUpdated={onStateUpdated}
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
      </div>

      {dialogs}
    </OutboundFrame>
  )
}

/**
 * The bulk result (board O02d): "3 orders got no shipment" · "61 of 64 shipments were created." · each order with the
 * API's own reason · Close · "Retry 3 failed" (only those orders, through the same Create — a short order asks first).
 */
function CreateResultModal({ result, heldReason, onClose, onRetry }: {
  result: CreateResult; heldReason: string | null; onClose: () => void; onRetry: (failedIds: string[]) => void
}) {
  const labelOf = (id: string) => result.asked.find((o) => o.id === id)?.channelOrderId ?? id
  const v = createResult(result.tally, labelOf, result.kind)
  return (
    <BulkResultModal
      open
      onClose={onClose}
      title={v.title}
      subtitle={v.subtitle}
      rows={v.rows}
      note={v.note}
      retry={{ label: v.retryLabel, onRetry, heldReason }}
    />
  )
}

/** The popup over the queue, on the order's Parcels tab (where its label is bought or the refusal is looked at). */
function withOrderSection(query: string, orderId: string): string {
  return `${OUTBOUND_ROOT}?${withOrder(query, orderId, null, 'parcels')}`
}

/**
 * "Shipment created for <order>" (board O02b); its words and states in `createdBanner.ts`. Always "Open in Shipments";
 * Buy label · €x (the price shown is the price sent); "Open the order" when nothing can be bought here. No Dismiss while
 * a label is bought: its answer is always shown.
 */
function CreatedBanner({ created, heldReason, openOrderHref, onBuy, onDismiss }: {
  created: Created; heldReason: string | null; openOrderHref: string; onBuy: () => void; onDismiss: () => void
}) {
  const v = bannerView(created.ref, created.state)
  return (
    <Banner
      tone={v.tone}
      title={v.title}
      onDismiss={v.dismissable ? onDismiss : undefined}
      action={(
        <>
          <Button size="sm" asChild><Link href={OUTBOUND_SHIPMENTS}>Open in Shipments</Link></Button>
          {v.openOrder && <Button size="sm" asChild><Link href={openOrderHref} scroll={false}>Open the order</Link></Button>}
          {v.buy && <MoneyButton verb="Buy label" size="sm" amount={v.buy.amount} heldReason={v.buy.held ?? heldReason} onClick={onBuy} />}
        </>
      )}
    >
      {v.carriersLink ? <>{v.desc} <InlineLink href={outboundHref('carriers')}>Carriers</InlineLink>.</> : v.desc}
    </Banner>
  )
}

/** A link inside a banner's sentence: underlined in the link ink, the sentence's own size (Link alone draws plain text). */
function InlineLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className={s.textLink}>{children}</Link>
}
