'use client'

/**
 * Outbound › End of day (`/fulfillment/outbound/end-of-day`, ov2/end-of-day; boards O34EndOfDay, O34EndOfDayPhone).
 *
 *   Header   "End of day" · "<weekday> <day> <month>" (· the warehouse when there is one) · Ship queue · Refresh; the
 *            shell's flow strip (the old tiles live there now).
 *   Close    Close the day (visual pass, board O34): the three steps (MilestoneTracker) and "Day closed", held until every
 *            printed parcel shipped and every carrier with parcels has a pickup; under them the today bar (GET /today).
 *            Pressed: the EndState "Day closed · n shipped today", with who closed it and when (kept: one line in the history).
 *   Pickups  PickupsCard: one lane per carrier, 08:00–20:00, the next pickup with a Countdown, Book / Cancel; Amazon
 *            Buy Shipping's lane: Mark picked up (R-V12, Nexus only; it counts toward Day closed). The own courier's: no Book.
 *   Carriers one card per carrier with parcels: the parcels as icons, Mark n shipped (that carrier's parcels, the same
 *            ask and bulk call as Mark all; then the card stays and says "n shipped"), Print handover list (one paper for its driver, `handover.ts`; after Mark
 *            shipped the notice offers it once more, for exactly the parcels that left).
 *   Ship     Ship what is printed: All printed · Printed today; the parcels (Order · Items · Carrier · tracking · Label
 *            bought: the Shipments row parts); "Mark all n shipped" asks once ("Mark n parcels shipped?", per carrier),
 *            then ONE keyed bulk-mark-shipped (≤ 200). All shipped → the done end with "See In transit"; anything else →
 *            the Shipments result list (Shipped / Failed / Not sure, Retry failed asks again). Phone: three cards and
 *            "Show n more in Shipments".
 *
 * The page reads itself every minute, on focus, and when another tab says shipments changed; one read at a time (a newer
 * read drops an older answer). A failed read keeps the last rows and says so; a count not read shows none. Keys
 * (desktop, one hint in the pager): j / k move, Enter opens the order, s asks "Mark all shipped".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, ListChecks, Package, Printer, RefreshCw, Truck } from 'lucide-react'
import { Banner, Card, EmptyState, KeyValue, useNarrow } from '@/design-system/components'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { StageBar } from '@/design-system/charts/stage-bar'
import { EndState } from '@/design-system/components/EndState'
import {
  GridKeyHint, GridLoadingOverlay, GridPager, GridPanel, NexusGrid, useGridShortcuts,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { aloneKeys, useScanGuard } from '../../_lib/useScanGuard'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { usePageKeys } from '@/lib/page-keys'
import { usePageRouter } from '../../../_area/pageRouter'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { needsPermission } from '../../../_lib/heldWords'
import { keyHintWords } from '../../../_lib/keyHintWords'
import { orderHref } from '../../_lib/orderParam'
import { outboundHref } from '../../_lib/outboundRoutes'
import { AskWords } from '../../_ui/AskLine'
import { CountConfirm } from '../../_ui/CountConfirm'
import { ReadError } from '../../../_ui/ReadError'
import { OrderTags } from '../../_ui/OrderTags'
import type { PickupWarehouse } from '../../carriers/_carriers/pickupForm'
import { StepResultModal } from '../../shipments/_ship/StepResultModal'
import { CardLine } from '../../shipments/_ship/CardLine'
import { SHIP_CELLS, type ShipGridContext } from '../../shipments/_ship/shipmentColumns'
import { bulkMarkShipped } from '../../shipments/_ship/shipmentsApi'
import { shipRowView, type ShipListAnswer, type ShipRow } from '../../shipments/_ship/shipmentsModel'
import { bulkShipOutcomes, shipTrackingLine, stepResultWords, type StepOutcome } from '../../shipments/_ship/printedModel'
import { whenInSentence } from '../../../_lib/whenWords'
import { closeDay, readPickups, readPrinted, readToday, readWarehouses, type PickupsByCarrier, type Read } from './endOfDayApi'
import {
  BOOK_ONLY_SENDCLOUD, CLOSED_BODY, KEYS_WORDS, NOTHING_PRINTED, NOTHING_TODAY, OWN_COURIER, PAGE_TITLE, PHONE_ROWS, POLL_MS, STEP_WORDS,
  byCarrier, carrierCards, closeView, closedTitle, daySubtitle, handoverHeld, handoverNote, lanes as lanesOf, needsPickup, ownCourierCount, pageCarriers, parcelWords, phoneMoreWords, printedView, shipAsides, shipAsks,
  shipHeld, shipPlan, shippedTitle, todayBar, todayPickups, type PrintedFilter, type TodayAnswer,
} from './endOfDayModel'
import { printHandover } from './handover'
import { PickupsCard } from './PickupsCard'
import s from './endOfDay.module.css'

const PATH = outboundHref('endOfDay')
const SHIP_QUEUE = outboundHref('shipQueue')
const PRINTED_TAB = outboundHref('shipments', { tab: 'label_printed' })
const IN_TRANSIT_TAB = outboundHref('shipments', { tab: 'in_transit' })
/** The grid's page: the DS pager's smallest size (GRID_PAGE_SIZES). */
const PAGE_SIZE = 50
const MANAGE = needsPermission('Manage outbound', 'close the day')
const NO_CARRIERS = needsPermission('Manage carriers', 'see and book pickups')
const noop = () => undefined

