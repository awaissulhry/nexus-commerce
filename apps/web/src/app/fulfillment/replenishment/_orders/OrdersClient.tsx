'use client'

/**
 * Replenishment › Purchase orders: where is every order, and what is its next step?
 *
 *   Header     live note · Refresh · Import · Export · New purchase order (the ONE Order window)
 *   Above      numbers (open in each currency, on the way, late, received, invoices) · views · "Look at these prices"
 *   List       the server's page of rows; THE button of a row is its next step; ticks → the bar
 *   Windows    `?po=<id>&tab=` one order · `?new=1` New purchase order
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ArchiveRestore, Download, FileText, GitMerge, Plus, RotateCw, Search, Send, Trash2, Upload, UserRound } from 'lucide-react'
import { Banner, EmptyState, MetricStrip, Tabs, ToastProvider, useActionConfirm, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, NexusGrid, SelectionLabel, gridSelection, useGridState,
  type GridApi, type GridDensityName, type GridReadyEvent, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, LiveNote, type FilterDimension } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useTypedRange } from '@/lib/typed-range'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { PURGE_HELD, PURGE_PERMISSION } from '../../_lib/heldWords'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { ORDERS_API, fileUrl, openFile, request, wordsOf } from '../_buying/api'
import { withLock } from '@/app/_shared/hidden/Hidden'
import { amount, HIDDEN_WHY, longDay, nextButton, openBoxes, plural, sideBySide } from '../_buying/buyingWords'
import { DELETE_WORDS, deleteOrdersQuestion } from '../_buying/questions'
import { AnswerCell, DueCell, MailCell, StatePill } from '../_buying/cells'
import type { Board, OrderRow } from '../_buying/types'
import { NO_CREATE, useOrderActions } from '../_buying/useOrderActions'
import { useSupplierNames } from '../_buying/useSupplierNames'
import { ReplFrame } from '../_shell/ReplShell'
import { ImportOrders } from './ImportOrders'
import { useOldViewsOnce } from './oldViews'
import { CARD_COLUMNS, COLUMN_SPECS, DEFAULT_COLUMNS, orderColumns, type OrderVerbs } from './orderColumns'
import { boardUrl, clearFilters, EMPTY, filterCount, MAIL_CHOICES, ordersQuery, parseOrders, PO_PAGE, STATE_CHOICES, windowOf, withPo, type OrdersState, type OrdersView, type PoTab } from './ordersParams'
import { notSureWords } from './poWindowModel'
import { PoWindow } from './PoWindow'
import { PriceCheck } from './PriceCheck'
import { RepeatOrders } from './RepeatOrders'
import s from '../_buying/buying.module.css'

const HINTS = [{ keyLabel: '↑ ↓', label: 'move' }, { keyLabel: 'Enter', label: 'open the order' }, { keyLabel: 'Space', label: 'tick' }, { keyLabel: 'J / K', label: 'next, previous order in the window' }, { keyLabel: '/', label: 'search' }]
const SELECTION = gridSelection({ checkboxes: true } as never) as NexusGridProps<OrderRow>['rowSelection']
const ROW_ID = (r: { data: OrderRow }) => r.data.id
const VIEW_WORDS: Array<[OrdersView, string]> = [['to-send', 'To send'], ['with-supplier', 'With supplier'], ['late', 'Late'], ['on-the-way', 'On the way'], ['received', 'Received'], ['all', 'All'], ['repeat', 'Repeat orders'], ['trash', 'Trash']]
/** "November": the month before the one of the read. */
const lastMonth = (at: string) => { const d = new Date(at); return new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))) }

export function OrdersClient() {
  return <ToastProvider><Orders /></ToastProvider>
}

