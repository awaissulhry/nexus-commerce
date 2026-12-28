'use client'

/**
 * Outbound › Shipments (`/fulfillment/outbound/shipments`, plan U6 PR 1; boards O18LabelToBuy, O18bStates). A sheet page:
 * the band, then the notices, the tabs and the filter bar, then the grid card (toolbar, header) that docks under the band
 * while the page scrolls (as Pick lists).
 *
 *   Tabs        Label to buy · Label printed · In transit · Delivered · Exceptions, each with the server's count
 *               once read (no count while unknown — never a guessed 0); with a filter on, the counts stay the tab's own.
 *               Trash is a toolbar chip "Trash n" beside Export CSV (visual pass, board O21; key 6 still opens it).
 *   Reason bar  Exceptions only (board O20): "Why they need a look", the pipeline's split by reason; a part filters the
 *               tab (`reason=`).
 *   Filters     Carrier, Warehouse, Channel, Created (one from–to chip), Stage (Label to buy), Sort: chips in the sheet toolbar beside the search (V02). All in the address.
 *   Sheet       the board's columns per tab (shipmentColumns.tsx); a row or its order number opens the order popup
 *               (`?order=`), which walks this list with J / K (usePublishOrderList)
 *   Label to buy  "Buy label · €price" per row (the rate read for the row, bulk-rates); a manual carrier "Enter tracking";
 *               an order that a person must look at first says why in its row and starts without its tick (useAskTicks);
 *               ticked rows: "Buy n labels · €total" (asks once, then one keyed buy per parcel and the result), Print
 *               pack slips, Hold, Move to trash. A 409 shows in the board's CONFLICTS words.
 *   States      skeleton (O18b), "Shipments did not load" + Try again, empty per tab, "No shipments match" + Clear filters
 *
 *   Label printed (PR 2, O19)  row: Mark shipped, Reprint; ticked: Mark n shipped
 *               (asks), Print n labels again (one PDF), Void labels (asks), Hold and Move to trash
 *               held ("Void the label first"); a bulk step that did not all go through shows its result (O19b's frame)
 *   In transit  Mark delivered, asks first (O19c) · Delivered: Open (O19d)
 *
 *   Exceptions (PR 3, O20)  row: the problem's button (Mark shipped · Retry tracking · Track; Open order when returned)
 *               and ⋯ (Void label… · Retry tracking · Release · Contact customer… · Open the order · Open the return);
 *               ticked: Retry tracking (n) · Void labels (n), n = the ticked rows each takes (useExcTrashSteps)
 *   Trash (PR 3, O21)  row: Restore · ticked: Restore n · Delete permanently (typed DELETE; held where a label exists)
 *               A 409 shows in the board's CONFLICTS words (O22).
 *
 *   Phone (PR 4, ≤ 760 px, O18LabelToBuyPhone)  the band: the title and End of day (no subtitle on a phone, F9); the notices, the tabs
 *               and the cards inside the band's 16 px edge (ShipmentCards: one button per card, 44 px); five cards, then
 *               "Show n more"; the sort on the cards (Newest / Oldest first; not in the phone's Filters); Select →
 *               the tab's bulk button (Buy n labels · € / Mark n shipped / Exceptions' and Trash's two); no Select on
 *               In transit and Delivered; no key hint.
 *
 * The read follows the address, the window's focus, a minute's timer and other tabs' shipment changes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ban, Download, Pause, Printer, RefreshCw, RotateCcw, Search, Sunset, Tag as TagIcon, Trash2, Truck, Undo2 } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, Field, Tabs, ToastProvider, useActionConfirm, useNarrow, useToast } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, GridSheetFooter,
  GridViewsMenu, NexusGrid, SelectionLabel, csvFileName, downloadCsv, gridSelection, toCsv, useGridShortcuts, useGridState,
  type GridApi, type GridReadyEvent, type GridShortcut, type GridStateKey, type NexusGridProps,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { useSteadyBar } from '@/app/_shared/steady-bar/useSteadyBar'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { aloneKeys, useScanGuard } from '../../_lib/useScanGuard'
import { useInvalidationChannel, emitInvalidation } from '@/lib/sync/invalidation-channel'
import { useOutboundEvents } from '@/lib/sync/use-outbound-events'
import Link from '@/lib/workspaces/Link'
import { usePageKeys } from '@/lib/page-keys'
import { usePageRouter } from '../../../_area/pageRouter'
import { OutboundFrame, useOutboundPipelineReading } from '../../_shell/OutboundShell'
import { PURGE_HELD, PURGE_PERMISSION, needsPermission } from '../../../_lib/heldWords'
import { moneyWords } from '../../../_lib/money'
import { notPaidAsk } from '../../_lib/notPaid'
import { STATE_NAMES, channelWords } from '../../_lib/outboundWords'
import { usePublishOrderList, type OrderList } from '../../_lib/orderList'
import { orderHref, withOrder } from '../../_lib/orderParam'
import { outboundHref } from '../../_lib/outboundRoutes'
import { AskWords } from '../../_ui/AskLine'
import { CountConfirm } from '../../_ui/CountConfirm'
import { useAskTicks } from '../../_ui/useAskTicks'
import { waitForYou } from '../../_lib/askFirst'
import { ReadError } from '../../../_ui/ReadError'
import { moneyButtonLabel } from '../../_ui/moneyButtonWords'
import { BuyResultModal } from './BuyResultModal'
import { EnterTrackingModal } from './EnterTrackingModal'
import { excBulk, trashBulkHeld } from './exceptionsModel'
import { PRINTED_HELD, STEP_RUNNING, VOID_UNSURE, deliverAsk, printedBulkHeld, settleVoidMarks, voidCheckedAnswer, voidHeldIds, voidLine, type VoidMark, type VoidMarks } from './printedModel'
import { StepResultModal } from './StepResultModal'
import { usePrintedSteps } from './usePrintedSteps'
import { useExcTrashSteps } from './useExcTrashSteps'
import { ShipmentCards } from './ShipmentCards'
import { cardsShown, phoneBulkTabs } from './phoneModel'
import { isShipReason, reasonSegments, reasonSummary } from './stageModel'
import { SHIP_DEFAULT_COLDEF, shipColumns, type ShipGridContext } from './shipmentColumns'
import { labelHref, openPaper } from '../../_lib/openPaper'
import {
  buyLabel, holdShipments, labelIsRight, packSlipsHref, readRates, readShipments, readWarehouses, toOwnCourier, trashShipments, voidChecked, type WarehouseRow,
} from './shipmentsApi'
import {
  HOLD_WORDS, KEY_HINTS, NOT_RECORDED, RELOAD_FIRST, SHIP_TABS, TRASH_WORDS, blockedRows, boughtNotice, bulkBuyWords, freedBy, retryPlan, stepHeldReason, buyAnswer, buyBody, buyHeldReason, buyLeftOutWords, buyLine,
  buyPlan, chunks, clearedParams, conflictWords, countLabel, refusedIds, csvColumns, filtersOn, footWords, holdResultWords,
  SHIP_STAGES, chosenAtStart, idsToRate, withoutChoose, labelsWord, lineWords, moreRowsWords, parseShipParams, ratesFromAnswer, readErrorWords, sameParams,
  serializeShipParams, settleUnrecorded, shipApiQuery, shipRowView, tabCount, tabDef, type BuyItem, type BuyOutcome, type ConflictWords,
  type RateRead, type ShipListAnswer, type Waiting, type ShipParams, type ShipRow, type ShipTab, type TabCounts, type Unrecorded, type UnrecordedEntry,
} from './shipmentsModel'
import { readUnrecorded, readVoidMarks, writeUnrecorded, writeVoidMarks } from './unrecordedStore'
import s from './shipments.module.css'

const SHIP_PATH = outboundHref('shipments')
/** What a saved view keeps of the grid itself (the tab's columns come from the tab, so not their visibility). */
const SHIP_VIEW_KEYS: GridStateKey[] = ['columnOrder', 'columnSizing']
const SEARCH_DEBOUNCE_MS = 300
const POLL_MS = 60_000
const CHANNELS = [{ value: 'AMAZON', label: 'Amazon' }, { value: 'EBAY', label: 'eBay' }, { value: 'SHOPIFY', label: 'Shopify' }]
/** The date each tab sorts by (the API's TAB_DATE), as the Sort chip's options say it (the chip itself: "Newest ↓", R-V3). */
const SORT_DATE_WORD: Record<ShipTab, string> = {
  label_to_buy: 'created', label_printed: 'label bought', in_transit: 'shipped', delivered: 'delivered', exceptions: 'created', trash: 'moved to trash',
}
const CARRIERS = [{ value: '', label: 'All' }, { value: 'SENDCLOUD', label: 'Sendcloud' }, { value: 'AMAZON_BUY_SHIPPING', label: 'Buy Shipping' }, { value: 'MANUAL', label: 'Manual carrier' }]

