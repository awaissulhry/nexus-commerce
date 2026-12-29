'use client'

/**
 * ISR v2 ST-6 / ST-7 — Stock › Transfers (`/fulfillment/stock/transfers`; boards S06, S06a, S06b, S06c, S06d, S06P,
 * S06s). A sheet page in the Stock frame:
 *
 *   Header   "Transfers", the board's subtitle; right: "Updated 10:42 · live", Refresh, Suggested moves · N, New transfer
 *   Bar      "Where transfers are": Draft · Ready · In transit · Partly received · Done · 30 d (a part = the Step filter),
 *            "4 open · 24 units on the road · 1 slow"
 *   Sheet    search, Location (either end), From, To, Created, all in the address; Views · Columns · Export CSV; the
 *            shared footer with pages; a row opens the window, its chevron its products, its button does the next step
 *   Window   `?transfer=TR-000128` (S06b), ▲▼ over the rows of the list
 *   New      `?new=1` (S06a)
 *   Phone    cards with the next step, Select → Export ticked (S06P)
 *
 * The transfers are the W2-3 transfer orders (the GET in transfersApi.ts, newest 200; a search also asks the server,
 * so an older transfer is found, and `?transfer=TR-…` reads an older number by itself). Every step sends the
 * version it read and one Idempotency-Key per press; a refusal keeps its words (S06s) with its one fix.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, Plus, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, Modal, useNarrow, useToast } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid,
  csvFileName, downloadCsv, toCsv, useGridShortcuts, useGridState,
  type GridDensityName, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { parseWindowParam, windowHref, withWindow } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { clockWords } from '../../_lib/whenWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { useChildRows } from '../../_ui/table/useChildRows'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { stockLink } from '../_overview/overviewLinks'
import { StockFrame } from '../_shell/StockShell'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { stockHref } from '../_lib/stockRoutes'
import {
  CREATED_CHOICES, TRANSFER_STAGES, TRANSFER_WINDOW, clearedTransfers, hasLegacyTransfersKeys, hasTransfersState,
  parseTransferTab, parseTransfersParams, serializeTransfersParams, transfersFiltersOn,
  type CreatedChoice, type TransferStage, type TransfersParams,
} from './transferParams'
import {
  CREATED_WORDS, CSV_COLUMNS, READ_LIMIT, STAGE_TONE, STAGE_WORDS, closeWords, filterRows, loweredLines, pageOf, receivedWords, undoneWords,
  routesOf, stepBody, stripOf, suggestionsOf, transferLines, transferRow,
  type ApiCutover, type ApiGap, type ApiTransfer, type CloseMode, type LastReceipt, type NewLine, type Suggestion, type TransferRow,
  type TransfersAnswer, type WriteResult,
} from './transferModel'
import { COLUMN_SPECS, DEFAULT_VISIBLE, TRANSFER_COLUMNS, TRANSFER_DEFAULT_COLDEF, type TransfersGridContext } from './transferColumns'
import { CUTOVER_READ_URL, TRANSFERS_READ_URL, create, findProducts, readTransfer, readTransferByNumber, step, transfersSearchUrl, type StepVerb } from './transfersApi'
import { newRun } from '../_overview/bulkApi'
import { CutoverDialog } from './CutoverDialog'
import { CloseShortDialog, ReceiveDialog, UndoReceiptDialog } from './ReceiveDialogs'
import { INSIGHTS_READ_URL } from '../_lib/insightsRead'
import { SuggestedMoves } from './SuggestedMoves'
import { NewTransferDialog, type NewTransferDone, type NewTransferStart, type Warehouse } from './NewTransferDialog'
import { TransferWindow } from './TransferWindow'
import { TransfersPhone } from './TransfersPhone'
import s from './transfers.module.css'

const PATH = stockHref('transfers')
const SUBTITLE = 'Stock moving between our own warehouses: plan it, reserve it, ship it, receive it.'
const INVALIDATE: InvalidationType[] = ['stock.transferred', 'stock.adjusted', 'inventory.stock_changed', 'inbound.received']
const ROW_ID = (r: TransferRow) => r.id
const HAS_LINES = (r: TransferRow) => r.transfer.lines.length > 0
const LINES_WORDS = (r: TransferRow) => `${r.transfer.lines.length} ${r.transfer.lines.length === 1 ? 'product' : 'products'}`
const NUMBER_OF = (r: TransferRow) => r.number
const READ_WORDS = 'The transfers read did not answer. Check the connection, then try again.'
const REPLENISH_RULES = '/fulfillment/replenishment/rules'

interface InsightsAnswer { allocationGaps?: ApiGap[] }
interface CutoverAnswer { items?: ApiCutover[] }
type Dialog =
  | { kind: 'receive'; transfer: ApiTransfer; start?: { lineId: string; quantity: number } | null }
  | { kind: 'close'; transfer: ApiTransfer }
  | { kind: 'undo'; transfer: ApiTransfer }
  | { kind: 'cutover' }

interface LocationsAnswer { locations: Array<{ id: string; code: string; name: string; type: string; isActive?: boolean }> }
interface ViewPage extends Partial<Omit<TransfersParams, 'page' | 'creating' | 'view'>> { columns?: string[]; density?: GridDensityName }

/** A refused write, shown in the page (and in the window when it is open on that transfer). */
interface Refused { transfer: ApiTransfer | null; verb: StepVerb | 'create'; result: Exclude<WriteResult, { kind: 'ok' }> }

