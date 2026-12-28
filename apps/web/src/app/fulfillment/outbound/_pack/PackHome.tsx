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
 * The page reads itself every minute, when the window gets the focus, and when another tab says shipments changed: one
 * read at a time (createCoalescedRead), so an older answer never overwrites a newer one. Each list read that answers asks
 * the visible page's rates again. A failed read keeps the last rows and rates and says so; unknown counts show none; a
 * rate never read is never guessed. At the API's cap (500) the count says "The first 500", never an exact number.
 *
 * A scan nothing in the list matches is looked up in Shipments; a picked parcel the list does not show yet (picked after
 * the read, on another device, past the first 500) → the list is read again, then the parcel itself: picked → it opens;
 * on hold → "This parcel is on hold: <reason>" with the Problem shelf, never opened.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { AlertTriangle, ClipboardList, Inbox, RefreshCw } from 'lucide-react'
import { usePathname as useAddressPathname } from 'next/navigation'
import { Banner, Card, EmptyState, Thumbnail, useNarrow } from '@/design-system/components'
import { AgeBar } from '@/design-system/components/DueCell'
import { FloorButton, FloorFrame, FloorHeader, FloorList, FloorListRow, FloorTile, FloorTileGrid, ScanInput } from '@/design-system/floor'
import {
  GridCard, GridLoadingOverlay, GridSheetFooter, NexusGrid, useGridShortcuts,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { DensityProvider } from '@/design-system/lib/density'
import { GridToolbar } from '@/design-system/patterns'
import { Button, InfoTip, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'
import { usePageKeys } from '@/lib/page-keys'
import { OutboundFrame, useOutboundPipelineReading } from '../_shell/OutboundShell'
import { needsPermission } from '../../_lib/heldWords'
import { orderHref } from '../_lib/orderParam'
import { keyHintWords } from '../../_lib/keyHintWords'
import { outboundHref } from '../_lib/outboundRoutes'
import { MoreLines } from '../_ui/OrderLine'
import { SmallPhotoCell } from '../_ui/SmallPhotoCell'
import type { PickListAnswer } from '../_pick/pickModel'
import {
  EMPTY_HINT, EMPTY_TITLE, HELD_COUNT_QUERY, KEYS_WORDS, PACK_HOME_PAGE, PACK_HOME_POLL_MS, PACK_SUBTITLE, PICKED_QUERY,
  SCAN_HINT_DESKTOP, SCAN_HINT_PHONE, SCAN_LABEL_DESKTOP, SCAN_LABEL_PHONE, SHELF_TITLE,
  PACK_HOME_LIMIT, READ_PERMISSION,
  countWords, createCoalescedRead, heldCountFrom, isCut, lookupFailedWords, lookupWords, markReading, matchPicked, noMatchWords,
  NEXT_TO_PACK_WORDS, SCAN_PLACEHOLDER, oldestWait, phoneTitle, rateChunks, ratesFailed, ratesFrom, ratesToRead, readFailWords, recheckWords, splitPicked, unitWord,
  type BulkRate, type CoalescedRead, type HeldRow, type LookupAnswer, type PackRow, type RateRead, type ScanMatch, type SearchShipment,
} from './packHomeModel'
import { LabelIdentity, OrderIdentity, PackLink, PhoneRowMeta, SHELF_PATH, ScanNotice, WaitBar, WaitRow, stationHref, type Notice } from './PackHomeParts'
import s from './packHome.module.css'
import { asSentence } from '../../_lib/sentence'
import { ReadError } from '../../_ui/ReadError'
import { waitWords } from '../../_lib/ageWords'

const SHIPMENTS_PATH = outboundHref('shipments')
const PICK_PATH = outboundHref('pickLists')
const SCAN_ID = 'pack-home-scan'
const MANAGE = needsPermission('Manage outbound', 'pack')

interface Read<T> { data: T | null; error: string | null }
interface PageRead { list: Read<PickListAnswer>; shelf: Read<unknown> }

async function readJson<T>(path: string, what: string, permission: string, init?: RequestInit): Promise<Read<T>> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', ...init })
    const body = await res.json().catch(() => null) as (T & { error?: unknown }) | null
    if (!res.ok) return { data: null, error: readFailWords(res.status, body, what, permission) }
    return { data: body, error: null }
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : 'No answer from Nexus.' }
  }
}

