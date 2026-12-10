'use client'

/**
 * Outbound › Pick lists (`/fulfillment/outbound/pick-list`, plan U4, P3 §3.4). A floor screen: one walk list, big rows,
 * as few taps as possible.
 *
 *   Above the grid (scrolls away)  a refresh error, the "oldest 500" notice, the tabs (To pick · Picked) and, with more
 *                                  than one warehouse, the warehouse switch
 *   Grid (GridCard, autoHeight)    a row per warehouse · bin · SKU, every shipment's units added up, in bin order.
 *                                  Tap a row (or its box, or x) to tick it; "Mark picked" sends every shipment whose
 *                                  rows are all ticked. A shipment chip opens its pack page.
 *   Footer                         ONE info icon with the keys
 *
 * Print prints the list as it is shown (the controls stay off paper). The tab and the warehouse are in the address.
 * Who picked is the signed-in person (Outbound T3: the API reads it from the session; the page sends nothing).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Printer, RefreshCw } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, Tabs, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridFooterStrip, GridLoadingOverlay, GridNoRowsOverlay, GridSelectionActions, NexusGrid, SelectionLabel,
  gridSelection, useGridShortcuts, type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, InfoTip, SegmentedControl } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useRouter } from '@/lib/workspaces/navigation'
import { OutboundFrame } from '../_shell/OutboundShell'
import { OUTBOUND_ROOT } from '../_shell/outbound-nav'
import { readRefusal } from '../_lib/shipmentAnswer'
import { pickColumns } from './pickColumns'
import {
  PICK_LIMIT, PICK_TABS, isTruncated, markHeldReason, markResultWords, parsePickParams, pickApiQuery, pickLines,
  pickTabDef, serializePickParams, shipmentWord, shipmentsToMark, totalsWords, visibleWarehouses, warehouseChoices,
  type PickLine, type PickListAnswer, type PickParams, type PickTab,
} from './pickModel'
import s from './pick.module.css'

const PICK_PATH = `${OUTBOUND_ROOT}/pick-list`

/* ── stable grid options (GDS decision 12) ── */
const ROW_ID: NonNullable<NexusGridProps<PickLine>['getRowId']> = (p) => p.data.key
const SELECTION = gridSelection<PickLine>({ selectAll: 'all' }) as NexusGridProps<PickLine>['rowSelection']
const LOADING_PARAMS = { rows: 8 }
/** A phone shows Bin · Item · Qty (the floor's three facts); the rest comes back on a wider screen. */
const PHONE_HIDDEN = ['onHand', 'warehouse', 'shipments']

