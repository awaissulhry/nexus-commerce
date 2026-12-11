'use client'

/**
 * Outbound › End of day (`/fulfillment/outbound/end-of-day`, ov2/end-of-day; boards O34EndOfDay, O34EndOfDayPhone).
 *
 *   Header   "End of day" · "<weekday> <day> <month>" (· the warehouse when there is one) · Ship queue · Refresh
 *   Tiles    Printed, not shipped · Overdue on the Ship queue · Ship by today, no parcel yet · Exceptions
 *   Step 1   Ship what is printed: All printed · Printed today; the parcels (Order · Items · Carrier · tracking · Label
 *            bought: the Shipments row parts); "Mark all n shipped" asks once ("Mark n parcels shipped?", per carrier),
 *            then ONE keyed bulk-mark-shipped (≤ 200). All shipped → the done end with "See In transit"; anything else →
 *            the Shipments result list (Shipped / Failed / Not sure, Retry failed asks again). Phone: three cards and
 *            "Show n more in Shipments".
 *   Step 2   Pickups today (PickupsCard): per carrier, Book a pickup (the carriers' modal), Cancel a one-time pickup.
 *   Step 3   Handover list: parcels per carrier from the same read; Print handover list is Coming later.
 *
 * The page reads itself every minute, on focus, and when another tab says shipments changed; one read at a time (a newer
 * read drops an older answer). A failed read keeps the last rows and says so; a count not read shows none. Keys
 * (desktop, one hint in the pager): j / k move, Enter opens the order, s asks "Mark all shipped".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ListChecks, Printer, RefreshCw, Truck } from 'lucide-react'
import { Banner, Card, EmptyState, KeyValue, MetricStrip, useNarrow, type Metric } from '@/design-system/components'
import { EndState } from '@/design-system/components/EndState'
import {
  GridKeyHint, GridLoadingOverlay, GridPager, GridPanel, NexusGrid, useGridShortcuts,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { needsPermission } from '../../_lib/heldWords'
import { keyHintWords } from '../../_lib/keyHintWords'
import { orderHref } from '../../_lib/orderParam'
import { outboundHref } from '../../_lib/outboundRoutes'
import { CountConfirm } from '../../_ui/CountConfirm'
import { OrderTags } from '../../_ui/OrderTags'
import type { PickupWarehouse } from '../../carriers/_carriers/pickupForm'
import { StepResultModal } from '../../shipments/_ship/StepResultModal'
import { CardLine } from '../../shipments/_ship/CardLine'
import { SHIP_CELLS, type ShipGridContext } from '../../shipments/_ship/shipmentColumns'
import { bulkMarkShipped } from '../../shipments/_ship/shipmentsApi'
import { shipRowView, type ShipListAnswer, type ShipRow } from '../../shipments/_ship/shipmentsModel'
import { bulkShipOutcomes, shipTrackingLine, stepResultWords, type StepOutcome } from '../../shipments/_ship/printedModel'
import { readPickups, readPrinted, readQueue, readWarehouses, type PickupsByCarrier, type Read } from './endOfDayApi'
import {
  BOOK_ONLY_SENDCLOUD, HANDOVER_HELD, KEYS_WORDS, NOTHING_PRINTED, NOTHING_TODAY, PAGE_TITLE, PHONE_ROWS, POLL_MS, STEP_WORDS,
  byCarrier, daySubtitle, parcelWords, phoneMoreWords, printedView, queueCounts, shipAsides, shipHeld, shipPlan, shippedTitle, tiles,
  todayPickups, type PrintedFilter,
} from './endOfDayModel'
import { PickupsCard } from './PickupsCard'
import { StepTitle } from './StepTitle'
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

interface PageRead { printed: Read<ShipListAnswer>; queue: Read<unknown> }

export default function EndOfDayScreen() {
  const router = useRouter()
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
      const [printed, queue] = await Promise.all([readPrinted(), readQueue(), loadPickups()])
      if (!alive.current || mine !== seq.current) return
      setNow(new Date())
      // A failed read keeps the rows it had (and says so); a failed count shows none.
      setPage((prev) => ({ printed: printed.error && prev?.printed.data ? { data: prev.printed.data, error: printed.error } : printed, queue }))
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
  const [done, setDone] = useState<{ count: number; line: string } | null>(null)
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
    const shipped = outcomes.filter((o) => o.kind === 'done').length
    if (shipped) emitInvalidation({ type: 'shipment.updated', meta: { count: shipped } })
    if (shipped === outcomes.length) setDone({ count: shipped, line: shipTrackingLine(list) })
    else setResult(outcomes)
    await load()
  }, [load])
  const openAsk = useCallback(() => { if (!held) setAsk({ rows: plan.rows, asides: shipAsides(plan) }) }, [held, plan])

  // ── Grid + keys (ONE hint, left of the pager) ──
  const orderLink = useCallback((orderId: string) => orderHref(PATH, orderId), [])
  const ctxRef = useRef<ShipGridContext>(null as unknown as ShipGridContext)
  ctxRef.current = {
    tab: 'label_printed', now, rates: {}, blocked: {}, tracked: new Set(), heldReason: null, running, orderLink,
    buy: noop, track: noop, ship: noop, reprint: noop, voidOne: noop, openOrder: noop, retry: noop, release: noop, contact: noop, openTracking: noop, restore: noop,
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const apiRef = useRef<GridApi<ShipRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const [pager, setPager] = useState({ page: 1, pageCount: 1 })
  const readPager = useCallback((api: GridApi<ShipRow>) => {
    setPager({ page: api.paginationGetCurrentPage() + 1, pageCount: Math.max(1, api.paginationGetTotalPages()) })
  }, [])
  const onGridReady = useCallback((e: GridReadyEvent<ShipRow>) => { apiRef.current = e.api; readPager(e.api) }, [readPager])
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
  const hints = keyHintWords(useGridShortcuts(hostRef, shortcuts, { enabled: !narrow && allowed, fromPage: true }))

  // ── Step 2 ──
  const pickupRowsToday = useMemo(() => {
    const data = pickups?.data
    if (!data) return []
    return Object.entries(data.pickups).flatMap(([code, r]) => (r.data ? todayPickups(code, r.data, warehouses ?? [], now) : []))
  }, [pickups, warehouses, now])
  const sendcloud = pickups?.data?.carriers.find((c) => c.code === 'SENDCLOUD')
  const bookHeld = !pickups?.data ? 'Reading the pickups…' : !sendcloud?.isActive ? BOOK_ONLY_SENDCLOUD : null

  // ── Words and parts ──
  const subtitle = daySubtitle(now, warehouses)
  const queue = page?.queue.data ? queueCounts(page.queue.data) : null
  const metricTiles: Metric[] = tiles({ printed: answer ? total : null, exceptions: answer?.counts?.tabs?.exceptions ?? null, queue }).map((t) => ({
    label: t.label,
    value: t.value == null ? '—' : String(t.value),
    accent: t.accent ? `var(--nds-${t.accent})` : undefined,
    title: t.value == null ? 'Not read' : undefined,
  }))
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
  const refreshError = page?.printed.error && answer ? (
    <Banner tone="danger" title="The printed parcels could not be refreshed" action={<Button size="sm" className={touch} onClick={() => void load()}>Try again</Button>}>
      {page.printed.error} The rows below are from the last read.
    </Banner>
  ) : null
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
      actions={[{ label: 'See In transit', onClick: () => router.push(IN_TRANSIT_TAB) }]}
    />
  ) : null
  const doneBanner = done && view.shown.length > 0 ? (
    <Banner tone="success" title={shippedTitle(done.count)} onDismiss={() => setDone(null)}>
      They moved to In transit. {done.line}
    </Banner>
  ) : null
  const empty = answer && view.shown.length === 0 && !doneEnd ? (
    <EmptyState title={filter === 'today' ? NOTHING_TODAY.title : NOTHING_PRINTED.title} description={filter === 'today' ? NOTHING_TODAY.d : NOTHING_PRINTED.d} />
  ) : null
  const readError = failed ? (
    <EmptyState
      icon={<AlertTriangle size={20} aria-hidden />}
      title="The printed parcels could not be read"
      description={`${page?.printed.error ?? ''} Nothing changed.`.trim()}
      action={<Button size="sm" className={touch} onClick={() => void load()}>Try again</Button>}
    />
  ) : null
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
          channel: { role: 'subtitle', draw: (r) => { const w = shipRowView(r, 'label_printed', now); return w.channel ? <OrderTags channel={w.channel} market={w.market} prime={w.prime} business={w.business} /> : 'No channel' } },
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
            onPaginationChanged={(e) => readPager(e.api)}
            suppressCellFocus={false}
            onGridReady={onGridReady}
            onRowDoubleClicked={(e) => { const id = e.data?.orderId ?? e.data?.order?.id; if (id) router.push(orderLink(id), { scroll: false }) }}
          />
        )}
      </GridPanel>
    )
  }

  const carriersAll = byCarrier(rows)
  const resultWords = result ? stepResultWords('ship', result) : null

  return (
    <OutboundFrame kind="page" title={PAGE_TITLE} subtitle={subtitle} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <MetricStrip metrics={metricTiles} minTileWidth={150} />
        {refreshError}
        {cutNote}
        {doneBanner}
        <Card
          header={<StepTitle n={1}>{STEP_WORDS.ship.title}</StepTitle>}
          headingLevel={2}
          description={STEP_WORDS.ship.d}
          headerAction={doneEnd || failed ? undefined : markButton}
          padded={false}
          aria-label={STEP_WORDS.ship.title}
        >
          {stepOneBody}
        </Card>
        <div className={s.grid}>
          <PickupsCard read={pickups} rows={pickupRowsToday} permission={canCarriers ? null : NO_CARRIERS} bookHeld={bookHeld} reload={loadPickups} />
          <Card
            header={<StepTitle n={3}>{STEP_WORDS.handover.title}</StepTitle>}
            headingLevel={2}
            description={STEP_WORDS.handover.d}
            headerAction={<Tag tone="neutral">Coming later</Tag>}
            aria-label={STEP_WORDS.handover.title}
          >
            <div className={s.cardBody}>
              {!answer ? <p className={s.muted}>Reading the printed parcels…</p>
                : !view.complete ? <p className={s.muted}>More parcels are printed than one read holds: the counts per carrier are in Shipments.</p>
                  : carriersAll.length === 0 ? <p className={s.muted}>No printed parcel waits for a driver.</p>
                    : <KeyValue items={carriersAll.map((c) => ({ label: c.name, value: c.text }))} />}
              <div>
                <Button size="sm" className={touch} heldReason={HANDOVER_HELD}><Printer size={13} aria-hidden /> Print handover list</Button>
              </div>
            </div>
          </Card>
        </div>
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
        onConfirm={() => { const list = ask?.rows; setAsk(null); if (list) void runShip(list) }}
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