// ── Grid cells ─────────────────────────────────────────────────────────────────────────────────────────────────────

interface HomeGridContext { rates: Record<string, RateRead>; firstId: string | null; now: number; oldest: number | null }
type Cell = ICellRendererParams<PackRow, unknown, { ref: RefObject<HomeGridContext> }>

const OrderCell = memo(function OrderCell({ data, context }: Cell) {
  return data ? <OrderIdentity row={data} next={context?.ref.current?.firstId === data.id} /> : null
})

/** Items as the Pick list and the station draw them (board O15a): SKU first, "Title · Variant" under it, "+n more". */
const ItemsCell = memo(function ItemsCell({ data }: Cell) {
  const first = data?.lines[0]
  if (!data || !first) return null
  const more = data.lines.length - 1
  return (
    <SmallPhotoCell
      image={first.image}
      sku={first.sku}
      title={first.title}
      variant={first.variant}
      tail={more > 0 ? <MoreLines lines={data.lines} more={more} /> : null}
    />
  )
})

/** Waiting (visual pass P1 §3.3, board O15a): how long since it was picked, the bar relative to the oldest; amber from 2 h. */
const WaitCell = memo(function WaitCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return <WaitBar row={data} now={ctx.now} oldest={ctx.oldest} />
})

const BatchCell = memo(function BatchCell({ data }: Cell) {
  return data ? <span className={`${s.mono} nds-cell-muted`}>{data.batch ?? '—'}</span> : null
})

const LabelCell = memo(function LabelCell({ data, context }: Cell) {
  return data ? <LabelIdentity read={context?.ref.current?.rates[data.id]} why={data.askFirst} /> : null
})

const PackCell = memo(function PackCell({ data }: Cell) {
  return data ? <PackLink row={data} /> : null
})

