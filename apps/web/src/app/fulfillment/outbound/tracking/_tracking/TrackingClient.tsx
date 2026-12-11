'use client'

/**
 * Outbound › Tracking to channels (`/fulfillment/outbound/tracking`, plan U8; boards O23TrackingFailed, O24TrackingMissing,
 * O23bTrackingStates): the tracking numbers Nexus sends back to Amazon, eBay, Shopify and Etsy, and the ones it never sent.
 *
 *   Above the card   the notice of the last action, the read-failed / rate-limit / switch-off notices, "Sending to" per
 *                    channel, the tiles (Failed · Pending > 24 h · Sent today), the tabs Failed · Pending · Sent · Missing with the
 *                    server's counts, the filter bar (Channel)
 *   Card (GridCard)  the count and the search, or the ticked rows' verb (Retry n · Send n missing) and Clear; one API page;
 *                    a row's Retry / Send + Open the order / Details; the pager with the ONE key hint
 *   Phone (< 720 px) the DS card list instead of the grid (board O23TrackingFailedPhone, `TrackingCards`); two tiles, no
 *                    "Sending to" strip, the filter button in the cards' bar, no key hint
 *   Detail           `?upload=` opens the upload's DetailModal (board O24bTrackingDetail, `UploadDetail`) from the row on
 *                    screen; J / K walk the tab's rows; Esc / Close give the focus back to the row's Details button
 *
 * Retry and Send ask once with the count, then post with an Idempotency-Key (`sendCommand`): the API only queues, the paced
 * job sends within 2 minutes. The list reads itself again every 2 minutes and when the window gets the focus. Everything
 * the page shows is in the address; `?order=` opens the order popup (OrderModalHost), `?upload=` the upload's detail.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { AlertTriangle, CircleCheck, RefreshCw, RotateCcw, Search, Send } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, MetricStrip, Tabs, useNarrow, type Metric } from '@/design-system/components'
import { useCardList } from '@/design-system/grid/card-list'
import type { DetailNav } from '@/design-system/patterns'
import {
  GridCard, GridDensityProvider, GridLoadingOverlay, GridPager, GridSearchSlot, GridSelectionActions, GridSheetFooter,
  IdentityCell, NexusGrid, SelectionLabel,
  gridSelection, useGridShortcuts, type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams,
  type NexusGridProps,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, commandConflictMessage, keepsKey, sendCommand } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { outboundHref } from '../../_lib/outboundRoutes'
import { needsPermission } from '../../_lib/heldWords'
import { orderHref } from '../../_lib/orderParam'
import { CountConfirm } from '../../_ui/CountConfirm'
import { OrderLine } from '../../_ui/OrderLine'
import { OrderTags } from '../../_ui/OrderTags'
import {
  DETAIL_NOT_HERE, ETSY_ONCE, MODE_NOTE, POLL_MS, TRACKING_CHANNELS, TRACKING_PAGE_SIZES, TRACKING_TABS, canTick, clearFilters, countWords,
  detailIds, emptyWords, filtersOn, footWords, fromLabel, keyHints, missingQuery, missingRowView, modeTags, oldBeforeOf, oldPendingQuery,
  parseTrackingParams, pressTile, rateLimitNotices, refreshedNotice, retryConfirm, retryResult, rowTickable, sendConfirm,
  sendMissingResult, statusHeader, switchOffNotices, switchTab, tabColumnHeader, tabCount, tabDef, tilePressed, tileTitle, tileValue,
  tilesFor, uploadDetailView, uploadRowView, uploadsQuery, withTrackingParams, type ConfirmWords, type DetailTab, type MissingAnswer,
  type Notice, type RetryAnswer, type SendMissingAnswer, type TrackingParams, type TrackingRowView, type TrackingTab, type UploadsAnswer,
} from './trackingModel'
import { TrackingCards } from './TrackingCards'
import { UploadDetail } from './UploadDetail'
import s from './tracking.module.css'

const TRACKING_PATH = outboundHref('tracking')
const API = '/api/fulfillment/outbound/tracking-uploads'
const SEARCH_DEBOUNCE_MS = 300
const CHANNEL_OPTIONS = TRACKING_CHANNELS.map((c) => ({ value: c, label: { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }[c] }))

/* ── stable grid options (GDS decision 12) ── */
const ROW_ID: NonNullable<NexusGridProps<TrackingRowView>['getRowId']> = (p) => p.data.id
/** The search box, as drawn: the desktop toolbar (O23) and the phone cards' bar (O23 phone). */
const SEARCH_WORDS = {
  desk: { placeholder: 'Search order, tracking or SKU', label: 'Search order number, tracking number, buyer or SKU' },
  // The phone bar is the ruled one (R7 / R9, as Ship queue and Shipments): "Search or scan", full size, 44 px.
  phone: { placeholder: 'Search or scan', label: 'Search order number, tracking number, buyer or SKU' },
}

