'use client'

/**
 * Outbound › Pack (`/fulfillment/outbound/pack`, ov2/pack-home; boards O15aPackHome, O15aPackHomePhone): the Pack home.
 *
 *   Header      "Pack" · "Scan anything on the parcel: …" · Refresh. No header scan box: one box on a station screen.
 *   Scan card   ONE scan box (focused on open; a scanner types the code and Enter). Order no., shipment id, batch and SKU
 *               match the picked rows below in the browser; anything else is looked up in Shipments (a tracking no.).
 *               One match opens its parcel on the station (`pack/<shipmentId>`); an order with several picked parcels
 *               → a choice; a parcel past packing → "Already packed"; nothing → honest words.
 *   Next to pack  GridCard: "n parcels picked, waiting to pack" · Problem shelf (the Ship queue's On hold count; it opens
 *               that tab) · Pick lists. Rows oldest first: Order (popup link, Next on the first) · Items · Units · Batch ·
 *               Label (the rule's service + price from bulk-rates; no price → why) · Pack. The pager holds the ONE key hint.
 *   Phone       the floor frame: the scan box, two tiles (Next to pack · Problem shelf), every parcel as a floor row.
 *
 * The page reads itself every minute, when the window gets the focus, and when another tab says shipments changed.
 * A failed read keeps the last rows and says so; unknown counts show none; a rate never read is never guessed.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { AlertTriangle, ClipboardList, Inbox, Package, RefreshCw } from 'lucide-react'
import { usePathname as useAddressPathname } from 'next/navigation'
import { Banner, Card, EmptyState, Thumbnail, useNarrow } from '@/design-system/components'
import { FloorFrame, FloorHeader, FloorList, FloorListRow, FloorTile, FloorTileGrid, ScanInput } from '@/design-system/floor'
import {
  GridCard, GridKeyHint, GridLoadingOverlay, GridPager, NexusGrid, useGridShortcuts,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'
import { OutboundFrame } from '../_shell/OutboundShell'
import { needsPermission } from '../_lib/heldWords'
import { orderHref } from '../_lib/orderParam'
import { outboundHref } from '../_lib/outboundRoutes'
import { OrderLine } from '../_ui/OrderLine'
import type { PickListAnswer } from '../_pick/pickModel'
import {
  EMPTY_HINT, EMPTY_TITLE, HELD_COUNT_QUERY, KEYS_WORDS, PACK_HOME_PAGE, PACK_HOME_POLL_MS, PACK_SUBTITLE, PICKED_QUERY,
  SCAN_HINT_DESKTOP, SCAN_HINT_PHONE, SCAN_LABEL_DESKTOP, SCAN_LABEL_PHONE, SHELF_TITLE,
  heldCountFrom, lookupFailedWords, lookupWords, matchPicked, nextToPack, noMatchWords, phoneTitle,
  queueWords, rateChunks, ratesFailed, ratesFrom, readFailWords, unitWord,
  type BulkRate, type PackRow, type RateRead, type SearchShipment,
} from './packHomeModel'
import { LabelIdentity, OrderIdentity, PackLink, PhoneRowMeta, ScanNotice, stationHref, type Notice } from './PackHomeParts'
import s from './packHome.module.css'

const SHIPMENTS_PATH = outboundHref('shipments')
const SHELF_PATH = outboundHref('shipQueue', { tab: 'held' })
const PICK_PATH = outboundHref('pickLists')
const SCAN_ID = 'pack-home-scan'
const MANAGE = needsPermission('Manage outbound', 'pack')

interface Read<T> { data: T | null; error: string | null }

async function readJson<T>(path: string, what: string, init?: RequestInit): Promise<Read<T>> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', ...init })
    const body = await res.json().catch(() => null) as (T & { error?: unknown }) | null
    if (!res.ok) return { data: null, error: readFailWords(res.status, body, what) }
    return { data: body, error: null }
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : 'No answer from Nexus.' }
  }
}

// ── Grid cells ─────────────────────────────────────────────────────────────────────────────────────────────────────

interface HomeGridContext { rates: Record<string, RateRead>; firstId: string | null }
type Cell = ICellRendererParams<PackRow, unknown, { ref: RefObject<HomeGridContext> }>

const OrderCell = memo(function OrderCell({ data, context }: Cell) {
  return data ? <OrderIdentity row={data} next={context?.ref.current?.firstId === data.id} /> : null
})

const ItemsCell = memo(function ItemsCell({ data }: Cell) {
  return data ? <OrderLine lines={data.lines} /> : null
})

const BatchCell = memo(function BatchCell({ data }: Cell) {
  return data ? <span className={`${s.mono} nds-cell-muted`}>{data.batch ?? '—'}</span> : null
})

const LabelCell = memo(function LabelCell({ data, context }: Cell) {
  return data ? <LabelIdentity read={context?.ref.current?.rates[data.id]} /> : null
})

const PackCell = memo(function PackCell({ data }: Cell) {
  return data ? <PackLink row={data} /> : null
})

const COLUMNS: ColDef<PackRow>[] = [
  { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.orderRef ?? '', cellRenderer: OrderCell, minWidth: 240, flex: 2 },
  { colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.lines[0]?.sku ?? '', cellRenderer: ItemsCell, minWidth: 240, flex: 2 },
  { colId: 'units', headerName: 'Units', field: 'units', type: 'rightAligned', minWidth: 80, width: 90 },
  { colId: 'batch', headerName: 'Batch', valueGetter: (p) => p.data?.batch ?? '', cellRenderer: BatchCell, minWidth: 120, width: 140 },
  { colId: 'label', headerName: 'Label (shipping rule)', valueGetter: (p) => p.data?.id ?? '', cellRenderer: LabelCell, minWidth: 220, flex: 2 },
  { colId: 'pack', headerName: '', headerTooltip: 'Pack', cellRenderer: PackCell, minWidth: 100, width: 110, resizable: false },
]
const ROW_ID: NonNullable<NexusGridProps<PackRow>['getRowId']> = (p) => p.data.id
const DEFAULT_COLDEF: ColDef<PackRow> = { suppressHeaderMenuButton: true, sortable: false }

// ── The page ───────────────────────────────────────────────────────────────────────────────────────────────────────

export default function PackHome() {
  const router = useRouter()
  const narrow = useNarrow()
  const { status: authStatus, has } = useAuth()
  const allowed = authStatus !== 'authed' || has('outbound.manage')
  const workspace = workspaceFromPath(useAddressPathname() ?? '/')

  // ── Reads: the Picked list and the On hold count, together ──
  const [picked, setPicked] = useState<Read<PickListAnswer>>({ data: null, error: null })
  const [held, setHeld] = useState<number | null>(null)
  const [reading, setReading] = useState(false)
  const alive = useRef(true)
  const load = useCallback(async () => {
    if (!allowed) return
    setReading(true)
    try {
      const [list, shelf] = await Promise.all([
        readJson<PickListAnswer>(`/api/fulfillment/pick-list?${PICKED_QUERY}`, 'the picked parcels'),
        readJson<unknown>(`/api/fulfillment/outbound/pending-orders?${HELD_COUNT_QUERY}`, 'the problem shelf'),
      ])
      if (!alive.current) return
      // A failed read keeps the rows it had (and says so); a failed count shows none.
      setPicked((prev) => (list.error && prev.data ? { data: prev.data, error: list.error } : list))
      setHeld(shelf.error ? null : heldCountFrom(shelf.data))
    } finally {
      if (alive.current) setReading(false)
    }
  }, [allowed])
  useEffect(() => {
    alive.current = true
    void load()
    const timer = window.setInterval(() => { void load() }, PACK_HOME_POLL_MS)
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { alive.current = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [load])
  useInvalidationChannel(['shipment.created', 'shipment.updated', 'shipment.deleted'], () => { void load() })

  const rows = useMemo(() => nextToPack(picked.data), [picked.data])
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  // ── Rates: the visible page's parcels, ≤ 50 per call; each id read once until Refresh ──
  const [rates, setRates] = useState<Record<string, RateRead>>({})
  const asked = useRef(new Set<string>())
  const [pager, setPager] = useState({ page: 1, pageCount: 1 })
  const pageIds = useMemo(() => rows.slice((pager.page - 1) * PACK_HOME_PAGE, pager.page * PACK_HOME_PAGE).map((r) => r.id), [rows, pager.page])
  useEffect(() => {
    if (narrow) return
    const missing = pageIds.filter((id) => !asked.current.has(id))
    if (missing.length === 0) return
    for (const id of missing) asked.current.add(id)
    setRates((r) => ({ ...r, ...Object.fromEntries(missing.map((id) => [id, { state: 'reading' } as RateRead])) }))
    void (async () => {
      for (const ids of rateChunks(missing)) {
        const answer = await readJson<{ results?: BulkRate[] }>('/api/fulfillment/shipments/bulk-rates', 'the rates', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
        })
        if (!alive.current) return
        setRates((r) => ({ ...r, ...(answer.error ? ratesFailed(ids, answer.error) : ratesFrom(ids, answer.data)) }))
      }
    })()
  }, [pageIds, narrow])
  const refresh = useCallback(() => {
    asked.current = new Set()
    setRates({})
    void load()
  }, [load])

  // ── Scan ──
  const [notice, setNotice] = useState<Notice | null>(null)
  const scanSeq = useRef(0)
  const open = useCallback((id: string) => router.push(stationHref(id)), [router])
  const onScan = useCallback(async (code: string) => {
    const seq = ++scanSeq.current
    const local = matchPicked(rowsRef.current, code)
    if (local.kind === 'hit') { setNotice(local); open(local.row.id); return }
    if (local.kind === 'several') { setNotice({ kind: 'several', rows: local.rows, words: local.words }); return }
    setNotice({ kind: 'looking', code })
    const found = await readJson<{ items?: SearchShipment[] }>(`/api/fulfillment/shipments/search?q=${encodeURIComponent(code.trim())}&limit=5`, 'Shipments')
    if (seq !== scanSeq.current || !alive.current) return
    if (found.error) { setNotice({ kind: 'none', words: lookupFailedWords(code, found.error) }); return }
    const answer = lookupWords(rowsRef.current, code, found.data?.items ?? [])
    if (answer.kind === 'hit') { setNotice({ kind: 'hit', via: 'Tracking', row: answer.row, why: answer.why }); open(answer.row.id); return }
    if (answer.kind === 'packed') {
      setNotice({ kind: 'packed', why: answer.why, href: answer.orderId ? orderHref(SHIPMENTS_PATH, answer.orderId, answer.shipmentId) : SHIPMENTS_PATH })
      return
    }
    setNotice({ kind: 'none', words: noMatchWords(code) })
  }, [open])
  const clear = useCallback(() => {
    scanSeq.current += 1
    setNotice(null)
    document.getElementById(SCAN_ID)?.focus()
  }, [])

  // The scan box has the focus on open (desktop and phone). Not kept there: a click into the list must stay in the list.
  useEffect(() => { document.getElementById(SCAN_ID)?.focus({ preventScroll: true }) }, [narrow, allowed])

  // ── Grid + keys (ONE hint, left of the pager) ──
  const apiRef = useRef<GridApi<PackRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const readPager = useCallback((api: GridApi<PackRow>) => {
    setPager({ page: api.paginationGetCurrentPage() + 1, pageCount: Math.max(1, api.paginationGetTotalPages()) })
  }, [])
  const onGridReady = useCallback((e: GridReadyEvent<PackRow>) => { apiRef.current = e.api; readPager(e.api) }, [readPager])
  const ctxRef = useRef<HomeGridContext>({ rates, firstId: null })
  ctxRef.current = { rates, firstId: rows[0]?.id ?? null }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  useEffect(() => { liveApi()?.refreshCells({ columns: ['label', 'order'], force: true }) }, [rates, rows, liveApi])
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
    if (row) open(row.id)
  }, [liveApi, open])
  const hostRef = useRef<HTMLDivElement>(null)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: KEYS_WORDS.scan, run: () => document.getElementById(SCAN_ID)?.focus() },
    { key: 'Enter', label: KEYS_WORDS.open, run: openFocused },
    { key: 'j', label: KEYS_WORDS.next, run: () => moveFocus(1), repeat: true },
    { key: 'k', label: KEYS_WORDS.previous, run: () => moveFocus(-1), repeat: true },
  ]
  const hints = useGridShortcuts(hostRef, shortcuts, { enabled: !narrow })

  // ── Words and parts ──
  const answer = picked.data
  const failed = !!picked.error && !answer
  const count = queueWords(rows.length)
  const shelfCount = held === null ? null : String(held)

  const scanBox = (phone: boolean) => (
    <ScanInput
      id={SCAN_ID}
      label={phone ? SCAN_LABEL_PHONE : SCAN_LABEL_DESKTOP}
      hint={phone ? SCAN_HINT_PHONE : SCAN_HINT_DESKTOP}
      scannedLabel={(code) => `Read ${code}`}
      keepFocus={false}
      onScan={(code) => void onScan(code)}
    />
  )

  const refreshButton = (
    <Button size="sm" onClick={refresh} heldReason={reading ? 'Reading…' : undefined}>
      <RefreshCw size={13} aria-hidden /> Refresh
    </Button>
  )
  const shelfLink = (
    <Button asChild size="sm">
      <Link href={SHELF_PATH} title={SHELF_TITLE} aria-label={held === null ? 'Problem shelf' : `Problem shelf, ${held} on hold`}>
        <AlertTriangle size={13} aria-hidden /> Problem shelf{shelfCount !== null && <Tag tone="warning" className={s.shelfCount}>{shelfCount}</Tag>}
      </Link>
    </Button>
  )
  const pickLink = (
    <Button asChild size="sm"><Link href={PICK_PATH}><ClipboardList size={13} aria-hidden /> Pick lists</Link></Button>
  )
  const refreshError = picked.error && answer ? (
    <Banner tone="danger" title="The picked parcels could not be refreshed" action={<Button size="sm" onClick={refresh}>Try again</Button>}>
      {picked.error} The rows below are from the last read.
    </Banner>
  ) : null
  const errorState = (
    <EmptyState
      icon={<AlertTriangle size={20} aria-hidden />}
      title="The picked parcels could not be read"
      description={`${picked.error ?? ''} Nothing changed.`.trim()}
      action={<Button size="sm" onClick={refresh}>Try again</Button>}
    />
  )
  const emptyState = (
    <EmptyState icon={<Inbox size={20} aria-hidden />} title={EMPTY_TITLE} description={EMPTY_HINT} action={pickLink} />
  )

  // ── No permission (the route's key: Manage outbound) ──
  if (!allowed) {
    return (
      <OutboundFrame kind="sheet" title="Pack" subtitle={narrow ? undefined : PACK_SUBTITLE}>
        <div className={s.page}>
          <Card padded>
            <EmptyState icon={<AlertTriangle size={20} aria-hidden />} title="You cannot pack here" description={MANAGE} />
          </Card>
        </div>
      </OutboundFrame>
    )
  }

  // ── Phone (O15a p) ──
  if (narrow) {
    const link = (path: string) => ({
      href: workspaceHref(workspace, path),
      onPress: (e: MouseEvent<HTMLElement>) => { e.preventDefault(); router.push(path) },
    })
    const first = rows[0]
    return (
      <OutboundFrame kind="sheet" title="Pack">
        <div className={s.phone}>
          <FloorFrame fill={false} label="Pack" header={<FloorHeader title={phoneTitle(rows)} />}>
            <div className={s.floorMain}>
              {scanBox(true)}
              <ScanNotice notice={notice} onClear={clear} />
              {refreshError}
              <FloorTileGrid label="Work">
                <FloorTile
                  icon={<Package aria-hidden />}
                  label="Next to pack"
                  count={answer ? rows.length : undefined}
                  tone="info"
                  heldReason={!answer ? 'Reading…' : first ? null : EMPTY_TITLE}
                  {...(first ? link(stationHref(first.id)) : {})}
                />
                <FloorTile icon={<AlertTriangle aria-hidden />} label="Problem shelf" count={shelfCount ?? undefined} tone="warning" {...link(SHELF_PATH)} />
              </FloorTileGrid>
              {failed ? <Card padded>{errorState}</Card> : !answer ? <GridLoadingOverlay rows={4} /> : rows.length === 0 ? <Card padded>{emptyState}</Card> : (
                <FloorList label="Next to pack">
                  {rows.map((r) => (
                    <FloorListRow
                      key={r.id}
                      icon={<Thumbnail src={r.lines[0]?.image ?? null} alt={r.lines[0]?.title || r.lines[0]?.sku || r.orderRef} size="lg" hoverPreview={false} />}
                      title={r.orderRef}
                      meta={<PhoneRowMeta row={r} />}
                      count={r.units}
                      countLabel={unitWord(r.units)}
                      {...link(stationHref(r.id))}
                    />
                  ))}
                </FloorList>
              )}
            </div>
          </FloorFrame>
        </div>
      </OutboundFrame>
    )
  }

  // ── Desktop (O15a) ──
  let body: ReactNode
  if (failed) body = errorState
  else if (!answer) body = <GridLoadingOverlay rows={5} />
  else if (rows.length === 0) body = emptyState
  else {
    body = (
      <NexusGrid<PackRow>
        domLayout="autoHeight"
        rows="media"
        rowData={rows}
        getRowId={ROW_ID}
        columnDefs={COLUMNS}
        defaultColDef={DEFAULT_COLDEF}
        context={context}
        pagination
        paginationPageSize={PACK_HOME_PAGE}
        suppressPaginationPanel
        onPaginationChanged={(e) => readPager(e.api)}
        suppressCellFocus={false}
        onGridReady={onGridReady}
        onRowDoubleClicked={(e) => { if (e.data) open(e.data.id) }}
      />
    )
  }

  return (
    <OutboundFrame kind="sheet" title="Pack" subtitle={PACK_SUBTITLE} actions={refreshButton}>
      <div ref={hostRef} className={s.page}>
        <Card padded>
          <div className={s.scanCard}>
            <div className={s.scanBox}>{scanBox(false)}</div>
            <ScanNotice notice={notice} onClear={clear} />
          </div>
        </Card>
        {refreshError}
        <GridCard
          toolbar={<GridToolbar count={answer ? count : undefined} right={<>{shelfLink}{pickLink}</>} />}
          footer={answer && rows.length > 0 ? (
            <GridPager
              page={pager.page}
              pageCount={pager.pageCount}
              pageSize={PACK_HOME_PAGE}
              onPage={(n) => liveApi()?.paginationGoToPage(n - 1)}
              onPageSize={() => undefined}
              left={<GridKeyHint placement="pager" hints={hints} />}
              count={count}
              hidePageSize
            />
          ) : undefined}
        >
          {body}
        </GridCard>
      </div>
    </OutboundFrame>
  )
}