const COLUMNS: ColDef<PackRow>[] = [
  { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.orderRef ?? '', cellRenderer: OrderCell, minWidth: 250, flex: 300 },
  { colId: 'wait', headerName: 'Waiting', valueGetter: (p) => p.data?.pickedAt ?? '', cellRenderer: WaitCell, minWidth: 130, width: 133 },
  { colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.lines[0]?.sku ?? '', cellRenderer: ItemsCell, minWidth: 230, flex: 350 },
  { colId: 'units', headerName: 'Units', field: 'units', type: 'rightAligned', minWidth: 64, width: 72 },
  { colId: 'batch', headerName: 'Batch', valueGetter: (p) => p.data?.batch ?? '', cellRenderer: BatchCell, minWidth: 120, width: 128 },
  { colId: 'label', headerName: 'Label (shipping rule)', valueGetter: (p) => p.data?.id ?? '', cellRenderer: LabelCell, minWidth: 220, flex: 260 },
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

  // ── Reads: the Picked list and the On hold count, together; one read at a time ──
  const [picked, setPicked] = useState<Read<PickListAnswer>>({ data: null, error: null })
  const [held, setHeld] = useState<number | null>(null)
  // The shell's pipeline reading: "Packed, no label" on the waiting row (no read of its own).
  const packedNoLabel = useOutboundPipelineReading()?.nodes.packedNoLabel.count ?? null
  const [reading, setReading] = useState(false)
  /** Counts the list reads that answered: a rate asked before the latest one is asked again. */
  const [tick, setTick] = useState(0)
  const alive = useRef(true)
  const reader = useRef<CoalescedRead<PageRead> | null>(null)
  if (!reader.current) {
    reader.current = createCoalescedRead<PageRead>(
      async () => {
        setReading(true)
        try {
          const [list, shelf] = await Promise.all([
            readJson<PickListAnswer>(`/api/fulfillment/pick-list?${PICKED_QUERY}`, 'the picked parcels', READ_PERMISSION.pickList),
            readJson<unknown>(`/api/fulfillment/outbound/pending-orders?${HELD_COUNT_QUERY}`, 'the problem shelf', READ_PERMISSION.outbound),
          ])
          return { list, shelf }
        } finally {
          if (alive.current) setReading(false)
        }
      },
      ({ list, shelf }) => {
        if (!alive.current) return
        // A failed read keeps the rows it had (and says so); a failed count shows none.
        setPicked((prev) => (list.error && prev.data ? { data: prev.data, error: list.error } : list))
        if (!list.error) setTick((n) => n + 1)
        setHeld(shelf.error ? null : heldCountFrom(shelf.data))
      },
    )
  }
  const load = useCallback((): Promise<PageRead | null> => (allowed ? reader.current!.request() : Promise.resolve(null)), [allowed])
  useEffect(() => {
    alive.current = true
    void load()
    const timer = window.setInterval(() => { void load() }, PACK_HOME_POLL_MS)
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { alive.current = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [load])
  useInvalidationChannel(['shipment.created', 'shipment.updated', 'shipment.deleted'], () => { void load() })

  const split = useMemo(() => splitPicked(picked.data), [picked.data])
  const rows = split.rows
  const cut = isCut(picked.data)
  const splitRef = useRef(split)
  splitRef.current = split

  // ── Rates: the visible page's parcels, ≤ 50 per call; asked again after each list read that answered ──
  const [rates, setRates] = useState<Record<string, RateRead>>({})
  const asked = useRef(new Map<string, number>())
  const [pager, setPager] = useState({ page: 1, pageCount: 1 })
  const pageIds = useMemo(() => rows.slice((pager.page - 1) * PACK_HOME_PAGE, pager.page * PACK_HOME_PAGE).map((r) => r.id), [rows, pager.page])
  useEffect(() => {
    if (narrow) return
    const ids = ratesToRead(pageIds, asked.current, tick)
    if (ids.length === 0) return
    for (const id of ids) asked.current.set(id, tick)
    setRates((r) => markReading(r, ids))
    void (async () => {
      for (const chunk of rateChunks(ids)) {
        const answer = await readJson<{ results?: BulkRate[] }>('/api/fulfillment/shipments/bulk-rates', 'the rates', READ_PERMISSION.outbound, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk }),
        })
        if (!alive.current) return
        // Only the newest ask of an id writes its cell.
        const mine = chunk.filter((id) => asked.current.get(id) === tick)
        if (mine.length === 0) continue
        setRates((r) => ({ ...r, ...(answer.error ? ratesFailed(mine, answer.error) : ratesFrom(mine, answer.data)) }))
      }
    })()
  }, [pageIds, narrow, tick])
  // Refresh reads the list again; its answer asks the rates again. A failed read asks nothing: every cell keeps its rate.
  const refresh = useCallback(() => { void load() }, [load])

  // ── Scan ──
  const [notice, setNotice] = useState<Notice | null>(null)
  const scanSeq = useRef(0)
  const open = useCallback((id: string) => router.push(stationHref(id)), [router])
  const show = useCallback((m: ScanMatch | Extract<LookupAnswer, { kind: 'open' }>, code: string): boolean => {
    if (m.kind === 'hit') { setNotice({ kind: 'hit', via: m.via, row: m.row, why: m.why, code }); open(m.row.id); return true }
    if (m.kind === 'open') { setNotice({ kind: 'opened', title: m.title, shipmentId: m.shipmentId }); open(m.shipmentId); return true }
    if (m.kind === 'several') { setNotice({ kind: 'several', rows: m.rows, words: m.words }); return true }
    if (m.kind === 'held') { setNotice({ kind: 'held', title: m.title, reason: m.reason }); return true }
    return false
  }, [open])
  const onScan = useCallback(async (code: string) => {
    const seq = ++scanSeq.current
    const stale = () => seq !== scanSeq.current || !alive.current
    if (show(matchPicked(splitRef.current.rows, code, splitRef.current.held), code)) return
    setNotice({ kind: 'looking', code })
    const found = await readJson<{ items?: SearchShipment[] }>(
      `/api/fulfillment/shipments/search?q=${encodeURIComponent(code.trim())}&limit=5`, 'Shipments', READ_PERMISSION.outbound,
    )
    if (stale()) return
    if (found.error) { setNotice({ kind: 'none', words: lookupFailedWords(code, found.error) }); return }
    const answer = lookupWords(splitRef.current.rows, code, found.data?.items ?? [], splitRef.current.held)
    if (answer.kind === 'packed') {
      setNotice({ kind: 'packed', why: answer.why, href: answer.orderId ? orderHref(SHIPMENTS_PATH, answer.orderId, answer.shipmentId) : SHIPMENTS_PATH })
      return
    }
    if (answer.kind === 'recheck') {
      // Picked (or held) but not in the list read: read the list once more, then match again.
      const fresh = await load()
      if (stale()) return
      const now = fresh?.list.data ? splitPicked(fresh.list.data) : splitRef.current
      const row = now.rows.find((r) => r.id === answer.shipmentId)
      if (row) { show({ kind: 'hit', via: answer.via, row, why: answer.via === 'Tracking' ? `Tracking ${code.trim()}` : answer.via === 'Order' ? 'Order number' : 'Shipment' }, code); return }
      const h: HeldRow | undefined = now.held.find((r) => r.id === answer.shipmentId)
      if (h) { show({ kind: 'held', via: answer.via, title: answer.title, reason: h.reason }, code); return }
      // Still not in the list (past the first 500, or the read failed): the parcel itself says picked or held.
      const one = await readJson<{ status?: string; heldAt?: string | null; heldReason?: string | null }>(
        `/api/fulfillment/shipments/${encodeURIComponent(answer.shipmentId)}`, 'the parcel', READ_PERMISSION.outbound,
      )
      if (stale()) return
      if (!show(recheckWords(answer, one.data), code)) setNotice({ kind: 'none', words: noMatchWords(code) })
      return
    }
    if (!show(answer, code)) setNotice({ kind: 'none', words: noMatchWords(code) })
  }, [open, show, load])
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
  const onPaginationChanged = useCallback<NonNullable<NexusGridProps<PackRow>['onPaginationChanged']>>((e) => readPager(e.api), [readPager])
  const onRowDoubleClicked = useCallback<NonNullable<NexusGridProps<PackRow>['onRowDoubleClicked']>>((e) => { if (e.data) open(e.data.id) }, [open])
  const now = Date.now()
  const oldest = oldestWait(rows, now)
  const ctxRef = useRef<HomeGridContext>({ rates, firstId: null, now, oldest })
  ctxRef.current = { rates, firstId: rows.find((r) => !r.waits)?.id ?? null, now, oldest }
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
  const hints = keyHintWords(useGridShortcuts(hostRef, shortcuts, { enabled: !narrow, fromPage: true }))
  usePageKeys(narrow ? null : hints)

  // ── Words and parts ──
  const answer = picked.data
  const failed = !!picked.error && !answer
  const count = countWords(rows.length, cut)
  const shelfCount = held === null ? null : String(held)

  // Visual pass (P1 §3.3, boards O15a / O15a phone): the hint under the box moved into the placeholder and an InfoTip by
  // the label. The field keeps its own label for a screen reader; the visible one beside the InfoTip is the same words.
  const scanBox = (phone: boolean) => (
    <div className={s.scanWrap}>
      <div className={s.scanLabel}>
        <span aria-hidden>{phone ? SCAN_LABEL_PHONE : SCAN_LABEL_DESKTOP}</span>
        <InfoTip tip={phone ? SCAN_HINT_PHONE : SCAN_HINT_DESKTOP} />
      </div>
      <ScanInput
        id={SCAN_ID}
        label={phone ? SCAN_LABEL_PHONE : SCAN_LABEL_DESKTOP}
        hideLabel
        placeholder={SCAN_PLACEHOLDER}
        scannedLabel={(code) => `Read ${code}`}
        keepFocus={false}
        onScan={(code) => void onScan(code)}
      />
    </div>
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
  // R-V1: one pattern — data shown keeps it under one warning banner; nothing shown is the DS EmptyState.
  const refreshError = answer ? <ReadError thing="the picked parcels" error={asSentence(picked.error)} shown onRetry={refresh} /> : null
  const errorState = <ReadError thing="the picked parcels" error={asSentence(picked.error) || 'Nexus did not answer.'} shown={false} onRetry={refresh} />
  const cutNote = cut ? (
    <Banner tone="info" title={`The first ${PACK_HOME_LIMIT} picked parcels`}>
      More may be picked: Nexus reads the oldest {PACK_HOME_LIMIT} at a time. Pack these; the rest show as these go.
    </Banner>
  ) : null
  const emptyState = (
    <EmptyState icon={<Inbox size={20} aria-hidden />} title={EMPTY_TITLE} description={EMPTY_HINT} action={pickLink} />
  )
  // The phone's: the same, its button at thumb size (lead ruling R9: 44 px for every touch control).
  const phoneEmptyState = (
    <EmptyState
      icon={<Inbox size={20} aria-hidden />}
      title={EMPTY_TITLE}
      description={EMPTY_HINT}
      action={<FloorButton size="sm" icon={<ClipboardList aria-hidden />} onClick={() => router.push(PICK_PATH)}>Pick lists</FloorButton>}
    />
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
          <FloorFrame fill={false} label="Pack" header={<FloorHeader title={phoneTitle([...rows, ...split.held])} />}>
            <div className={s.floorMain}>
              {scanBox(true)}
              <ScanNotice notice={notice} onClear={clear} />
              {refreshError}
              {cutNote}
              <FloorTileGrid label="Work">
                {/* Word + number tiles, no icons: board O15aPackHomePhone (FloorTile.icon is optional). */}
                <FloorTile
                  label="Next to pack"
                  count={answer && !cut ? rows.length : undefined}
                  hint={oldest !== null && rows.length > 0 ? <AgeBar minutes={oldest} oldestMinutes={oldest} words={waitWords(oldest / 60)} prefix="Oldest " /> : undefined}
                  tone="info"
                  heldReason={!answer ? 'Reading…' : first ? null : EMPTY_TITLE}
                  {...(first ? link(stationHref(first.id)) : {})}
                />
                <FloorTile label="Problem shelf" count={shelfCount ?? undefined} tone="warning" {...link(SHELF_PATH)} />
              </FloorTileGrid>
              {failed ? <Card padded>{errorState}</Card> : !answer ? <GridLoadingOverlay rows={4} /> : rows.length === 0 ? <Card padded>{phoneEmptyState}</Card> : (
                <FloorList label="Next to pack">
                  {rows.map((r) => (
                    <FloorListRow
                      key={r.id}
                      icon={<Thumbnail src={r.lines[0]?.image ?? null} alt={r.lines[0]?.title || r.lines[0]?.sku || r.orderRef} size="lg" hoverPreview={false} />}
                      title={r.orderRef}
                      meta={<PhoneRowMeta row={r} wait={<WaitBar row={r} now={now} oldest={oldest} />} />}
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
        fill
        rows="two-line"
        rowData={rows}
        getRowId={ROW_ID}
        columnDefs={COLUMNS}
        defaultColDef={DEFAULT_COLDEF}
        context={context}
        pagination
        paginationPageSize={PACK_HOME_PAGE}
        suppressPaginationPanel
        onPaginationChanged={onPaginationChanged}
        suppressCellFocus={false}
        onGridReady={onGridReady}
        onRowDoubleClicked={onRowDoubleClicked}
      />
    )
  }

  return (
    <OutboundFrame kind="sheet" title="Pack" subtitle={PACK_SUBTITLE} actions={refreshButton}>
      <div ref={hostRef} className={s.desk}>
        <div className={s.above}>
          <Card padded>
            <div className={s.scanCard}>
              {/* Floor size on the desk too (board O15aPackHome: 17 px label, 66 px field, 24 px icon): the scan field reads
                  its sizes from the page density, and the console page is `standard`; the phone gets it from its FloorFrame. */}
              <DensityProvider value="floor">
                <div className={s.scanBox}>{scanBox(false)}</div>
              </DensityProvider>
              <ScanNotice notice={notice} onClear={clear} />
            </div>
          </Card>
          {refreshError}
          {cutNote}
          {answer && <WaitRow picked={cut ? null : rows.length} packed={packedNoLabel} shelf={held} oldest={oldest} oldestAt={rows[0]?.pickedAt ?? null} />}
        </div>
        <GridCard
          dock
          toolbar={<GridToolbar count={answer ? NEXT_TO_PACK_WORDS : undefined} right={<>{shelfLink}{pickLink}</>} />}
          // The DS's one sheet footer (round 2, L2): the count, the pages (more than one only), the `?`.
          footer={(
            <GridSheetFooter
              count={answer && rows.length > 0 ? count : null}
              hints={hints}
              pager={{ page: pager.page, pageCount: pager.pageCount, pageSize: PACK_HOME_PAGE, pageSizes: [PACK_HOME_PAGE], onPage: (n) => liveApi()?.paginationGoToPage(n - 1), onPageSize: () => undefined }}
            />
          )}
        >
          {body}
        </GridCard>
      </div>
    </OutboundFrame>
  )
}