// ── The grid: the Shipments row parts, as drawn on O34 (Order · Items · Carrier · tracking · Label bought) ───────────
// Carrier: "Buy Shipping · BRT Express" over the tracking number (O34's own cell, not the Shipments one). SKU and
// tracking are drawn whole (SubLine).

const { OrderCell, ItemsCell, CarrierServiceCell, DateCell } = SHIP_CELLS
const COLUMNS: ColDef<ShipRow>[] = [
  { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.order?.channelOrderId ?? '', cellRenderer: OrderCell, minWidth: 260, flex: 1.4 },
  { colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.items[0]?.sku ?? '', cellRenderer: ItemsCell, minWidth: 240, flex: 1.4 },
  { colId: 'carrier', headerName: 'Carrier · tracking', valueGetter: (p) => p.data?.trackingNumber ?? '', cellRenderer: CarrierServiceCell, minWidth: 200, flex: 1.1 },
  { colId: 'date', headerName: 'Label bought', valueGetter: (p) => p.data?.labelPrintedAt ?? '', cellRenderer: DateCell, minWidth: 140, width: 160 },
]
const DEFAULT_COLDEF: ColDef<ShipRow> = { suppressHeaderMenuButton: true, sortable: false }
const ROW_ID: NonNullable<NexusGridProps<ShipRow>['getRowId']> = (p) => p.data.id
const CARD_COLUMNS: ColDef<ShipRow>[] = [
  { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.order?.channelOrderId ?? 'No order' },
  { colId: 'fulfilment', headerName: 'Fulfilment' },
  { colId: 'channel', headerName: 'Channel' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'carrier', headerName: 'Carrier · tracking' },
]

interface PageRead { printed: Read<ShipListAnswer>; today: Read<TodayAnswer> }