interface Loaded { key: string; data: PickListAnswer | null; error: string | null }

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

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parsePickParams(query), [query])
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: PickParams) => PickParams) => {
    router.replace(`${PICK_PATH}${serializePickParams(update(stateRef.current))}`, { scroll: false })
  }, [router])

  // ── The list: one tab, every warehouse (the switch filters on the page, so its choices stay put) ──
  const readKey = pickApiQuery(state.tab)
  const readKeyRef = useRef(readKey)
  readKeyRef.current = readKey
  const [list, setList] = useState<Loaded | null>(null)
  const [reading, setReading] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    const key = readKeyRef.current
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setReading(true)
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/pick-list?${key}`, { cache: 'no-store', signal: controller.signal })
      const error = res.ok ? null : await readRefusal(res, 'read the pick list')
      const data = res.ok ? await res.json() as PickListAnswer : null
      if (controller.signal.aborted) return
      // A failed refresh keeps the rows it has (and says so); with no rows the error shows in the card.
      setList((prev) => (error && prev?.key === key && prev.data ? { ...prev, error } : { key, data, error }))
    } catch (e) {
      if (controller.signal.aborted) return
      const error = e instanceof Error ? e.message : 'The pick list could not be read.'
      setList((prev) => (prev?.key === key && prev.data ? { ...prev, error } : { key, data: null, error }))
    } finally {
      if (abort.current === controller) setReading(false)
    }
  }, [])
  useEffect(() => { void load() }, [readKey, load])
  useEffect(() => () => abort.current?.abort(), [])
  useInvalidationChannel(['shipment.created', 'shipment.updated', 'shipment.deleted'], () => { void load() })

  const current = list && list.key === readKey ? list : null
  const answer = current?.data ?? null
  const failed = !!current?.error && !answer
  const warehouses = useMemo(() => visibleWarehouses(answer, state.warehouse), [answer, state.warehouse])
  const rows = useMemo(() => pickLines(warehouses), [warehouses])
  const choices = useMemo(() => warehouseChoices(answer), [answer])

  // ── Grid ──
  const apiRef = useRef<GridApi<PickLine> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const columnDefs = useMemo(() => pickColumns(), [])
  const narrow = useNarrow()
  const narrowRef = useRef(narrow)
  narrowRef.current = narrow
  const wasNarrow = useRef(false)
  const fitPhone = useCallback((api: GridApi<PickLine>) => {
    if (narrowRef.current) api.setColumnsVisible(PHONE_HIDDEN, false)
    else if (wasNarrow.current) api.setColumnsVisible(PHONE_HIDDEN, true)
    wasNarrow.current = narrowRef.current
  }, [])
  const onGridReady = useCallback((e: GridReadyEvent<PickLine>) => {
    apiRef.current = e.api
    fitPhone(e.api)
  }, [fitPhone])
  useEffect(() => { const api = liveApi(); if (api) fitPhone(api) }, [narrow, fitPhone, liveApi])

  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<PickLine>['onSelectionChanged']>>((e) => {
    setTicked(new Set(e.api.getSelectedRows().map((r) => r.key)))
  }, [])
  const clearTicks = useCallback(() => liveApi()?.deselectAll(), [liveApi])
  // Another tab or warehouse is another list: nothing stays ticked from the old one.
  useEffect(() => {
    liveApi()?.deselectAll()
    setTicked(new Set())
  }, [readKey, state.warehouse, liveApi])

  const toggleRow = useCallback((key: string) => {
    const node = liveApi()?.getRowNode(key)
    node?.setSelected(!node.isSelected())
  }, [liveApi])
  // A tap anywhere on the row ticks it (a big target for a glove or a thumb); a link in it still opens.
  const onRowClicked = useCallback<NonNullable<NexusGridProps<PickLine>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, .ag-selection-checkbox')) return
    if (e.data) toggleRow(e.data.key)
  }, [toggleRow])

  // ── Mark picked ──
  const plan = useMemo(() => shipmentsToMark(warehouses, ticked), [warehouses, ticked])
  const [busy, setBusy] = useState(false)
  const markPicked = useCallback(async () => {
    const { complete, partial } = plan
    if (complete.length === 0 || busy) return
    setBusy(true)
    let done = 0
    const failures: { orderRef: string; reason: string }[] = []
    try {
      // One call per shipment, one after the other: the API moves each through the state table on its own.
      for (const shipment of complete) {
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
      const words = markResultWords(done, failures, partial.length)
      toast(words.words, words.tone)
      if (done > 0) emitInvalidation({ type: 'shipment.updated', meta: { count: done } })
      clearTicks()
      void load()
    } finally {
      setBusy(false)
    }
  }, [plan, busy, toast, clearTicks, load])

  // ── Keys (ONE info icon in the footer lists them) ──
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
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'bin')
  }, [liveApi])
  const onToPick = state.tab === 'to-pick'
  const held = markHeldReason(plan, { canPick, busy })
  const setTab = useCallback((id: string) => setState((q) => ({ ...q, tab: id as PickTab })), [setState])
  const shortcuts: GridShortcut[] = [
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'x', label: 'Tick the row', run: () => { const r = focusedRow(); if (r) toggleRow(r.key) } },
    { key: 'p', label: 'Mark picked', run: () => void markPicked(), disabled: !onToPick ? 'Not on this tab' : held ?? false },
    { key: 'r', label: 'Refresh', run: () => void load() },
    ...PICK_TABS.map((t) => ({ key: t.key, label: t.label, run: () => setTab(t.id) })),
    { key: 'Escape', label: 'Clear the ticks', run: clearTicks },
  ]
  const hints = useGridShortcuts(hostRef, shortcuts)
  const keysTip = `Keys: ${hints.filter((h) => !h.disabled).map((h) => `${h.keyLabel} ${h.label}`).join(' · ')} · Tap a row to tick it · Shift+click ticks a range`

  const tabs = useMemo(() => PICK_TABS.map((t) => ({ id: t.id, label: t.label, ...(t.id === state.tab && answer ? { count: answer.totals.shipments } : {}) })), [state.tab, answer])
  const def = pickTabDef(state.tab)
  const noRowsParams = useMemo(() => (state.warehouse !== 'all' && (answer?.warehouses.length ?? 0) > 0
    ? { title: 'Nothing in this warehouse', message: 'Choose All to see the other warehouses.', action: { label: 'Show all', onClick: () => setState((q) => ({ ...q, warehouse: 'all' })) } }
    : { title: def.empty, message: def.emptyHint }), [state.warehouse, answer, def, setState])

  const count = ticked.size
    ? <>Ticked <b>{ticked.size}</b> of {rows.length} rows · {shipmentWord(plan.complete.length)} complete</>
    : failed ? 'Not read' : answer ? totalsWords(rows, warehouses) : 'Reading…'

  const bulk = onToPick && ticked.size > 0 ? (
    <GridSelectionActions>
      <Button size="sm" variant="primary" onClick={() => void markPicked()} heldReason={held}>
        <CheckCircle2 size={13} aria-hidden /> <SelectionLabel>{plan.complete.length ? `Mark ${shipmentWord(plan.complete.length)} picked` : 'Mark picked'}</SelectionLabel>
      </Button>
      <Button size="sm" variant="link" onClick={clearTicks}>Clear</Button>
    </GridSelectionActions>
  ) : null

  return (
    <OutboundFrame
      kind="sheet"
      title="Pick lists"
      subtitle="Walk the bins once: every shipment's units on one list"
      actions={(
        <>
          <Button size="sm" onClick={() => window.print()} heldReason={rows.length === 0 ? 'Nothing to print' : undefined}>
            <Printer size={13} aria-hidden /> Print
          </Button>
          <Button size="sm" onClick={() => void load()} heldReason={reading ? 'Reading…' : undefined}>
            <RefreshCw size={13} aria-hidden /> Refresh
          </Button>
        </>
      )}
    >
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {current?.error && answer && (
            <Banner tone="danger" title="The pick list could not be refreshed" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
              {current.error} The rows below are from the last read.
            </Banner>
          )}
          {isTruncated(answer) && (
            <Banner tone="warning" title={`Showing the oldest ${PICK_LIMIT} shipments`}>
              Pick these first; the newer ones show once these move on.
            </Banner>
          )}
          <div className={s.noPrint}>
            <Tabs ariaLabel="Pick lists" tabs={tabs} active={state.tab} onChange={setTab} />
          </div>
          {choices.length > 0 && (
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
          <p className={s.printOnly}>{def.label} · {totalsWords(rows, warehouses)} · printed {new Date().toLocaleString('en-GB')}</p>
        </div>

        <GridCard
          toolbar={<GridToolbar count={count}>{bulk}</GridToolbar>}
          footer={failed ? undefined : (
            <GridFooterStrip><InfoTip tip={keysTip} /></GridFooterStrip>
          )}
        >
          {failed ? (
            <EmptyState
              icon={<AlertTriangle size={20} aria-hidden />}
              title="The pick list could not be read"
              description={current?.error ?? undefined}
              action={<Button size="sm" onClick={() => void load()}>Try again</Button>}
            />
          ) : (
            <NexusGrid<PickLine>
              domLayout="autoHeight"
              rows="media"
              rowData={rows}
              getRowId={ROW_ID}
              columnDefs={columnDefs}
              rowSelection={onToPick ? SELECTION : undefined}
              loading={!answer}
              loadingOverlayComponent={GridLoadingOverlay}
              loadingOverlayComponentParams={LOADING_PARAMS}
              noRowsOverlayComponent={GridNoRowsOverlay}
              noRowsOverlayComponentParams={noRowsParams}
              suppressCellFocus={false}
              onGridReady={onGridReady}
              onSelectionChanged={onSelectionChanged}
              onRowClicked={onToPick ? onRowClicked : undefined}
            />
          )}
        </GridCard>
      </div>
    </OutboundFrame>
  )
}
