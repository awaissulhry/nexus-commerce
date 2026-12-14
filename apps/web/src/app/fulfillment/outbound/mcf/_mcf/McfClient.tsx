'use client'

/**
 * Outbound › MCF orders (`/fulfillment/outbound/mcf`, plan U10; boards O27McfOrders, O27McfOrdersPhone): orders from
 * Shopify, eBay or Etsy that Amazon ships from FBA stock (Multi-Channel Fulfilment). Replaces `/fulfillment/stock/mcf`.
 *
 *   Above the card   the notice of the last action, the read-failed notice, the tabs All · Active · Complete · Cancelled
 *   Card (GridCard)  the count and "Amazon is read every 15 minutes", or the ticked rows' Sync n · Cancel n… and Clear;
 *                    a row's Sync (a read of the order at Amazon) and Cancel…; the pager with the ONE key hint
 *   Phone (< 720 px) the DS card list (`McfCards`), no Refresh, no key hint
 *
 * Cancel asks once with the count ("Cancel 2 MCF orders at Amazon?") and posts each order with its own Idempotency-Key
 * (`sendCommand`): an order whose answer was lost keeps its key, so pressing again cannot cancel it twice. Sync is a read
 * at Amazon and is not keyed. The list reads itself every 2 minutes and when the window gets the focus; the cron reads
 * Amazon every 15 minutes. `?tab=` holds the tab, `?order=` opens the order popup (OrderModalHost).
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { AlertTriangle, Ban, PackageOpen, RefreshCw, Search, SearchX } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { AsOf, Banner, Countdown, EmptyState, Field, Tabs, useNarrow } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import { useCardList } from '@/design-system/grid/card-list'
import {
  GridCard, GridLoadingOverlay, GridSearchSlot, GridSelectionActions, GridSheetFooter, IdentityCell, NexusGrid, SelectionLabel, gridSelection,
  useGridShortcuts, type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Textarea, Tooltip } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, sendCommand } from '@/lib/command-key'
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
  MCF_SORT_OPTIONS, MCF_TABS, POLL_MS, READ_EVERY, READ_EVERY_MS, channelOptions, filterMcfRows, mcfFiltersOn, newestRead, parseMcfFilters, withMcfFilters,
  type McfFilters, parseStatusGroup, rowsOfGroup, statusSegments, statusSummary, tabCount, withStatusGroup,
  type McfCounts, type StatusGroup, cancelNotice, cancelOutcome, cancelWords, countWords, emptyWords, keyHints, listQuery, mcfCount, mcfRowView,
  parseMcfTab, refreshedNotice, syncNotice, withMcfTab, type McfAnswer, type McfRowView, type McfTab, type Notice, type RowOutcome,
  type CancelAnswer,
} from './mcfModel'
import { McfCards, type McfVerbs } from './McfCards'
import { StatusCell, TrackDot } from './McfParts'
import s from './mcf.module.css'

const MCF_PATH = outboundHref('mcf')
const API = '/api/stock/mcf'
const ROW_ID: NonNullable<NexusGridProps<McfRowView>['getRowId']> = (p) => p.data.id

type Cell = ICellRendererParams<McfRowView> & { verbs: RefObject<McfVerbs> }

const OrderCell = memo(function OrderCell({ data, verbs }: Cell) {
  if (!data || !verbs.current) return null
  const tags = <span className={s.tags}><OrderTags channel={data.channel} fulfilment="MCF" prime={data.prime} business={data.business} hideChannel /></span>
  const number = <Link href={verbs.current.orderLink(data)} className="nds-cell-title-link" onClick={(e) => e.stopPropagation()}>{data.orderNumber}</Link>
  return <IdentityCell noImage title={<>{number}{tags}</>} sub={<span>{data.buyer}</span>} />
})

const ItemsCell = memo(function ItemsCell({ data }: Cell) {
  return data ? <OrderLine lines={data.lines} /> : null
})

const RefCell = memo(function RefCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={<span className="nds-cell-sku">{data.ref}</span>} sub={<TrackDot row={data} />} />
})

function ActionCell({ data, verbs }: Cell) {
  const v = verbs.current
  if (!data || !v) return null
  const syncHeld = v.heldReason ?? (v.syncing.has(data.id) ? 'Reading from Amazon…' : null)
  const sync = (
    <Button size="sm" aria-label={`Sync ${data.orderNumber} from Amazon`} onClick={() => v.sync(data)} heldReason={syncHeld}>
      <RefreshCw size={13} aria-hidden />
    </Button>
  )
  return (
    <span className={s.actions}>
      {syncHeld ? sync : <Tooltip label="Read this order from Amazon now" portal>{sync}</Tooltip>}
      {data.canCancel && <Button size="sm" variant="danger-outline" onClick={() => v.cancel(data)} heldReason={v.heldReason}>Cancel…</Button>}
    </span>
  )
}

export function mcfColumns(verbs: RefObject<McfVerbs>): ColDef<McfRowView>[] {
  const params = { verbs }
  const col = (c: ColDef<McfRowView>): ColDef<McfRowView> => ({ sortable: false, suppressHeaderMenuButton: true, cellRendererParams: params, ...c })
  // Visual pass: the step line needs ~330 px; the rest give room so Action fits at 1440 without a scroll.
  return [
    col({ colId: 'order', headerName: 'Order', field: 'orderNumber', cellRenderer: OrderCell, minWidth: 160, flex: 0.8, lockPosition: 'left' }),
    col({ colId: 'channel', headerName: 'Channel', field: 'chmk', minWidth: 90, width: 90 }),
    // Audit V: Items cut the SKU ("GALE-JKT-BLK…") while Status had ~150 px spare; Status gives it.
    col({ colId: 'status', headerName: 'Status', valueGetter: (p) => p.data?.status.label ?? '', cellRenderer: StatusCell, minWidth: 330, flex: 1.5 }),
    col({ colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.lines[0]?.sku ?? '', cellRenderer: ItemsCell, minWidth: 260, flex: 1.4 }),
    col({ colId: 'created', headerName: 'Created', field: 'created', minWidth: 140, width: 140, cellClass: 'nds-cell-date' }),
    col({ colId: 'ref', headerName: 'Amazon ref', field: 'ref', cellRenderer: RefCell, minWidth: 150, flex: 0.7 }),
    col({ colId: 'action', headerName: 'Action', cellRenderer: ActionCell, minWidth: 150, width: 150, resizable: false }),
  ]
}

async function readError(res: Response): Promise<string> {
  const body = await res.json().catch(() => null) as { error?: string } | null
  return body?.error ?? `Nexus answered ${res.status}.`
}

interface Loaded { tab: McfTab; rows: McfAnswer['shipments'] | null; error: string | null }

export default function McfClient() {
  const router = useRouter()
  const search = useSearchParams()
  const { status: authStatus, has } = useAuth()
  // The API checks inventory.adjust for every write under /api/stock.
  const held = authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust inventory', 'sync or cancel MCF orders')

  const query = search?.toString() ?? ''
  const tab = parseMcfTab(query)
  const queryRef = useRef(query)
  queryRef.current = query
  const setTab = useCallback((id: string) => {
    router.replace(`${MCF_PATH}${withMcfTab(queryRef.current, id as McfTab)}`, { scroll: false })
  }, [router])

  // ── The read ──
  const [list, setList] = useState<Loaded | null>(null)
  const [reading, setReading] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [counts, setCounts] = useState<McfCounts | null>(null)
  const tabRef = useRef(tab)
  tabRef.current = tab
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async (): Promise<boolean> => {
    const t = tabRef.current
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setReading(true)
    try {
      const res = await fetch(`${getBackendUrl()}${API}?${listQuery(t)}`, { cache: 'no-store', signal: controller.signal })
      const error = res.ok ? null : res.status === 403 ? needsPermission('View inventory', 'see MCF orders') : await readError(res)
      const body = res.ok ? await res.json() as McfAnswer : null
      const rows = body ? body.shipments ?? [] : null
      if (controller.signal.aborted) return false
      if (body?.counts) setCounts(body.counts)
      // A failed refresh keeps the rows it has (and says so).
      setList((prev) => (error && prev?.tab === t && prev.rows ? { ...prev, error } : { tab: t, rows, error }))
      return !error
    } catch (e) {
      if (controller.signal.aborted) return false
      const error = e instanceof Error ? e.message : 'The list did not answer.'
      setList((prev) => (prev?.tab === t && prev.rows ? { ...prev, error } : { tab: t, rows: null, error }))
      return false
    } finally {
      if (abort.current === controller) setReading(false)
    }
  }, [])
  useEffect(() => { void load() }, [tab, load])
  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => {
    const timer = window.setInterval(() => { void load() }, POLL_MS)
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [load])
  const refresh = useCallback(async () => { if (await load()) setNotice(refreshedNotice(Date.now())) }, [load])

  const current = list && list.tab === tab ? list : null
  const answered = !!current?.rows
  const failed = !!current?.error && !answered
  // Board O27: a status on the bar filters the rows (`?status=`); a tab that cannot hold it gives way to All.
  const group = parseStatusGroup(query)
  const setGroup = useCallback((g: string | null) => {
    router.replace(`${MCF_PATH}${withStatusGroup(queryRef.current, g as StatusGroup | null, parseMcfTab(queryRef.current))}`, { scroll: false })
  }, [router])
  // R-V10 (board V02): search · Channel ▾ · Sort · Clear, in the address (`?q=`, `?channel=`, `?sort=`).
  const filters = useMemo(() => parseMcfFilters(query), [query])
  const setFilters = useCallback((next: (f: McfFilters) => McfFilters) => {
    router.replace(`${MCF_PATH}${withMcfFilters(queryRef.current, next(parseMcfFilters(queryRef.current)))}`, { scroll: false })
  }, [router])
  const [searchDraft, setSearchDraft] = useState(filters.q)
  useEffect(() => {
    if (searchDraft.trim() === filters.q.trim()) return
    const timer = window.setTimeout(() => setFilters((f) => ({ ...f, q: searchDraft })), 250)
    return () => window.clearTimeout(timer)
  }, [searchDraft, filters.q, setFilters])
  const views = useMemo(() => {
    const now = Date.now()
    return rowsOfGroup((current?.rows ?? []).map((r) => mcfRowView(r, now)), group)
  }, [current, group])
  const rows = useMemo(() => filterMcfRows(views, filters), [views, filters])
  const filtersOn = mcfFiltersOn(filters)
  const clearFilters = useCallback(() => { setSearchDraft(''); setFilters((f) => ({ ...f, q: '', channel: [] })) }, [setFilters])
  const lastRead = useMemo(() => newestRead(current?.rows ?? []), [current])

  // ── Grid and ticks ──
  const apiRef = useRef<GridApi<McfRowView> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const narrow = useNarrow()
  const phone = useCardList()
  const onGridReady = useCallback((e: GridReadyEvent<McfRowView>) => { apiRef.current = e.api }, [])
  const selection = useMemo(() => gridSelection<McfRowView>({ selectAll: 'currentPage' }) as NexusGridProps<McfRowView>['rowSelection'], [])
  const [ticked, setTicked] = useState<McfRowView[]>([])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<McfRowView>['onSelectionChanged']>>((e) => setTicked(e.api.getSelectedRows()), [])
  const clearTicks = useCallback(() => { liveApi()?.deselectAll(); setTicked([]) }, [liveApi])
  // A re-read keeps the ticks AG kept (same ids) and drops the rest: the toolbar counts what is ticked now.
  const onRowDataUpdated = useCallback<NonNullable<NexusGridProps<McfRowView>['onRowDataUpdated']>>((e) => setTicked(e.api.getSelectedRows()), [])
  useEffect(() => { clearTicks() }, [tab, clearTicks])

  // ── Sync: a read at Amazon, one order after the other ──
  const [syncing, setSyncing] = useState<ReadonlySet<string>>(new Set())
  const sync = useCallback(async (targets: McfRowView[]) => {
    const todo = targets.filter((r) => !syncing.has(r.id))
    if (!todo.length || held) return
    setSyncing((prev) => new Set([...prev, ...todo.map((r) => r.id)]))
    const outcomes: RowOutcome[] = []
    for (const r of todo) {
      try {
        const res = await fetch(`${getBackendUrl()}${API}/${encodeURIComponent(r.id)}/sync`, { method: 'POST' })
        const body = await res.json().catch(() => null) as { status?: string; changed?: boolean; error?: string } | null
        outcomes.push(res.ok && body?.status
          ? { id: r.id, ref: r.ref, kind: 'ok', status: body.status, changed: !!body.changed }
          : { id: r.id, ref: r.ref, kind: 'refused', reason: body?.error ?? `Nexus answered ${res.status}.` })
      } catch (e) {
        outcomes.push({ id: r.id, ref: r.ref, kind: 'unknown', reason: e instanceof Error ? e.message : 'No answer.' })
      }
    }
    setSyncing((prev) => { const next = new Set(prev); todo.forEach((r) => next.delete(r.id)); return next })
    setNotice(syncNotice(outcomes))
    clearTicks()
    void load()
  }, [syncing, held, clearTicks, load])

  // ── Cancel at Amazon: ask once with the count, then each order with its own key ──
  const [ask, setAsk] = useState<McfRowView[] | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  // A row's key AND the body it was sent with live until its outcome is known: the same order pressed again after a lost
  // answer sends the same key with the same reason (another reason under that key would be a mismatch, never a cancel).
  const pending = useRef(new Map<string, { slot: CommandKey; reason: string }>())
  // The reason an asked order already went out with: the field shows it and cannot change it.
  const [sentReason, setSentReason] = useState<string | null>(null)
  const askCancel = useCallback((targets: McfRowView[]) => {
    const rowsToCancel = targets.filter((r) => r.canCancel)
    if (!rowsToCancel.length || held) return
    const kept = rowsToCancel.map((r) => pending.current.get(r.id)).find((p) => !!p)
    setSentReason(kept ? kept.reason : null)
    setReason(kept ? kept.reason : '')
    setAsk(rowsToCancel)
  }, [held])
  const focusAfterCancel = useCallback((id: string) => {
    window.setTimeout(() => {
      const api = liveApi()
      const count = api?.getDisplayedRowCount() ?? 0
      if (api && count > 0) {
        const index = Math.min(count - 1, Math.max(0, api.getRowNode(id)?.rowIndex ?? 0))
        api.ensureIndexVisible(index)
        api.setFocusedCell(index, 'order')
        return
      }
      // No grid row left (the tab emptied, or the phone cards): the selected tab, never the page body.
      hostRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
    }, 0)
  }, [liveApi])
  const confirmCancel = useCallback(async () => {
    if (!ask || busy) return
    setBusy(true)
    const outcomes: RowOutcome[] = []
    for (const r of ask) {
      const kept = pending.current.get(r.id)
      const entry = kept ?? { slot: new CommandKey(), reason: reason.trim() }
      pending.current.set(r.id, entry)
      const body = JSON.stringify(entry.reason ? { reason: entry.reason } : {})
      let answer: CancelAnswer
      try {
        const sent = await sendCommand<CancelAnswer['body']>(
          entry.slot, `${getBackendUrl()}/api/stock/mcf/${encodeURIComponent(r.id)}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body },
        )
        answer = { status: sent.response.status, body: sent.body, conflict: sent.conflict }
      } catch (e) {
        answer = { status: 0, body: null, conflict: null, thrown: e instanceof Error ? e.message : 'No answer.' }
      }
      const { outcome, keepKey } = cancelOutcome(r, answer)
      if (!keepKey) pending.current.delete(r.id)
      outcomes.push(outcome)
    }
    setNotice(cancelNotice(outcomes, ask))
    setBusy(false)
    setAsk(null)
    setSentReason(null)
    clearTicks()
    await load()
    focusAfterCancel(ask[0].id)
  }, [ask, busy, reason, clearTicks, load, focusAfterCancel])
  const words = useMemo(() => (ask ? cancelWords(ask) : null), [ask])

  // ── Row verbs (read by the cells through a ref) ──
  const orderLink = useCallback((row: McfRowView) => orderHref(`${MCF_PATH}${withMcfTab(queryRef.current, tabRef.current)}`, row.orderId), [])
  const verbsRef = useRef<McfVerbs>({ sync: () => {}, cancel: () => {}, orderLink, heldReason: held, syncing })
  verbsRef.current = { sync: (row) => void sync([row]), cancel: (row) => askCancel([row]), orderLink, heldReason: held, syncing }
  const columnDefs = useMemo(() => mcfColumns(verbsRef), [])
  useEffect(() => { liveApi()?.refreshCells({ columns: ['action'], force: true }) }, [held, syncing, liveApi])

  // ── Keys (the ONE info icon by the pager lists them) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const focusedRow = useCallback((): McfRowView | null => {
    const api = liveApi()
    const cell = api?.getFocusedCell()
    return cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data ?? null : null
  }, [liveApi])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    const count = api?.getDisplayedRowCount() ?? 0
    if (!api || count === 0) return
    const cell = api.getFocusedCell()
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'order')
  }, [liveApi])
  const shortcuts: GridShortcut[] = [
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'x', label: 'Tick the row', run: () => { const r = focusedRow(); const node = r ? liveApi()?.getRowNode(r.id) : null; node?.setSelected(!node.isSelected()) } },
    { key: 's', label: 'Sync', disabled: !!held, run: () => void sync(ticked.length ? ticked : [focusedRow()].filter((x): x is McfRowView => !!x)) },
    ...MCF_TABS.map((t) => ({ key: t.key, label: t.label, run: () => setTab(t.id) })),
    { key: 'Escape', label: 'Clear the ticks', run: clearTicks },
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !ask, fromPage: true })

  // ── Toolbar, cards, states ──
  const cancellable = ticked.filter((r) => r.canCancel)
  const count = ticked.length ? <>Selected <b>{ticked.length}</b> of {rows.length}</> : answered ? countWords(rows.length) : 'MCF orders'
  const bulk = ticked.length > 0 ? (
    <GridSelectionActions>
      <Button size="sm" onClick={() => void sync(ticked)} heldReason={held}>
        <RefreshCw size={13} aria-hidden /> <SelectionLabel>Sync {ticked.length}</SelectionLabel>
      </Button>
      <Button size="sm" variant="danger-outline" onClick={() => askCancel(ticked)}
        heldReason={held ?? (cancellable.length ? null : 'Amazon has finished or cancelled every ticked order')}>
        <Ban size={13} aria-hidden /> <SelectionLabel>Cancel {cancellable.length || ticked.length}…</SelectionLabel>
      </Button>
    </GridSelectionActions>
  ) : null
  const dimensions = useMemo<FilterDimension[]>(() => [
    { key: 'channel', label: 'Channel', kind: 'multiselect', options: channelOptions(views), value: filters.channel, onChange: (next) => setFilters((f) => ({ ...f, channel: next })) },
  ], [views, filters.channel, setFilters])
  const sortChip = {
    options: MCF_SORT_OPTIONS.map((o) => ({ ...o })),
    value: filters.sort,
    onChange: (v: string) => setFilters((f) => ({ ...f, sort: v === 'oldest' ? 'oldest' : 'newest' })),
  }
  const searchInput = (
    <Input
      type="search"
      size="sm"
      touch={phone}
      aria-label="Search order, buyer, Amazon ref, SKU or tracking"
      placeholder={phone ? 'Search' : 'Search order, buyer, ref or SKU'}
      leadingIcon={<Search size={13} aria-hidden />}
      value={searchDraft}
      onChange={(e) => setSearchDraft(e.target.value)}
      fieldClassName={phone ? s.phoneSearch : undefined}
    />
  )
  const filterBar = <FilterBar layout="chips" dimensions={dimensions} sort={sortChip} onClear={clearFilters} activeCount={filtersOn} />
  const empty = emptyWords(tab)
  const failedCard = (
    <EmptyState icon={<AlertTriangle size={20} aria-hidden />} title="Could not read the MCF orders" description={current?.error ?? 'Try again in a moment.'}
      action={<Button size="sm" onClick={() => void load()}>Try again</Button>} />
  )
  const emptyCard = filtersOn && views.length > 0
    ? <EmptyState icon={<SearchX size={20} aria-hidden />} title="No MCF order matches" description="Clear the filters to see every order in this tab." action={<Button size="sm" onClick={clearFilters}>Clear filters</Button>} />
    : <EmptyState icon={<PackageOpen size={20} aria-hidden />} title={empty.title} description={empty.message} />
  const tabs = useMemo(() => MCF_TABS.map((t) => ({ id: t.id, label: t.label, count: tabCount(t.id, counts) })), [counts])
  // "Read from Amazon 6 min ago · next read in 9 min": the newest read in the rows, the cron's next one 15 min after it.
  const freshness = lastRead ? (
    <span className={s.muted}>
      Read from Amazon <AsOf at={lastRead} kind="event" /> · <Countdown to={Date.parse(lastRead) + READ_EVERY_MS} label={(left) => `next read in ${left}`} doneLabel="next read due now" announce={false} />
    </span>
  ) : <span className={s.muted}>{READ_EVERY}</span>
  const statusBar = counts ? (
    <StageBar
      label="MCF orders at Amazon by status"
      title="At Amazon"
      summary={statusSummary(counts)}
      noun="MCF orders"
      segments={statusSegments(counts)}
      selected={group}
      onSelect={setGroup}
      touch={phone}
    />
  ) : null

  return (
    <OutboundFrame
      kind="sheet"
      title="MCF orders"
      subtitle={phone ? 'Amazon ships these from FBA stock' : 'Orders from other channels that Amazon ships from FBA stock'}
      actions={phone ? undefined : (
        <Button size="sm" onClick={() => void refresh()} heldReason={reading ? 'Reading…' : undefined}>
          <RefreshCw size={13} aria-hidden /> Refresh
        </Button>
      )}
    >
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}><span className={s.wrap}>{notice.description}</span></Banner>}
          {current?.error && answered && (
            <Banner tone="danger" title="MCF orders could not be read" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
              {`${current.error} The rows below are from the last read.`}
            </Banner>
          )}
          {/* One tab look on every page (round 2, L3): the same bar at every width, 44 px tabs on a phone (AreaFrame phoneTouch). */}
          <Tabs ariaLabel="MCF orders" tabs={tabs} active={tab} onChange={setTab} overflow="scroll" />
          {statusBar}
        </div>
        <div className={phone ? s.card : s.sheet}>
          {phone ? (
            <McfCards
              rows={failed ? [] : answered ? rows : null}
              count={answered ? <>{countWords(rows.length)}<br />{freshness}</> : undefined}
              state={failed ? failedCard : answered && rows.length === 0 ? emptyCard : null}
              verbs={verbsRef.current}
              search={searchInput}
              tools={filterBar}
            />
          ) : (
            <GridCard
              dock
              toolbar={(
                <GridToolbar
                  count={count}
                  right={ticked.length > 0
                    ? <Button size="sm" variant="quiet" onClick={clearTicks}>Clear</Button>
                    : freshness}
                >
                  {bulk ?? (
                    <>
                      <GridSearchSlot>{searchInput}</GridSearchSlot>
                      {filterBar}
                    </>
                  )}
                </GridToolbar>
              )}
              // The DS's one sheet footer (round 2, L2): the count and the `?` (one read, no pages).
              footer={<GridSheetFooter count={answered ? mcfCount(rows.length) : null} hints={narrow ? null : keyHints(!held)} touch={narrow} />}
            >
              {failed ? failedCard : !answered ? <GridLoadingOverlay rows={5} /> : rows.length === 0 ? emptyCard : (
                <NexusGrid<McfRowView>
                  key={tab}
                  fill
                  rows="media"
                  density="compact"
                  rowData={rows}
                  getRowId={ROW_ID}
                  columnDefs={columnDefs}
                  rowSelection={selection}
                  suppressCellFocus={false}
                  onGridReady={onGridReady}
                  onSelectionChanged={onSelectionChanged}
                  onRowDataUpdated={onRowDataUpdated}
                />
              )}
            </GridCard>
          )}
        </div>
      </div>
      <CountConfirm
        open={!!ask}
        verb="cancel"
        count={ask?.length ?? 0}
        noun={{ one: 'MCF order', other: 'MCF orders' }}
        title={words?.title}
        confirmLabel={words?.confirm}
        cancelLabel="Keep it"
        subtitle={words?.subtitle}
        lines={words?.lines}
        asides={words?.asides}
        tone="danger"
        busy={busy}
        busyWords="Cancelling at Amazon…"
        body={(
          <div className={s.reason}>
            <Field label="Reason (optional)" hint={sentReason === null
              ? "Kept with the order in Nexus. Amazon's cancel takes no reason."
              : 'Sent with the earlier press, whose answer never came: it goes again as it was, so the order cannot be cancelled twice.'}>
              <Textarea rows={2} honourRows value={reason} readOnly={sentReason !== null} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
        )}
        onConfirm={() => void confirmCancel()}
        onCancel={() => { if (!busy) { setAsk(null); setSentReason(null) } }}
      />
    </OutboundFrame>
  )
}
