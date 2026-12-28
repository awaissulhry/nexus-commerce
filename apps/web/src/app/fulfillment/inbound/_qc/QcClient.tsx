'use client'

/**
 * ISR v2 IN-11 — Inbound › Quality check (`/fulfillment/inbound/qc`; boards I29OnHold, I29OnHoldPhone, I30FailedScrap,
 * I31Decided). A sheet page in the Inbound frame: the strip's Quality check node is this page.
 *
 *   Tabs        On hold n · Failed n (lines) · Decided · 30 d n (decisions)
 *   Bars        On hold / Failed: How long they wait (units under 3 d · 3–7 d · over 7 d) + € at stake by supplier;
 *               Decided: Passed into stock · Scrapped (units)
 *   Toolbar     n lines | ticks → "Selected 2 of 5 on this page · 8 units" Pass n held… · Scrap n… · Claim to supplier
 *               (`ClaimDialog`: one claim for each shipment, nothing is sent) · Clear | Views · Columns · Export CSV. Decided: search · All/Passed/Scrapped ·
 *               From · Days · Clear
 *   Grid        `qcColumns` / `decidedColumns`; the shipment cell opens THE shipment window over this page (`?shipment=`)
 *   Row         "Pass n" passes that line's held units at once (its own key, the count it saw); "Scrap n…" and the ticked
 *               lines open the Pass / Scrap dialog (`QcDecideDialog`); ⋯: the other verb, Photos, Open the shipment
 *   Phone       cards (I29OnHoldPhone): held for, product, shipment · supplier, the split, at stake, photos · note, Pass n
 *   Window      IN-12 (I32): a row (its product or shipment link, Enter on the row) opens THE shipment window on its line
 *               (`QcRowWindow`, `?shipment=&line=`); ▲▼ walk the rows on show; Pass / Scrap there are this page's (the
 *               row's Pass and `QcDecideDialog`). Photos (the count, or v on a row): the viewer (I32b) with Add photo and
 *               Open the line. Live (I33): lines that came in while the page was open are named in one banner.
 *
 * The address keeps the page: `show` (hold | failed | decided), `ship` (one shipment: the window's and the desk's links),
 * `line`, and on Decided `q`, `action`, `from`, `days`; `page`, `pageSize`.
 *
 * Kept from the old QC queue (qc-queue page, IN-1 inventory §1.9): the held / failed filter with counts (now tabs), Refresh,
 * the read error and empty states, SKU · title · expected/received · shipment · supplier · QC note · photo count per row,
 * the photo viewer, Pass (now with a confirm, part counts and the held count, not the received total) and Scrap with a
 * reason (now with the scrapped count, Failed or Held, part counts and "Report to the supplier").
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Check, ClipboardCheck, Lock, RefreshCw, ScanLine, Search, Trash2, X } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, EmptyState, Modal, Tabs, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import { PhotoCapture, type CapturedPhoto } from '@/design-system/components/PhotoCapture'
import {
  GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid,
  csvFileName, downloadCsv, gridSelection, toCsv, useGridState,
  type GridApi, type GridDensityName, type GridReadyEvent, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar, Lightbox, LiveNote } from '@/design-system/patterns'
import { Button, Input, SegmentedControl, Select } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, type InvalidationType } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { withWindow } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { INBOUND_ROOT } from '../_lib/inboundRoutes'
import { postPhoto } from '../_receive/receiveApi'
import { newTapKey } from '../_receive/receiveModel'
import { InboundFrame } from '../_shell/InboundShell'
import { ClaimDialog } from './ClaimDialog'
import { claimHeld } from './claimModel'
import { DecidedCards, QcCards } from './QcCards'
import { QcDecideDialog } from './QcDecideDialog'
import { QcRowWindow } from './RowWindow'
import { DECIDED_COLUMN_SPECS, DECIDED_DEFAULT_COLUMNS, QC_COLUMN_SPECS, QC_DEFAULT_COLUMNS, decidedColumns, qcColumns, type QcVerbs } from './qcColumns'
import {
  DECIDED_CSV_COLUMNS, PHOTO_OFF, QC_CSV_COLUMNS, QC_ROW_WINDOW, QC_TABS_WORDS, ageParts, bucketOf, claimedAmongPassed, decidedUrl, emptyWords, euro,   decidedComplete, lineAnswerWords, newLinesWords, parseQcParams, photoAnswer, photoTitle, queueComplete, qcRowOf, rowWindowQuery, serializeQcParams, supplierParts, tabRows, unitsIn, waitSummary, waitTotals,
  type DecidedAnswer, type DecidedItem, type QcBucket, type QcDetail, type QcParams, type QcRow, type QueueAnswer,
} from './qcModel'
import { poHref as purchaseOrderHref } from '../../replenishment/_orders/ordersParams'
import s from './qc.module.css'

const QC_ROOT = `${INBOUND_ROOT}/qc`
const QUEUE_PATH = '/api/fulfillment/inbound/qc-queue'
const DECIDED_30 = '/api/fulfillment/inbound/qc-decided?days=30&page=1&pageSize=1'
const EVENTS: InvalidationType[] = ['inbound.updated', 'inbound.received', 'inbound.discrepancy', 'inbound.cancelled']
const SUBTITLE = 'Units held or failed at receiving wait here until someone passes them into stock or scraps them'
const MANAGE = needsPermission('Manage inbound', 'decide units in Quality check')
const CHECKING = 'Checking your access…'
const SAVE_VIEWS = needsPermission('Edit products', 'save views')
const DENSITY_KEY = 'inbound.qc.density'
const ROW_ID: NonNullable<NexusGridProps<QcRow>['getRowId']> = (p) => p.data.id
const DECIDED_ID: NonNullable<NexusGridProps<DecidedItem>['getRowId']> = (p) => p.data.id
const SELECTION = gridSelection<QcRow>({ selectAll: 'currentPage' }) as NexusGridProps<QcRow>['rowSelection']
const LOADING_PARAMS = { rows: 6 }
const DECIDED_EMPTY = { title: 'No decision matches', message: 'Clear the search or the filters.' }
const KEY_HINTS = [{ keyLabel: '↑ ↓', label: 'move' }, { keyLabel: 'Space', label: 'tick the line' }, { keyLabel: 'Enter', label: 'open' }, { keyLabel: 'v', label: 'photos' }]
const api = (path: string) => `${getBackendUrl()}/api${path}`
/** The Decided tab walks nothing: its shipment links open the plain window. */
const NO_ROWS: QcRow[] = []
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