export default function EndOfDayScreen() {
  const router = usePageRouter()
  const narrow = useNarrow()
  const { status: authStatus, has } = useAuth()
  const authed = authStatus === 'authed'
  const allowed = !authed || has('outbound.manage')
  const canCarriers = !authed || has('carriers.manage')

  // ── Reads ──
  const [page, setPage] = useState<PageRead | null>(null)
  const [warehouses, setWarehouses] = useState<PickupWarehouse[] | null>(null)
  const [pickups, setPickups] = useState<Read<PickupsByCarrier> | null>(null)
  const [reading, setReading] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const seq = useRef(0)
  const alive = useRef(true)
  /** Parcels whose Mark shipped did not answer: held until the next read. */
  const [unsure, setUnsure] = useState<ReadonlySet<string>>(new Set())

  const loadPickups = useCallback(async () => {
    if (!canCarriers) return null
    const r = await readPickups()
    if (alive.current) setPickups((prev) => (r.error && prev?.data ? { data: prev.data, error: null } : r))
    return r
  }, [canCarriers])

  const load = useCallback(async () => {
    if (!allowed) return
    const mine = ++seq.current
    setReading(true)
    try {
      const [printed, today] = await Promise.all([readPrinted(), readToday(), loadPickups()])
      if (!alive.current || mine !== seq.current) return
      setNow(new Date())
      // A failed read keeps the rows it had (and says so); a failed count shows none.
      setPage((prev) => ({ printed: printed.error && prev?.printed.data ? { data: prev.printed.data, error: printed.error } : printed, today }))
      if (!printed.error) setUnsure(new Set())
    } finally {
      if (alive.current && mine === seq.current) setReading(false)
    }
  }, [allowed, loadPickups])

  useEffect(() => {
    alive.current = true
    void load()
    void readWarehouses().then((w) => { if (alive.current) setWarehouses(w.data?.items ?? null) })
    const timer = window.setInterval(() => { void load() }, POLL_MS)
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { alive.current = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [load])
  useInvalidationChannel(['shipment.created', 'shipment.updated', 'shipment.deleted', 'order.shipped'], () => { void load() })

  // ── Step 1 ──
  const [filter, setFilter] = useState<PrintedFilter>('all')
  const answer = page?.printed.data ?? null
  const rows = useMemo(() => answer?.items ?? [], [answer])
  const total = answer?.counts?.tabs?.labelPrinted ?? answer?.total ?? null
  const view = useMemo(() => printedView(rows, total, filter, now), [rows, total, filter, now])
  const plan = useMemo(() => shipPlan(view.shown, unsure), [view.shown, unsure])
  const [ask, setAsk] = useState<{ rows: ShipRow[]; asides: string[] } | null>(null)
  const [running, setRunning] = useState(false)
  const runningRef = useRef(false)
  const [result, setResult] = useState<StepOutcome[] | null>(null)
  const [done, setDone] = useState<{ count: number; line: string; rows: ShipRow[] } | null>(null)
  /** Carrier → the parcels of its last press: its card and lane stay where they are, and print the list for exactly these. */
  const [gone, setGone] = useState<ReadonlyMap<string, ShipRow[]>>(new Map())
  // A page that stays open over night begins the new day empty.
  const day = now.toDateString()
  useEffect(() => { setGone(new Map()); setDone(null) }, [day])
  const held = shipHeld(plan, { permission: allowed ? null : MANAGE, running, read: !!answer })

  const runShip = useCallback(async (list: ShipRow[]) => {
    if (runningRef.current || list.length === 0) return
    runningRef.current = true
    setRunning(true)
    setDone(null)
    let outcomes: StepOutcome[] = []
    try {
      const r = await bulkMarkShipped(list.map((row) => row.id))
      outcomes = bulkShipOutcomes(list, r.status, r.body, r.conflict)
    } finally {
      runningRef.current = false
      setRunning(false)
    }
    setUnsure((u) => new Set([...u, ...outcomes.filter((o) => o.kind === 'unsure').map((o) => o.id)]))
    const left = new Set(outcomes.filter((o) => o.kind === 'done').map((o) => o.id))
    const shipped = left.size
    if (shipped) setGone((was) => new Map([...was, ...byCarrier(list.filter((r) => left.has(r.id))).map((c) => [c.code, list.filter((r) => left.has(r.id) && r.carrierCode === c.code)] as const)]))
    if (shipped) emitInvalidation({ type: 'shipment.updated', meta: { count: shipped } })
    if (shipped === outcomes.length) setDone({ count: shipped, line: shipTrackingLine(list), rows: list })
    else setResult(outcomes)
    await load()
  }, [load])
  const openAsk = useCallback(() => { if (!held) setAsk({ rows: plan.rows, asides: shipAsides(plan) }) }, [held, plan])
  /** A carrier card's "Mark n shipped": that carrier's printed parcels, the same ask and the same bulk call. */
  const carrierPlan = useCallback((code: string) => shipPlan(rows.filter((r) => r.carrierCode === code), unsure), [rows, unsure])

  // ── The handover list: before Mark shipped (a carrier's card) or right after it (the parcels that just left) ──
  const [papers, setPapers] = useState<string[]>([])
  const printList = useCallback((list: readonly ShipRow[], note: string | null) => {
    printHandover(list, new Date(), note)
    setPapers((was) => [...new Set([...was, ...byCarrier(list).map((c) => c.name)])])
  }, [])

  // ── Grid + keys (ONE hint, left of the pager) ──
  const orderLink = useCallback((orderId: string) => orderHref(PATH, orderId), [])
  const ctxRef = useRef<ShipGridContext>(null as unknown as ShipGridContext)
  ctxRef.current = {
    tab: 'label_printed', now, rates: {}, blocked: {}, tracked: new Set(), heldReason: null, running, orderLink,
    buy: noop, track: noop, ship: noop, reprint: noop, voidOne: noop, ownCourier: noop, labelSettled: noop, labelRight: noop, openOrder: noop, retry: noop, release: noop, contact: noop, openTracking: noop, restore: noop,
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const apiRef = useRef<GridApi<ShipRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const [pager, setPager] = useState({ page: 1, pageCount: 1 })
  const readPager = useCallback((api: GridApi<ShipRow>) => {
    setPager({ page: api.paginationGetCurrentPage() + 1, pageCount: Math.max(1, api.paginationGetTotalPages()) })
  }, [])
  const onGridReady = useCallback((e: GridReadyEvent<ShipRow>) => { apiRef.current = e.api; readPager(e.api) }, [readPager])
  const onPaginationChanged = useCallback<NonNullable<NexusGridProps<ShipRow>['onPaginationChanged']>>((e) => readPager(e.api), [readPager])
  const onRowDoubleClicked = useCallback<NonNullable<NexusGridProps<ShipRow>['onRowDoubleClicked']>>((e) => {
    const id = e.data?.orderId ?? e.data?.order?.id
    if (id) router.push(orderLink(id), { scroll: false })
  }, [router, orderLink])
  useEffect(() => { liveApi()?.refreshCells({ force: true }) }, [now, liveApi])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    if (!api) return
    const count = api.getDisplayedRowCount()
    if (count === 0) return
    const cell = api.getFocusedCell()
    const index = Math.min(Math.max(cell ? cell.rowIndex + by : 0, 0), count - 1)
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'order')
  }, [liveApi])
  const openFocused = useCallback(() => {
    const api = liveApi()
    const cell = api?.getFocusedCell()
    const row = cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data : null
    const orderId = row?.orderId ?? row?.order?.id
    if (orderId) router.push(orderLink(orderId), { scroll: false })
  }, [liveApi, router, orderLink])
  const hostRef = useRef<HTMLDivElement>(null)
  const shortcuts: GridShortcut[] = [
    { key: 'j', label: KEYS_WORDS.next, run: () => moveFocus(1), repeat: true },
    { key: 'k', label: KEYS_WORDS.previous, run: () => moveFocus(-1), repeat: true },
    { key: 'Enter', label: KEYS_WORDS.open, run: openFocused },
    { key: 's', label: KEYS_WORDS.ship, run: openAsk },
  ]
  // The keys the Outbound way (R3): lower-case letters, through the area's one word list.
  // A scan while nothing has the focus: no letter of the code is a key (06-11).
  const alone = useScanGuard({ enabled: !narrow && allowed })
  const hints = keyHintWords(useGridShortcuts(hostRef, aloneKeys(alone, shortcuts), { enabled: !narrow && allowed, fromPage: true }))
  usePageKeys(narrow || !allowed ? null : hints)

  // ── Step 2 ──
  const pickupRowsToday = useMemo(() => {
    const data = pickups?.data
    if (!data) return []
    return Object.entries(data.pickups).flatMap(([code, r]) => (r.data ? todayPickups(code, r.data, warehouses ?? [], now) : []))
  }, [pickups, warehouses, now])
  const goneCounts = useMemo(() => new Map([...gone].map(([code, list]) => [code, list.length])), [gone])
  const carriersAll = useMemo(() => pageCarriers(rows, goneCounts), [rows, goneCounts])
  const laneViews = useMemo(() => lanesOf(carriersAll, pickupRowsToday), [carriersAll, pickupRowsToday])
  const cards = useMemo(() => carrierCards(laneViews, goneCounts), [laneViews, goneCounts])
  const sendcloud = pickups?.data?.carriers.find((c) => c.code === 'SENDCLOUD')
  const bookHeld = !pickups?.data ? 'Reading the pickups…' : !sendcloud?.isActive ? BOOK_ONLY_SENDCLOUD : null

  // ── Words and parts ──
  const subtitle = daySubtitle(now, warehouses)
  // Close the day: step 1 from the printed count, step 2 from the lanes of the carriers with parcels.
  const close = closeView(now, answer ? (total ?? rows.length) : null, pickups?.data && canCarriers ? laneViews.filter(needsPickup).map((l) => ({ name: l.name, booked: !!l.pickup })) : null, papers, page?.today.data?.done.shipped ?? null, ownCourierCount(rows))
  // Closed today, here or on another computer: it stays so after a reload. A parcel printed later opens it again.
  const [closed, setClosed] = useState<TodayAnswer['closed']>(null)
  const closedNow = closed ?? page?.today.data?.closed ?? null
  const isClosed = !!closedNow && !close.held
  const [closing, setClosing] = useState(false)
  const [closeFailed, setCloseFailed] = useState(false)
  const pressClose = useCallback(async () => {
    setClosing(true)
    const answer = await closeDay()
    setClosing(false)
    setCloseFailed(!answer)
    if (answer) setClosed(answer)
  }, [])
  const today = page?.today.data ? todayBar(page.today.data) : null
  const todayStatus = !page ? 'loading' : today ? 'ready' : 'failed'
  // R9: every control 44 px on a phone (board O34EndOfDayPhone draws 28 px; the KIT wins).
  const touch = narrow ? s.touch : undefined
  const actions = (
    <>
      <Button size="sm" className={touch} asChild><Link href={SHIP_QUEUE}><ListChecks size={13} aria-hidden /> Ship queue</Link></Button>
      <Button size="sm" className={touch} onClick={() => void load()} heldReason={!allowed ? MANAGE : reading ? 'Reading…' : null}>
        <RefreshCw size={13} aria-hidden /> Refresh
      </Button>
    </>
  )

  if (!allowed) {
    return (
      <OutboundFrame kind="page" title={PAGE_TITLE} subtitle={subtitle} actions={actions}>
        <Card padded>
          <EmptyState icon={<AlertTriangle size={20} aria-hidden />} title="You cannot close the day here" description={MANAGE} />
        </Card>
      </OutboundFrame>
    )
  }

  const failed = !!page?.printed.error && !answer
  // R-V1: one ReadError for the page's main read (rows shown → the warning banner, none → the empty state).
  const refreshError = answer ? <ReadError thing="the printed parcels" error={page?.printed.error} shown onRetry={() => void load()} reading={reading} /> : null
  const markButton = (
    <Button size="sm" variant="primary" className={touch} onClick={openAsk} heldReason={held}>
      <Truck size={13} aria-hidden /> {plan.rows.length ? `Mark all ${plan.rows.length} shipped` : 'Mark all shipped'}
    </Button>
  )
  const chips = (
    <span className={s.chips}>
      <FilterChip className={touch} pressed={filter === 'all'} count={view.all ?? undefined} onClick={() => setFilter('all')}>All printed</FilterChip>
      <FilterChip className={touch} pressed={filter === 'today'} count={view.today ?? undefined} onClick={() => setFilter('today')}>Printed today</FilterChip>
    </span>
  )
  const openInShipments = <Button size="sm" variant="quiet" className={`${touch} ${s.toEnd}`} asChild><Link href={PRINTED_TAB}>Open in Shipments</Link></Button>
  const countWords = answer ? parcelWords(view.shown.length) : undefined
  const doneEnd = done && view.shown.length === 0 ? (
    <EndState
      tone="success"
      title={shippedTitle(done.count)}
      body={`They moved to In transit. ${done.line}`}
      actions={[{ label: 'See In transit', onClick: () => router.push(IN_TRANSIT_TAB) }, { label: 'Print handover list', onClick: () => printList(done.rows, null) }]}
    />
  ) : null
  // The card of the carrier says it ("2 shipped") and has the list; a banner only when more of that carrier's parcels stay.
  const doneBanner = done && view.shown.length > 0 && done.rows.some((r) => rows.some((x) => x.carrierCode === r.carrierCode)) ? (
    <Banner tone="success" title={shippedTitle(done.count)} onDismiss={() => setDone(null)}
      action={<Button size="sm" variant="secondary" className={touch} onClick={() => printList(done.rows, null)}><Printer size={13} aria-hidden /> Print handover list</Button>}>
      They moved to In transit. {done.line}
    </Banner>
  ) : null
  const empty = answer && view.shown.length === 0 && !doneEnd ? (
    <EmptyState title={filter === 'today' ? NOTHING_TODAY.title : NOTHING_PRINTED.title} description={filter === 'today' ? NOTHING_TODAY.d : NOTHING_PRINTED.d} />
  ) : null
  const readError = failed ? <ReadError thing="the printed parcels" error={page?.printed.error} shown={false} onRetry={() => void load()} reading={reading} /> : null
  const cutNote = answer && !view.complete ? (
    <Banner tone="info" title={`The newest ${rows.length} printed parcels`}>
      More are printed: Nexus reads the newest {rows.length} at a time. Mark these shipped; the rest show as these go.
    </Banner>
  ) : null

  let stepOneBody
  if (readError) stepOneBody = <div className={s.state}>{readError}</div>
  else if (doneEnd) stepOneBody = <div className={s.state}>{doneEnd}</div>
  else if (!answer) stepOneBody = <GridLoadingOverlay rows={5} />
  else if (narrow) {
    const more = phoneMoreWords(view.shown.length)
    stepOneBody = (
      <div className={s.phoneList}>
      <GridCardList<ShipRow>
        touch
        label="Printed, not shipped"
        rows={view.shown.slice(0, PHONE_ROWS)}
        rowId={(r) => r.id}
        columns={CARD_COLUMNS}
        fields={{
          // Board O34EndOfDayPhone: the fulfilment tag (FBM) at the top right, beside the order number; the channel line under it.
          fulfilment: { role: 'aside', draw: (r) => { const w = shipRowView(r, 'label_printed', now); return w.channel && w.fulfilment ? <OrderTags channel={w.channel} fulfilment={w.fulfilment} hideChannel /> : null } },
          channel: { role: 'subtitle', draw: (r) => { const w = shipRowView(r, 'label_printed', now); return <>{r.askFirst && <div><AskWords why={r.askFirst} /></div>}{w.channel ? <OrderTags channel={w.channel} market={w.market} prime={w.prime} business={w.business} /> : 'No channel'}</> } },
          items: { role: 'subtitle', draw: (r) => { const w = shipRowView(r, 'label_printed', now); return w.lines.length ? <CardLine lines={w.lines} /> : null } },
          carrier: { role: 'subtitle', draw: (r) => { const w = shipRowView(r, 'label_printed', now); return <>{[w.carrier, w.service].filter(Boolean).join(' · ')}{w.tracking && <> · <span className="nds-cell-sku">{w.tracking}</span></>}</> } },
        }}
        hrefOf={(r) => (r.orderId ? orderLink(r.orderId) : null)}
        tools={<>
          {/* Board O34EndOfDayPhone: the count on its own line above the chips; Open in Shipments at the right. */}
          <span className={s.phoneCount} role="status" aria-live="polite">{countWords}</span>
          {chips}{openInShipments}
        </>}
        state={empty}
        more={more ? { label: more, onMore: () => router.push(PRINTED_TAB) } : null}
        linkAs={Link}
      />
      </div>
    )
  } else {
    stepOneBody = (
      <GridPanel
        className={s.inCard}
        toolbar={<GridToolbar count={countWords} right={openInShipments}>{chips}</GridToolbar>}
        footer={view.shown.length ? (
          <GridPager
            page={pager.page}
            pageCount={pager.pageCount}
            pageSize={PAGE_SIZE}
            onPage={(n) => liveApi()?.paginationGoToPage(n - 1)}
            onPageSize={noop}
            left={<GridKeyHint placement="pager" hints={hints} />}
            hidePageSize
          />
        ) : undefined}
      >
        {empty ?? (
          <NexusGrid<ShipRow>
            plain
            plainMaxHeight={PAGE_SIZE * 40}
            // R1: the board's 40 px rows and 32 px thumbnails, the same rows as Shipments.
            rows="two-line"
            density="compact"
            rowData={view.shown}
            getRowId={ROW_ID}
            columnDefs={COLUMNS}
            defaultColDef={DEFAULT_COLDEF}
            context={context}
            pagination
            paginationPageSize={PAGE_SIZE}
            suppressPaginationPanel
            onPaginationChanged={onPaginationChanged}
            suppressCellFocus={false}
            onGridReady={onGridReady}
            onRowDoubleClicked={onRowDoubleClicked}
          />
        )}
      </GridPanel>
    )
  }

  const asks = shipAsks(ask?.rows ?? [])
  const answerShip = (list: ShipRow[]) => { setAsk(null); void runShip(list) }
  const resultWords = result ? stepResultWords('ship', result) : null

  return (
    <OutboundFrame kind="page" title={PAGE_TITLE} subtitle={subtitle} actions={actions}>
      <div ref={hostRef} className={s.page}>
        {isClosed ? (
          <EndState
            tone="success"
            title={closedTitle(page?.today.data?.done.shipped ?? null)}
            // Only right after the press: a day that was closed before does not pull the focus (and its ring) to a heading.
            focusOnMount={!!closed}
            body={`${CLOSED_BODY}${closedNow ? ` Closed ${whenInSentence(closedNow.at, { now })}${closedNow.by ? ` by ${closedNow.by}` : ''}.` : ''}`}
            actions={[{ label: 'See In transit', onClick: () => router.push(IN_TRANSIT_TAB) }]}
          />
        ) : (
          <Card
            header={close.title}
            headingLevel={2}
            headerAction={(
              <Button size="sm" variant="primary" className={touch} onClick={() => void pressClose()} heldReason={close.held ?? (closing ? 'Closing…' : null)}>
                <Check size={13} aria-hidden /> Close the day
              </Button>
            )}
            aria-label="Close the day"
          >
            <div className={s.close}>
              <MilestoneTracker
                label="Close the day"
                steps={close.steps.map((c) => ({ id: c.id, label: c.label, state: c.state, current: c.state === 'current', note: c.detail }))}
              />
              <StageBar
                label="Due today"
                size="sm"
                title="Today"
                noun="orders"
                status={todayStatus}
                summary={today ? (
                  <><b>{today.shipped}</b> shipped · <b>{today.labelled}</b> labelled · <b>{today.toGo}</b> to go of {today.due} due{today.otherDays > 0 && <> · <b>{today.otherDays}</b> more shipped, due on other days</>}{today.lateBefore > 0 && <> · <span className={s.lateWords}>{today.lateBefore} late from before</span></>}</>
                ) : todayStatus === 'failed' ? <>Not read · {page?.today.error}</> : undefined}
                segments={today?.segments ?? []}
                labels={{ empty: 'Nothing due today' }}
              />
            </div>
          </Card>
        )}
        {closeFailed && <Banner tone="warning" title="The day could not be closed" onDismiss={() => setCloseFailed(false)}>Nexus did not answer. Nothing is lost: press “Close the day” again.</Banner>}
        {refreshError}
        {cutNote}
        {doneBanner}
        <PickupsCard read={pickups} rows={pickupRowsToday} lanes={laneViews} now={now} permission={canCarriers ? null : NO_CARRIERS} bookHeld={bookHeld} warehouseId={warehouses?.length === 1 ? warehouses[0].id : null} reload={loadPickups} />
        {cards.length > 0 && (
          <div className={s.cards}>
            {cards.map((c) => {
              const cp = carrierPlan(c.code)
              const cheld = c.shipped ? 'These parcels are marked shipped' : shipHeld(cp, { permission: allowed ? null : MANAGE, running, read: !!answer })
              return (
                <Card
                  key={c.code}
                  header={c.name}
                  headingLevel={3}
                  description={c.pickup}
                  headerAction={<span role="status"><Tag tone={c.shipped ? 'success' : c.booked ? 'neutral' : 'warning'}>{c.nText}</Tag></span>}
                  aria-label={`${c.name}: ${c.nText}`}
                >
                  <div className={s.parcels} role="img" aria-label={c.shipped ? c.nText : `${c.nText} ${c.code === OWN_COURIER ? 'ready' : 'printed'}, not shipped`}>
                    {Array.from({ length: c.icons }, (_, i) => <Package key={i} size={16} aria-hidden />)}
                    {c.plus && <span className={s.muted}>{c.plus}</span>}
                  </div>
                  <div className={s.cardActs}>
                    <Button size="sm" className={touch} heldReason={cheld} onClick={() => setAsk({ rows: cp.rows, asides: shipAsides(cp) })}>
                      <Truck size={13} aria-hidden /> Mark {cp.rows.length || c.n} shipped
                    </Button>
                    <Button size="sm" className={touch} heldReason={c.shipped ? null : handoverHeld(cp, !!answer)} onClick={() => (c.shipped ? printList(gone.get(c.code) ?? [], null) : printList(cp.rows, handoverNote(view.complete)))}><Printer size={13} aria-hidden /> Print handover list</Button>
                  </div>
                </Card>
              )
            })}
          </div>
        )}
        <Card
          header={STEP_WORDS.ship.title}
          headingLevel={2}
          description={STEP_WORDS.ship.d}
          headerAction={doneEnd || failed ? undefined : markButton}
          padded={false}
          aria-label={STEP_WORDS.ship.title}
        >
          {stepOneBody}
        </Card>
      </div>
      <CountConfirm
        open={!!ask}
        verb="Mark"
        count={ask?.rows.length ?? 0}
        noun="parcel"
        title={ask ? `Mark ${parcelWords(ask.rows.length)} shipped?` : undefined}
        confirmLabel={ask ? `Mark ${ask.rows.length} shipped` : undefined}
        subtitle={`Everything in the list below leaves today. ${shipTrackingLine(ask?.rows ?? [])}`}
        body={(
          <>
            <KeyValue items={byCarrier(ask?.rows ?? []).map((c) => ({ label: c.name, value: c.text }))} labelCase="sentence" dense />
            {ask?.asides.map((aside) => <div key={aside} className="nds-grid-confirm-aside spaced">{aside}</div>)}
          </>
        )}
        busy={running}
        busyWords="Marking…"
        onCancel={() => setAsk(null)}
        waits={{ rows: asks.rows, onLeaveOut: () => answerShip(asks.rest) }}
        onConfirm={() => answerShip(ask?.rows ?? [])}
      />
      <StepResultModal
        words={resultWords}
        onClose={() => setResult(null)}
        retry={resultWords?.retryIds.length ? {
          heldReason: running ? 'Marking…' : null,
          onRetry: () => {
            const ids = new Set(resultWords.retryIds)
            setResult(null)
            const again = rows.filter((r) => ids.has(r.id))
            setAsk({ rows: again, asides: shipAsides(shipPlan(again)) })
          },
        } : null}
      />
    </OutboundFrame>
  )
}
