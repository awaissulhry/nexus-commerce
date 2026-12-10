'use client'

/**
 * Outbound › Pick lists (`/fulfillment/outbound/pick-list`, plan U4; boards O11PickLists, O11PickListsPhone, O14EmptyCap).
 * A floor screen: one walk list, big rows, as few taps as possible.
 *
 *   Above the card   a refresh error, the "oldest 500" notice, the tabs To pick · Picked · Batches (each with its count
 *                    once read), and — with more than one warehouse — the warehouse switch
 *   Card (GridCard)  the count and the search, or the ticked rows' count, "Mark n shipments picked" and Clear;
 *                    "Mark all N picked" on the right; a row per warehouse · bin · SKU in walk order, its chevron opens
 *                    the shipments behind it; the pager with the ONE key hint
 *   Phone            the floor walk (PickFloor): next bin, scan to tick, every bin a floor row, Mark all
 *
 * Tick rows (tap a row, its box, or x); "Mark picked" sends every shipment whose rows are all ticked, one call each.
 * Who picked is the signed-in person (the API reads the session). The page reads itself again every minute, when the
 * window gets the focus, and when another tab says shipments changed. The tab, warehouse and search are in the address;
 * `?order=` opens the order popup. The Batches tab's list comes with ov2/pick-batches.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, ClipboardList, Inbox, ListChecks, Printer, RefreshCw, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, Tabs, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridKeyHint, GridLoadingOverlay, GridNoRowsOverlay, GridPager, GridSearchSlot, GridSelectionActions, NexusGrid,
  SelectionLabel, gridSelection, useGridShortcuts, type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Input, SegmentedControl } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { OutboundFrame } from '../_shell/OutboundShell'
import { orderHref } from '../_lib/orderParam'
import { outboundHref, outboundRoute } from '../_lib/outboundRoutes'
import { readRefusal } from '../_lib/shipmentAnswer'
import { PickFloor } from './PickFloor'
import { PICK_DEFAULT_COLDEF, ShipmentsDetail, pickColumns, type PickGridContext } from './pickColumns'
import {
  MARK_ALL_TITLE, PICK_BATCH_COUNT_QUERY, PICK_GESTURE_HINTS, PICK_LIMIT, PICK_POLL_MS, PICK_TABS, allShipments, isTruncated,
  markAllHeldReason, markAllWord, markHeldReason, markResultWords, markWord, parsePickParams, phoneTitle, pickApiQuery, pickLines,
  pickTabDef, pickTabs, readErrorWords, scanTick, searchLines, serializePickParams, shipmentsToMark, showsWarehouse, tickedWords,
  totalsWords, visibleWarehouses, warehouseChoices,
  type PickBatchCountsAnswer, type PickLine, type PickListAnswer, type PickParams, type PickShipment, type PickTab,
} from './pickModel'
import s from './pick.module.css'

const PICK_PATH = outboundHref('pickLists')
const SEARCH_DEBOUNCE_MS = 250

/* ── stable grid options (GDS decision 12) ── */
const ROW_ID: NonNullable<NexusGridProps<PickLine>['getRowId']> = (p) => p.data.key
const SELECTION = gridSelection<PickLine>({ selectAll: 'all' }) as NexusGridProps<PickLine>['rowSelection']
const IS_MASTER = () => true