function Orders() {
  const router = useRouter()
  const query = useSearchParams()?.toString() ?? ''
  const state = useMemo(() => parseOrders(query), [query])
  const refs = useRef({ query, state }); refs.current = { query, state }
  const go = useCallback((next: string) => router.replace(`${PO_PAGE}?${next}`, { scroll: false }), [router])
  const setState = useCallback((fn: (s: OrdersState) => OrdersState) => go(ordersQuery(fn(refs.current.state), refs.current.query)), [go])
  const win = useMemo(() => windowOf(query), [query])
  const { toast } = useToast()
  const { ask: confirm, element: confirmWindow } = useActionConfirm(DELETE_WORDS)
  const narrow = useNarrow()
  const { status, has } = useAuth()
  const authed = status === 'authed'
  const mayCreate = authed && has('po.create')
  // Deleting for good is its own right; the server refuses it to everybody else.
  const noPurge = authed && has(PURGE_PERMISSION) ? null : PURGE_HELD

  const read = useAreaLive<Board>({ url: authed ? boardUrl(state) : null, stream: 'po', invalidationTypes: ['po.created', 'po.updated', 'po.transitioned', 'po.deleted', 'po.received', 'inbound.received', 'inbound.updated'] })
  // Another view or page is another address: the last board stays on screen while the new one is read.
  const [board, setBoard] = useState<Board | null>(null)
  useEffect(() => { if (read.data) setBoard(read.data) }, [read.data])
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => { setGone(new Set()) }, [read.updatedAt])
  const stale = !!board && state.view !== 'repeat' && board.view !== state.view
  const rows = useMemo(() => (stale ? [] : (board?.rows ?? []).filter((r) => !gone.has(r.id))), [board, gone, stale])
  const refresh = read.refresh

  const open = useCallback((id: string | null, tab?: PoTab) => (id ? go(withPo(refs.current.query, id, tab)) : go('view=all')), [go])
  const actions = useOrderActions({ onChanged: refresh, onOpen: open })
  const [ticked, setTicked] = useState<string[]>([])
  const apiRef = useRef<GridApi<OrderRow> | null>(null)
  const clearTicks = useCallback(() => { setTicked([]); apiRef.current?.deselectAll() }, [])
  // The options of the grid keep their identity: a new one at each render makes it work out its columns again.
  const onTicked = useCallback((e: { api: GridApi<OrderRow> }) => setTicked(e.api.getSelectedRows().map((r) => r.id)), [])
  const onKey = useCallback((e: { event?: Event | null; data?: OrderRow }) => { if ((e.event as KeyboardEvent | null)?.key === 'Enter' && e.data && !(e.event?.target as HTMLElement).closest('button, a, input')) open(e.data.id) }, [open])
  const onRow = useCallback((e: { event?: Event | null; data?: OrderRow }) => { const at = e.event?.target as HTMLElement | undefined; if (e.data && !at?.closest('button, a, input, .ag-selection-checkbox')) open(e.data.id) }, [open])
  useEffect(() => { clearTicks() }, [state.view, state.page, clearTicks])
  const picked = rows.filter((r) => ticked.includes(r.id))
  const [importing, setImporting] = useState(false)

  // "New purchase order" in the address (a link, the old `?create=1`): opens once, then the key goes.
  const { openOrder } = actions
  useEffect(() => {
    if (!win.fresh || !authed) return
    openOrder({ source: 'HAND', ...(win.freshSupplier ? { ask: { forSupplier: { supplierId: win.freshSupplier } }, title: 'New purchase order' } : {}) })
    go(withPo(refs.current.query, null))
  }, [win.fresh, win.freshSupplier, authed, openOrder, go])

  // ── the bar
  const toTrash = async (orders: OrderRow[]) => {
    const ids = orders.map((o) => o.id)
    setGone(new Set(ids)); clearTicks()
    try {
      // An order whose goods came in keeps its record: the server names those, and they stay in the list.
      const { refused = [] } = await request<{ refused?: Array<{ id: string; poNumber: string }> }>('POST', `${ORDERS_API}/bulk-soft-delete`, { ids })
      if (refused.length) { setGone(new Set()); toast(`${refused.map((r) => r.poNumber).slice(0, 3).join(', ')}${refused.length > 3 ? ` and ${refused.length - 3} more stay` : refused.length > 1 ? ' stay' : ' stays'}: goods of this order came in.`, 'danger', { duration: 9000 }) }
      if (ids.length > refused.length) toast(<span className={s.row}>{plural(ids.length - refused.length, 'draft')} in the trash. <Button size="sm" onClick={() => void request('POST', `${ORDERS_API}/bulk-restore`, { ids }).then(() => { toast('They are back', 'success'); refresh() }).catch((e) => toast(wordsOf(e), 'danger'))}>Undo</Button></span>, 'info', { duration: 10_000 })
    } catch (e) { setGone(new Set()); toast(wordsOf(e), 'danger', { duration: 8000 }) }
    refresh()
  }
  const restore = async (orders: OrderRow[]) => {
    try { await request('POST', `${ORDERS_API}/bulk-restore`, { ids: orders.map((o) => o.id) }); toast(`${plural(orders.length, 'order')} back in To send`, 'success') } catch (e) { toast(wordsOf(e), 'danger') }
    clearTicks(); refresh()
  }
  const deleteForGood = useCallback(async (orders: OrderRow[]) => {
    const yes = await confirm(deleteOrdersQuestion(orders.map((o) => o.number)))
    if (!yes) return
    try { await request('POST', `${ORDERS_API}/bulk-hard-delete`, { ids: orders.map((o) => o.id) }); toast('Deleted for good', 'success') } catch (e) { toast(wordsOf(e), 'danger', { duration: 8000 }) }
    setTicked([]); refresh()
  }, [confirm, toast, refresh])
  const merge = async (orders: OrderRow[]) => {
    try {
      const done = await request<{ newPoId: string; newPoNumber: string }>('POST', `${ORDERS_API}/bulk-merge`, { ids: orders.map((o) => o.id) })
      toast(`${plural(orders.length, 'draft')} are one order now: ${done.newPoNumber}`, 'success')
    } catch (e) { toast(wordsOf(e), 'danger', { duration: 8000 }) }
    clearTicks(); refresh()
  }
  const exportCsv = (orders?: OrderRow[]) => {
    const p = new URLSearchParams()
    if (orders?.length) p.set('ids', orders.map((o) => o.id).join(','))
    else for (const [k, v] of new URLSearchParams(boardUrl(state).split('?')[1])) if (k !== 'page' && k !== 'pageSize') p.set(k, v)
    window.open(fileUrl(`${ORDERS_API}/export.csv?${p}`), '_blank', 'noopener')
  }

  // ── search and filters
  const [q, setQ] = useState(state.q)
  useEffect(() => { setQ(state.q) }, [state.q])
  useEffect(() => { if (q === refs.current.state.q) return; const t = setTimeout(() => setState((x) => ({ ...x, q, page: 1 })), 250); return () => clearTimeout(t) }, [q, setState])
  const names = useSupplierNames({ enabled: authed, all: true })
  const suppliers = useMemo(() => names?.map((x) => ({ value: x.id, label: x.name })) ?? null, [names])
  const [places, setPlaces] = useState<Array<{ value: string; label: string }>>([])
  useEffect(() => { if (authed) void request<{ items?: Array<{ id: string; name: string; city: string | null }> }>('GET', '/api/fulfillment/warehouses').then((b) => setPlaces((b.items ?? []).map((w) => ({ value: w.id, label: w.name })))).catch(() => undefined) }, [authed])
  const currencies = [...new Set(['EUR', ...(board?.numbers.open ?? []).map((o) => o.currency), ...(state.currency ? [state.currency] : [])])]
  const set = (next: Partial<OrdersState>) => setState((x) => ({ ...x, ...next, page: 1 }))
  const euroOf = (cents: string) => (cents ? Number(cents) / 100 : null), centsText = (value: number | null) => (value === null ? '' : String(Math.round(value * 100)))
  const totalRange = useTypedRange({ min: euroOf(state.minCents), max: euroOf(state.maxCents) }, ({ min, max }) => set({ minCents: centsText(min), maxCents: centsText(max) }))
  // Three filters stand in the bar: with more, the chips broke into a second line at 1280 px. The others stand in "More".
  const dimensions: FilterDimension[] = [
    { key: 'supplier', label: 'Supplier', kind: 'multiselect', allLabel: 'All suppliers', options: suppliers ?? [], value: state.suppliers, onChange: (v) => set({ suppliers: v.length === suppliers?.length ? [] : v }), heldReason: suppliers ? null : 'Reading suppliers' },
    { key: 'place', label: 'Warehouse', kind: 'listbox', placeholder: 'All', options: [{ value: '', label: 'All warehouses' }, ...places], value: state.warehouse, onChange: (v) => set({ warehouse: v }) },
    { key: 'state', label: 'State', kind: 'multiselect', allLabel: 'All states', options: STATE_CHOICES, value: state.states, onChange: (v) => set({ states: v.length === STATE_CHOICES.length ? [] : v as OrdersState['states'] }) },
  ]
  const moreDimensions: FilterDimension[] = [
    { key: 'mail', label: 'Mail', kind: 'listbox', placeholder: 'All', options: [...MAIL_CHOICES], value: state.mail, onChange: (v) => set({ mail: v as OrdersState['mail'] }) },
    { key: 'currency', label: 'Currency', kind: 'listbox', placeholder: 'All', options: [{ value: '', label: 'All currencies' }, ...currencies.map((c) => ({ value: c, label: c }))], value: state.currency, onChange: (v) => set({ currency: v }) },
    { key: 'due', label: 'Due', kind: 'dateRange', from: state.dueFrom, to: state.dueTo, onChange: (dueFrom, dueTo) => set({ dueFrom, dueTo }) },
    { key: 'value', label: 'Total in euro', kind: 'range', ...totalRange },
  ]
  const active = filterCount(state)
  const clear = () => { setQ(''); setState(clearFilters) }

  // ── columns, own views (with the starred start view), density
  const bound = useRef(false)
  const landing = useRef(query)
  const restoring = useRef<'no' | 'first' | 'again'>('no')
  type Kept = Omit<OrdersState, 'page'>
  const gridState = useGridState<Kept>({
    surface: 'purchase-orders-v2', baseUrl: getBackendUrl(),
    getPageState: () => { const { page: _page, ...kept } = refs.current.state; return kept },
    // A link with words in it always wins over the starred view.
    applyPageState: (kept) => { if (restoring.current === 'again' || (restoring.current === 'first' && landing.current)) return; setState((x) => parseOrders(ordersQuery({ ...x, ...kept, page: 1 }))) },
    persistKeys: ['columnVisibility', 'columnOrder', 'columnSizing'],
  })
  useOldViewsOnce(getBackendUrl(), authed, gridState)
  const [shown, setShown] = useState<string[]>(DEFAULT_COLUMNS)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const verbs = useRef<OrderVerbs>(null as never)
  verbs.current = { run: actions.run, held: actions.held, open, deleteForGood: (o) => void deleteForGood(o), mayDelete: noPurge }
  const columns = useMemo(() => orderColumns(verbs), [])
  useEffect(() => { apiRef.current?.refreshCells({ force: true, columns: apiRef.current.getColumns()?.slice(-1).map((c) => c.getColId()) }) }, [actions.busy, mayCreate])
  const onGridReady = (e: GridReadyEvent<OrderRow>) => {
    apiRef.current = e.api
    restoring.current = bound.current ? 'again' : 'first'; bound.current = true
    try { gridState.bind(e.api) } finally { restoring.current = 'no' }
    setShown((e.api.getAllDisplayedColumns() ?? []).map((c) => c.getColId()).filter((id) => COLUMN_SPECS.some((c) => c.key === id)))
  }
  const onColumns = (next: string[]) => {
    setShown(next)
    apiRef.current?.applyColumnState({ state: [...next, ...COLUMN_SPECS.map((c) => c.key).filter((k) => !next.includes(k))].map((colId) => ({ colId, hide: !next.includes(colId) })), applyOrder: true })
  }

  // ── drawing
  const n = board?.numbers
  const counts = board?.counts
  const boxes = n && [
    ...(n.open.length ? openBoxes(n.open) : [{ label: 'Open in euro', value: amount(0), hint: 'no open order' }]),
    { label: 'On the way', value: plural(n.onTheWay.pieces, 'piece'), hint: `${plural(n.onTheWay.orders, 'order')}${n.onTheWay.next ? ` · next ${longDay(n.onTheWay.next)}` : ''}`, onClick: () => set({ view: 'on-the-way' }), active: state.view === 'on-the-way' },
    { label: 'Late', value: n.late.orders, hint: n.late.longest ? `longest ${plural(n.late.longestDays, 'day')}: ${n.late.longest.number}` : 'nothing is late', ...(n.late.orders ? { accent: 'var(--nds-danger)' } : {}), onClick: () => set({ view: 'late' }), active: state.view === 'late' },
    { label: 'Received this month', value: n.receivedThisMonth.byCurrency.length ? sideBySide(n.receivedThisMonth.byCurrency, 'whole') : amount(0, 'EUR', 'whole'), hint: `${plural(n.receivedThisMonth.orders, 'order')} · ${lastMonth(board!.readAt)}: ${n.receivedThisMonth.lastMonth}` },
    { label: 'Invoices to do', value: n.invoices.missing + n.invoices.differ, hint: `${n.invoices.missing} missing · ${n.invoices.differ} ${n.invoices.differ === 1 ? 'differs' : 'differ'}`, ...(n.invoices.missing + n.invoices.differ ? { accent: 'var(--nds-warning)' } : {}), onClick: () => set({ view: 'received' }) },
  ]
  const sendable = picked.filter((p) => p.group === 'to-send')
  const drafts = picked.length > 0 && sendable.length === picked.length
  const held = mayCreate ? null : NO_CREATE
  const bulk = state.view === 'trash' ? (
    <>
      <Button size="sm" variant="primary" heldReason={held} onClick={() => void restore(picked)}><ArchiveRestore size={13} aria-hidden /> <SelectionLabel>Restore {picked.length}</SelectionLabel></Button>
      <Button size="sm" variant="danger-outline" heldReason={noPurge} onClick={() => void deleteForGood(picked)}><Trash2 size={13} aria-hidden /> <SelectionLabel>Delete for good…</SelectionLabel></Button>
    </>
  ) : (
    <>
      <Button size="sm" variant="primary" heldReason={held ?? (sendable.length ? null : 'These orders are already sent')} onClick={() => openOrder({ ask: { orderIds: sendable.map((o) => o.id) }, source: 'HAND' })}><Send size={13} aria-hidden /> <SelectionLabel>Approve and send · {sendable.length}</SelectionLabel></Button>
      <Button size="sm" heldReason={held ?? (drafts && picked.length > 1 && new Set(picked.map((p) => p.supplier?.id)).size === 1 ? null : 'Tick two or more drafts of one supplier')} onClick={() => void merge(picked)}><GitMerge size={13} aria-hidden /> <SelectionLabel>Make one order</SelectionLabel></Button>
      <Button size="sm" heldReason={picked.length <= 8 ? null : 'At most 8 PDFs at once'} onClick={() => picked.forEach((o) => openFile(`${ORDERS_API}/${o.id}/factory.pdf`))}><FileText size={13} aria-hidden /> <SelectionLabel>PDFs</SelectionLabel></Button>
      <Button size="sm" onClick={() => exportCsv(picked)}><Download size={13} aria-hidden /> <SelectionLabel>Export</SelectionLabel></Button>
      <Button size="sm" heldReason={held ?? (drafts ? null : 'Only a draft can go to another supplier')} onClick={() => actions.changeSupplier(picked)}><UserRound size={13} aria-hidden /> <SelectionLabel>Change supplier</SelectionLabel></Button>
      <Button size="sm" heldReason={held ?? (drafts ? null : 'Only drafts can go to the trash. Cancel a sent order.')} onClick={() => void toTrash(picked)}><Trash2 size={13} aria-hidden /> <SelectionLabel>Move to trash</SelectionLabel></Button>
    </>
  )
  const failed = read.readFailed && !board
  const readError = <ReadError thing="the purchase orders" error={read.error} shown={false} onRetry={refresh} reading={read.loading} />
  const nothing = !!board && !stale && rows.length === 0 && !read.loading
  const empty = active ? <EmptyState title="No order fits" description="Clear the filters to see all orders of this view." action={<Button onClick={clear}>Clear filters</Button>} /> : <EmptyState title={EMPTY[state.view][0]} description={EMPTY[state.view][1]} />
  const total = stale ? null : board?.total ?? null

  const list = state.view === 'repeat' ? <RepeatOrders narrow={narrow} held={held} openOrder={openOrder} onOpen={open} onChanged={refresh} /> : failed ? <div className={s.stateBox}>{readError}</div> : narrow ? (
    <GridCardList<OrderRow>
      touch label="Purchase orders" rows={board && !stale ? rows : null} rowId={(r) => r.id} columns={CARD_COLUMNS} photo={(r) => ({ src: r.products[0]?.photoUrl ?? null })}
      hrefOf={(r) => `${PO_PAGE}?${withPo(query, r.id)}`} linkAs={Link as never} count={total === null ? 'Reading…' : plural(total, 'order')}
      search={<Input touch fieldClassName={s.searchBox} type="search" leadingIcon={<Search size={14} />} aria-label="Search orders" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />}
      tools={<FilterBar layout="inline" dimensions={[...dimensions, ...moreDimensions]} onClear={active ? clear : undefined} activeCount={active} defaultOpen={false} />}
      selection={{ selected: ticked, onChange: setTicked, actions: <div className={s.phoneBulk}>{bulk}</div> }}
      fields={{
        po: { role: 'title', draw: (r: OrderRow) => <b>{r.number} · {r.supplier?.name ?? 'No supplier'}</b> },
        // Not `cardMeta`: that one cuts what does not fit ("Waits for appro…"). A state goes under a long name as a whole.
        state: { role: 'aside', draw: (r: OrderRow) => <StatePill o={r} /> },
        order: { role: 'field', draw: (r: OrderRow) => <span><b>{withLock(amount(r.totalCents, r.currency), HIDDEN_WHY)}</b> · {plural(r.pieces, 'piece')}</span> },
        sent: { role: 'field', draw: (r: OrderRow) => <MailCell o={r} /> },
        said: { role: 'field', draw: (r: OrderRow) => <AnswerCell o={r} /> },
        due: { role: 'field', draw: (r: OrderRow) => <DueCell o={r} /> },
        do: { role: 'footer', draw: (r: OrderRow) => { const b = r.deleted ? { label: 'Restore', main: true } : nextButton(r); return <Button touch className={s.wideButton} variant={b.main ? 'primary' : 'secondary'} heldReason={actions.held(r)} onClick={() => actions.run(r)}>{b.label}</Button> } },
      } as never}
      state={nothing ? empty : undefined}
    />
  ) : (
    <GridCard
      dock
      toolbar={(
        <GridToolbar count={picked.length ? `${picked.length} ticked` : total === null ? 'Reading…' : plural(total, 'order')}
          right={picked.length ? undefined : <AreaToolbarEnd views={gridState} columns={COLUMN_SPECS} defaultVisible={DEFAULT_COLUMNS} visible={shown} onColumns={onColumns} density={density} onDensity={setDensity} onExport={() => exportCsv()} exportHeldReason={total ? null : 'No order to export'} />}>
          {picked.length ? <GridSelectionActions>{bulk}<Button size="sm" variant="link" onClick={clearTicks}>Clear</Button></GridSelectionActions> : (
            <>
              <GridSearchSlot compact><Input size="sm" type="search" leadingIcon={<Search size={13} />} aria-label="Search orders" placeholder="Order, supplier or SKU" value={q} onChange={(e) => setQ(e.target.value)} /></GridSearchSlot>
              <FilterBar layout="chips" dimensions={dimensions} more={{ dimensions: moreDimensions, label: 'More' }} onClear={active ? clear : undefined} activeCount={active}
                sort={{ options: [{ value: 'due', label: 'Most late first', short: 'Late first' }, { value: 'new', label: 'Newest first', short: 'Newest' }, { value: 'old', label: 'Oldest first', short: 'Oldest' }, { value: 'value', label: 'Highest value first', short: 'Value ↓' }, { value: 'supplier', label: 'By supplier', short: 'Supplier' }, { value: 'number', label: 'By number', short: 'Number' }] as never, value: state.sort, onChange: (v: string) => set({ sort: v as OrdersState['sort'] }) }} />
            </>
          )}
        </GridToolbar>
      )}
      footer={<AreaGridFooter offset={(state.page - 1) * state.pageSize} pageSize={state.pageSize} total={total} onPage={(o) => setState((x) => ({ ...x, page: Math.floor(o / x.pageSize) + 1 }))} onPageSize={(pageSize) => set({ pageSize })} hints={HINTS} />}
    >
      {nothing ? <div className={s.stateBox}>{empty}</div> : (
        <GridDensityProvider value={density}>
          <NexusGrid<OrderRow>
            fill rows="two-line" rowData={rows} getRowId={ROW_ID} columnDefs={columns} rowSelection={SELECTION} initialState={gridState.initialState} suppressCellFocus={false}
            loading={!board || stale} loadingOverlayComponent={GridLoadingOverlay} noRowsOverlayComponent={GridNoRowsOverlay} onGridReady={onGridReady}
            onSelectionChanged={onTicked}
            onCellKeyDown={onKey}
            onRowClicked={onRow}
          />
        </GridDensityProvider>
      )}
    </GridCard>
  )

  const ids = rows.map((r) => r.id)
  // On a phone the band of buttons slides: the main one stands first.
  const newButton = <Button variant="primary" touch={narrow} heldReason={held} onClick={() => openOrder({ source: 'HAND' })}><Plus size={14} aria-hidden /> New purchase order</Button>
  return (
    <ReplFrame
      kind="sheet" title="Purchase orders"
      actions={(
        <>
          {narrow && newButton}
          {!narrow && <LiveNote updatedAt={read.updatedAt} live={read.live} failed={read.refreshFailed} reading={read.loading} onRefresh={undefined} pollSeconds={30} />}
          <Button aria-label="Refresh" touch={narrow} heldReason={read.loading ? 'Reading…' : null} onClick={refresh}><RotateCw size={14} aria-hidden /></Button>
          <Button className={s.importFirst} touch={narrow} heldReason={held} onClick={() => setImporting(true)}><Upload size={14} aria-hidden /> Import</Button>
          <Button className={s.importFirst} touch={narrow} onClick={() => exportCsv()}><Download size={14} aria-hidden /> Export</Button>
          {!narrow && newButton}
        </>
      )}
    >
      <div className={narrow ? `${s.page} ${s.phonePage}` : s.page}>
        <div className={s.above}>
          {boxes && <MetricStrip className={s.strip} size="sm" minTileWidth={150} metrics={boxes.map((b) => ({ ...b, value: typeof b.value === 'string' ? withLock(b.value, HIDDEN_WHY) : b.value }))} />}
          <Tabs ariaLabel="Views of the purchase orders" overflow="scroll" touch={narrow} active={state.view} onChange={(id) => set({ view: id as OrdersView })} tabs={VIEW_WORDS.map(([id, label]) => ({ id, label, count: counts?.[id] ?? null }))} />
          {read.refreshFailed && <RefreshFailedBanner thing="the purchase orders" error={read.error} at={read.updatedAt} onRetry={refresh} reading={read.loading} />}
          {authed && <PriceCheck onOpen={open} held={held} />}
          {!!n?.costNotSure.orders && (
            <Banner tone="warning" title={notSureWords(n.costNotSure).title} action={<Button size="sm" touch={narrow} onClick={() => setState((x) => (x.cost ? { ...x, cost: '', page: 1 } : { ...clearFilters(x), view: 'all', cost: 'not_sure', page: 1 }))}>{state.cost ? 'Show all orders' : `Show ${plural(n.costNotSure.orders, 'order')}`}</Button>}>
              {notSureWords(n.costNotSure).why}
            </Banner>
          )}
          {state.view === 'trash' && !!counts?.trash && <Banner tone="info" title="Deleted drafts">Restore puts one back in To send. Delete for good cannot be undone.</Banner>}
        </div>
        {list}
      </div>
      {win.po && <PoWindow id={win.po} ids={ids.includes(win.po) ? ids : [win.po, ...ids]} tab={win.tab} narrow={narrow} actions={actions} onTab={(tab) => go(withPo(query, win.po, tab))} onGo={(id) => go(withPo(query, id, win.tab))} onClose={() => go(withPo(query, null))} onChanged={refresh} onTrash={(o) => { go(withPo(query, null)); void toTrash([o]) }} />}
      {importing && <ImportOrders onClose={() => setImporting(false)} onDone={refresh} />}
      {actions.windows}
      {confirmWindow}
    </ReplFrame>
  )
}