const ROW_ID: NonNullable<NexusGridProps<ShipRow>['getRowId']> = (p) => p.data.id
const SELECTION = gridSelection<ShipRow>({ selectAll: 'all' }) as NexusGridProps<ShipRow>['rowSelection']

/** `at`: when the read started (ms, for rate freshness); `seq`: its place in the order of reads (settles a buy's wait). */
/** A list read: `tab` and `complete` (no filter or search, every row of the tab on the page) say what it can prove. */
interface Read { data: ShipListAnswer | null; error: string | null; at: number; seq: number; tab: ShipTab; complete: boolean }
type Notice = { tone: 'success' | 'warning' | 'danger' | 'info'; title: string; desc: string } | null
/** "Tracking saved for 1234. It goes to eBay when the parcel is marked shipped." */
const noticeLine = ({ title, desc }: NonNullable<Notice>) => (desc ? `${title}. ${desc}` : title)
type Conflict = (ConflictWords | { tone: 'warning' | 'danger' | 'info'; title: string; desc: string; action?: undefined }) & { orderId?: string | null }

export default function ShipmentsScreen() {
  return <ToastProvider><Shipments /></ToastProvider>
}

function Shipments() {
  const router = usePageRouter()
  const search = useSearchParams()
  const { status: authStatus, has } = useAuth()
  const canManage = authStatus !== 'authed' || has('outbound.manage')
  const held = canManage ? null : needsPermission('Manage outbound', 'buy labels or change shipments')
  useOutboundEvents()
  // A phone (≤ 760 px, board O18LabelToBuyPhone): the card list instead of the grid (ShipmentCards).
  const phone = useNarrow()
  const pipeline = useOutboundPipelineReading()

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseShipParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: ShipParams) => ShipParams) => {
    const now = stateRef.current
    const next = update(now)
    if (sameParams(next, now)) return
    router.replace(`${SHIP_PATH}${serializeShipParams(next, queryRef.current)}`, { scroll: false })
  }, [router])
  const filtered = filtersOn(state) > 0

  // ── Reads: the tab under the filters; with a filter on, the tabs' own counts too ──
  const [read, setRead] = useState<Read>({ data: null, error: null, at: 0, seq: 0, tab: state.tab, complete: false })
  const [allCounts, setAllCounts] = useState<TabCounts | null>(null)
  const [reading, setReading] = useState(false)
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([])
  const abort = useRef<AbortController | null>(null)
  // Reads are numbered as they start: a buy's wait is settled by a read numbered after it (never by the clock).
  const readSeq = useRef(0)
  const apiQuery = shipApiQuery(state)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const now = stateRef.current
    // The read's START: a buy that ended before it is settled by this answer (freedBy).
    const startedAt = Date.now()
    const seq = ++readSeq.current
    setReading(true)
    try {
      const unfiltered = filtersOn(now) > 0 ? readShipments(shipApiQuery({ ...clearedParams(now), tab: now.tab }).replace(/pageSize=\d+/, 'pageSize=1'), controller.signal) : null
      const [list, counts] = await Promise.all([readShipments(shipApiQuery(now), controller.signal), unfiltered])
      if (controller.signal.aborted) return
      setRead((prev) => (list.ok && list.body
        ? { data: list.body, error: null, at: startedAt, seq, tab: now.tab, complete: filtersOn(now) === 0 && list.body.items.length >= list.body.total }
        : { ...prev, error: readErrorWords(list.status, list.body) }))
      setAllCounts(counts?.ok ? counts.body?.counts?.tabs ?? null : null)
    } catch {
      // Aborted: a newer read is on its way.
    } finally {
      if (abort.current === controller) setReading(false)
    }
  }, [])
  // A new tab or filter is a new list: its rows show only once read (O18b: counts appear when the tab answers).
  useEffect(() => { setRead({ data: null, error: null, at: 0, seq: 0, tab: stateRef.current.tab, complete: false }); void load() }, [apiQuery, load])
  useEffect(() => {
    const timer = window.setInterval(() => { void load() }, POLL_MS)
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); abort.current?.abort() }
  }, [load])
  useInvalidationChannel(['shipment.created', 'shipment.updated', 'shipment.deleted'], () => { void load() })
  useEffect(() => { void readWarehouses().then((r) => { if (r.ok && r.body?.items) setWarehouses(r.body.items) }) }, [])

  const answer = read.data
  const rows = useMemo(() => answer?.items ?? [], [answer])
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const counts = filtered ? allCounts : answer?.counts?.tabs ?? null
  const tabTotal = tabCount(counts, state.tab)
  const shown = answer?.total ?? rows.length

  // ── Rates of the rows on Label to buy (read only; one call per 50 rows) ──
  const [rates, setRates] = useState<Record<string, RateRead | undefined>>({})
  const ratesRef = useRef(rates)
  ratesRef.current = rates
  // Each id's latest rate request: an older answer never overwrites a newer one.
  const rateSeq = useRef<Record<string, number>>({})
  const seqNext = useRef(0)
  useEffect(() => {
    // Not read yet, or read before the list read on screen (the minute poll, a tab or filter read): read again.
    // A parcel bought but not recorded is never priced again: its buy may only ever be resent as it was.
    const ids = idsToRate(rows.filter((r) => !unrecordedRef.current[r.id]), state.tab, ratesRef.current, read.at)
    if (ids.length === 0) return
    const seq = ++seqNext.current
    for (const id of ids) rateSeq.current[id] = seq
    // A first read shows "Reading the rate…"; a re-read keeps the price on screen until the new one comes.
    setRates((prev) => ({ ...prev, ...Object.fromEntries(ids.filter((id) => !prev[id]).map((id) => [id, { state: 'reading' } as RateRead])) }))
    void (async () => {
      for (const part of chunks(ids)) {
        const r = await readRates(part)
        const error = r.ok ? null : r.body?.error ?? (r.status == null ? 'no answer' : `the server answered ${r.status}`)
        const fresh = ratesFromAnswer(part, r.body?.results ?? null, error, Date.now())
        setRates((prev) => {
          const next = { ...prev }
          for (const id of part) if (rateSeq.current[id] === seq) next[id] = fresh[id]
          return next
        })
      }
    })()
  }, [rows, state.tab, read.at])
  const rereadRate = useCallback((ids: readonly string[]) => setRates((prev) => { const m = { ...prev }; for (const id of ids) delete m[id]; return m }), [])

  // ── Search (typed here, kept in the address a moment later) ──
  const [searchDraft, setSearchDraft] = useState(state.q)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => { setSearchDraft((d) => (d.trim() === state.q ? d : state.q)) }, [state.q])
  useEffect(() => {
    if (searchDraft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: searchDraft })), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [searchDraft, setState])

  // ── Grid and ticks ──
  const apiRef = useRef<GridApi<ShipRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const columnDefs = useMemo(() => shipColumns(state.tab), [state.tab])
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const { gridPress, cardPress, watchPress } = useAskTicks<ShipRow>({
    rows, ticked, setTicked: (ids) => setTicked(new Set(ids)), api: liveApi,
    onNone: () => setNotice({ tone: 'info', title: 'Every order here waits for you first', desc: 'Its row says why: tick it by hand.' }),
  })
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<ShipRow>['onSelectionChanged']>>((e) => {
    if (gridPress(e)) return
    setTicked(new Set(e.api.getSelectedRows().map((r) => r.id)))
  }, [gridPress])
  const clearTicks = useCallback(() => { liveApi()?.deselectAll(); setTicked(new Set()) }, [liveApi])
  // O22 SHIPMENT_LABELLED "Show them": tick the shipments the 409 named and bring the first into view. False when none is
  // on screen (a phone card list, another page): the caller reads the list again instead.
  const showRows = useCallback((ids: readonly string[]): boolean => {
    const api = liveApi()
    const nodes = api ? ids.map((id) => api.getRowNode(id)).filter((n): n is NonNullable<typeof n> => !!n) : []
    if (!api || nodes.length === 0) return false
    api.deselectAll()
    for (const n of nodes) n.setSelected(true)
    api.ensureNodeVisible(nodes[0])
    return true
  }, [liveApi])
  useEffect(() => { clearTicks() }, [apiQuery, clearTicks])
  // "Buy labels" of a picked batch brings its parcels with their ticks (`choose=1`), once: then the address loses the word.
  const choosing = useRef(false)
  if (search?.get('choose') === '1' && !choosing.current) choosing.current = true
  const chooseStart = useCallback(() => {
    if (!choosing.current || !queryRef.current.includes('choose=1')) return
    const ids = chosenAtStart(rowsRef.current), api = liveApi()
    if (!phone && !api) return
    choosing.current = false
    if (api) api.setNodesSelected({ nodes: ids.flatMap((id) => api.getRowNode(id) ?? []), newValue: true })
    else setTicked(new Set(ids))
    router.replace(`${SHIP_PATH}${withoutChoose(queryRef.current)}`, { scroll: false })
  }, [liveApi, phone, router])
  useEffect(() => { if (answer) chooseStart() }, [answer, chooseStart])
  // A phone shows five cards until "Show n more"; a new tab or filter starts at five again.
  const [allCards, setAllCards] = useState(false)
  useEffect(() => { setAllCards(false) }, [apiQuery])
  // A row that left the list (bought, held, binned elsewhere) is no longer ticked.
  useEffect(() => {
    setTicked((prev) => { const ids = new Set(rows.map((r) => r.id)); const next = new Set([...prev].filter((id) => ids.has(id))); return next.size === prev.size ? prev : next })
  }, [rows])
  const tickedRows = useMemo(() => rows.filter((r) => ticked.has(r.id)), [rows, ticked])

  const orderLink = useCallback((orderId: string) => orderHref(`${SHIP_PATH}${queryRef.current ? `?${queryRef.current}` : ''}`, orderId), [])
  const customsHref = useCallback((orderId: string, shipmentId: string) => {
    const qs = withOrder(queryRef.current, orderId, shipmentId, 'customs')
    return `${SHIP_PATH}${qs ? `?${qs}` : ''}`
  }, [])

  // ── Notices and the 409 banner ──
  // Good news stands at the foot of the page for some seconds: a banner above the list pushed every row down, and the next press ("Save
  // tracking", then "Mark shipped") met the parcel below. Only what needs a person stays above the list.
  const { toast } = useToast()
  const [notice, showNotice] = useState<Notice>(null)
  const setNotice = useCallback((next: Notice) => {
    const good = next !== null && (next.tone === 'success' || next.tone === 'info')
    if (good) toast(noticeLine(next), next.tone, { duration: 8000 })
    showNotice(good ? null : next)
  }, [toast])
  const [conflict, setConflict] = useState<Conflict | null>(null)
  useEffect(() => { setNotice(null); setConflict(null) }, [setNotice, state.tab])

  // ── Buying ──
  // busy: being bought now. waiting: the last buy is not settled (no known outcome, or bought but not recorded) until a
  // list read that STARTED after it. Both hold Buy, Hold and Move to trash for the row (blocked).
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [waiting, setWaiting] = useState<Waiting>({})
  // Labels bought at the carrier but not recorded: kept in this tab's session storage, never freed by a list read, only by
  // the row leaving Label to buy (settleUnrecorded). Read after mount, so the server markup never differs from the first paint.
  const [unrecorded, setUnrecorded] = useState<Unrecorded>({})
  useEffect(() => { setUnrecorded(readUnrecorded()) }, [])
  const addUnrecorded = (entries: Record<string, UnrecordedEntry>) => {
    if (Object.keys(entries).length === 0) return
    const next = { ...readUnrecorded(), ...entries }
    writeUnrecorded(next)
    setUnrecorded(next)
  }
  useEffect(() => {
    if (!read.seq || !read.data) return
    setWaiting((w) => freedBy(w, read.seq))
    const now = readUnrecorded()
    const next = settleUnrecorded(now, { tab: read.tab, complete: read.complete, ids: read.data.items.map((r) => r.id) })
    if (next !== now) writeUnrecorded(next)
    setUnrecorded(next)
    const marks = readVoidMarks()
    const kept = settleVoidMarks(marks, { tab: read.tab, complete: read.complete, rows: read.data.items })
    if (kept !== marks) writeVoidMarks(kept)
    setVoidMarks(kept)
  }, [read])
  // Voids with no known outcome (VOID_UNSURE): the same kind of kept mark, by parcel and label (settleVoidMarks).
  const [voidMarks, setVoidMarks] = useState<VoidMarks>({})
  useEffect(() => { setVoidMarks(readVoidMarks()) }, [])
  const markVoidUnsure = (marks: Record<string, VoidMark>) => {
    if (Object.keys(marks).length === 0) return
    const next = { ...readVoidMarks(), ...marks }
    writeVoidMarks(next)
    setVoidMarks(next)
  }
  const unrecordedRef = useRef(unrecorded)
  unrecordedRef.current = unrecorded
  const baseBlocked = useMemo(() => {
    const out = blockedRows(busy, waiting, unrecorded)
    // An unconfirmed void: the API's flag on the rows (the truth) and this tab's marks (the instant hint).
    const ids = voidHeldIds(rows, voidMarks)
    if (ids.length === 0) return out
    return { ...out, ...Object.fromEntries(ids.map((id) => [id, VOID_UNSURE])) }
  }, [busy, waiting, unrecorded, voidMarks, rows])
  const voidHeld = useMemo(() => new Set(voidHeldIds(rows, voidMarks)), [rows, voidMarks])
  // "It was voided" / "It was not voided": what the person found at the carrier (void-checked), asked first.
  const [checkAsk, setCheckAsk] = useState<{ row: ShipRow; found: 'voided' | 'not-voided' } | null>(null)
  const [checking, setChecking] = useState(false)
  const answerCheck = async () => {
    if (!checkAsk || checking) return
    const { row, found } = checkAsk
    setChecking(true)
    const r = await voidChecked(row, found)
    setChecking(false)
    setCheckAsk(null)
    const a = voidCheckedAnswer(r.status, r.body, row.order?.channelOrderId || 'this parcel', found)
    if (a.clear) {
      const marks = { ...readVoidMarks() }
      delete marks[row.id]
      writeVoidMarks(marks)
      setVoidMarks(marks)
    }
    const banner = { tone: a.tone, title: a.title, desc: a.desc }
    if (a.tone === 'success' || a.tone === 'info') setNotice(banner)
    else setConflict(banner as Conflict)
    if (r.ok) emitInvalidation({ type: 'shipment.updated', meta: { count: 1 } })
    void load()
  }
  const blockedRef = useRef<Readonly<Record<string, string>>>(baseBlocked)
  const running = useRef(false)
  const [runningNow, setRunningNow] = useState(false)
  const mark = (set: ReadonlySet<string>, ids: readonly string[], on: boolean) => {
    const next = new Set(set)
    for (const id of ids) { if (on) next.add(id); else next.delete(id) }
    return next
  }
  const markWaiting = (ids: ReadonlyArray<{ id: string; reason: string }>) => {
    if (ids.length === 0) return
    // The last read started before this mark: only a later one settles it.
    const at = readSeq.current
    setWaiting((w) => ({ ...w, ...Object.fromEntries(ids.map((x) => [x.id, { at, reason: x.reason }])) }))
  }

  // ── Label printed: Mark shipped, Reprint, Void (usePrintedSteps); their rows are held while a step runs ──
  const steps = usePrintedSteps({
    rowsRef, blockedRef, held, running, setRunningNow, markWaiting, markVoidUnsure, load, clearTicks,
    setNotice: (b) => setNotice(b),
    setConflict: (b) => setConflict(b as Conflict | null),
  })
  // ── Exceptions and Trash: Retry tracking, Release, Contact buyer, Track, Restore, Delete (useExcTrashSteps) ──
  const exc = useExcTrashSteps({
    blockedRef, held, running, setRunningNow, markWaiting, load, clearTicks,
    setNotice: (b) => setNotice(b),
    setConflict: (b) => setConflict(b as Conflict | null),
  })
  const blocked = useMemo(() => {
    if (steps.working.size === 0 && exc.working.size === 0) return baseBlocked
    const out: Record<string, string> = { ...baseBlocked }
    for (const id of [...steps.working, ...exc.working]) out[id] = STEP_RUNNING
    return out
  }, [baseBlocked, steps.working, exc.working])
  blockedRef.current = blocked

  const { ask, element: question } = useActionConfirm()
  const buyOne = useCallback(async (row: ShipRow) => {
    const rate = ratesRef.current[row.id]
    if (held || rate?.state !== 'read' || blockedRef.current[row.id] || running.current) return
    const ref = row.order?.channelOrderId || 'this parcel'
    if (rate.rate.notPaid && !(await ask(notPaidAsk(row.order?.channelOrderId ?? null)))) return
    if (blockedRef.current[row.id] || running.current) return
    setBusy((b) => mark(b, [row.id], true))
    setNotice(null)
    setConflict(null)
    const r = await buyLabel(row.id, buyBody(rate.rate))
    const a = buyAnswer(r.status, r.body, ref)
    // The wait mark lands with the end of busy, so the row is never free in between.
    if (a.kind === 'unsure') markWaiting([{ id: row.id, reason: RELOAD_FIRST }])
    if (a.kind === 'notRecorded') addUnrecorded({ [row.id]: { ref, orderId: row.orderId ?? null, key: r.key, body: r.sent } })
    setBusy((b) => mark(b, [row.id], false))
    if (a.kind === 'bought') {
      const opened = a.labelUrl ? openPaper(labelHref(row.id)) : false
      setNotice({ tone: 'success', ...boughtNotice(ref, a.paidEur, rate.rate, opened) })
      emitInvalidation({ type: 'shipment.updated', meta: { count: 1 } })
    } else if (a.kind === 'refused') {
      if (a.rereadRate) rereadRate([row.id])
      setConflict({ ...a.banner, orderId: row.orderId })
    } else if (a.kind === 'unsure') {
      setConflict({ ...a.banner, orderId: row.orderId })
    }
    void load()
  }, [held, load, rereadRate, ask])

  const plan = useMemo(() => buyPlan(rows, ticked, rates, blocked), [rows, ticked, rates, blocked])
  const [buyAsk, setBuyAsk] = useState<BuyItem[] | null>(null)
  const [outcomes, setOutcomes] = useState<BuyOutcome[] | null>(null)
  const runBuys = useCallback(async (items: readonly BuyItem[]) => {
    // One run at a time; a row being bought or not settled is never in a run.
    if (running.current) return
    const free = items.filter((it) => !blockedRef.current[it.id])
    if (free.length === 0) return
    running.current = true
    setRunningNow(true)
    const ids = free.map((it) => it.id)
    setBusy((b) => mark(b, ids, true))
    setNotice(null)
    setConflict(null)
    const out: BuyOutcome[] = []
    const marks: Record<string, UnrecordedEntry> = {}
    try {
      // One parcel after the other, one key each: a parcel already being bought is refused, never bought twice.
      for (const it of free) {
        const r = await buyLabel(it.id, buyBody(it.rate))
        const a = buyAnswer(r.status, r.body, it.orderRef)
        if (a.kind === 'notRecorded') marks[it.id] = { ref: it.orderRef, orderId: rowsRef.current.find((x) => x.id === it.id)?.orderId ?? null, key: r.key, body: r.sent }
        if (a.kind === 'bought') out.push({ id: it.id, orderRef: it.orderRef, rate: it.rate, kind: 'bought', paidEur: a.paidEur, tracking: a.tracking, labelUrl: a.labelUrl })
        else out.push({ id: it.id, orderRef: it.orderRef, rate: it.rate, kind: a.kind, reason: a.reason, rereadRate: a.kind === 'refused' && a.rereadRate })
      }
    } finally {
      // Rows that never got an answer in the loop (an exception) are not settled: they wait like an unsure buy.
      const answered = new Set(out.map((o) => o.id))
      markWaiting([
        ...out.filter((o) => o.kind === 'unsure').map((o) => ({ id: o.id, reason: RELOAD_FIRST })),
        ...ids.filter((id) => !answered.has(id)).map((id) => ({ id, reason: RELOAD_FIRST })),
      ])
      addUnrecorded(marks)
      setBusy((b) => mark(b, ids, false))
      running.current = false
      setRunningNow(false)
    }
    rereadRate(out.filter((o) => o.rereadRate).map((o) => o.id))
    if (out.some((o) => o.kind === 'bought')) emitInvalidation({ type: 'shipment.updated', meta: { count: out.filter((o) => o.kind === 'bought').length } })
    setOutcomes(out)
    clearTicks()
    void load()
  }, [clearTicks, load, rereadRate])
  const result = useMemo(() => (outcomes ? bulkBuyWords(outcomes) : null), [outcomes])
  const retry = useMemo(() => (outcomes ? retryPlan(outcomes, rates, Object.fromEntries(rows.map((r) => [r.id, lineWords(r)]))) : null), [outcomes, rates, rows])
  const openLabels = useCallback(() => {
    const bought = (outcomes ?? []).filter((o) => o.kind === 'bought').map((o) => o.id)
    if (bought.length === 0) return
    const opened = openPaper(labelHref(bought))
    setOutcomes(null)
    setNotice(opened
      ? { tone: 'success', title: `${bought.length} ${labelsWord(bought.length)} opened`, desc: 'All in one PDF, a label per page. They are in Label printed.' }
      : { tone: 'warning', title: 'The labels did not open', desc: 'The browser blocked the new tab: allow pop-ups for Nexus. The labels are bought: open them from Label printed.' })
  }, [outcomes])

  // ── Pack slips, Hold, Move to trash (the ticked rows) ──
  const slips = useCallback(() => {
    const orderIds = [...new Set(tickedRows.map((r) => r.orderId).filter((x): x is string => !!x))]
    if (orderIds.length === 0) return
    const opened = openPaper(packSlipsHref(orderIds))
    setNotice(opened
      ? { tone: 'success', title: `${orderIds.length} pack ${orderIds.length === 1 ? 'slip' : 'slips'} opened`, desc: 'In one tab, a slip per page, ready to print.' }
      : { tone: 'warning', title: 'The pack slips did not open', desc: 'The browser blocked the new tab: allow pop-ups for Nexus and try again.' })
  }, [tickedRows])
  const [holdAsk, setHoldAsk] = useState<ShipRow[] | null>(null)
  const [holdReason, setHoldReason] = useState('')
  const [trashAsk, setTrashAsk] = useState<ShipRow[] | null>(null)
  const [stepBusy, setStepBusy] = useState(false)
  const refusalOf = (status: number | null, body: { code?: string; error?: string; shipments?: unknown[] } | null, list: ShipRow[]): Conflict => {
    const ref = list[0]?.order?.channelOrderId ?? 'this shipment'
    const c = conflictWords(body?.code, ref, body?.shipments?.length || list.length, refusedIds(body?.shipments))
    if (c) return { ...c, orderId: list[0]?.orderId }
    return { tone: 'danger', title: body?.error || (status == null ? 'The server did not answer' : `Nexus answered ${status}`), desc: status == null ? 'It may or may not have happened: reload before trying again.' : 'Nothing was changed.' }
  }
  const confirmHold = useCallback(async () => {
    if (!holdAsk) return
    setStepBusy(true)
    const r = await holdShipments(holdAsk.map((x) => x.id), holdReason.trim())
    setStepBusy(false)
    const list = holdAsk
    setHoldAsk(null)
    if (r.ok && r.body) { setNotice({ tone: 'success', ...holdResultWords(r.body.held, r.body.skipped) }); emitInvalidation({ type: 'shipment.updated', meta: { count: r.body.held } }) }
    else setConflict(refusalOf(r.status, r.body, list))
    clearTicks()
    void load()
  }, [holdAsk, holdReason, clearTicks, load])
  const confirmTrash = useCallback(async () => {
    if (!trashAsk) return
    setStepBusy(true)
    const r = await trashShipments(trashAsk.map((x) => x.id))
    setStepBusy(false)
    const list = trashAsk
    setTrashAsk(null)
    if (r.ok && r.body) { setNotice({ tone: 'success', ...TRASH_WORDS.done(r.body.changed) }); emitInvalidation({ type: 'shipment.deleted', meta: { count: r.body.changed } }) }
    else setConflict(refusalOf(r.status, r.body, list))
    clearTicks()
    void load()
  }, [trashAsk, clearTicks, load])

  // ── Enter tracking (manual carrier) ──
  const [trackRow, setTrackRow] = useState<ShipRow | null>(null)
  const [tracked, setTracked] = useState<ReadonlySet<string>>(new Set())
  const trackSaved = useCallback((row: ShipRow, number: string) => {
    setTrackRow(null)
    setTracked((t) => mark(t, [row.id], true))
    const where = row.order ? channelWords(row.order.channel, row.order.marketplace) : 'the channel'
    setNotice({ tone: 'success', title: `Tracking saved for ${row.order?.channelOrderId ?? 'the parcel'}`, desc: `${number} goes to ${where} when the parcel is marked shipped.` })
    void load()
  }, [load])

  /** "I use my own courier": no label is bought for this parcel, and the window for its number opens at once. */
  const ownCourier = useCallback(async (row: ShipRow) => {
    if (blockedRef.current[row.id] || running.current) return
    setBusy((b) => mark(b, [row.id], true))
    setConflict(null)
    const r = await toOwnCourier(row.id)
    setBusy((b) => mark(b, [row.id], false))
    if (r.ok) setTrackRow({ ...row, carrierCode: 'MANUAL', trackingNumber: null })
    else setConflict(refusalOf(r.status, r.body, [row]))
    void load()
  }, [load])

  /** "The label is right": the buyer has a new address at the shop, a person looked, and the line goes away. */
  const labelRight = useCallback(async (row: ShipRow) => {
    if (blockedRef.current[row.id] || running.current) return
    setBusy((b) => mark(b, [row.id], true))
    setConflict(null)
    const r = await labelIsRight(row.id)
    setBusy((b) => mark(b, [row.id], false))
    if (!r.ok) setConflict(refusalOf(r.status, r.body, [row]))
    void load()
  }, [load])

  // ── The grid's context (what cells read now) ──
  const ctxRef = useRef<ShipGridContext>(null as unknown as ShipGridContext)
  ctxRef.current = {
    tab: state.tab, now: new Date(), rates, blocked, tracked, heldReason: held, running: runningNow, orderLink,
    buy: (row) => { void buyOne(row) }, track: (row) => setTrackRow(row), ownCourier: (row) => { void ownCourier(row) },
    ship: (row) => { void steps.shipOne(row) }, reprint: (row) => { void steps.reprint([row]) }, deliver: (row) => { void (async () => { if (await ask(deliverAsk(row))) void steps.deliverOne(row) })() }, voidOne: (row) => steps.askVoid([row]), labelSettled: (row) => setCheckAsk({ row, found: 'voided' }), labelRight: (row) => { void labelRight(row) },
    openOrder: (orderId) => router.push(orderLink(orderId), { scroll: false }),
    retry: (row) => exc.retry([row]), release: exc.release, contact: exc.contact, openTracking: exc.track, restore: (row) => exc.restore([row]),
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  useEffect(() => { liveApi()?.refreshCells({ force: true }) }, [rates, blocked, tracked, held, runningNow, liveApi])
  // Views (board O18 / V02: the toolbar ends in Views + Export CSV, as on the Ship queue). A view keeps the tab, the
  // filters, the sort and the search, plus the column order and widths. The address stays the state: nothing is
  // restored on load (autoRestore off) and the grid's own hand-over never moves the filters; only a picked view does.
  const binding = useRef(false)
  const gridState = useGridState<Omit<ShipParams, 'page'> | Record<string, unknown>>({
    surface: 'outbound-shipments',
    baseUrl: getBackendUrl(),
    autoRestore: false,
    getPageState: () => { const { page: _page, ...view } = stateRef.current as ShipParams & { page?: unknown }; return view },
    applyPageState: (view) => {
      if (binding.current || !view || typeof view !== 'object') return
      setState((q) => parseShipParams(serializeShipParams({ ...q, ...(view as Partial<ShipParams>) })))
    },
    persistKeys: SHIP_VIEW_KEYS,
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const onGridReady = useCallback((e: GridReadyEvent<ShipRow>) => {
    apiRef.current = e.api
    binding.current = true
    try { bindState.current(e.api) } finally { binding.current = false }
  }, [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<ShipRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, [role="note"], .ag-selection-checkbox, .nds-detailpop')) return
    if (e.data?.orderId) router.push(orderLink(e.data.orderId), { scroll: false })
  }, [router, orderLink])

  // ── The order popup walks this list (J / K) ──
  const orderList = useMemo<OrderList | null>(() => {
    if (!answer) return null
    const seen = new Set<string>()
    const list = rows.flatMap((r) => {
      if (!r.orderId || seen.has(r.orderId)) return []
      seen.add(r.orderId)
      const v = shipRowView(r, state.tab, new Date())
      const [chan, ...buyer] = v.chanBuyer.split(' · ')
      return [{ id: r.orderId, ref: v.orderRef, who: [buyer.join(' · '), chan].filter(Boolean).join(' · ') }]
    })
    return { name: 'Shipments', page: 'Shipments', rows: list, offset: 0, total: list.length }
  }, [answer, rows, state.tab])
  usePublishOrderList(orderList)

  const stepHeld = held ?? stepHeldReason(tickedRows, blocked)

  // ── Keys (the ONE hint: the round ? at the right of the footer) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const focusedRow = useCallback((): ShipRow | null => {
    const api = liveApi()
    const cell = api?.getFocusedCell()
    return cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data ?? null : null
  }, [liveApi])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    if (!api || api.getDisplayedRowCount() === 0) return
    const cell = api.getFocusedCell()
    const index = Math.min(api.getDisplayedRowCount() - 1, Math.max(0, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'order')
  }, [liveApi])
  const setTab = useCallback((id: string) => setState((q) => ({ ...q, tab: id as ShipTab, reason: [] })), [setState])
  const onBuyTab = state.tab === 'label_to_buy'
  const onPrintedTab = state.tab === 'label_printed'
  const onExcTab = state.tab === 'exceptions'
  const onTrashTab = state.tab === 'trash'
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'x', label: 'Tick the row', run: () => { const r = focusedRow(); const n = r && liveApi()?.getRowNode(r.id); if (n) n.setSelected(!n.isSelected()) } },
    { key: 'Enter', label: 'Open the order', run: () => { const r = focusedRow(); if (r?.orderId) router.push(orderLink(r.orderId), { scroll: false }) } },
    { key: 'l', label: 'Buy label', run: () => { const r = focusedRow(); if (r) void buyOne(r) }, disabled: !onBuyTab || !!held },
    { key: 's', label: 'Mark shipped', run: () => { const r = focusedRow(); if (r) void steps.shipOne(r) }, disabled: !onPrintedTab || !!held },
    { key: 'h', label: 'Hold', run: () => { if (tickedRows.length && !stepHeld) { setHoldReason(''); setHoldAsk(tickedRows) } }, disabled: !onBuyTab || !!held },
    ...SHIP_TABS.map((t) => ({ key: t.key, label: t.label, run: () => setTab(t.id) })),
    { key: 'Escape', label: 'Clear the ticks', run: clearTicks },
  ]
  // A scan while nothing has the focus: no letter of the code is a key (06-11).
  const alone = useScanGuard({ enabled: true })
  useGridShortcuts(hostRef, aloneKeys(alone, shortcuts), { fromPage: true })
  const keyHints = useMemo(() => KEY_HINTS.filter((h) => (h.keyLabel !== 'l' && h.keyLabel !== 'h') || onBuyTab).filter((h) => h.keyLabel !== 's' || onPrintedTab), [onBuyTab, onPrintedTab])
  usePageKeys(keyHints)

  // ── Words ──
  // Trash leaves the tabs (board O21): the toolbar's "Trash n" chip opens it; pressed there, it goes back to Label to buy.
  const tabs = SHIP_TABS.filter((t) => t.id !== 'trash').map((t) => ({ id: t.id, label: t.label, count: tabCount(counts, t.id) ?? null }))
  const trashCount = tabCount(counts, 'trash')
  // An outlined toolbar chip like Export CSV (board O21), pressed on Trash; 44 px on a phone (R-V5).
  const trashChip = (
    <Button
      size="sm"
      active={onTrashTab}
      touch={phone}
      aria-pressed={onTrashTab}
      onClick={() => setTab(onTrashTab ? 'label_to_buy' : 'trash')}
      aria-label={`Trash${trashCount != null ? `, ${trashCount} ${trashCount === 1 ? 'shipment' : 'shipments'}` : ''}`}
    >
      <Trash2 size={13} aria-hidden /> Trash{trashCount != null && <b className={s.trashCount}>{trashCount}</b>}
    </Button>
  )
  // The Exceptions reason bar (board O20): the pipeline's split; null (an older API, or past its cap) → no bar.
  const reasons = reasonSegments(pipeline?.exceptions?.byReason)
  const reasonBar = onExcTab && reasons ? (
    <StageBar
      label="Why they need a look"
      title="Why they need a look"
      summary={<><b>{pipeline?.exceptions?.total ?? 0}</b> {reasonSummary(pipeline?.exceptions?.total ?? 0).replace(/^\d+ /, '')}</>}
      summaryTitle={reasonSummary(pipeline?.exceptions?.total ?? 0)}
      segments={reasons}
      noun="parcels"
      selected={state.reason[0] ?? null}
      onSelect={(id) => setState((q) => ({ ...q, reason: id && isShipReason(id) ? [id] : [] }))}
      phone={phone ? 'scroll' : undefined}
    />
  ) : null
  const def = tabDef(state.tab)
  const exportRows = useCallback((list: readonly ShipRow[], suffix?: string) => {
    const now = new Date()
    const views = list.map((r) => shipRowView(r, state.tab, now, rates[r.id]))
    downloadCsv(csvFileName(`shipments-${def.label.toLowerCase().replace(/\s+/g, '-')}`, { filtered, suffix }), toCsv(views, csvColumns(state.tab)))
  }, [state.tab, rates, def.label, filtered])
  const clearAll = useCallback(() => { setSearchDraft(''); setState((q) => clearedParams(q)) }, [setState])

  const dimensions: FilterDimension[] = [
    { key: 'carrier', label: 'Carrier', kind: 'listbox', options: CARRIERS, value: state.carrier, onChange: (carrier) => setState((q) => ({ ...q, carrier })) },
    {
      key: 'warehouse', label: 'Warehouse', kind: 'listbox',
      options: [{ value: '', label: 'All' }, ...warehouses.map((w) => ({ value: w.id, label: w.code, searchText: `${w.code} ${w.name}` }))],
      value: state.warehouse, onChange: (warehouse) => setState((q) => ({ ...q, warehouse })),
    },
    // Only while it is on (a link from a pick batch): the chip names the batch and takes the filter away.
    ...(state.batch ? [{ key: 'batch', label: 'Batch', kind: 'listbox' as const, options: [{ value: '', label: 'All' }, { value: state.batch, label: state.batch }], value: state.batch, onChange: (batch: string) => setState((q) => ({ ...q, batch })) }] : []),
    { key: 'channel', label: 'Channel', kind: 'multiselect', options: CHANNELS, value: state.channel, onChange: (channel) => setState((q) => ({ ...q, channel })) },
    { key: 'created', label: 'Created', kind: 'dateRange', from: state.from, to: state.to, onChange: (from, to) => setState((q) => ({ ...q, from, to })) },
    // W4: Analytics' "Open this day in Shipments" lands here with the shipped day set (Rome days).
    // A parcel that waits for its label or its pickup has no shipped day: there the chip only took the room, and "Clear" fell under the chips.
    ...(!['label_to_buy', 'label_printed'].includes(state.tab) || state.shippedFrom || state.shippedTo ? [{
      key: 'shipped', label: 'Shipped', kind: 'dateRange' as const, from: state.shippedFrom, to: state.shippedTo, onChange: (shippedFrom: string, shippedTo: string) => setState((q) => ({ ...q, shippedFrom, shippedTo })),
    }] : []),
    // Visual pass (P1 §2, board V02): Label to buy lumps four statuses; the Stage chip picks among them (the strip's
    // "Packed, no label" node opens this tab with Stage = Packed).
    ...(state.tab === 'label_to_buy' ? [{
      key: 'stage', label: 'Stage', kind: 'multiselect' as const, options: SHIP_STAGES.map((st) => ({ value: st.id, label: st.label })),
      value: state.stage, onChange: (next: string[]) => setState((q) => ({ ...q, stage: SHIP_STAGES.map((st) => st.id).filter((id) => next.includes(id)) })),
    }] : []),
  ]
  // The Sort chip at the end of the chips: the tab's own date (TAB_DATE on the API), newest or oldest first.
  const sortDate = SORT_DATE_WORD[state.tab]
  const sortChip = {
    options: [
      { value: 'newest', label: `Newest first (${sortDate})`, short: STATE_NAMES.sortNewest },
      { value: 'oldest', label: `Oldest first (${sortDate})`, short: 'Oldest ↑' },
    ],
    value: state.sort,
    onChange: (v: string) => setState((q) => ({ ...q, sort: v === 'oldest' ? 'oldest' : 'newest' })),
  }

  const searchBox = (
    <GridSearchSlot>
      <Input
        ref={searchRef}
        size="sm"
        type="search"
        aria-label="Search tracking, order number, customer or SKU"
        placeholder="Order, tracking or SKU"
        leadingIcon={<Search size={13} aria-hidden />}
        value={searchDraft}
        onChange={(e) => setSearchDraft(e.target.value)}
      />
    </GridSearchSlot>
  )
  const canSaveViews = authStatus !== 'authed' || has('products.edit')
  const viewsMenu = <GridViewsMenu views={gridState} heldReason={authStatus === 'loading' ? 'Checking your access…' : canSaveViews ? null : "You need 'Edit products' to save views."} />
  const exportButton = <Button size="sm" onClick={() => exportRows(rows)} heldReason={rows.length ? null : 'No rows to export'}><Download size={13} aria-hidden /> Export CSV</Button>
  const n = tickedRows.length
  const moreWait = n > 0 ? waitForYou(rows.filter((r) => r.askFirst && !ticked.has(r.id)).length) : null
  useSteadyBar(hostRef, n > 0)
  const buyHeld = held ?? buyHeldReason(plan, runningNow)
  const leftOut = buyLeftOutWords(plan)
  const printedHeld = printedBulkHeld(tickedRows, blocked, runningNow)
  const excTicked = excBulk(tickedRows, blocked, runningNow, held)
  const trashHeld = trashBulkHeld(tickedRows, blocked, runningNow, held, authStatus !== 'authed' || has(PURGE_PERMISSION) ? null : PURGE_HELD)
  const bulk = n > 0 ? (
    <GridSelectionActions>
      {onBuyTab && (
        <>
          <Button size="sm" variant="primary" heldReason={buyHeld} onClick={() => setBuyAsk(plan.items)}>
            <TagIcon size={13} aria-hidden />{' '}
            <SelectionLabel>{plan.items.length ? moneyButtonLabel({ verb: 'Buy', count: plan.items.length, noun: 'label', amount: { value: plan.total, currency: 'EUR' } }) : 'Buy labels'}</SelectionLabel>
          </Button>
          {leftOut && <span className={s.leftOut}>{leftOut}</span>}
          <Button size="sm" onClick={slips} heldReason={tickedRows.some((r) => r.orderId) ? null : 'The ticked parcels have no order'}>
            <Printer size={13} aria-hidden /> <SelectionLabel>Print pack slips</SelectionLabel>
          </Button>
          <Button size="sm" onClick={() => { setHoldReason(''); setHoldAsk(tickedRows) }} heldReason={stepHeld}>
            <Pause size={13} aria-hidden /> <SelectionLabel>Hold</SelectionLabel>
          </Button>
          <Button size="sm" onClick={() => setTrashAsk(tickedRows)} heldReason={stepHeld}>
            <Trash2 size={13} aria-hidden /> <SelectionLabel>Move to trash</SelectionLabel>
          </Button>
        </>
      )}
      {onPrintedTab && (
        <>
          <Button size="sm" variant="primary" heldReason={held ?? printedHeld.ship} onClick={() => steps.askShip(tickedRows)}>
            <Truck size={13} aria-hidden /> <SelectionLabel>{`Mark ${n} shipped`}</SelectionLabel>
          </Button>
          <Button size="sm" heldReason={held ?? printedHeld.reprint} onClick={() => void steps.reprint(tickedRows)}>
            <Printer size={13} aria-hidden /> <SelectionLabel>{`Print ${n} ${labelsWord(n)} again`}</SelectionLabel>
          </Button>
          <Button size="sm" variant="danger-outline" heldReason={held ?? printedHeld.void} onClick={() => steps.askVoid(tickedRows)}>
            <Ban size={13} aria-hidden /> <SelectionLabel>Void labels</SelectionLabel>
          </Button>
          <Button size="sm" heldReason={PRINTED_HELD.hold}>
            <Pause size={13} aria-hidden /> <SelectionLabel>Hold</SelectionLabel>
          </Button>
          <Button size="sm" heldReason={PRINTED_HELD.trash}>
            <Trash2 size={13} aria-hidden /> <SelectionLabel>Move to trash</SelectionLabel>
          </Button>
        </>
      )}
      {onExcTab && (
        <>
          <Button size="sm" heldReason={excTicked.shipHeld} onClick={() => steps.askShip(excTicked.ship)}>
            <Truck size={13} aria-hidden /> <SelectionLabel>{`Mark ${excTicked.ship.length} shipped`}</SelectionLabel>
          </Button>
          <Button size="sm" heldReason={excTicked.retryHeld} onClick={() => exc.retry(excTicked.retry, true)}>
            <RotateCcw size={13} aria-hidden /> <SelectionLabel>{`Retry tracking (${excTicked.retry.length})`}</SelectionLabel>
          </Button>
          <Button size="sm" variant="danger-outline" heldReason={excTicked.voidHeld} onClick={() => steps.askVoid(excTicked.void)}>
            <Ban size={13} aria-hidden /> <SelectionLabel>{`Void labels (${excTicked.void.length})`}</SelectionLabel>
          </Button>
        </>
      )}
      {onTrashTab && (
        <>
          <Button size="sm" variant="primary" heldReason={trashHeld.restore} onClick={() => exc.restore(tickedRows, true)}>
            <Undo2 size={13} aria-hidden /> <SelectionLabel>{`Restore ${n}`}</SelectionLabel>
          </Button>
          <Button size="sm" variant="danger" heldReason={trashHeld.delete} onClick={() => exc.askDelete(tickedRows)}>
            <Trash2 size={13} aria-hidden /> <SelectionLabel>Delete permanently</SelectionLabel>
          </Button>
        </>
      )}
    </GridSelectionActions>
  ) : null
  // The phone's bulk bar (board O18p): the tab's main bulk button; Exceptions and Trash keep the sheet's two (the board
  // draws none there, and their cards only Open). In transit and Delivered: no Select.
  const phoneBulk = !phoneBulkTabs(state.tab) ? null : onBuyTab ? (
    <>
      <Button variant="primary" heldReason={buyHeld} onClick={() => setBuyAsk(plan.items)}>
        <TagIcon size={13} aria-hidden /> {plan.items.length ? moneyButtonLabel({ verb: 'Buy', count: plan.items.length, noun: 'label', amount: { value: plan.total, currency: 'EUR' } }) : 'Buy labels'}
      </Button>
      {leftOut && <span className={s.leftOut}>{leftOut}</span>}
    </>
  ) : onPrintedTab ? (
    <Button variant="primary" heldReason={held ?? printedHeld.ship} onClick={() => steps.askShip(tickedRows)}>
      <Truck size={13} aria-hidden /> {`Mark ${n} shipped`}
    </Button>
  ) : onExcTab ? (
    <>
      <Button heldReason={excTicked.shipHeld} onClick={() => steps.askShip(excTicked.ship)}>
        <Truck size={13} aria-hidden /> {`Mark ${excTicked.ship.length} shipped`}
      </Button>
      <Button heldReason={excTicked.retryHeld} onClick={() => exc.retry(excTicked.retry, true)}>
        <RotateCcw size={13} aria-hidden /> {`Retry tracking (${excTicked.retry.length})`}
      </Button>
      <Button variant="danger-outline" heldReason={excTicked.voidHeld} onClick={() => steps.askVoid(excTicked.void)}>
        <Ban size={13} aria-hidden /> {`Void labels (${excTicked.void.length})`}
      </Button>
    </>
  ) : (
    <>
      <Button variant="primary" heldReason={trashHeld.restore} onClick={() => exc.restore(tickedRows, true)}>
        <Undo2 size={13} aria-hidden /> {`Restore ${n}`}
      </Button>
      <Button variant="danger" heldReason={trashHeld.delete} onClick={() => exc.askDelete(tickedRows)}>
        <Trash2 size={13} aria-hidden /> Delete permanently
      </Button>
    </>
  )
  const toolbar = n > 0 ? (
    <GridToolbar
      count={<>Selected <b>{n}</b>{tabTotal !== undefined ? ` of ${tabTotal}` : ''}{moreWait && ` · ${moreWait}`}</>}
      right={<>
        {trashChip}
        <Button size="sm" onClick={() => exportRows(tickedRows, 'ticked')}><Download size={13} aria-hidden /> Export ticked</Button>
        <Button size="sm" variant="quiet" onClick={clearTicks}>Clear</Button>
      </>}
    >
      {bulk}
    </GridToolbar>
  ) : (
    <GridToolbar count={answer ? countLabel(shown, tabTotal, filtered) : undefined} right={<>{trashChip}{viewsMenu}{exportButton}</>}>
      {searchBox}
      <FilterBar layout="chips" dimensions={dimensions} sort={sortChip} onClear={clearAll} activeCount={filtersOn(state)} />
    </GridToolbar>
  )
  const more = answer ? moreRowsWords(rows.length, shown) : null
  const foot = footWords(tabTotal ?? shown, state.tab)
  // The DS's one sheet footer (L2): the count words, then the round `?` (one API read, no pages).
  const footer = (
    <GridSheetFooter
      count={answer ? <><b>{foot.count}</b> {foot.rest}{more ? ` · ${more}` : ''}</> : 'Loading…'}
      hints={keyHints}
    />
  )
  const noRows = useMemo(() => (filtered
    ? { title: 'No shipments match', message: 'Clear the filters to see every shipment in this tab.', action: { label: 'Clear filters', onClick: clearAll } }
    : { title: def.empty.title, message: def.empty.message }), [filtered, def, clearAll])

  const failed = read.error !== null && !answer
  let body
  if (failed) {
    // R-V1: nothing shown yet → the one empty state "Could not read the shipments" + the server's words + Try again.
    body = <div className={s.emptyCentre}><ReadError thing="the shipments" error={read.error} shown={false} onRetry={() => void load()} reading={reading} /></div>
  } else if (!answer) {
    body = <GridLoadingOverlay rows={5} />
  } else if (state.tab === 'trash' && rows.length === 0 && !filtered) {
    // Board O18b: an empty Trash is the empty state alone, no column header and no select-all box over nothing; a centred
    // block, as the grid's own overlay draws it (audit V).
    body = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  } else {
    body = (
      <NexusGrid<ShipRow>
        key={`${state.tab}:${filtered}`}
        fill
        // R1: the board's compact rows (40 px, 28 px header, 32 px thumbnails), as End of day draws the same row parts.
        rows="two-line"
        density="compact"
        rowData={rows}
        getRowId={ROW_ID}
        columnDefs={columnDefs}
        defaultColDef={SHIP_DEFAULT_COLDEF}
        context={context}
        rowSelection={SELECTION}
        noRowsOverlayComponent={GridNoRowsOverlay}
        noRowsOverlayComponentParams={noRows}
        suppressCellFocus={false}
        onGridReady={onGridReady}
        onFirstDataRendered={chooseStart}
        onSelectionChanged={onSelectionChanged}
        onRowClicked={onRowClicked}
      />
    )
  }

  const cardState = failed ? body : answer && rows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null
  const cards = cardsShown(rows.length, allCards)
  const cardRows = rows.slice(0, cards.take)
  const sheet = phone ? (
    <ShipmentCards
      // A new tab starts out of select mode (board: picking a tab ends Select), even with nothing ticked.
      key={state.tab}
      rows={failed ? [] : answer ? cardRows : null}
      ctx={ctxRef.current}
      count={answer ? [countLabel(shown, tabTotal, filtered), moreWait].filter(Boolean).join(' · ') : undefined}
      meta={trashChip}
      search={(
        <Input
          ref={searchRef}
          type="search"
          fieldClassName={s.touch}
          aria-label="Search tracking, order number, customer or SKU"
          placeholder="Search"
          leadingIcon={<Search size={15} aria-hidden />}
          value={searchDraft}
          onChange={(e) => setSearchDraft(e.target.value)}
        />
      )}
      // The phone's sort is the cards' own control (board O18LabelToBuyPhone), so the Filters panel leaves it out.
      tools={<FilterBar layout="inline" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn(state)} />}
      sort={state.sort}
      onSort={(sort) => setState((q) => ({ ...q, sort }))}
      state={cardState}
      selected={[...ticked]}
      loaded={rows.length}
      onSelect={cardPress}
      actions={phoneBulk}
      more={cards.more ? { label: cards.more, onMore: () => setAllCards(true) } : null}
    />
  ) : (
    <GridCard dock toolbar={toolbar} footer={footer}>
      {body}
    </GridCard>
  )

  const actions = (
    <>
      <Button size="sm" className={phone ? s.touch : undefined} asChild><Link href={outboundHref('endOfDay')}><Sunset size={13} aria-hidden /> End of day</Link></Button>
      {!phone && <Button size="sm" onClick={() => { setRates({}); void load() }} heldReason={reading ? 'Reading…' : null}><RefreshCw size={13} aria-hidden /> Refresh</Button>}
    </>
  )

  return (
    <OutboundFrame kind="sheet" title="Shipments" subtitle="Parcels from our own warehouses, from label to delivery" actions={actions}>
      <div ref={hostRef} className={s.page} onClickCapture={watchPress}>
        <div className={phone ? `${s.above} ${s.phoneAbove}` : s.above}>
          {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>{notice.desc}</Banner>}
          {conflict && (
            <Banner
              tone={conflict.tone}
              title={conflict.title}
              onDismiss={() => setConflict(null)}
              action={conflict.action ? (conflict.action.kind === 'order' && conflict.orderId
                ? <Button size="sm" asChild><Link href={orderLink(conflict.orderId)}>{conflict.action.label}</Link></Button>
                : <Button size="sm" onClick={() => { const a = conflict.action; setConflict(null); if (!(a?.kind === 'show' && showRows(a.ids ?? []))) void load() }}>{conflict.action.label}</Button>) : undefined}
            >
              {conflict.desc}
            </Banner>
          )}
          {state.tab === 'label_to_buy' && rows.filter((r) => unrecorded[r.id]).map((r) => (
            <Banner
              key={`unrecorded-${r.id}`}
              tone="danger"
              title={`A label was already bought at the carrier for ${unrecorded[r.id].ref}`}
              action={r.orderId ? <Button size="sm" asChild><Link href={orderLink(r.orderId)}>Open the order</Link></Button> : undefined}
            >
              {NOT_RECORDED}
            </Banner>
          ))}
          {rows.filter((r) => voidHeld.has(r.id)).map((r) => (
            <Banner
              key={`void-unsure-${r.id}`}
              tone="warning"
              title={`Not sure the label for ${r.order?.channelOrderId || voidMarks[r.id]?.ref || 'this parcel'} was voided`}
              action={<>
                <Button size="sm" heldReason={held ?? (checking ? 'Working…' : null)} onClick={() => setCheckAsk({ row: r, found: 'voided' })}>It was voided</Button>
                <Button size="sm" heldReason={held ?? (checking ? 'Working…' : null)} onClick={() => setCheckAsk({ row: r, found: 'not-voided' })}>It was not voided</Button>
                {r.orderId && <Button size="sm" asChild><Link href={orderLink(r.orderId)}>Open the order</Link></Button>}
              </>}
            >
              {VOID_UNSURE}
            </Banner>
          ))}
          {/* R-V1: rows shown → they stay, one warning "Could not refresh the shipments". */}
          {answer && <ReadError thing="the shipments" error={read.error} shown at={read.at || null} onRetry={() => void load()} reading={reading} />}
          <Tabs ariaLabel="Shipments" tabs={tabs} active={state.tab} onChange={setTab} overflow="scroll" touch={phone} />
          {reasonBar}
          {/* A phone keeps the cards inside the band's 16 px edge (board O18p); the sheet runs edge to edge. */}
          {phone && sheet}
        </div>
        {!phone && sheet}
      </div>

      {question}
      <CountConfirm
        open={!!buyAsk}
        verb="Buy"
        count={buyAsk?.length ?? 0}
        noun="label"
        amount={buyAsk ? { value: Math.round(buyAsk.reduce((a, it) => a + it.rate.priceEur, 0) * 100) / 100, currency: 'EUR' } : null}
        title={buyAsk ? `Buy ${buyAsk.length} ${labelsWord(buyAsk.length)} for ${moneyWords(buyAsk.reduce((a, it) => a + it.rate.priceEur, 0))}?` : undefined}
        subtitle="Each label is paid at the carrier, at the rate shown. One paid label per parcel."
        lines={(buyAsk ?? []).map((it) => { const w = buyLine(it); return <>{w.head} · <b>{w.price}</b>{it.askFirst && <> · <AskWords why={it.askFirst} /></>}</> })}
        body={buyAsk ? (
          <>
            <div className={s.sum}><span>Total</span><span>{moneyWords(buyAsk.reduce((a, it) => a + it.rate.priceEur, 0))}</span></div>
            {buyAsk.some((it) => it.rate.notPaid) && <div><b>{notPaidAsk(null, buyAsk.length, buyAsk.filter((it) => it.rate.notPaid).length).title}.</b> {notPaidAsk(null, 2).consequences[0]}</div>}
            <div className={`nds-grid-confirm-aside ${s.aside}`}>Rates from each carrier for the chosen service. A label already being bought is skipped, never bought twice.</div>
          </>
        ) : null}
        busy={busy.size > 0 && !!buyAsk && buyAsk.some((it) => busy.has(it.id))}
        busyWords="Buying…"
        onCancel={() => setBuyAsk(null)}
        onConfirm={() => { const items = buyAsk; setBuyAsk(null); if (items && !running.current) void runBuys(items) }}
      />

      {result && (
        <BuyResultModal
          open={!!outcomes}
          onClose={() => setOutcomes(null)}
          words={result}
          retry={retry?.label ? {
            label: retry.label,
            heldReason: held ?? (runningNow ? 'Labels are being bought: wait for the run to finish' : retry.heldReason),
            // Retry asks again with the prices on screen now (a changed price is never bought unseen).
            onRetry: () => { const items = retry.items; setOutcomes(null); setBuyAsk(items) },
          } : null}
          onOpenLabels={result.openLabel ? openLabels : null}
        />
      )}

      <CountConfirm
        open={!!holdAsk}
        verb="Hold"
        count={holdAsk?.length ?? 0}
        noun="shipment"
        title={holdAsk ? HOLD_WORDS.title(holdAsk.length) : undefined}
        confirmLabel={holdAsk ? HOLD_WORDS.confirm(holdAsk.length) : undefined}
        subtitle={HOLD_WORDS.subtitle}
        body={(
          <Field label={HOLD_WORDS.reasonLabel} htmlFor="ship-hold-reason" hint={HOLD_WORDS.reasonHint}>
            <Input id="ship-hold-reason" value={holdReason} onChange={(e) => setHoldReason(e.target.value)} autoComplete="off" />
          </Field>
        )}
        busy={stepBusy}
        busyWords="Holding…"
        onCancel={() => setHoldAsk(null)}
        onConfirm={() => void confirmHold()}
      />

      <CountConfirm
        open={!!trashAsk}
        verb="Move"
        count={trashAsk?.length ?? 0}
        noun="shipment"
        tone="danger"
        title={trashAsk ? TRASH_WORDS.title(trashAsk.length) : undefined}
        confirmLabel={trashAsk ? TRASH_WORDS.confirm(trashAsk.length) : undefined}
        subtitle={TRASH_WORDS.subtitle}
        lines={(trashAsk ?? []).map((r) => `${r.order?.channelOrderId ?? 'No order'} · ${lineWords(r)}`)}
        busy={stepBusy}
        busyWords="Moving…"
        onCancel={() => setTrashAsk(null)}
        onConfirm={() => void confirmTrash()}
      />

      {steps.modals}
      {exc.modals}
      <CountConfirm
        open={!!checkAsk}
        verb="Confirm" count={1} noun="label"
        title={checkAsk?.found === 'voided' ? 'The label was voided at the carrier?' : 'The label was not voided at the carrier?'}
        subtitle={checkAsk?.row.exceptionReason === 'LABEL_STILL_PAID'
          ? 'Its order is cancelled. The parcel stays cancelled and leaves this list. The carrier is not asked again.'
          : checkAsk?.found === 'voided'
          ? 'Nexus records the void: the parcel goes back to Label to buy. The carrier is not asked again.'
          : 'The label stands: Mark shipped, Reprint and Void label work again.'}
        lines={checkAsk ? [voidLine(checkAsk.row)] : []}
        tone={checkAsk?.found === 'voided' ? 'danger' : 'default'}
        confirmLabel={checkAsk?.found === 'voided' ? 'It was voided' : 'It was not voided'}
        busy={checking}
        onConfirm={() => void answerCheck()}
        onCancel={() => { if (!checking) setCheckAsk(null) }}
      />
      <StepResultModal words={steps.result} onClose={steps.closeResult} retry={steps.retry ? { ...steps.retry, heldReason: held ?? (runningNow ? PRINTED_HELD.running : steps.retry.heldReason) } : null} />

      <EnterTrackingModal row={trackRow} onClose={() => setTrackRow(null)} onSaved={trackSaved} customsHref={customsHref} />
    </OutboundFrame>
  )
}