/** The Pack button of the phone: Pack home once it is live, until then the page it stands in for. */
function packHomeHref(): string {
  const pack = outboundRoute('pack')
  return pack.live || !pack.standIn ? outboundHref('pack') : outboundHref(pack.standIn)
}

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
  const router = useRouter()
  const search = useSearchParams()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const canPick = authStatus !== 'authed' || has('inventory.adjust')
  const narrow = useNarrow()

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parsePickParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: PickParams) => PickParams) => {
    router.replace(`${PICK_PATH}${serializePickParams(update(stateRef.current), queryRef.current)}`, { scroll: false })
  }, [router])

  // ── Reads: both lists (each tab's count) and the batch counts, in one go ──
  const [reads, setReads] = useState<Reads>(NOTHING_READ)
  const [reading, setReading] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setReading(true)
    try {
      const [toPick, picked, batches] = await Promise.all([
        readJson<PickListAnswer>(`/api/fulfillment/pick-list?${pickApiQuery('to-pick')}`, controller.signal),
        readJson<PickListAnswer>(`/api/fulfillment/pick-list?${pickApiQuery('picked')}`, controller.signal),
        readJson<PickBatchCountsAnswer>(`/api/fulfillment/pick-batches?${PICK_BATCH_COUNT_QUERY}`, controller.signal),
      ])
      if (controller.signal.aborted) return
      setReads((prev) => ({ toPick: keep(prev.toPick, toPick), picked: keep(prev.picked, picked), batches: keep(prev.batches, batches) }))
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
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: searchDraft })), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [searchDraft, setState])
  const rows = useMemo(() => searchLines(allRows, searchDraft), [allRows, searchDraft])

  // ── Grid ──
  const apiRef = useRef<GridApi<PickLine> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const columnDefs = useMemo(() => pickColumns(), [])
  const showWarehouse = showsWarehouse(warehouses)
  const ctxRef = useRef<PickGridContext>({ orderLink: () => '', showBatch: true })
  ctxRef.current = {
    orderLink: (orderId) => orderHref(`${PICK_PATH}${query ? `?${query}` : ''}`, orderId),
    showBatch: onToPick,
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const [pager, setPager] = useState({ page: 1, pageCount: 1, pageSize: 50 })
  const readPager = useCallback((api: GridApi<PickLine>) => {
    setPager({ page: api.paginationGetCurrentPage() + 1, pageCount: Math.max(1, api.paginationGetTotalPages()), pageSize: api.paginationGetPageSize() })
  }, [])
  const onGridReady = useCallback((e: GridReadyEvent<PickLine>) => {
    apiRef.current = e.api
    readPager(e.api)
  }, [readPager])
  useEffect(() => { liveApi()?.setColumnsVisible(['warehouse'], showWarehouse) }, [showWarehouse, liveApi, rows])

  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<PickLine>['onSelectionChanged']>>((e) => {
    setTicked(new Set(e.api.getSelectedRows().map((r) => r.key)))
  }, [])
  const clearTicks = useCallback(() => { liveApi()?.deselectAll(); setTicked(new Set()) }, [liveApi])
  // Another tab or warehouse is another list: nothing stays ticked from the old one.
  useEffect(() => { clearTicks() }, [state.tab, state.warehouse, clearTicks])

  const toggleRow = useCallback((key: string) => {
    const node = liveApi()?.getRowNode(key)
    node?.setSelected(!node.isSelected())
  }, [liveApi])
  // A tap anywhere on the row ticks it (a big target for a glove or a thumb); a link or button in it still works.
  const onRowClicked = useCallback<NonNullable<NexusGridProps<PickLine>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, .ag-selection-checkbox')) return
    if (e.data) toggleRow(e.data.key)
  }, [toggleRow])

  // ── Mark picked (the ticked rows) and Mark all ──
  const plan = useMemo(() => shipmentsToMark(warehouses, ticked), [warehouses, ticked])
  const everyShipment = useMemo(() => allShipments(warehouses), [warehouses])
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [floorTicked, setFloorTicked] = useState<ReadonlySet<string>>(new Set())
  const [scanNote, setScanNote] = useState<{ tone: 'success' | 'danger'; words: string } | null>(null)
  const send = useCallback(async (shipments: readonly PickShipment[], waiting: number, all: boolean) => {
    if (shipments.length === 0 || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    let done = 0
    const failures: { orderRef: string; reason: string }[] = []
    try {
      // One call per shipment, one after the other: the API moves each through the state table on its own.
      for (const shipment of shipments) {
        try {
          const res = await fetch(`${getBackendUrl()}/api/fulfillment/pick-list/${shipment.shipmentId}/picked`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
          })
          if (res.ok) done += 1
          else failures.push({ orderRef: shipment.orderRef, reason: await readRefusal(res, 'mark it picked') })
        } catch (e) {
          failures.push({ orderRef: shipment.orderRef, reason: e instanceof Error ? e.message : 'no answer' })
        }
      }
      const words = markResultWords(done, failures, waiting, all)
      toast(words.words, words.tone)
      if (done > 0) emitInvalidation({ type: 'shipment.updated', meta: { count: done } })
      clearTicks()
      setFloorTicked(new Set())
      void load()
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [toast, clearTicks, load])
  const markTicked = useCallback(() => { void send(plan.complete, plan.partial.length, false) }, [send, plan])
  const markAll = useCallback(() => { void send(everyShipment, 0, true) }, [send, everyShipment])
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
    let index = cell ? cell.rowIndex + by : 0
    // Skip the shipments rows under an open row: j / k walk the bins.
    while (index >= 0 && index < count && !api.getDisplayedRowAtIndex(index)?.data?.key) index += by < 0 ? -1 : 1
    index = Math.max(0, Math.min(count - 1, index))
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
  const hints = useGridShortcuts(hostRef, shortcuts, { enabled: !narrow })
  const keyHints = useMemo(() => [...hints, ...(onToPick ? PICK_GESTURE_HINTS : [])], [hints, onToPick])

  // ── Words ──
  const tabs = useMemo(() => pickTabs({ toPick: reads.toPick.data, picked: reads.picked.data, batches: reads.batches.data }).map((t) => ({
    id: t.id, label: t.title ? <span title={t.title}>{t.label}</span> : t.label, count: t.count,
  })), [reads])
  const def = pickTabDef(listTab)
  const listWords = totalsWords(rows, warehouses)
  const count = onToPick && ticked.size ? tickedWords(ticked.size, rows.length, plan.complete.length) : listWords
  const noRowsParams = useMemo(() => ({
    title: 'No row matches',
    message: 'Clear the search to see the whole walk list.',
    action: { label: 'Clear search', onClick: () => setSearchDraft('') },
  }), [])

  const truncated = isTruncated(answer)
  const notices = (
    <>
      {current.error && answer && (
        <Banner tone="danger" title="The pick list could not be refreshed" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
          {current.error} The rows below are from the last read.
        </Banner>
      )}
      {truncated && (
        <Banner tone="warning" title={`Showing the oldest ${PICK_LIMIT} shipments`}>
          Pick these first; the newer ones show once these move on.
        </Banner>
      )}
    </>
  )

  const shipQueueLink = <Button asChild size="sm"><Link href={outboundHref('shipQueue')}>Open the ship queue</Link></Button>
  const errorCard = (
    <GridCard>
      <EmptyState
        icon={<AlertTriangle size={20} aria-hidden />}
        title="The pick list could not be read"
        description={`${current.error ?? ''} Nothing changed.`.trim()}
        action={<Button size="sm" onClick={() => void load()}>Try again</Button>}
      />
    </GridCard>
  )
  const loadingCard = <GridCard><GridLoadingOverlay rows={5} /></GridCard>

  // ── Phone: the floor walk (To pick) ──
  if (narrow) {
    const floorLines = allRows
    const onScan = (code: string) => {
      const hit = scanTick(floorLines, floorTicked, code)
      if (hit.kind === 'ticked') setFloorTicked((t) => new Set(t).add(hit.key))
      setScanNote({ tone: hit.kind === 'ticked' ? 'success' : 'danger', words: hit.words })
    }
    return (
      <OutboundFrame kind="sheet" title="Pick lists">
        <div className={s.phone}>
          {(current.error && answer) || truncated ? <div className={s.phoneNotices}>{notices}</div> : null}
          {failed ? <div className={s.phoneNotices}>{errorCard}</div> : !answer ? <div className={s.phoneNotices}>{loadingCard}</div> : allRows.length === 0 ? (
            <div className={s.phoneNotices}>
              <GridCard>
                <EmptyState icon={<Inbox size={20} aria-hidden />} title={PICK_TABS[0].empty} description={PICK_TABS[0].emptyHint} action={shipQueueLink} />
              </GridCard>
            </div>
          ) : (
            <PickFloor
              title={phoneTitle(warehouses)}
              lines={floorLines}
              ticked={floorTicked}
              note={scanNote}
              onScan={onScan}
              onToggle={(key) => setFloorTicked((t) => { const n = new Set(t); if (n.has(key)) n.delete(key); else n.add(key); return n })}
              markAllLabel={markAllWord(everyShipment.length)}
              markAllHeld={allHeld}
              onMarkAll={markAll}
              onPack={() => router.push(packHomeHref())}
            />
          )}
        </div>
      </OutboundFrame>
    )
  }

  // ── Desktop ──
  const bulk = onToPick && ticked.size > 0 ? (
    <GridSelectionActions>
      <Button size="sm" variant="primary" onClick={markTicked} heldReason={held}>
        <CheckCircle2 size={13} aria-hidden /> <SelectionLabel>{markWord(plan.complete.length)}</SelectionLabel>
      </Button>
      <Button size="sm" variant="link" onClick={clearTicks}>Clear</Button>
    </GridSelectionActions>
  ) : null
  const markAllButton = onToPick && ticked.size === 0 && everyShipment.length > 0 ? (
    <Button size="sm" variant="primary" onClick={markAll} heldReason={allHeld} title={allHeld ? undefined : MARK_ALL_TITLE}>
      <ListChecks size={13} aria-hidden /> {markAllWord(everyShipment.length)}
    </Button>
  ) : null

  let card
  if (onBatches) {
    card = (
      <GridCard>
        <EmptyState
          icon={<ClipboardList size={20} aria-hidden />}
          title="Batches"
          description="The batch list, New batch and each batch's page come with the next build step (ov2/pick-batches)."
        />
      </GridCard>
    )
  } else if (failed) {
    card = errorCard
  } else if (!answer) {
    card = loadingCard
  } else if (allRows.length === 0) {
    card = (
      <GridCard toolbar={<GridToolbar count="0 rows" />}>
        <EmptyState icon={<Inbox size={20} aria-hidden />} title={def.empty} description={def.emptyHint} action={shipQueueLink} />
      </GridCard>
    )
  } else {
    card = (
      <GridCard
        toolbar={(
          <GridToolbar count={count} right={markAllButton}>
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
        footer={(
          <GridPager
            page={pager.page}
            pageCount={pager.pageCount}
            pageSize={pager.pageSize}
            onPage={(n) => liveApi()?.paginationGoToPage(n - 1)}
            onPageSize={(n) => { liveApi()?.setGridOption('paginationPageSize', n); liveApi()?.paginationGoToPage(0) }}
            // TODO(ov2/ds-pager-count): the board puts the count right of the grow, before the page buttons; GridPager has
            // no slot there yet, so it sits after the key hint.
            left={<><GridKeyHint placement="pager" hints={keyHints} /><span className={s.muted}>{listWords}</span></>}
          />
        )}
      >
        <NexusGrid<PickLine>
          key={listTab}
          domLayout="autoHeight"
          rows="media"
          rowData={rows}
          getRowId={ROW_ID}
          columnDefs={columnDefs}
          defaultColDef={PICK_DEFAULT_COLDEF}
          context={context}
          rowSelection={onToPick ? SELECTION : undefined}
          masterDetail
          isRowMaster={IS_MASTER}
          detailCellRenderer={ShipmentsDetail}
          detailRowAutoHeight
          pagination
          paginationPageSize={pager.pageSize}
          suppressPaginationPanel
          onPaginationChanged={(e) => readPager(e.api)}
          noRowsOverlayComponent={GridNoRowsOverlay}
          noRowsOverlayComponentParams={noRowsParams}
          suppressCellFocus={false}
          onGridReady={onGridReady}
          onSelectionChanged={onSelectionChanged}
          onRowClicked={onToPick ? onRowClicked : undefined}
        />
      </GridCard>
    )
  }

  return (
    <OutboundFrame
      kind="sheet"
      title="Pick lists"
      subtitle="Walk the bins once: every shipment's units on one list"
      actions={(
        <>
          <Button size="sm" onClick={() => window.print()} heldReason={onBatches || allRows.length === 0 ? 'Nothing to print' : undefined}>
            <Printer size={13} aria-hidden /> Print
          </Button>
          <Button size="sm" onClick={() => void load()} heldReason={reading ? 'Reading…' : undefined}>
            <RefreshCw size={13} aria-hidden /> Refresh
          </Button>
        </>
      )}
    >
      <div ref={hostRef} className={s.page}>
        {!onBatches && notices}
        <div className={s.noPrint}>
          <Tabs ariaLabel="Pick lists" tabs={tabs} active={state.tab} onChange={setTab} overflow="scroll" />
        </div>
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
        <p className={s.printOnly}>{def.label} · {listWords} · printed {new Date().toLocaleString('en-GB')}</p>
        {card}
      </div>
    </OutboundFrame>
  )
}