const units = (v: number) => `${v.toLocaleString('en-GB')} ${v === 1 ? 'unit' : 'units'}`

export function TransfersScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const writeHeld = authStatus === 'loading'
    ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'make, ship, receive or close a transfer')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseTransfersParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const go = useCallback((next: string, push = false) => {
    if (next === queryRef.current) return
    const href = next ? `${PATH}?${next}` : PATH
    if (push) router.push(href, { scroll: false })
    else router.replace(href, { scroll: false })
  }, [router])
  const setState = useCallback((update: (q: TransfersParams) => TransfersParams, push = false) => {
    go(serializeTransfersParams(update(stateRef.current), queryRef.current), push)
  }, [go])
  useEffect(() => {
    if (hasLegacyTransfersKeys(query)) go(serializeTransfersParams(parseTransfersParams(query), query))
  }, [query, go])
  const filtersOn = transfersFiltersOn(state)
  const clearAll = useCallback(() => setState(clearedTransfers), [setState])

  // ── Reads ──
  const live = useAreaLive<TransfersAnswer>({ url: canView ? TRANSFERS_READ_URL : null, stream: 'none', invalidationTypes: INVALIDATE })
  // SK-4a — the search on the server too: older transfers than the newest 200 that match join the rows.
  const searchUrl = canView ? transfersSearchUrl(state.q) : null
  const searched = useAreaLive<TransfersAnswer>({ url: searchUrl, stream: 'none', invalidationTypes: INVALIDATE })
  const locations = usePolledList<LocationsAnswer>({ url: canView ? '/api/stock/locations' : null, intervalMs: 120_000 })
  const warehouses: Warehouse[] = useMemo(
    () => (locations.data?.locations ?? []).filter((l) => l.type === 'WAREHOUSE' && l.isActive !== false).map((l) => ({ id: l.id, code: l.code, name: l.name })),
    [locations.data],
  )
  const insights = usePolledList<InsightsAnswer>({ url: canView ? INSIGHTS_READ_URL : null, intervalMs: 60_000, invalidationTypes: INVALIDATE })
  const inboundLeft = usePolledList<CutoverAnswer>({ url: canView ? CUTOVER_READ_URL : null, intervalMs: 120_000, invalidationTypes: INVALIDATE })
  const reading = live.loading
  const refreshAll = useCallback(() => { live.refresh(); searched.refresh(); locations.refetch(); insights.refetch(); inboundLeft.refetch() }, [live, searched, locations, insights, inboundLeft])
  const warehouseIds = useMemo(() => new Set(warehouses.map((w) => w.id)), [warehouses])
  const suggestions = useMemo(
    () => (insights.data && locations.data ? suggestionsOf(insights.data.allocationGaps ?? [], warehouseIds) : null),
    [insights.data, locations.data, warehouseIds],
  )
  const cutovers = inboundLeft.data?.items ?? []

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [live.updatedAt])
  const allRows = useMemo(() => (live.data?.items ?? []).map((t) => transferRow(t, now)), [live.data, now])
  const strip = useMemo(() => stripOf(allRows, now), [allRows, now])
  const searchRows = useMemo(() => {
    if (!searchUrl || !searched.data) return allRows
    const seen = new Set(allRows.map((r) => r.id))
    return [...allRows, ...searched.data.items.filter((t) => !seen.has(t.id)).map((t) => transferRow(t, now))]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }, [allRows, searchUrl, searched.data, now])
  const rows = useMemo(() => filterRows(searchRows, state, now), [searchRows, state, now])
  const shown = useMemo(() => pageOf(rows, state.page, state.pageSize), [rows, state.page, state.pageSize])
  const more = !!live.data?.nextCursor
  const tree = useChildRows<TransferRow>({
    rows: shown, rowId: ROW_ID, hasChildren: HAS_LINES, childrenOf: useCallback((r: TransferRow) => transferLines(r, now), [now]), linesWords: LINES_WORDS, nameOf: NUMBER_OF,
  })

  // ── The window (`?transfer=TR-…`) ──
  const win = parseWindowParam(TRANSFER_WINDOW, query)
  const openNumber = win.id
  const windowLink = useCallback((number: string) => windowHref(TRANSFER_WINDOW, query ? `${PATH}?${query}` : PATH, number), [query])
  const openWindow = useCallback((number: string) => go(withWindow(TRANSFER_WINDOW, queryRef.current, number), true), [go])
  const closeWindow = useCallback(() => go(withWindow(TRANSFER_WINDOW, queryRef.current, null)), [go])
  const [extra, setExtra] = useState<{ key: string; state: 'reading' | 'notFound' | 'failed' | 'ok'; transfer: ApiTransfer | null; error?: string } | null>(null)
  const listed = openNumber ? searchRows.find((r) => r.number === openNumber || r.id === openNumber)?.transfer ?? null : null
  useEffect(() => {
    if (!openNumber || listed || !live.data) return
    // Not on the rows read: a number older than the newest 200 is read by its number (SK-4a); an id is read on its own
    // (and the address takes its number).
    const byNumber = /^TR-/i.test(openNumber)
    const ctrl = new AbortController()
    setExtra({ key: openNumber, state: 'reading', transfer: null })
    ;(byNumber ? readTransferByNumber(openNumber, ctrl.signal) : readTransfer(openNumber, ctrl.signal))
      .then((t) => {
        if (ctrl.signal.aborted) return
        if (!t) { setExtra({ key: openNumber, state: 'notFound', transfer: null }); return }
        setExtra({ key: t.number, state: 'ok', transfer: t })
        if (t.number !== openNumber) go(withWindow(TRANSFER_WINDOW, queryRef.current, t.number, undefined, win.tab))
      })
      .catch((e: unknown) => { if (!ctrl.signal.aborted) setExtra({ key: openNumber, state: 'failed', transfer: null, error: e instanceof Error ? e.message : String(e) }) })
    return () => ctrl.abort()
  }, [openNumber, listed, live.data, go, win.tab])
  const windowTransfer = listed ?? (extra && openNumber && extra.key === openNumber ? extra.transfer : null)

  // ── Writes: one press, one keyed command; the refusal in its own words ──
  const [busy, setBusy] = useState<string | null>(null)
  const [refused, setRefused] = useState<Refused | null>(null)
  const [cancelling, setCancelling] = useState<ApiTransfer | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const afterWrite = useCallback(() => { emitInvalidation({ type: 'stock.transferred' }); live.refresh(); searched.refresh(); insights.refetch(); inboundLeft.refetch() }, [live, searched, insights, inboundLeft])
  const runStep = useCallback(async (verb: StepVerb, t: ApiTransfer, body: Record<string, unknown>) => {
    if (busy) return null
    setBusy(t.id)
    setRefused(null)
    const result = await step(verb, t, body)
    setBusy(null)
    if (result.kind !== 'ok') { setRefused({ transfer: t, verb, result }); live.refresh(); return result }
    const after = result.transfer ?? t
    const row = transferRow(after)
    if (verb === 'ready') {
      toast(<span><b>{after.number} is ready · {units(row.asked)} reserved at {row.from}</b><br />Ship it when the box leaves. They show in Stock › Reserved as kind Transfer.</span>, 'success')
    } else if (verb === 'ship') {
      toast(<span><b>{after.number} shipped · {units(row.shipped)} out of {row.from}</b><br />In transit to {row.to} until it is received.</span>, 'success')
    } else if (verb === 'cancel') {
      toast(`${after.number} cancelled · ${t.status === 'READY' ? 'the reserved units are free again' : 'nothing moved'}`, 'success')
    } else if (verb === 'edit') {
      toast(`${after.number} now asks ${units(row.asked)}. Mark it ready again.`, 'success')
    }
    afterWrite()
    return result
  }, [busy, toast, afterWrite, live])

  const nextStep = useCallback((t: ApiTransfer) => {
    if (t.status === 'DRAFT') void runStep('ready', t, stepBody(t))
    else if (t.status === 'READY') void runStep('ship', t, stepBody(t))
    else if (t.status === 'IN_TRANSIT' || t.status === 'PARTLY_RECEIVED') { setRefused(null); setDialog({ kind: 'receive', transfer: t }) }
  }, [runStep])
  const onFix = useCallback((r: Refused) => {
    const fix = r.result.kind === 'conflict' ? r.result.fix : undefined
    if (!fix || !r.transfer) return
    if (fix.kind === 'lower') void runStep('edit', r.transfer, stepBody(r.transfer, { lines: loweredLines(r.transfer, fix.productId, fix.quantity) }))
    else {
      // "Receive 2": the desk again on the numbers read now, with that line set.
      const fresh = live.data?.items.find((x) => x.id === r.transfer!.id) ?? r.transfer
      setRefused(null)
      setDialog({ kind: 'receive', transfer: fresh, start: { lineId: fix.lineId, quantity: fix.quantity } })
    }
  }, [runStep, live.data])

  // ── Receive and close short (S06c): the result in one line, then the transfer is read again ──
  const onReceived = useCallback((t: ApiTransfer, result: WriteResult, got: number) => {
    setDialog(null)
    if (result.kind !== 'ok') { setRefused({ transfer: t, verb: 'receive', result }); live.refresh(); return }
    const words = receivedWords(result.transfer ?? t, got)
    toast(
      <span className={s.headerEnd}>
        <span><b>{words.title}</b><br />{words.line}</span>
        <Button size="sm" variant="quiet" onClick={() => { setRefused(null); setDialog({ kind: 'undo', transfer: result.transfer ?? t }) }}>Undo…</Button>
      </span>,
      words.tone,
    )
    afterWrite()
  }, [toast, afterWrite, live])
  const onClosed = useCallback((t: ApiTransfer, result: WriteResult, mode: CloseMode) => {
    setDialog(null)
    if (result.kind !== 'ok') { setRefused({ transfer: t, verb: 'close', result }); live.refresh(); return }
    toast(closeWords(t, mode).done, 'success')
    afterWrite()
  }, [toast, afterWrite, live])

  const onUndone = useCallback((t: ApiTransfer, result: WriteResult, receipt: LastReceipt) => {
    setDialog(null)
    if (result.kind !== 'ok') { setRefused({ transfer: t, verb: 'undo-receipt', result }); live.refresh(); return }
    toast(undoneWords(receipt), 'success')
    afterWrite()
  }, [toast, afterWrite, live])

  // ── Inbound cutover (W2-4) ──
  const onMovedHere = useCallback((item: ApiCutover, result: WriteResult) => {
    if (result.kind !== 'ok') { setDialog(null); setRefused({ transfer: null, verb: 'create', result }); return }
    const t = result.transfer
    toast(t ? `${item.reference ?? 'The Inbound row'} is closed in Inbound; ${t.number} is a draft here of the ${item.left} units left.` : 'Moved here.', 'success')
    afterWrite()
  }, [toast, afterWrite])
  const reload = useCallback(() => { setRefused(null); refreshAll() }, [refreshAll])

  // ── New transfer (`?new=1`) ──
  const [start, setStart] = useState<NewTransferStart | null>(null)
  const openNew = useCallback((prefill?: NewTransferStart | null) => {
    setStart(prefill ?? null)
    setState((q) => ({ ...q, creating: true }), true)
  }, [setState])
  const closeNew = useCallback(() => { setStart(null); setState((q) => ({ ...q, creating: false })) }, [setState])
  const onCreated = useCallback((done: NewTransferDone) => {
    const t = done.ready?.kind === 'ok' && done.ready.transfer ? done.ready.transfer : done.transfer
    const row = transferRow(t)
    const open = <Button size="sm" variant="quiet" asChild><Link href={windowHref(TRANSFER_WINDOW, PATH, t.number)} scroll={false}>Open {t.number}</Link></Button>
    if (!done.ready) {
      toast(<span className={s.headerEnd}><span><b>{t.number} saved as a draft</b> · nothing is reserved yet</span>{open}</span>, 'success')
    } else if (done.ready.kind === 'ok') {
      toast(<span className={s.headerEnd}><span><b>{t.number} is ready · {units(row.asked)} reserved at {row.from}</b><br />Ship it when the box leaves. They show in Stock › Reserved as kind Transfer.</span>{open}</span>, 'success')
    } else {
      setRefused({ transfer: done.transfer, verb: 'ready', result: done.ready })
      toast(`${t.number} saved as a draft, but not marked ready.`, 'warning')
    }
    afterWrite()
    setStart(null)
    setState((q) => ({ ...q, creating: false }))
  }, [toast, afterWrite, setState])

  // ── Suggested moves (S06d) ──
  const draftRun = useRef(newRun())
  const [drafting, setDrafting] = useState(false)
  const onDraft = useCallback(async (x: Suggestion, q: number) => {
    let levels: NewLine['levels'] = [{ locationId: x.from.id, quantity: x.from.onHand, reserved: 0, available: x.from.onHand }]
    try {
      const exact = (await findProducts(x.sku)).find((p) => p.id === x.productId)
      if (exact) levels = exact.stockLevels
    } catch { /* the gap's own numbers; the server still checks what is free on Mark ready */ }
    openNew({ from: x.from.id, to: x.to.id, reference: 'Suggested move', lines: [{ productId: x.productId, sku: x.sku, title: x.title, thumbnailUrl: x.thumbnailUrl, units: q, levels }] })
  }, [openNew])
  const onDrafts = useCallback(async (picked: Suggestion[], unitsOf: (x: Suggestion) => number) => {
    const routes = routesOf(picked, unitsOf)
    if (!routes.length || drafting) return
    setDrafting(true)
    setRefused(null)
    const made: string[] = []
    for (const r of routes) {
      const result = await create(`${draftRun.current}:${r.from.id}>${r.to.id}`, { sourceLocationId: r.from.id, destinationLocationId: r.to.id, lines: r.lines, reference: 'Suggested moves' }, r.from.code)
      if (result.kind === 'ok' && result.transfer) made.push(result.transfer.number)
      else if (result.kind !== 'ok') { setRefused({ transfer: null, verb: 'create', result }); break }
    }
    draftRun.current = newRun()
    setDrafting(false)
    if (made.length) {
      toast(`${made.length === 1 ? 'Made 1 draft' : `Made ${made.length} drafts`}: ${made.join(', ')}. A draft reserves nothing: mark it ready in Transfers.`, 'success')
      afterWrite()
    }
  }, [drafting, toast, afterWrite])

  // ── The grid ──
  const productHref = (sku: string) => windowHref(PRODUCT_WINDOW, PATH, sku)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [visible, setVisible] = useState<string[]>(DEFAULT_VISIBLE)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const densityRef = useRef(density)
  densityRef.current = density
  const columnDefs = useMemo(() => {
    const byId = new Map(TRANSFER_COLUMNS.map((c) => [c.colId as string, c]))
    const shownCols = visible.filter((id) => id !== 'transfer').flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
    return [byId.get('transfer')!, ...shownCols, byId.get('next')!]
  }, [visible])
  const ctxRef = useRef<TransfersGridContext>(null as unknown as TransfersGridContext)
  ctxRef.current = {
    tree: tree.control,
    productHref,
    open: (row) => openWindow(row.number),
    next: (row) => nextStep(row.transfer),
    heldReason: writeHeld,
    receiveHeld: null,
    busy,
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])

  const binding = useRef(false)
  const gridState = useGridState<ViewPage>({
    surface: 'stock-transfers',
    baseUrl: getBackendUrl(),
    autoRestore: false,
    getPageState: () => {
      const { page: _p, creating: _c, view: _v, ...view } = stateRef.current
      return { ...view, columns: visibleRef.current, density: densityRef.current }
    },
    applyPageState: (view) => {
      if (binding.current || !view || typeof view !== 'object') return
      const { columns, density: d, ...params } = view
      if (Array.isArray(columns) && columns.length) setVisible(columns.filter((c) => DEFAULT_VISIBLE.includes(c)))
      if (d) setDensity(d)
      setState((q) => parseTransfersParams(serializeTransfersParams({ ...q, ...params, page: 1 })))
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const [gridReady, setGridReady] = useState(false)
  const onGridReady = useCallback((e: GridReadyEvent<TransferRow>) => {
    binding.current = true
    try { bindState.current(e.api) } finally { binding.current = false }
    setGridReady(true)
  }, [])
  const bare = useRef(!hasTransfersState(query))
  const landed = useRef(false)
  const { loaded: viewsLoaded, defaultView, apply: applyView } = gridState
  useEffect(() => {
    if (landed.current || !viewsLoaded || (!phone && !gridReady)) return
    landed.current = true
    if (bare.current && defaultView) applyView(defaultView)
  }, [viewsLoaded, defaultView, applyView, gridReady, phone])
  const canSaveViews = authStatus !== 'authed' || has('products.edit')

  const onRowClicked = useCallback<NonNullable<NexusGridProps<TransferRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, select')) return
    if (!e.data) return
    const sku = e.data.line?.product?.sku
    if (e.data.line) { if (sku) router.push(windowHref(PRODUCT_WINDOW, PATH, sku), { scroll: false }) } else openWindow(e.data.number)
  }, [openWindow, router])

  // ── Search (typed, then the address after a pause) ──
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
    { key: 'n', label: 'New transfer', run: () => { if (!writeHeld) openNew() } },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [
    { keyLabel: '/', label: 'Search' },
    { keyLabel: '↑ ↓', label: 'Move' },
    { keyLabel: 'Enter', label: 'Open the transfer' },
    { keyLabel: 'n', label: 'New transfer' },
    { keyLabel: 'r', label: 'Refresh' },
  ]

  // ── Phone selection (Select → Export ticked) ──
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const exportRows = useCallback((which: readonly TransferRow[], suffix?: string) => {
    downloadCsv(csvFileName('stock-transfers', { filtered: filtersOn > 0, suffix }), toCsv(which, CSV_COLUMNS))
  }, [filtersOn])

  // ── Toolbar ──
  const codes = warehouses.map((w) => ({ value: w.code, label: w.code, searchText: `${w.code} ${w.name}` }))
  const dimensions: FilterDimension[] = [
    { key: 'location', label: 'Location', kind: 'listbox', options: [{ value: '', label: 'Either end' }, ...codes], value: state.location, onChange: (v) => setState((q) => ({ ...q, location: v, page: 1 })) },
    { key: 'from', label: 'From', kind: 'listbox', options: [{ value: '', label: 'Any' }, ...codes], value: state.from, onChange: (v) => setState((q) => ({ ...q, from: v, page: 1 })) },
    { key: 'to', label: 'To', kind: 'listbox', options: [{ value: '', label: 'Any' }, ...codes], value: state.to, onChange: (v) => setState((q) => ({ ...q, to: v, page: 1 })) },
    {
      key: 'created', label: 'Created', kind: 'listbox',
      options: [{ value: '', label: 'Any time' }, ...CREATED_CHOICES.map((c) => ({ value: c, label: CREATED_WORDS[c] }))],
      value: state.created ?? '', onChange: (v) => setState((q) => ({ ...q, created: (v || null) as CreatedChoice | null, page: 1 })),
    },
  ]
  const searchBox = (
    <GridSearchSlot>
      <Input
        ref={searchRef}
        type="search"
        size="sm"
        aria-label="Search a transfer, SKU or reference"
        placeholder="Search a transfer, SKU or reference"
        leadingIcon={<Search size={13} aria-hidden />}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
    </GridSearchSlot>
  )
  const total = live.data ? rows.length : null
  const countWords = total == null ? undefined : <><b>{total.toLocaleString('en-GB')}</b> {total === 1 ? 'transfer' : 'transfers'}{filtersOn ? ' match' : ''}</>
  const toolbar = (
    <>
      <GridToolbar
        count={countWords}
        right={(
          <AreaToolbarEnd
            views={gridState}
            viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : canSaveViews ? null : needsPermission('Edit products', 'save views')}
            columns={COLUMN_SPECS}
            defaultVisible={DEFAULT_VISIBLE}
            visible={visible}
            onColumns={(next) => { setVisible(next); gridState.markDirty() }}
            density={density}
            onDensity={(d) => { setDensity(d); gridState.markDirty() }}
            onExport={() => exportRows(rows)}
            exportHeldReason={rows.length ? null : 'No transfers to export'}
          />
        )}
      >
        {searchBox}
      </GridToolbar>
      <div className={s.filterRow}>
        <FilterBar layout="chips" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />
      </div>
    </>
  )
  const footNote = `newest first · instant moves show as Received${more ? (searchUrl ? ' · the search reads every transfer' : ` · the newest ${READ_LIMIT} are read; search finds older ones`) : ''}${live.updatedAt ? ` · read ${clockWords(live.updatedAt)}` : ''}`
  const footer = (
    <AreaGridFooter
      offset={(state.page - 1) * state.pageSize}
      pageSize={state.pageSize}
      total={total}
      onPage={(offset) => setState((q) => ({ ...q, page: Math.floor(offset / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
      hints={keyHints}
    />
  )

  // ── States (S06s) ──
  const where = warehouses.length >= 2 ? `${warehouses[0].code} and ${warehouses[1].code}` : 'your own warehouses'
  const noRows = filtersOn
    ? { title: 'No transfer matches', message: 'Clear a filter to see more.', action: { label: 'Clear filters', onClick: clearAll } }
    : { title: 'No transfers yet', message: `Move stock between ${where}: plan it as a draft, reserve it, ship it, receive it.` }
  let body
  if (live.readFailed) {
    body = <div className={s.emptyCentre}><ReadError thing="the transfers" error={READ_WORDS} shown={false} onRetry={refreshAll} reading={reading} /></div>
  } else if (!live.data) {
    body = <GridLoadingOverlay rows={6} />
  } else if (shown.length === 0) {
    body = (
      <div className={s.emptyCentre}>
        <GridNoRowsOverlay {...noRows} />
      </div>
    )
  } else {
    body = (
      <NexusGrid<TransferRow>
        fill
        rows="two-line"
        density={density}
        {...tree.gridProps}
        columnDefs={columnDefs}
        defaultColDef={TRANSFER_DEFAULT_COLDEF}
        context={context}
        noRowsOverlayComponent={GridNoRowsOverlay}
        noRowsOverlayComponentParams={noRows}
        suppressCellFocus={false}
        onGridReady={onGridReady}
        onRowClicked={onRowClicked}
      />
    )
  }

  // ── The bar ──
  const stripSummary = live.data ? (
    <>
      <b>{strip.open}</b> open · <b>{strip.onRoad.toLocaleString('en-GB')}</b> units on the road
      {strip.slow > 0 && <> · <span className={s.slow}>{strip.slow} slow</span></>}
    </>
  ) : live.readFailed ? 'Counts not read' : 'Reading…'
  const stage = (
    <StageBar
      label="Where transfers are"
      title="Where transfers are"
      summary={stripSummary}
      noun="transfers"
      status={live.data ? 'ready' : live.readFailed ? 'failed' : 'loading'}
      segments={TRANSFER_STAGES.map((id) => ({
        id, label: STAGE_WORDS[id], value: live.data ? strip.counts[id] : null, tone: STAGE_TONE[id], heldReason: `No transfer is ${STAGE_WORDS[id].toLowerCase()}`,
      }))}
      selected={state.stage}
      onSelect={(id) => setState((q) => ({ ...q, stage: (id as TransferStage | null) ?? null, page: 1 }))}
      phone="scroll"
      size={phone ? 'sm' : undefined}
    />
  )

  // ── A refused write (S06s) ──
  const fix = refused?.result.kind === 'conflict' ? refused.result.fix : undefined
  const refusedBanner = refused ? (
    refused.result.kind === 'conflict' ? (
      <div className={s.form}>
        <ConflictBanner sentence={refused.result.title} onReload={reload} reading={reading} />
        {(fix || refused.result.fba) && (
          <span className={s.headerEnd}>
            {fix?.kind === 'lower' && <Button size="sm" touch={phone} variant="primary" heldReason={writeHeld} onClick={() => onFix(refused)}>{fix.label}</Button>}
            {refused.result.code === 'INSUFFICIENT_AVAILABLE' && stockLink('reserved') && (
              <Button size="sm" touch={phone} asChild><Link href={stockLink('reserved')!}>See reserved</Link></Button>
            )}
            {refused.result.fba && <Button size="sm" touch={phone} asChild><Link href="/fulfillment/outbound/fba">Open Outbound › FBA</Link></Button>}
          </span>
        )}
      </div>
    ) : refused.result.kind === 'unknown' ? (
      <Banner tone="warning" title={refused.result.title} action={<Button size="sm" touch={phone} onClick={reload}>Load the new numbers</Button>} />
    ) : (
      <Banner tone="danger" title={refused.result.title} onDismiss={() => setRefused(null)} />
    )
  ) : null

  // ── Header ──
  const newButton = (
    <Button size="sm" variant="primary" touch={phone} heldReason={writeHeld} onClick={() => openNew()} aria-label={phone ? 'New transfer' : undefined}>
      <Plus size={14} aria-hidden />{phone ? null : ' New transfer'}
    </Button>
  )
  const actions = (
    <span className={s.headerEnd}>
      {phone
        ? <RefreshButton phone reading={reading} onRefresh={refreshAll} />
        : <LiveNote updatedAt={live.updatedAt} live={false} failed={live.refreshFailed} reading={reading} onRefresh={refreshAll} />}
      {!phone && (
        <Button size="sm" asChild>
          <Link href={stockHref('transfers', { view: 'suggested' })}><ArrowLeftRight size={14} aria-hidden /> Suggested moves{suggestions ? ` · ${suggestions.length}` : ''}</Link>
        </Button>
      )}
      {newButton}
    </span>
  )

  if (!canView) {
    return (
      <StockFrame kind="page" title="Transfers" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}>
          <EmptyState title="You cannot see the transfers" description={needsPermission('See stock', 'see the transfers')} />
        </div>
      </StockFrame>
    )
  }

  if (state.view === 'suggested') {
    return (
      <StockFrame
        kind="sheet"
        title="Suggested moves"
        crumb="Suggested moves"
        subtitle={phone ? undefined : 'Balance stock between our own warehouses'}
        actions={(
          <span className={s.headerEnd}>
            {phone
              ? <RefreshButton phone reading={insights.loading} onRefresh={refreshAll} />
              : <LiveNote updatedAt={insights.lastFetchedAt} live={false} failed={!!insights.error && !!insights.data} reading={insights.loading} onRefresh={refreshAll} />}
            {newButton}
          </span>
        )}
      >
        {refusedBanner && <div className={s.above}>{refusedBanner}</div>}
        <SuggestedMoves
          rows={suggestions}
          readFailed={!!insights.error}
          updatedAt={insights.lastFetchedAt}
          onRetry={refreshAll}
          reading={insights.loading}
          heldReason={writeHeld}
          busy={drafting}
          onDraft={(x, q) => void onDraft(x, q)}
          onDrafts={(picked, unitsOf) => void onDrafts(picked, unitsOf)}
          replenishHref={REPLENISH_RULES}
          productHref={productHref}
        />
        {state.creating && (
          <NewTransferDialog warehouses={warehouses} start={start} heldReason={writeHeld} onClose={closeNew} onDone={onCreated} />
        )}
      </StockFrame>
    )
  }

  const windowRows = shown.map((r) => r.number)
  const movementsHref = (transferId: string) => stockHref('movements', { document: `StockTransfer:${transferId}` })

  const phoneSheet = (
    <TransfersPhone
      rows={live.readFailed ? [] : live.data ? tree.list : null}
      tree={tree.cardTree}
      windowHref={windowLink}
      productHref={productHref}
      count={(
        <span className={s.phoneMeta}>
          <span>{countWords} · newest first</span>
          <LiveNote updatedAt={live.updatedAt} live={false} failed={live.refreshFailed} reading={reading} onRefresh={refreshAll} phone />
        </span>
      )}
      search={(
        <Input
          type="search"
          touch
          fieldClassName={s.phoneSearch}
          aria-label="Search a transfer, SKU or reference"
          placeholder="Transfer, SKU, reference"
          leadingIcon={<Search size={15} aria-hidden />}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      )}
      tools={<FilterBar layout="inline" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />}
      state={live.readFailed ? body : live.data && shown.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
      selected={[...ticked]}
      onSelect={(ids) => setTicked(new Set(ids))}
      actions={(
        <Button touch onClick={() => exportRows(rows.filter((r) => ticked.has(r.id)), 'ticked')}>Export {ticked.size} ticked</Button>
      )}
      onNext={(row) => nextStep(row.transfer)}
      heldReason={writeHeld}
      receiveHeld={null}
      busy={busy}
    />
  )

  return (
    <StockFrame kind="sheet" title="Transfers" subtitle={phone ? undefined : SUBTITLE} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {!openNumber && refusedBanner}
          {live.refreshFailed && <RefreshFailedBanner thing="the transfers" error={READ_WORDS} at={live.updatedAt} onRetry={refreshAll} reading={reading} />}
          {stage}
          {cutovers.length > 0 && (
            <Banner
              tone="info"
              title={`${cutovers.length} ${cutovers.length === 1 ? 'transfer still sits' : 'transfers still sit'} in Inbound as TRANSFER arrivals`}
              action={<Button size="sm" touch={phone} heldReason={writeHeld} onClick={() => setDialog({ kind: 'cutover' })}>Move {cutovers.length} here</Button>}
            >
              From 12-10 transfers live here. Move each one over: Nexus closes the Inbound row and makes a draft here of what is left to receive. Nothing is booked twice.
            </Banner>
          )}
          {phone && phoneSheet}
          {phone && live.data && (
            <AreaGridFooter
              offset={(state.page - 1) * state.pageSize}
              pageSize={state.pageSize}
              total={total}
              onPage={(offset) => setState((q) => ({ ...q, page: Math.floor(offset / q.pageSize) + 1 }))}
              onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
            />
          )}
        </div>
        {!phone && (
          <div className={s.sheet}>
            <GridCard dock toolbar={toolbar} footer={footer}>
              {body}
            </GridCard>
          </div>
        )}
        <p className={s.foot}>{footNote}. Filters, step and page stay in the address. Own warehouses only: Amazon FBA and Shopify locations never take part in a transfer.</p>
      </div>

      {openNumber && (
        <TransferWindow
          transfer={windowTransfer}
          number={openNumber}
          state={windowTransfer ? 'ok' : extra?.key === openNumber ? extra.state : live.readFailed ? 'failed' : 'reading'}
          error={extra?.error ?? (live.readFailed ? READ_WORDS : null)}
          onRetry={refreshAll}
          tab={parseTransferTab(win.tab)}
          onTab={(tab) => go(withWindow(TRANSFER_WINDOW, queryRef.current, openNumber, undefined, tab))}
          ids={windowRows}
          onGo={(number) => go(withWindow(TRANSFER_WINDOW, queryRef.current, number, undefined, win.tab))}
          onClose={closeWindow}
          lead={refused && (refused.transfer?.number === openNumber || !refused.transfer) ? refusedBanner : undefined}
          heldReason={writeHeld}
          receiveHeld={null}
          busy={!!busy}
          onNext={nextStep}
          onCancel={(t) => setCancelling(t)}
          onCloseShort={(t) => { setRefused(null); setDialog({ kind: 'close', transfer: t }) }}
          onUndoReceipt={(t) => { setRefused(null); setDialog({ kind: 'undo', transfer: t }) }}
          movementsHref={movementsHref}
          productHref={productHref}
        />
      )}

      {state.creating && (
        <NewTransferDialog warehouses={warehouses} start={start} heldReason={writeHeld} onClose={closeNew} onDone={onCreated} />
      )}

      {dialog?.kind === 'receive' && (
        <ReceiveDialog
          transfer={dialog.transfer}
          start={dialog.start}
          heldReason={writeHeld}
          onClose={() => setDialog(null)}
          onDone={(result, got) => onReceived(dialog.transfer, result, got)}
          onCloseShort={() => setDialog({ kind: 'close', transfer: dialog.transfer })}
        />
      )}
      {dialog?.kind === 'close' && (
        <CloseShortDialog transfer={dialog.transfer} heldReason={writeHeld} onClose={() => setDialog(null)} onDone={(result, mode) => onClosed(dialog.transfer, result, mode)} />
      )}
      {dialog?.kind === 'undo' && (
        <UndoReceiptDialog transfer={dialog.transfer} heldReason={writeHeld} onClose={() => setDialog(null)} onDone={(result, receipt) => onUndone(dialog.transfer, result, receipt)} />
      )}
      {dialog?.kind === 'cutover' && (
        <CutoverDialog items={cutovers} warehouses={warehouses} heldReason={writeHeld} onClose={() => setDialog(null)} onDone={onMovedHere} />
      )}
      {cancelling && (
        <Modal
          open
          onClose={() => setCancelling(null)}
          size="sm"
          title={`Cancel ${cancelling.number}?`}
          footer={<>
            <Button touch={phone} onClick={() => setCancelling(null)}>Keep it</Button>
            <Button touch={phone} variant="danger" heldReason={busy ? 'Sending…' : writeHeld} onClick={() => { const t = cancelling; setCancelling(null); void runStep('cancel', t, stepBody(t)) }}>Cancel transfer</Button>
          </>}
        >
          <p className={s.note}>
            {cancelling.status === 'READY'
              ? `The ${units(transferRow(cancelling).asked)} reserved at ${cancelling.sourceLocation?.code ?? 'the source'} become free again. Nothing has moved.`
              : 'It is a draft: nothing is reserved and nothing has moved.'}
          </p>
        </Modal>
      )}
    </StockFrame>
  )
}