/** The Details button of an upload (grid row or phone card): where the detail gives the focus back. */
const detailsButton = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-upload-details="${CSS.escape(id)}"]`)

interface Loaded {
  key: string
  uploads: UploadsAnswer | null
  missing: MissingAnswer | null
  error: string | null
}

async function readError(res: Response): Promise<string> {
  const body = await res.json().catch(() => null) as { error?: string } | null
  return body?.error ?? `Nexus answered ${res.status}.`
}

// ── Cells ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RowVerbs {
  retry: (row: TrackingRowView) => void
  send: (row: TrackingRowView) => void
  details: (row: TrackingRowView) => void
  /** The order popup's address for a row (keeps the page's own query). */
  orderLink: (row: TrackingRowView) => string | null
  heldReason: string | null
}

type Cell = ICellRendererParams<TrackingRowView> & { verbs: RefObject<RowVerbs> }

/** The order number (a link into the order's modal), its tags (OrderTags), then "eBay IT · Carla Esposito". */
const OrderCell = memo(function OrderCell({ data, verbs }: Cell) {
  if (!data) return null
  const href = verbs.current?.orderLink(data) ?? null
  const number = href
    ? <Link href={href} className="nds-cell-title-link" title={data.orderNumber} onClick={(e) => e.stopPropagation()}>{data.orderNumber}</Link>
    : data.orderNumber
  const tags = data.channel ? (
    <span className={s.tags}>
      <OrderTags channel={data.channel} fulfilment={data.fulfilment} prime={data.prime} business={data.business} hideChannel>
        {data.etsy && <Tag tone="warning" title={ETSY_ONCE.tip}>{ETSY_ONCE.label}</Tag>}
      </OrderTags>
    </span>
  ) : null
  return <IdentityCell noImage title={<>{number}{tags}</>} sub={data.orderSub ? <span>{data.orderSub}</span> : undefined} />
})

/**
 * The parcel's lines: the shared OrderLine, list form (board O23: "SKU · variant · × qty · +n more"), with the board's
 * 32 px thumbnail (R1): the photo reads the compact size while the grid keeps its 49 px two-line rows.
 */
const ItemsCell = memo(function ItemsCell({ data }: Cell) {
  return data ? <GridDensityProvider value="compact"><OrderLine lines={data.lines} /></GridDensityProvider> : null
})

const CarrierCell = memo(function CarrierCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={data.carrier} sub={<span className="nds-cell-sku">{data.tracking}</span>} />
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={<Tag tone={data.status.tone}>{data.status.label}</Tag>} sub={<span>{data.status.sub}</span>} />
})

const TabColumnCell = memo(function TabColumnCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={<span className={s.clip} title={data.a.text}>{data.a.text}</span>} sub={<span>{data.a.sub}</span>} />
})

function ActionCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const href = v.orderLink(data)
  return (
    <span className={s.actions}>
      {data.canRetry && (
        <Button size="sm" variant="primary" onClick={() => v.retry(data)} heldReason={v.heldReason}>
          <RotateCcw size={13} aria-hidden /> Retry
        </Button>
      )}
      {data.canSend && (
        <>
          <Button size="sm" variant="primary" onClick={() => v.send(data)} heldReason={v.heldReason}>
            <Send size={13} aria-hidden /> Send
          </Button>
          {href
            ? <Button size="sm" asChild><Link href={href}>Open the order</Link></Button>
            : <Button size="sm" heldReason="This shipment has no order in Nexus">Open the order</Button>}
        </>
      )}
      {data.hasDetails && <Button size="sm" onClick={() => v.details(data)} data-upload-details={data.id}>Details</Button>}
    </span>
  )
}

function trackingColumns(tab: TrackingTab, verbs: RefObject<RowVerbs>): ColDef<TrackingRowView>[] {
  const params = { verbs }
  return [
    // Board O23 widths (248 · 275 · 220 · 90 · 308 · action): order, items and carrier keep a set width so the order
    // number with its tag, the SKU and "Sendcloud · GLS Euro Business" are whole; the tab's own column (Last error,
    // Shipped …) takes what is left, and the Action column always fits at 1440 (Missing: Send + Open the order).
    { colId: 'order', headerName: 'Order', field: 'orderNumber', cellRenderer: OrderCell, cellRendererParams: params, minWidth: 245, width: 245, sortable: false, suppressHeaderMenuButton: true, lockPosition: 'left' },
    { colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.lines[0]?.title ?? p.data?.lines[0]?.sku ?? '', cellRenderer: ItemsCell, cellRendererParams: params, minWidth: 285, width: 285, sortable: false, suppressHeaderMenuButton: true },
    { colId: 'carrier', headerName: 'Carrier · tracking', valueGetter: (p) => p.data?.carrier ?? '', cellRenderer: CarrierCell, cellRendererParams: params, minWidth: 225, width: 225, sortable: false, suppressHeaderMenuButton: true },
    { colId: 'status', headerName: statusHeader(tab), valueGetter: (p) => p.data?.status.label ?? '', cellRenderer: StatusCell, cellRendererParams: params, minWidth: 100, width: tab === 'missing' ? 145 : 100, sortable: false, suppressHeaderMenuButton: true },
    { colId: 'a', headerName: tabColumnHeader(tab), valueGetter: (p) => p.data?.a.text ?? '', cellRenderer: TabColumnCell, cellRendererParams: params, minWidth: 140, flex: 1, sortable: false, suppressHeaderMenuButton: true },
    {
      colId: 'action', headerName: 'Action', cellRenderer: ActionCell, cellRendererParams: params, minWidth: 180, width: tab === 'missing' ? 228 : 180,
      sortable: false, resizable: false, suppressHeaderMenuButton: true,
    },
  ]
}

// ── Confirm ──────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Ask { verb: 'retry' | 'send'; rows: TrackingRowView[]; words: ConfirmWords }

// ── The page ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export default function TrackingClient() {
  const router = useRouter()
  const search = useSearchParams()
  const { status: authStatus, has } = useAuth()
  const canManage = authStatus !== 'authed' || has('outbound.manage')
  const held = canManage ? null : needsPermission('Manage outbound', 'send tracking to the channels')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseTrackingParams(query), [query])
  const stateRef = useRef(state)
  stateRef.current = state
  const queryRef = useRef(query)
  queryRef.current = query
  const setState = useCallback((update: (q: TrackingParams) => TrackingParams) => {
    router.replace(`${TRACKING_PATH}${withTrackingParams(queryRef.current, update(stateRef.current))}`, { scroll: false })
  }, [router])

  // ── The reads: the tab's rows (or Missing's), the counts and modes, the "Pending > 24 h" count ──
  // The 24 h line moves with each new read key (a tab, a filter), not with every render.
  const readStateKey = withTrackingParams('', { ...state, upload: null })
  const readState = useMemo(() => parseTrackingParams(readStateKey), [readStateKey])
  const oldBefore = useMemo(() => oldBeforeOf(Date.now()), [readState])
  const readKey = `${uploadsQuery(readState, oldBefore)}|${readState.tab === 'missing' ? missingQuery(readState) : ''}`
  const readKeyRef = useRef({ key: readKey, state: readState, oldBefore })
  readKeyRef.current = { key: readKey, state: readState, oldBefore }
  const [list, setList] = useState<Loaded | null>(null)
  const [oldCount, setOldCount] = useState<number | null>(null)
  const [reading, setReading] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async (): Promise<boolean> => {
    const { key, state: st, oldBefore: before } = readKeyRef.current
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const get = (path: string) => fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal: controller.signal })
    setReading(true)
    try {
      const [up, mi, old] = await Promise.all([
        get(`${API}?${uploadsQuery(st, before)}`),
        st.tab === 'missing' ? get(`${API}/missing?${missingQuery(st)}`) : Promise.resolve(null),
        get(`${API}?${oldPendingQuery(st, before)}`),
      ])
      const error = !up.ok ? await readError(up) : mi && !mi.ok ? await readError(mi) : null
      const uploads = up.ok ? await up.json() as UploadsAnswer : null
      const missing = mi && mi.ok ? await mi.json() as MissingAnswer : null
      const oldTotal = old.ok ? (await old.json() as UploadsAnswer).total : null
      if (controller.signal.aborted) return false
      setOldCount(oldTotal)
      // A failed refresh keeps the rows it has (and says so); with no rows the error shows in the card.
      setList((prev) => (error && prev?.key === key && prev.uploads ? { ...prev, error } : { key, uploads: error ? null : uploads, missing, error }))
      return !error
    } catch (e) {
      if (controller.signal.aborted) return false
      const error = e instanceof Error ? e.message : 'The list did not answer.'
      setList((prev) => (prev?.key === key && prev.uploads ? { ...prev, error } : { key, uploads: null, missing: null, error }))
      return false
    } finally {
      if (abort.current === controller) setReading(false)
    }
  }, [])
  useEffect(() => { void load() }, [readKey, load])
  useEffect(() => () => abort.current?.abort(), [])
  // The job runs every 2 minutes: read again as often, and whenever the window comes back.
  useEffect(() => {
    const timer = window.setInterval(() => { void load() }, POLL_MS)
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [load])

  const refresh = useCallback(async () => {
    if (await load()) setNotice(refreshedNotice(Date.now()))
  }, [load])

  const current = list && list.key === readKey ? list : null
  const uploads = current?.uploads ?? null
  const missing = current?.missing ?? null
  const answered = !!uploads && (state.tab !== 'missing' || !!missing)
  const failed = !!current?.error && !answered
  const rows = useMemo<TrackingRowView[]>(() => {
    const now = Date.now()
    if (state.tab === 'missing') return (missing?.items ?? []).map((r) => missingRowView(r, now))
    return (uploads?.items ?? []).map((r) => uploadRowView(r, state.tab, now))
  }, [uploads, missing, state.tab])
  const total = state.tab === 'missing' ? missing?.total ?? 0 : uploads?.total ?? 0
  const pageSize = state.tab === 'missing' ? missing?.pageSize ?? state.pageSize : uploads?.pageSize ?? state.pageSize
  const mode = uploads?.mode ?? missing?.mode ?? null

  // ── Search (debounced into the address) ──
  const [searchDraft, setSearchDraft] = useState(state.q)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => { setSearchDraft((draft) => (draft.trim() === state.q ? draft : state.q)) }, [state.q])
  useEffect(() => {
    if (searchDraft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: searchDraft.trim(), page: 1 })), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [searchDraft, setState])

  // ── Grid ──
  const apiRef = useRef<GridApi<TrackingRowView> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const narrow = useNarrow()
  /** Below 720 px the rows are cards (board O23TrackingFailedPhone). */
  const phone = useCardList()
  const phoneRef = useRef(phone)
  phoneRef.current = phone
  const onGridReady = useCallback((e: GridReadyEvent<TrackingRowView>) => { apiRef.current = e.api }, [])
  // A tab key (1–4) draws the new tab's grid in place of the old one, so the focused cell goes with it. The focus waits
  // on the page (the host) while the tab reads, then lands on the new grid's first row: the next key works.
  // The tab the focus waits for: an older tab's grid that draws its rows late (a key pressed again before it answered)
  // must not take the focus and then go, leaving it on the body.
  const focusAfterTab = useRef<TrackingTab | null>(null)
  const gridTab = state.tab
  const onFirstDataRendered = useCallback((e: { api: GridApi<TrackingRowView> }) => {
    if (focusAfterTab.current !== gridTab) return
    focusAfterTab.current = null
    // Only while the page still holds it: a click or a search typed meanwhile keeps its focus.
    const holder = document.activeElement
    if (holder !== hostRef.current && holder !== document.body) return
    if (e.api.getDisplayedRowCount() > 0) e.api.setFocusedCell(0, 'order')
  }, [gridTab])

  const tickable = canTick(state.tab)
  const selection = useMemo(() => (tickable
    ? gridSelection<TrackingRowView>({ selectAll: 'currentPage', isRowSelectable: (n) => !!n.data && rowTickable(n.data, state.tab) }) as NexusGridProps<TrackingRowView>['rowSelection']
    : undefined), [tickable, state.tab])
  const [ticked, setTicked] = useState<TrackingRowView[]>([])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<TrackingRowView>['onSelectionChanged']>>((e) => {
    setTicked(e.api.getSelectedRows())
  }, [])
  const clearTicks = useCallback(() => { liveApi()?.deselectAll(); setTicked([]) }, [liveApi])
  // Another tab, filter or page is another list: nothing stays ticked from the old one.
  useEffect(() => { clearTicks() }, [readKey, clearTicks])

  // ── Retry / Send: ask once with the count, then post with the intent's key ──
  const [ask, setAsk] = useState<Ask | null>(null)
  // What the open confirm says about its last press (unknown outcome, still running): shown inside it, not behind it.
  const [askNotice, setAskNotice] = useState<{ tone: 'warning' | 'danger'; title: string; description: string } | null>(null)
  const [busy, setBusy] = useState(false)
  // One key per intent = verb + the exact rows. The same rows pressed again reuse a key kept for an unknown outcome;
  // other rows always get a new key (a kept key is never sent for a different row set).
  const keysRef = useRef<Partial<Record<Ask['verb'], { rows: string; slot: CommandKey }>>>({})
  const keyFor = useCallback((verb: Ask['verb'], ids: string[]) => {
    const rows = [...ids].sort().join(',')
    const held = keysRef.current[verb]
    if (held && held.rows === rows) return held.slot
    const slot = new CommandKey()
    keysRef.current[verb] = { rows, slot }
    return slot
  }, [])
  const askRetry = useCallback((targets: TrackingRowView[]) => {
    const rowsToRetry = targets.filter((r) => r.canRetry)
    setAskNotice(null)
    if (rowsToRetry.length) setAsk({ verb: 'retry', rows: rowsToRetry, words: retryConfirm(rowsToRetry) })
  }, [])
  const askSend = useCallback((targets: TrackingRowView[]) => {
    const rowsToSend = targets.filter((r) => r.canSend)
    setAskNotice(null)
    if (rowsToSend.length) setAsk({ verb: 'send', rows: rowsToSend, words: sendConfirm(rowsToSend) })
  }, [])
  const confirmAsk = useCallback(async () => {
    if (!ask || busy) return
    setBusy(true)
    // The outcome is unknown (no answer, a gateway error, a bare 500): the confirm stays open with its ticks, and the
    // same press sends the same key, so it cannot queue twice.
    const unknown = (detail: string) => setAskNotice({
      tone: 'danger',
      title: 'Outcome unknown',
      description: `${detail} Nexus may or may not have queued it. Press ${ask.verb === 'retry' ? 'Retry' : 'Send'} again: it cannot be queued twice.`,
    })
    try {
      const ids = ask.rows.map((r) => r.id)
      const slot = keyFor(ask.verb, ids)
      const init: RequestInit = { method: 'POST', headers: { 'Content-Type': 'application/json' } }
      const { response, body, conflict } = ask.verb === 'retry'
        ? await sendCommand<RetryAnswer & { error?: string }>(slot, `${getBackendUrl()}/api/fulfillment/outbound/tracking-uploads/retry`, { ...init, body: JSON.stringify({ ids }) })
        : await sendCommand<SendMissingAnswer & { error?: string }>(slot, `${getBackendUrl()}/api/fulfillment/outbound/tracking-uploads/send-missing`, { ...init, body: JSON.stringify({ shipmentIds: ids }) })
      if (conflict === 'running') {
        // Still running on the server: keep the confirm and the ticks; the key is kept for the next press.
        setAskNotice({ tone: 'warning', title: 'Still running', description: commandConflictMessage(conflict, ask.verb) })
        return
      }
      if (keepsKey(response.status, body)) {
        unknown(`Nexus answered ${response.status}.`)
        return
      }
      if (conflict) setNotice({ tone: 'warning', title: 'Not sent', description: commandConflictMessage(conflict, ask.verb) })
      else if (!response.ok || !body) setNotice({ tone: 'danger', title: ask.verb === 'retry' ? 'The retry was not queued' : 'Nothing was queued', description: body?.error ?? `Nexus answered ${response.status}.` })
      else if (ask.verb === 'retry') setNotice(retryResult(body as RetryAnswer))
      else setNotice(sendMissingResult(body as SendMissingAnswer))
      setAsk(null)
      setAskNotice(null)
      clearTicks()
      void load()
    } catch (e) {
      // No answer at all: the key is kept (settle never ran).
      unknown(e instanceof Error ? e.message : 'No answer.')
    } finally {
      setBusy(false)
    }
  }, [ask, busy, keyFor, clearTicks, load])

  // ── Row verbs (read by the cells through a ref) ──
  // The order popup replaces the upload's detail: its address keeps the list's keys, not `upload`.
  const orderLinkOf = useCallback((orderId: string | null) => (orderId
    ? orderHref(`${TRACKING_PATH}${withTrackingParams(queryRef.current, { ...stateRef.current, upload: null })}`, orderId)
    : null), [])
  const orderLink = useCallback((row: TrackingRowView) => orderLinkOf(row.orderId), [orderLinkOf])
  const [detailTab, setDetailTab] = useState<DetailTab>('overview')
  // A Details press opens on Overview; J / K keep the tab on show (as drawn).
  const openDetails = useCallback((row: TrackingRowView) => {
    setDetailTab('overview')
    setState((q) => ({ ...q, upload: row.id }))
  }, [setState])
  const verbsRef = useRef<RowVerbs>({ retry: () => {}, send: () => {}, details: () => {}, orderLink, heldReason: held })
  verbsRef.current = {
    retry: (row) => askRetry([row]),
    send: (row) => askSend([row]),
    details: openDetails,
    orderLink,
    heldReason: held,
  }
  const columnDefs = useMemo(() => trackingColumns(state.tab, verbsRef), [state.tab])
  // Not on `upload`: re-drawing the Details buttons while the detail closes would drop the focus it gives back.
  useEffect(() => { liveApi()?.refreshCells({ columns: ['order', 'action'], force: true }) }, [held, readStateKey, liveApi])

  // ── The upload's detail (`?upload=`): the row on screen, J / K over the tab's rows, the focus back to its Details ──
  const openId = state.upload
  const lastOpen = useRef<string | null>(null)
  if (openId) lastOpen.current = openId
  const detailRow = useMemo(
    () => (openId && state.tab !== 'missing' ? uploads?.items.find((r) => r.id === openId) ?? null : null),
    [openId, uploads, state.tab],
  )
  const detailView = useMemo(() => (detailRow ? uploadDetailView(detailRow, mode, Date.now()) : null), [detailRow, mode])
  const ids = useMemo(() => detailIds(rows), [rows])
  const detailNav: DetailNav = {
    ids,
    current: openId ?? '',
    onGo: (id) => setState((q) => ({ ...q, upload: id })),
    noun: 'upload',
    offset: (state.page - 1) * pageSize,
    total: state.tab === 'missing' ? null : total,
  }
  const closeDetail = useCallback(() => setState((q) => ({ ...q, upload: null })), [setState])
  // Retry in the detail (as drawn): the detail closes, then the list's confirm asks — so the confirm's Cancel gives the
  // focus back to the row's Details button, where the closed detail put it.
  const pendingRetry = useRef<TrackingRowView | null>(null)
  const retryFromDetail = useCallback(() => {
    const row = rows.find((r) => r.id === openId && r.canRetry)
    if (!row) return
    pendingRetry.current = row
    closeDetail()
  }, [rows, openId, closeDetail])
  useEffect(() => {
    if (openId || !pendingRetry.current) return
    const row = pendingRetry.current
    pendingRetry.current = null
    askRetry([row])
  }, [openId, askRetry])
  const returnFocusTo = useCallback(() => (lastOpen.current ? detailsButton(lastOpen.current) : null), [])

  // ── Keys (the ONE info icon by the pager lists them) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const focusedRow = useCallback((): TrackingRowView | null => {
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
    api.setFocusedCell(index, cell?.column ?? 'order')
  }, [liveApi])
  const setTab = useCallback((id: string) => setState((q) => switchTab(q, id as TrackingTab)), [setState])
  const tabByKey = useCallback((id: TrackingTab) => {
    if (id === stateRef.current.tab) return
    // Cards (a phone) draw no grid: the page keeps the focus, nothing waits for a first row.
    focusAfterTab.current = phoneRef.current ? null : id
    hostRef.current?.focus({ preventScroll: true })
    setTab(id)
  }, [setTab])
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: () => searchRef.current?.focus() },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    {
      key: 'x', label: 'Tick the row', disabled: !tickable,
      run: () => { const r = focusedRow(); const node = r ? liveApi()?.getRowNode(r.id) : null; if (node?.selectable) node.setSelected(!node.isSelected()) },
    },
    {
      key: 'Enter', label: 'Open the details',
      run: () => {
        const r = focusedRow()
        if (!r) return
        if (r.hasDetails) openDetails(r)
        else { const href = orderLink(r); if (href) router.push(href) }
      },
    },
    { key: 'r', label: 'Retry', disabled: state.tab !== 'failed' || !!held, run: () => askRetry(ticked.length ? ticked : [focusedRow()].filter((x): x is TrackingRowView => !!x)) },
    ...TRACKING_TABS.map((t) => ({ key: t.key, label: t.label, run: () => tabByKey(t.id) })),
    { key: 'Escape', label: 'Clear the ticks', disabled: !tickable, run: clearTicks },
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !ask && !state.upload, fromPage: true })

  // ── Tabs, tiles, filters ──
  const counts = uploads?.counts ?? null
  const tabs = useMemo(() => TRACKING_TABS.map((t) => ({ id: t.id, label: t.label, count: tabCount(counts, t.id) })), [counts])
  const metrics = useMemo<Metric[]>(() => tilesFor(phone).map((t) => {
    const pressed = tilePressed(t.id, state)
    return {
      label: t.label,
      value: tileValue(t.id, counts, oldCount) ?? '—',
      accent: t.accent,
      onClick: () => setState((q) => pressTile(t.id, q)),
      active: pressed,
      title: tileTitle(t.id, pressed),
    }
  }), [phone, counts, oldCount, state, setState])
  const dimensions = useMemo<FilterDimension[]>(() => [
    { key: 'channel', label: 'Channel', kind: 'multiselect', options: CHANNEL_OPTIONS, value: state.channel, onChange: (next) => setState((q) => ({ ...q, channel: [...next].sort(), page: 1 })) },
    // Board O23 / O24: "Queued from" (upload tabs) or "Shipped from" (Missing), then "to"; each takes no day past the other.
    { key: 'from', label: fromLabel(state.tab), kind: 'date', value: state.from, max: state.to, onChange: (next) => setState((q) => ({ ...q, from: next, page: 1 })) },
    { key: 'to', label: 'to', kind: 'date', value: state.to, min: state.from, onChange: (next) => setState((q) => ({ ...q, to: next, page: 1 })) },
  ], [state.channel, state.tab, state.from, state.to, setState])
  const clearAll = useCallback(() => {
    setSearchDraft('')
    setState(clearFilters)
  }, [setState])

  // ── Notices above the card ──
  const switchOff = useMemo(() => switchOffNotices(mode, phone), [mode, phone])
  const rateLimited = useMemo(() => rateLimitNotices(uploads?.items ?? [], Date.now()), [uploads])
  const tags = useMemo(() => modeTags(mode), [mode])

  // ── Toolbar and pager ──
  const pageCount = Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
  const onPage = useCallback((page: number) => setState((q) => ({ ...q, page })), [setState])
  const onPageSize = useCallback((size: number) => setState((q) => ({ ...q, pageSize: size, page: 1 })), [setState])
  const def = tabDef(state.tab)
  const count = ticked.length
    ? <>Selected <b>{ticked.length}</b> of {rows.length}</>
    : answered ? countWords(state.tab, total, state.old, state.today) : def.label
  const bulk = ticked.length > 0 ? (
    <GridSelectionActions>
      {state.tab === 'failed' && (
        <Button size="sm" variant="primary" onClick={() => askRetry(ticked)} heldReason={held}>
          <RotateCcw size={13} aria-hidden /> <SelectionLabel>Retry {ticked.length}</SelectionLabel>
        </Button>
      )}
      {state.tab === 'missing' && (
        <Button size="sm" variant="primary" onClick={() => askSend(ticked)} heldReason={held}>
          <Send size={13} aria-hidden /> <SelectionLabel>Send {ticked.length} missing</SelectionLabel>
        </Button>
      )}
    </GridSelectionActions>
  ) : null
  const empty = emptyWords(state.tab)
  // A tab with no rows (or a read that failed) draws no grid: the focus stays on the page, where the keys still work.
  useEffect(() => { if (answered ? rows.length === 0 : failed) focusAfterTab.current = null }, [answered, failed, rows.length])
  const searchWords = phone ? SEARCH_WORDS.phone : SEARCH_WORDS.desk
  const searchBox = (
    <Input
      ref={searchRef}
      size={phone ? 'md' : 'sm'}
      touch={phone}
      type="search"
      aria-label={searchWords.label}
      placeholder={searchWords.placeholder}
      leadingIcon={<Search size={phone ? 15 : 13} aria-hidden />}
      value={searchDraft}
      onChange={(e) => setSearchDraft(e.target.value)}
    />
  )
  const filterBar = <FilterBar layout="inline" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn(state)} />
  const failedCard = (
    <EmptyState
      icon={<AlertTriangle size={20} aria-hidden />}
      title="Could not read the list"
      description="Try again in a moment."
      action={<Button size="sm" onClick={() => void load()}>Try again</Button>}
    />
  )
  const emptyCard = <EmptyState icon={<CircleCheck size={20} aria-hidden />} title={empty.title} description={empty.message} />

  return (
    <OutboundFrame
      kind="sheet"
      title="Tracking to channels"
      // The phone board's shorter sub and no Refresh: the list still reads itself every 2 minutes and on focus.
      subtitle={phone ? 'Tracking we send back to each channel' : 'Tracking numbers we send back to Amazon, eBay, Shopify and Etsy'}
      actions={phone ? undefined : (
        <Button size="sm" onClick={() => void refresh()} heldReason={reading ? 'Reading…' : undefined}>
          <RefreshCw size={13} aria-hidden /> Refresh
        </Button>
      )}
    >
      {/* tabIndex -1: the page holds the focus (never a Tab stop) while a tab key reads the next tab. */}
      <div ref={hostRef} className={s.page} tabIndex={-1}>
        <div className={s.above}>
          {notice && (
            <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}><span className={s.wrap}>{notice.description}</span></Banner>
          )}
          {current?.error && (
            <Banner tone="danger" title="Tracking uploads could not be read" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
              {answered ? `${current.error} The rows below are from the last read.` : 'The list did not answer. Nothing was changed.'}
            </Banner>
          )}
          {rateLimited.map((n) => <Banner key={n.title} tone={n.tone} title={n.title}><span className={s.wrap}>{n.description}</span></Banner>)}
          {switchOff.map((n) => <Banner key={n.title} tone={n.tone} title={n.title}><span className={s.wrap}>{n.description}</span></Banner>)}
          {!phone && tags.length > 0 && (
            <div className={s.modes} role="note" aria-label="What each channel gets">
              <span>Sending to</span>
              {tags.map((t) => <Tag key={t.channel} tone={t.tone} title={t.title}>{t.label}</Tag>)}
              <span>{MODE_NOTE}</span>
            </div>
          )}
          {/* A read that failed knows no count: no tiles of "—" (board O23b "Read failed": the notice and the card only). */}
          {!failed && <MetricStrip metrics={metrics} />}
          <Tabs ariaLabel="Tracking to channels" tabs={tabs} active={state.tab} onChange={setTab} overflow="scroll" />
          {!phone && filterBar}
        </div>

        <div className={phone ? s.card : s.sheet}>
          {phone ? (
            <>
              <TrackingCards
                rows={failed ? [] : answered ? rows : null}
                label="Uploads"
                count={answered ? countWords(state.tab, total, state.old, state.today) : undefined}
                search={failed ? null : searchBox}
                tools={filterBar}
                state={failed ? failedCard : answered && rows.length === 0 ? emptyCard : null}
                verbs={verbsRef.current}
              />
              {pageCount > 1 && (
                <GridPager
                  page={state.page}
                  pageCount={pageCount}
                  pageSize={state.pageSize}
                  pageSizes={TRACKING_PAGE_SIZES}
                  onPage={onPage}
                  onPageSize={onPageSize}
                />
              )}
            </>
          ) : (
            <GridCard
              dock
              toolbar={(
                <GridToolbar
                  count={count}
                  right={ticked.length > 0 ? <Button size="sm" variant="quiet" onClick={clearTicks}>Clear</Button> : undefined}
                >
                  {bulk ?? (failed ? null : <GridSearchSlot>{searchBox}</GridSearchSlot>)}
                </GridToolbar>
              )}
              // The DS's one sheet footer (L2): the count, the pages with rows per page (more than one page only), the `?`.
              // A list that was never read has no count and no pages: the key hint alone (board O23b "Read failed").
              footer={(
                <GridSheetFooter
                  count={!failed && answered ? footWords(state.tab, total) : null}
                  hints={narrow ? null : keyHints(state.tab)}
                  touch={narrow}
                  pager={failed ? null : { page: state.page, pageCount, pageSize: state.pageSize, pageSizes: TRACKING_PAGE_SIZES, onPage, onPageSize }}
                />
              )}
            >
              {failed ? failedCard : !answered ? (
                <GridLoadingOverlay rows={5} />
              ) : rows.length === 0 ? emptyCard : (
                <NexusGrid<TrackingRowView>
                  key={state.tab}
                  fill
                  rows="two-line"
                  rowData={rows}
                  getRowId={ROW_ID}
                  columnDefs={columnDefs}
                  rowSelection={selection}
                  suppressCellFocus={false}
                  onGridReady={onGridReady}
                  onFirstDataRendered={onFirstDataRendered}
                  onSelectionChanged={onSelectionChanged}
                />
              )}
            </GridCard>
          )}
        </div>
      </div>
      <UploadDetail
        open={!!openId}
        view={detailView}
        loading={!answered && !failed}
        error={failed ? current?.error ?? DETAIL_NOT_HERE : answered && !detailView ? DETAIL_NOT_HERE : null}
        tab={detailTab}
        onTab={setDetailTab}
        nav={detailNav}
        orderHref={orderLinkOf(detailView?.orderId ?? null)}
        onClose={closeDetail}
        onRetry={retryFromDetail}
        heldReason={held}
        returnFocusTo={returnFocusTo}
      />
      <CountConfirm
        open={!!ask}
        verb={ask?.verb ?? 'retry'}
        count={ask?.rows.length ?? 0}
        noun={ask?.verb === 'send' ? 'shipment' : 'upload'}
        title={ask?.words.title}
        confirmLabel={ask?.words.confirm}
        subtitle={ask?.words.subtitle}
        lines={ask?.words.lines}
        asides={ask?.words.asides}
        busy={busy}
        busyWords="Sending…"
        body={askNotice ? <Banner tone={askNotice.tone} title={askNotice.title}>{askNotice.description}</Banner> : undefined}
        onConfirm={() => void confirmAsk()}
        onCancel={() => { setAsk(null); setAskNotice(null) }}
      />
    </OutboundFrame>
  )
}