type Note = { tone: 'success' | 'warning' | 'danger'; title: string; text?: string; reload?: boolean; problems?: boolean } | null
type Decide = { kind: 'pass' | 'scrap'; bucket: QcBucket; ids: string[]; take?: number; editPlace?: boolean } | null

export default function QcClient() {
  return (
    <ToastProvider>
      <Qc />
    </ToastProvider>
  )
}

function Qc() {
  const router = usePageRouter()
  const search = useSearchParams()
  const { toast } = useToast()
  const narrow = useNarrow()
  const { status: authStatus, has } = useAuth()
  const checking = authStatus === 'loading'
  const canManage = authStatus !== 'authed' || has('inbound.manage')
  const canSaveViews = authStatus !== 'authed' || has('products.edit')

  // ── The address is the state (the window's own keys pass through) ──
  const query = search.toString()
  const p = useMemo(() => parseQcParams(new URLSearchParams(query)), [query])
  const pRef = useRef(p)
  pRef.current = p
  const queryRef = useRef(query)
  queryRef.current = query
  const setP = useCallback((update: (q: QcParams) => QcParams) => {
    const keep = new URLSearchParams(queryRef.current)
    for (const k of ['show', 'ship', 'line', 'q', 'action', 'from', 'days', 'page', 'pageSize']) keep.delete(k)
    const own = new URLSearchParams(serializeQcParams(update(pRef.current)))
    own.forEach((v, k) => keep.set(k, v))
    const qs = keep.toString()
    router.replace(qs ? `${QC_ROOT}?${qs}` : QC_ROOT, { scroll: false })
  }, [router])
  const windowHref = useCallback((id: string) => `${QC_ROOT}?${withWindow(QC_ROW_WINDOW, queryRef.current, id)}`, [])
  // IN-12: THE shipment window on a row's line; walking keeps the window's tab.
  const rowHref = useCallback((row: Pick<QcRow, 'id' | 'shipmentId'>, keepTab = false) => {
    const tab = keepTab ? new URLSearchParams(queryRef.current).get('tab') : null
    return `${QC_ROOT}?${rowWindowQuery(queryRef.current, row, tab)}`
  }, [])
  const goRow = useCallback((row: Pick<QcRow, 'id' | 'shipmentId'>) => router.replace(rowHref(row, true), { scroll: false }), [router, rowHref])

  // ── Reads ──
  const queue = useAreaLive<QueueAnswer>({ url: QUEUE_PATH, stream: 'inbound', invalidationTypes: EVENTS })
  const decided = useAreaLive<DecidedAnswer>({ url: p.tab === 'decided' ? decidedUrl(p) : null, stream: 'none', invalidationTypes: EVENTS, intervalMs: 60_000 })
  const decided30 = useAreaLive<DecidedAnswer>({ url: DECIDED_30, stream: 'none', invalidationTypes: EVENTS, intervalMs: 60_000 })
  const refreshAll = useCallback(() => { queue.refresh(); decided.refresh(); decided30.refresh() }, [queue, decided, decided30])

  // Each shipment in the lists, read once per list answer: cost and rate (€ at stake), warehouse, PO, receipts (held
  // since, lot, bin) and problems. IB-6: the rows carry these now; only an older server's rows still read their shipment.
  const [details, setDetails] = useState<ReadonlyMap<string, QcDetail>>(new Map())
  const shipmentIds = useMemo(() => {
    const ids = new Set<string>()
    for (const it of queue.data?.items ?? []) if (!queueComplete(it)) ids.add(it.shipment.id)
    for (const it of (p.tab === 'decided' ? decided.data?.items : null) ?? []) if (!decidedComplete(it)) ids.add(it.shipment.id)
    return [...ids].sort()
  }, [queue.data, decided.data, p.tab])
  const idsKey = `${shipmentIds.join(',')}@${queue.updatedAt ?? 0}`
  useEffect(() => {
    if (shipmentIds.length === 0) return
    let gone = false
    void Promise.all(shipmentIds.map(async (id) => {
      try {
        const res = await fetch(api(`/fulfillment/inbound/${encodeURIComponent(id)}`), { cache: 'no-store' })
        return res.ok ? [id, (await res.json()) as QcDetail] as const : null
      } catch { return null }
    })).then((got) => {
      if (gone) return
      setDetails((old) => {
        const next = new Map(old)
        for (const g of got) if (g) next.set(g[0], g[1])
        return next
      })
    })
    return () => { gone = true }
  }, [idsKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { setNow(Date.now()) }, [queue.updatedAt])
  const allRows = useMemo(() => (queue.data?.items ?? []).map((it) => qcRowOf(it, details.get(it.shipment.id))), [queue.data, details])
  const bucket = bucketOf(p.tab)
  const rows = useMemo(() => tabRows(allRows, p), [allRows, p])
  const pageRows = useMemo(() => rows.slice((p.page - 1) * p.pageSize, p.page * p.pageSize), [rows, p.page, p.pageSize])
  const holdLines = useMemo(() => tabRows(allRows, { tab: 'hold', shipment: p.shipment }).length, [allRows, p.shipment])
  const failedLines = useMemo(() => tabRows(allRows, { tab: 'failed', shipment: p.shipment }).length, [allRows, p.shipment])
  const shipTitle = p.shipment ? allRows.find((r) => r.shipmentId === p.shipment)?.shipmentTitle ?? details.get(p.shipment)?.reference ?? 'this shipment' : null

  // ── Writes ──
  const [note, setNote] = useState<Note>(null)
  const [decide, setDecide] = useState<Decide>(null)
  const [claiming, setClaiming] = useState<string[] | null>(null)
  const [running, setRunning] = useState(false)
  const held = !canManage ? MANAGE : checking ? CHECKING : running ? 'Saving…' : null
  const wrote = useCallback(() => {
    emitInvalidation({ type: 'inbound.updated', meta: { source: 'qc' } })
    refreshAll()
  }, [refreshAll])

  // "Pass n" on a row (and in its window, IN-12, part of them): that line's held units at once; the key is kept for a
  // retry of the same count.
  const rowKeys = useRef(new Map<string, string>())
  const passNow = useCallback(async (row: QcRow, part?: number) => {
    if (running) return
    const b: QcBucket = 'HELD'
    const seen = unitsIn(row, b)
    const take = part == null ? seen : Math.max(0, Math.min(seen, Math.floor(part)))
    if (take === 0) return
    // Pieces the supplier was asked for do not go into stock at one press: the dialog says it, and the person decides.
    if (claimedAmongPassed(row, b, take) > 0) { setDecide({ kind: 'pass', bucket: b, ids: [row.id], take }); return }
    const sig = `${row.id}:${seen}:${take}`
    const key = rowKeys.current.get(sig) ?? newTapKey()
    rowKeys.current.set(sig, key)
    setNote(null)
    setRunning(true)
    try {
      const res = await fetch(api(`/fulfillment/inbound/${encodeURIComponent(row.shipmentId)}/items/${encodeURIComponent(row.id)}/release-hold`), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: b, quantity: take, expectedQuantity: seen, idempotencyKey: key }),
      })
      const body = await res.json().catch(() => null)
      if (res.ok) {
        rowKeys.current.delete(sig)
        setNote({ tone: 'success', title: `${row.sku}: ${plural(take, 'unit')} passed into stock${row.warehouse ? ` at ${row.warehouse}` : ''}.` })
        wrote()
      } else {
        setNote({ tone: 'danger', title: 'Nothing moved', text: lineAnswerWords(row.sku, res.status, body), reload: body?.code === 'COUNT_MOVED' })
        if (body?.code === 'COUNT_MOVED') rowKeys.current.delete(sig)
      }
    } catch {
      setNote({ tone: 'warning', title: 'No answer yet', text: lineAnswerWords(row.sku, null, null) })
    } finally {
      setRunning(false)
    }
  }, [running, wrote])

  // ── Photos (I32b): the viewer, and Add photo (the phone camera's upload route; 503 = no photo storage, I33) ──
  const [photos, setPhotos] = useState<{ row: QcRow; index: number } | null>(null)
  const [camera, setCamera] = useState<QcRow | null>(null)
  const [photoOff, setPhotoOff] = useState(false)
  const photoHeld = photoOff ? PHOTO_OFF : held
  const addPhoto = useCallback((row: QcRow) => { setPhotos(null); setCamera(row) }, [])
  const onPhoto = useCallback(async (shot: CapturedPhoto) => {
    const row = camera
    setCamera(null)
    if (!row) return
    const file = new File([shot.marked ?? shot.photo], `qc-${row.id}.jpg`, { type: 'image/jpeg' })
    const res = await postPhoto(row.shipmentId, row.id, file)
    if (res.status != null && res.status < 300) {
      setNote({ tone: 'success', title: `Photo added to ${row.sku}.` })
      wrote()
      return
    }
    const a = photoAnswer(res.status, res.body as { error?: unknown } | null)
    if (a.off) setPhotoOff(true)
    setNote({ tone: a.off ? 'warning' : 'danger', title: a.off ? a.words : 'Photo not saved', text: a.off ? PHOTO_OFF : a.words })
    if (res.status == null) wrote()
  }, [camera, wrote])

  // ── Grid ──
  const apiRef = useRef<GridApi<QcRow> | null>(null)
  const decidedApi = useRef<GridApi<DecidedItem> | null>(null)
  const verbs = useMemo<QcVerbs>(() => ({
    bucket, now, windowHref, rowHref, open: (row) => goRow(row), poHref: (poId) => purchaseOrderHref(poId),
    pass: (row) => (bucket === 'HELD' ? void passNow(row) : setDecide({ kind: 'pass', bucket, ids: [row.id] })),
    scrap: (row) => setDecide({ kind: 'scrap', bucket, ids: [row.id] }),
    claim: (row) => setClaiming([row.id]),
    photos: (row) => setPhotos({ row, index: 0 }),
    line: p.line, held, details,
  }), [bucket, now, windowHref, rowHref, goRow, passNow, p.line, held, details])
  const verbsRef = useRef<QcVerbs>(verbs)
  verbsRef.current = verbs
  const columnDefs = useMemo(() => qcColumns(verbsRef), [])
  const decidedDefs = useMemo(() => decidedColumns(verbsRef), [])
  useEffect(() => {
    const a = apiRef.current
    if (a && !a.isDestroyed()) a.refreshCells({ force: true })
    const d = decidedApi.current
    if (d && !d.isDestroyed()) d.refreshCells({ force: true })
  }, [verbs])

  const [density, setDensity] = useState<GridDensityName>('compact')
  useEffect(() => {
    const v = window.localStorage.getItem(DENSITY_KEY)
    if (v === 'compact' || v === 'comfortable' || v === 'spacious') setDensity(v as GridDensityName)
  }, [])
  const changeDensity = useCallback((d: GridDensityName) => {
    setDensity(d)
    try { window.localStorage.setItem(DENSITY_KEY, d) } catch { /* this visit only */ }
  }, [])

  type ViewState = { tab: QcParams['tab']; pageSize: number }
  const gridState = useGridState<ViewState>({
    surface: p.tab === 'decided' ? 'inbound-qc-decided' : 'inbound-qc',
    baseUrl: getBackendUrl(),
    getPageState: () => ({ tab: pRef.current.tab, pageSize: pRef.current.pageSize }),
    applyPageState: (view) => setP((q) => ({ ...q, pageSize: view.pageSize ?? q.pageSize, page: 1 })),
  })
  const bind = useRef(gridState.bind)
  bind.current = gridState.bind
  const [shown, setShown] = useState<string[]>([...QC_DEFAULT_COLUMNS])
  const [shownDecided, setShownDecided] = useState<string[]>([...DECIDED_DEFAULT_COLUMNS])
  const onReady = useCallback((e: GridReadyEvent<QcRow>) => {
    apiRef.current = e.api
    bind.current(e.api)
    setShown((e.api.getAllDisplayedColumns() ?? []).map((c) => c.getColId()).filter((id) => QC_DEFAULT_COLUMNS.includes(id)))
  }, [])
  const onDecidedReady = useCallback((e: GridReadyEvent<DecidedItem>) => {
    decidedApi.current = e.api
    bind.current(e.api)
    setShownDecided((e.api.getAllDisplayedColumns() ?? []).map((c) => c.getColId()).filter((id) => DECIDED_DEFAULT_COLUMNS.includes(id)))
  }, [])
  const applyColumns = (a: GridApi<QcRow> | GridApi<DecidedItem> | null, all: readonly string[], next: string[]) => {
    if (!a || a.isDestroyed()) return
    const hidden = all.filter((id) => !next.includes(id))
    a.applyColumnState({ state: [...next, ...hidden].map((colId) => ({ colId, hide: hidden.includes(colId) })), applyOrder: true })
  }

  // I33 live: lines put on hold (or failed) elsewhere while the page is open are named once; the grid already has them.
  const [arrived, setArrived] = useState<{ ids: string[]; title: string; text: string } | null>(null)
  const seenRows = useRef<QcRow[] | null>(null)
  useEffect(() => {
    if (!queue.data) return
    const before = seenRows.current
    seenRows.current = allRows
    if (!before) return
    const news = newLinesWords(before, allRows, bucket)
    if (news) setArrived(news)
  }, [queue.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const showArrived = () => {
    const a = apiRef.current
    const nodes = (arrived?.ids ?? []).map((id) => a?.getRowNode(id)).filter((n): n is NonNullable<typeof n> => !!n)
    if (a && nodes[0]) { a.ensureNodeVisible(nodes[0], 'middle'); a.flashCells({ rowNodes: nodes }) }
    setArrived(null)
  }

  // IN-12 keys on a row: Enter opens its window, v its photos.
  const keyVerbs = useRef({ goRow, photos: (row: QcRow) => setPhotos({ row, index: 0 }) })
  keyVerbs.current = { goRow, photos: (row: QcRow) => setPhotos({ row, index: 0 }) }
  const onCellKeyDown = useCallback<NonNullable<NexusGridProps<QcRow>['onCellKeyDown']>>((e) => {
    const ev = e.event as KeyboardEvent | null
    const row = e.data
    if (!ev || !row || ev.altKey || ev.ctrlKey || ev.metaKey) return
    if (ev.target instanceof Element && ev.target.closest('a, button, input')) return
    if (ev.key === 'Enter') { ev.preventDefault(); keyVerbs.current.goRow(row) }
    else if (ev.key === 'v' && row.photos.length) { ev.preventDefault(); keyVerbs.current.photos(row) }
  }, [])

  // A click on the row opens its window, as Enter and every other Inbound table do; a control in it acts alone.
  const onRowClicked = useCallback<NonNullable<NexusGridProps<QcRow>['onRowClicked']>>((e) => {
    const target = e.event?.target as HTMLElement | null
    if (target?.closest('a, button, input, [role="checkbox"]')) return
    if (e.data) keyVerbs.current.goRow(e.data)
  }, [])

  const [selectedIds, setSelectedIds] = useState<string[]>([])
  useEffect(() => { setSelectedIds([]) }, [p.tab, p.shipment, p.page])
  const selected = useMemo(() => rows.filter((r) => selectedIds.includes(r.id)), [rows, selectedIds])
  const clearTicks = () => { apiRef.current?.deselectAll(); setSelectedIds([]) }
  const selUnits = selected.reduce((n, r) => n + unitsIn(r, bucket), 0)

  // ── Export ──
  const exportCsv = () => {
    if (p.tab === 'decided') {
      const items = decided.data?.items ?? []
      if (!items.length) return
      downloadCsv(csvFileName('inbound-qc-decided', { suffix: `${p.days}d`, filtered: !!(p.q || p.from || p.action !== 'all') }), toCsv(items, DECIDED_CSV_COLUMNS))
      toast(`${plural(items.length, 'decision')} exported.`, 'success')
      return
    }
    const picked = selected.length ? selected : rows
    if (!picked.length) return
    downloadCsv(csvFileName('inbound-qc', { suffix: p.tab, filtered: selected.length > 0 || !!p.shipment }), toCsv(picked, QC_CSV_COLUMNS))
    toast(`${plural(picked.length, 'line')} exported.`, 'success')
  }

  // ── Decided search (debounced into the address) ──
  const [draft, setDraft] = useState(p.q)
  useEffect(() => { setDraft((d) => (d.trim() === p.q ? d : p.q)) }, [p.q])
  useEffect(() => {
    if (draft.trim() === pRef.current.q) return
    const t = window.setTimeout(() => setP((q) => ({ ...q, q: draft.trim(), page: 1 })), 300)
    return () => window.clearTimeout(t)
  }, [draft, setP])

  // ── States ──
  const waitingFailed = queue.readFailed
  const decidedFailed = p.tab === 'decided' && decided.readFailed
  const empty = emptyWords(p)
  const emptyParams = useMemo(() => ({ title: empty.title, message: empty.hint }), [empty.title, empty.hint])
  const onSelectionChanged = useCallback((e: { api: { getSelectedRows: () => QcRow[] } }) => setSelectedIds(e.api.getSelectedRows().map((r) => r.id)), [])
  const totals = waitTotals(rows, bucket, now)
  const d30 = decided30.data?.counts.all ?? null

  const tabs = (
    <Tabs
      ariaLabel="Quality check"
      overflow="scroll"
      active={p.tab}
      onChange={(id) => setP((q) => ({ ...q, tab: id as QcParams['tab'], page: 1 }))}
      tabs={[
        { id: 'hold', label: QC_TABS_WORDS.hold, count: queue.data ? holdLines : null },
        { id: 'failed', label: QC_TABS_WORDS.failed, count: queue.data ? failedLines : null },
        { id: 'decided', label: QC_TABS_WORDS.decided, count: d30 },
      ]}
      touch={narrow}
    />
  )

  const bars = p.tab === 'decided' ? (
    <div className={s.bars}>
      <StageBar
        label="Decided"
        title={p.days === 'all' ? 'Decided, all time' : `Decided in the last ${p.days} days`}
        summary={decided.data ? <><b>{decided.data.counts.all}</b> decisions · <b>{decided.data.totals.passed + decided.data.totals.scrapped}</b> units</> : decided.readFailed ? '—' : '…'}
        status={decided.data ? 'ready' : decided.readFailed ? 'failed' : 'loading'}
        segments={[
          { id: 'passed', label: 'Passed into stock', value: decided.data?.totals.passed ?? 0, tone: 'good' },
          { id: 'scrapped', label: 'Scrapped', value: decided.data?.totals.scrapped ?? 0, tone: 'bad' },
        ]}
        noun="units"
        phone={narrow ? 'scroll' : undefined}
      />
    </div>
  ) : (
    <div className={s.bars}>
      <StageBar
        label="How long they wait"
        title="How long they wait"
        summary={queue.data ? waitSummary(totals, bucket) : queue.readFailed ? '—' : '…'}
        status={queue.data ? 'ready' : queue.readFailed ? 'failed' : 'loading'}
        segments={ageParts(rows, bucket, now)}
        noun="units"
        labels={{ empty: bucket === 'HELD' ? 'Nothing is on hold' : 'No failed units' }}
      />
      <StageBar
        label="€ at stake by supplier"
        title="€ at stake by supplier"
        summary="unit cost × units waiting"
        status={queue.data ? 'ready' : queue.readFailed ? 'failed' : 'loading'}
        segments={supplierParts(rows, bucket).map((x) => ({ id: x.id, label: x.label, value: x.value, tone: x.tone }))}
        format={(cents) => euro(cents)}
        noun="euros"
        labels={{ empty: Number.isNaN(totals.atStakeCents) ? 'You may not see what things cost us' : 'Nothing priced waits' }}
        phone={narrow ? 'scroll' : undefined}
      />
    </div>
  )

  const shipChip = p.shipment ? (
    <Button size="sm" variant="tonal" onClick={() => setP((q) => ({ ...q, shipment: null, line: null, page: 1 }))} title="Show every shipment">
      Only {shipTitle} <X size={12} aria-hidden />
    </Button>
  ) : null

  const waitingToolbar = selected.length ? (
    <span className={s.bulk}>
      <span>Selected <b>{selected.length}</b> of {pageRows.length} on this page · <b>{selUnits}</b> units</span>
      {bucket === 'HELD' ? (
        <>
          <Button size="sm" variant="primary" onClick={() => setDecide({ kind: 'pass', bucket, ids: selectedIds })} heldReason={held}><Check size={13} aria-hidden /> Pass {selUnits} held…</Button>
          <Button size="sm" onClick={() => setDecide({ kind: 'scrap', bucket, ids: selectedIds })} heldReason={held}><Trash2 size={13} aria-hidden /> Scrap {selUnits}…</Button>
        </>
      ) : (
        <>
          <Button size="sm" variant="danger-outline" onClick={() => setDecide({ kind: 'scrap', bucket, ids: selectedIds })} heldReason={held}><Trash2 size={13} aria-hidden /> Scrap {selUnits} failed…</Button>
          <Button size="sm" onClick={() => setDecide({ kind: 'pass', bucket, ids: selectedIds })} heldReason={held}><Check size={13} aria-hidden /> Pass {selUnits}…</Button>
        </>
      )}
      <Button size="sm" onClick={() => { setNote(null); setClaiming(selectedIds) }} heldReason={held ?? claimHeld(selected, bucket)}>Claim to supplier…</Button>
      <Button size="sm" variant="link" onClick={clearTicks}>Clear</Button>
    </span>
  ) : (
    <>
      <span className={s.count}>{queue.data ? `${plural(rows.length, 'line')} · ${plural(totals.units, 'unit')}` : waitingFailed ? 'Not read' : 'Reading…'}</span>
      {shipChip}
    </>
  )

  const decidedToolbar = (
    <>
      <GridSearchSlot>
        <Input size="sm" type="search" aria-label="Search SKU, shipment, PO or reason" placeholder={narrow ? 'SKU, shipment, PO, reason' : 'Search SKU, shipment, PO or reason'}
          leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
      </GridSearchSlot>
      <SegmentedControl ariaLabel="Decision" size="sm" value={p.action} onChange={(v) => setP((q) => ({ ...q, action: v as QcParams['action'], page: 1 }))}
        options={[
          { value: 'all', label: `All ${decided.data?.counts.all ?? ''}`.trim() },
          { value: 'passed', label: `Passed ${decided.data?.counts.passed ?? ''}`.trim() },
          { value: 'scrapped', label: `Scrapped ${decided.data?.counts.scrapped ?? ''}`.trim() },
        ]} />
      <Select size="sm" aria-label="From" value={p.from} onChange={(e) => setP((q) => ({ ...q, from: e.target.value as QcParams['from'], page: 1 }))}>
        <option value="">From: any</option>
        <option value="HELD">From: Held</option>
        <option value="FAILED">From: Failed</option>
        <option value="PASSED">From: Passed (write-off)</option>
      </Select>
      <Select size="sm" aria-label="Days" value={p.days} onChange={(e) => setP((q) => ({ ...q, days: e.target.value as QcParams['days'], page: 1 }))}>
        <option value="7">Days: 7</option>
        <option value="30">Days: 30</option>
        <option value="90">Days: 90</option>
        <option value="all">Days: all</option>
      </Select>
      {(p.q || p.from || p.action !== 'all' || p.days !== '30') && (
        <Button size="sm" variant="link" onClick={() => { setDraft(''); setP((q) => ({ ...q, q: '', from: '', action: 'all', days: '30', page: 1 })) }}>Clear</Button>
      )}
      {shipChip}
    </>
  )

  const total = p.tab === 'decided' ? decided.data?.total ?? null : queue.data ? rows.length : null
  const footer = (
    <AreaGridFooter
      offset={(p.page - 1) * p.pageSize}
      pageSize={p.pageSize}
      total={total}
      onPage={(o) => setP((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setP((q) => ({ ...q, pageSize: size, page: 1 }))}
      hints={narrow ? null : KEY_HINTS}
    />
  )

  const emptyState = (
    <EmptyState
      icon={<ClipboardCheck size={20} aria-hidden />}
      title={empty.title}
      description={empty.hint}
      action={p.shipment
        ? <Button size="sm" onClick={() => setP((q) => ({ ...q, shipment: null, line: null, page: 1 }))}>Show every shipment</Button>
        : p.tab !== 'decided' ? <Button size="sm" asChild><Link href={`${INBOUND_ROOT}/receive`}><ScanLine size={13} aria-hidden /> Go to Receive</Link></Button> : undefined}
    />
  )
  const noAccess = authStatus === 'authed' && !has('inbound.manage')
  const noAccessState = <EmptyState icon={<Lock size={20} aria-hidden />} title="No access to Inbound" description='You need the "Manage inbound" right to see Quality check.' />

  const decideRows = decide ? allRows.filter((r) => decide.ids.includes(r.id)) : []
  // IN-12 the row window's verbs: this page's own (the row's Pass, THE dialog), never a second path.
  const passRow = useCallback((row: QcRow, take: number) => void passNow(row, take), [passNow])
  const decideRow = useCallback((d: { kind: 'pass' | 'scrap'; bucket: QcBucket; row: QcRow; take?: number; editPlace?: boolean }) => {
    setNote(null)
    setDecide({ kind: d.kind, bucket: d.bucket, ids: [d.row.id], take: d.take, editPlace: d.editPlace })
  }, [])
  const openPhotos = useCallback((row: QcRow, index: number) => setPhotos({ row, index }), [])
  const dismissNote = useCallback(() => setNote(null), [])
  const reloadNote = useCallback(() => { setNote(null); refreshAll() }, [refreshAll])
  const lineOpen = new URLSearchParams(query).get('shipment') ? p.line : null

  const headerActions = (
    <>
      {!narrow && <LiveNote updatedAt={queue.updatedAt} live={queue.live} failed={queue.refreshFailed} reading={queue.loading} onRefresh={refreshAll} />}
      {narrow && <Button size="sm" variant="quiet" className="icon" touch aria-label="Refresh" title="Refresh" onClick={refreshAll}><RefreshCw size={18} aria-hidden /></Button>}
    </>
  )

  const isDecided = p.tab === 'decided'
  const readFailed = isDecided ? decidedFailed : waitingFailed
  const readWords = (isDecided ? decided.error : queue.error) ?? 'Nexus did not answer.'
  const phoneFailed = <ReadError thing="Quality check" error={readWords} shown={false} onRetry={refreshAll} reading={queue.loading || decided.loading} />

  return (
    <InboundFrame kind="sheet" title="Quality check" subtitle={SUBTITLE} actions={headerActions}>
      <div className={s.page}>
        <div className={s.above}>
          {tabs}
          <RefreshFailedBanner thing="Quality check" error={queue.refreshFailed && queue.data ? readWords : null} at={queue.updatedAt} onRetry={refreshAll} reading={queue.loading} />
          {arrived && !isDecided && (
            <Banner tone="info" title={arrived.title} onDismiss={() => setArrived(null)}
              action={narrow ? undefined : <Button size="sm" onClick={showArrived}>Show them</Button>}>
              {arrived.text}
            </Banner>
          )}
          {note && (
            <Banner tone={note.tone} title={note.title} onDismiss={() => setNote(null)}
              action={note.reload ? <Button size="sm" onClick={() => { setNote(null); refreshAll() }}>Load the new numbers</Button> : note.problems ? <Button size="sm" asChild><Link href={`${INBOUND_ROOT}/problems`}>Open Problems</Link></Button> : undefined}>
              {note.text}
            </Banner>
          )}
          {!noAccess && bars}
        </div>
        {noAccess ? (
          <div className={s.stateBox}>{noAccessState}</div>
        ) : narrow ? (
          <>
            {isDecided ? (
              <DecidedCards
                rows={readFailed ? [] : decided.data ? decided.data.items : null}
                verbs={verbs}
                count={decided.data ? plural(decided.data.total, 'decision') : undefined}
                tools={<div className={s.phoneTools}>{decidedToolbar}</div>}
                state={readFailed ? phoneFailed : decided.data && decided.data.items.length === 0 ? emptyState : null}
              />
            ) : (
              <QcCards
                key={p.tab}
                rows={readFailed ? [] : queue.data ? pageRows : null}
                verbs={verbs}
                count={queue.data ? `${plural(rows.length, 'line')} · ${plural(totals.units, 'unit')}` : undefined}
                tools={shipChip}
                state={readFailed ? phoneFailed : queue.data && rows.length === 0 ? emptyState : null}
                selected={selectedIds}
                onSelect={setSelectedIds}
                actions={waitingToolbar}
              />
            )}
            {total !== null && total > p.pageSize && footer}
          </>
        ) : (
          <GridCard
            dock
            toolbar={(
              <GridToolbar
                count={isDecided ? (decided.data ? plural(decided.data.total, 'decision') : decidedFailed ? 'Not read' : 'Reading…') : undefined}
                right={(
                  <AreaToolbarEnd
                    views={gridState}
                    viewsHeldReason={checking ? CHECKING : canSaveViews ? null : SAVE_VIEWS}
                    columns={isDecided ? DECIDED_COLUMN_SPECS : QC_COLUMN_SPECS}
                    defaultVisible={isDecided ? DECIDED_DEFAULT_COLUMNS : QC_DEFAULT_COLUMNS}
                    visible={isDecided ? shownDecided : shown}
                    onColumns={(next) => {
                      if (isDecided) { applyColumns(decidedApi.current, DECIDED_DEFAULT_COLUMNS, next); setShownDecided(next) }
                      else { applyColumns(apiRef.current, QC_DEFAULT_COLUMNS, next); setShown(next) }
                    }}
                    density={density}
                    onDensity={changeDensity}
                    onExport={exportCsv}
                    exportHeldReason={(isDecided ? (decided.data?.items.length ?? 0) : rows.length) === 0 ? 'Nothing to export' : null}
                  />
                )}
              >
                {isDecided ? decidedToolbar : waitingToolbar}
              </GridToolbar>
            )}
            footer={footer}
          >
            {readFailed ? (
              <div className={s.stateBox}><ReadError thing="Quality check" error={readWords} shown={false} onRetry={refreshAll} reading={queue.loading || decided.loading} /></div>
            ) : (isDecided ? decided.data && decided.data.items.length === 0 && !p.q && !p.from && p.action === 'all' : queue.data && rows.length === 0) ? (
              <div className={s.stateBox}>{emptyState}</div>
            ) : (
              <GridDensityProvider value={density}>
                {isDecided ? (
                  <NexusGrid<DecidedItem>
                    key="decided"
                    fill
                    rows="media"
                    rowData={decided.data?.items ?? []}
                    getRowId={DECIDED_ID}
                    columnDefs={decidedDefs}
                    loading={!decided.data}
                    loadingOverlayComponent={GridLoadingOverlay}
                    loadingOverlayComponentParams={LOADING_PARAMS}
                    noRowsOverlayComponent={GridNoRowsOverlay}
                    noRowsOverlayComponentParams={DECIDED_EMPTY}
                    onGridReady={onDecidedReady}
                  />
                ) : (
                  <NexusGrid<QcRow>
                    key={p.tab}
                    fill
                    rows="media"
                    rowData={pageRows}
                    getRowId={ROW_ID}
                    columnDefs={columnDefs}
                    rowSelection={SELECTION}
                    loading={!queue.data}
                    loadingOverlayComponent={GridLoadingOverlay}
                    loadingOverlayComponentParams={LOADING_PARAMS}
                    noRowsOverlayComponent={GridNoRowsOverlay}
                    noRowsOverlayComponentParams={emptyParams}
                    suppressCellFocus={false}
                    onGridReady={onReady}
                    onSelectionChanged={onSelectionChanged}
                    onCellKeyDown={onCellKeyDown}
                    onRowClicked={onRowClicked}
                  />
                )}
              </GridDensityProvider>
            )}
          </GridCard>
        )}
        {!isDecided && <p className={s.foot}>Units passed straight at receiving are receipts, not decisions: they show on the shipment&apos;s Receipts tab.</p>}
      </div>

      {decide && (
        <QcDecideDialog
          kind={decide.kind}
          bucket={decide.bucket}
          rows={decideRows}
          held={held}
          onClose={() => setDecide(null)}
          onReload={refreshAll}
          onWrote={wrote}
          onDone={(words) => { setDecide(null); clearTicks(); setNote({ tone: 'success', title: words }) }}
          take={decide.take}
          editPlace={decide.editPlace}
        />
      )}
      {claiming && (
        <ClaimDialog
          bucket={bucket}
          rows={allRows.filter((r) => claiming.includes(r.id))}
          held={held}
          onClose={() => setClaiming(null)}
          onReload={refreshAll}
          onWrote={() => { emitInvalidation({ type: 'inbound.discrepancy', meta: { source: 'qc' } }); refreshAll() }}
          onDone={(title, text) => { setClaiming(null); clearTicks(); setNote({ tone: 'success', title, text, problems: true }) }}
        />
      )}
      <QcRowWindow
        rows={isDecided ? NO_ROWS : rows}
        allRows={allRows}
        walkName={QC_TABS_WORDS[p.tab]}
        now={now}
        held={held}
        goRow={goRow}
        onPass={passRow}
        onDecide={decideRow}
        onPhotos={openPhotos}
        onAddPhoto={addPhoto}
        photoHeld={photoHeld}
        note={note}
        onDismissNote={dismissNote}
        onReloadNote={reloadNote}
      />
      {photos && (
        <Lightbox
          open
          onClose={() => setPhotos(null)}
          items={photos.row.photos.map((url, i) => ({ url, alt: `${photos.row.sku} photo ${i + 1}` }))}
          index={photos.index}
          onIndex={(index) => setPhotos((x) => (x ? { ...x, index } : x))}
          title={photoTitle(photos.row.sku, photos.index, photos.row.photos.length)}
          meta={`Taken at receiving · ${photos.row.shipmentTitle}${photos.row.supplier ? ` · ${photos.row.supplier}` : ''}`}
          caption={(
            <>
              {photos.row.note ? <>{photos.row.note} <span className={s.muted}>· QC note on the line</span></> : <span className={s.muted}>No QC note on the line</span>}
              <span className={s.viewerTools}>
                <Button size="sm" onClick={() => addPhoto(photos.row)} heldReason={photoHeld}>Add photo</Button>
                {lineOpen !== photos.row.id && <Button size="sm" variant="link" onClick={() => { const r = photos.row; setPhotos(null); goRow(r) }}>Open the line</Button>}
              </span>
            </>
          )}
        />
      )}
      {camera && (
        <Modal open size="md" title="Add photo" subtitle={`${camera.sku}: the photo is added to this line.`} onClose={() => setCamera(null)}>
          <PhotoCapture label={`Photo of ${camera.sku}`} onCapture={(shot) => onPhoto(shot)} onCancel={() => setCamera(null)} />
        </Modal>
      )}
    </InboundFrame>
  )
}
