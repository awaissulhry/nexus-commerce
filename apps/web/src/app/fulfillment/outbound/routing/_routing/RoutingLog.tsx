'use client'

/**
 * Outbound › Warehouse routing › Log (plan U16, board O32bRoutingLog drawn as its "Planned" half — the log is live):
 *
 *   tiles    Rule match · Scored · Shared stock · Fallback · No warehouse, "in the last 50 decisions"; a tile filters
 *   filters  How it was chosen (select) · More filters (held: Coming later) · Clear
 *   grid     When · Order (the number opens /orders/<id>; Enter opens the order popup here, `?order=`) · Ships to · Chosen by · Warehouse · Rule · Scores
 *
 * `useRoutingLog` reads GET /api/orders/routing-log?limit=50 (orders.routing.manage) once the page opens, so the Log tab
 * shows its count, again each time the Log tab is opened, and when a shipment is created (that is when a decision is
 * saved; the outbound event stream is mounted here so that event arrives). The method filter is in the address (`?method=`). The rule and warehouse names
 * are joined in `routingLogModel` (a deleted rule shows its id).
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, History } from 'lucide-react'
import { Banner, Card, EmptyState, Field, MetricStrip, useNarrow, type Metric } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridSheetFooter, IdentityCell, NexusGrid,
  useGridShortcuts, type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Select, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useOutboundEvents } from '@/lib/sync/use-outbound-events'
import Link from '@/lib/workspaces/Link'
import { needsPermission } from '../../_lib/heldWords'
import type { RoutingRule, Warehouse } from './routingModel'
import { MethodTag } from './RoutingParts'
import {
  LOG_FOOT_NOTE, LOG_KEY_HINTS, LOG_LIMIT, tileHint, LOG_PERMISSION, LOG_PERMISSION_NAME, METHOD_OPTIONS, MORE_FILTERS_HELD,
  emptyWords, filterRows, logCountWords, logRows, tiles, type LogAnswer, type LogRow,
} from './routingLogModel'
import s from './routing.module.css'

export interface LogRead { answer: LogAnswer | null; error: string | null; status: number | null }

/** The log read: once the page opens, again on every created shipment. Null until the first answer. */
export function useRoutingLog(): { read: LogRead | null; reload: () => void } {
  const { status: authStatus, has } = useAuth()
  const allowed = authStatus !== 'authed' || has(LOG_PERMISSION)
  const [read, setRead] = useState<LogRead | null>(null)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    try {
      const res = await fetch(`${getBackendUrl()}/api/orders/routing-log?limit=${LOG_LIMIT}`, { cache: 'no-store', signal: controller.signal })
      const body = (await res.json().catch(() => null)) as (LogAnswer & { error?: string }) | null
      if (controller.signal.aborted) return
      setRead((prev) => (res.ok && Array.isArray(body?.decisions)
        ? { answer: { decisions: body.decisions, warehouses: Array.isArray(body.warehouses) ? body.warehouses : [] }, error: null, status: res.status }
        : { answer: prev?.answer ?? null, error: body?.error ?? `Nexus answered ${res.status}.`, status: res.status }))
    } catch (e) {
      if (controller.signal.aborted) return
      setRead((prev) => ({ answer: prev?.answer ?? null, error: e instanceof Error ? e.message : 'The routing log did not answer.', status: null }))
    }
  }, [])
  useEffect(() => {
    if (allowed) void load()
    else setRead({ answer: null, error: 'forbidden', status: 403 })
  }, [allowed, load])
  useEffect(() => () => abort.current?.abort(), [])
  useOutboundEvents() // the SSE stream that brings shipment.created to this tab
  useInvalidationChannel(['shipment.created'], () => { if (allowed) void load() })
  const reload = useCallback(() => { if (allowed) void load() }, [allowed, load])
  return { read, reload }
}

// ── Cells ────────────────────────────────────────────────────────────────────────────────────────────────────────────

type CellProps = ICellRendererParams<LogRow> & { context: { current: { hrefFor: (orderId: string) => string } } }

const OrderCell = memo(function OrderCell({ data, context }: CellProps) {
  if (!data) return null
  const link = <Link href={context.current.hrefFor(data.orderId)} className="nds-cell-title-link" title={`Opens Orders in Nexus: order ${data.order}`} onClick={(e) => e.stopPropagation()}>{data.order}</Link>
  return <IdentityCell noImage title={link} sub={data.orderSub ? <span>{data.orderSub}</span> : undefined} />
})

const MethodCell = memo(function MethodCell({ data }: CellProps) {
  return data ? <MethodTag method={data.method} /> : null
})

const COLUMNS: ColDef<LogRow>[] = [
  // Board O32bRoutingLog at 1440: When 154 · Order · Ships to 86 · Chosen by · Warehouse · Rule · Scores, each whole:
  // "IT-MAIN · Riccione main warehouse", "No rule; the default warehouse", "IT-MAIN 1 · IT-NORD 0" and the "No warehouse"
  // tag (audit r2: Scores and Chosen by were cut; the Order column, with room to give, gives it).
  { colId: 'at', field: 'at', headerName: 'When', width: 154, minWidth: 140, cellClass: 'nds-cell-muted' },
  { colId: 'order', headerName: 'Order', cellRenderer: OrderCell, minWidth: 180, flex: 0.8 },
  { colId: 'to', field: 'shipsTo', headerName: 'Ships to', width: 86, minWidth: 86 },
  { colId: 'method', headerName: 'Chosen by', cellRenderer: MethodCell, width: 136, minWidth: 136 },
  { colId: 'warehouse', field: 'warehouse', headerName: 'Warehouse', minWidth: 260, flex: 1.4, tooltipField: 'warehouse' },
  { colId: 'rule', field: 'rule', headerName: 'Rule', minWidth: 230, flex: 1.1, tooltipField: 'rule' },
  { colId: 'scores', field: 'scores', headerName: 'Scores', minWidth: 190, flex: 0.9, cellClass: 'nds-cell-muted', tooltipField: 'scores' },
]
const ROW_ID: NonNullable<NexusGridProps<LogRow>['getRowId']> = (p) => p.data.id

/** A phone card per decision (round 2, L4): the order (a link to its page) · how it was chosen; when under it; Ships to,
 *  Warehouse, Rule and Scores as fields. The cards draw the order as words (the grid's cell reads the grid context). */
const CARD_COLUMNS: ColDef<LogRow>[] = COLUMNS.map((c) => (c.colId === 'order' ? { ...c, field: 'order', cellRenderer: undefined } : c))
const CARD_FIELDS = {
  order: { role: 'title' as const },
  at: { role: 'subtitle' as const },
  method: { role: 'aside' as const, draw: (row: LogRow) => <MethodTag method={row.method} /> },
} as const

// ── The tab ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function RoutingLog({ read, reload, rules, warehouses, hrefFor, openOrder, keysOn, method, onMethod }: {
  read: LogRead | null
  reload: () => void
  rules: readonly RoutingRule[]
  warehouses: readonly Warehouse[]
  hrefFor: (orderId: string) => string
  openOrder: (orderId: string) => void
  /** Off while the order (or a modal) is open. */
  keysOn: boolean
  /** The method filter, from the address ('' = all). */
  method: string
  onMethod: (method: string) => void
}) {
  const narrow = useNarrow()
  const phone = useCardList()
  const setMethod = onMethod
  const answer = read?.answer ?? null
  const forbidden = read?.status === 403
  const failed = !!read?.error && !answer
  const all = useMemo(() => (answer ? logRows(answer.decisions, rules, warehouses, answer.warehouses) : []), [answer, rules, warehouses])
  const rows = useMemo(() => filterRows(all, method), [all, method])

  const metrics: Metric[] = tiles(all).map((t) => ({
    label: t.label,
    value: answer ? String(t.count) : '—',
    hint: tileHint(answer?.decisions.length ?? null),
    active: method === t.method,
    onClick: () => setMethod(method === t.method ? '' : t.method),
  }))

  const context = useRef({ hrefFor })
  context.current = { hrefFor }
  const apiRef = useRef<GridApi<LogRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const onGridReady = useCallback((e: GridReadyEvent<LogRow>) => { apiRef.current = e.api }, [])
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
  const hostRef = useRef<HTMLDivElement>(null)
  const shortcuts: GridShortcut[] = [
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    {
      key: 'Enter',
      label: 'Open the order',
      run: () => {
        const api = liveApi()
        const cell = api?.getFocusedCell()
        const row = cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data : null
        if (row) openOrder(row.orderId)
      },
    },
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: keysOn, fromPage: true })

  const empty = emptyWords(answer?.decisions.length ?? 0)
  const state = failed ? (
    <EmptyState icon={<AlertTriangle size={20} aria-hidden />} title="Could not read the log" description="See the notice above." />
  ) : !answer ? null : rows.length === 0 ? (
    <EmptyState icon={<History size={20} aria-hidden />} title={empty.title} description={empty.description} />
  ) : null
  const count = answer ? logCountWords(rows.length, answer.decisions.length) : undefined
  // Round 2 (L1 / L4): the tiles and the filter above at the sheet pages' 16 px inset; the grid docked edge to edge under
  // the pinned band, or on a phone the decisions as cards (the order number opens the order's page).
  return (
    <div className={s.logPage}>
      <div className={s.logAbove}>
        {read?.error && (
          <Banner
            tone="danger"
            title={forbidden ? 'You cannot see the routing log' : 'The routing log could not be read'}
            action={forbidden ? undefined : <Button size="sm" onClick={reload}>Try again</Button>}
          >
            {forbidden
              ? needsPermission(LOG_PERMISSION_NAME, 'see the routing log')
              : answer ? `${read.error} The rows below are from the last read.` : read.error}
          </Banner>
        )}
        <MetricStrip metrics={metrics} minTileWidth={140} size="sm" />
        {/* Board O32b: a bordered card, the fields in one row, Clear at its end (one column on a phone). */}
        <Card padded className={s.filters}>
          <Field label="How it was chosen" className={s.filterMain}>
            <Select size="sm" className={s.touch} value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHOD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <Field label="Date, channel, warehouse">
            <span><Button size="sm" className={s.touch} heldReason={MORE_FILTERS_HELD}>More filters <Tag tone="neutral">Coming later</Tag></Button></span>
          </Field>
          <span className={s.filterGrow} />
          <Button size="sm" className={s.touch} onClick={() => setMethod('')} heldReason={method ? null : 'No filter is set.'}>Clear</Button>
        </Card>
      </div>
      {phone ? (
        <div className={s.cards}>
          <GridCardList<LogRow>
            label="Routing decisions"
            rows={failed || answer ? rows : null}
            rowId={(row) => row.id}
            columns={CARD_COLUMNS}
            fields={CARD_FIELDS}
            hrefOf={(row) => hrefFor(row.orderId)}
            linkAs={Link}
            count={count}
            state={state}
          />
        </div>
      ) : (
        <div ref={hostRef} className={s.sheet}>
          <GridCard
            dock
            toolbar={<GridToolbar count={count} />}
            // The DS's one sheet footer (round 2, L2): the log's note and the `?` keys.
            footer={<GridSheetFooter count={LOG_FOOT_NOTE} hints={narrow ? null : LOG_KEY_HINTS} touch={narrow} />}
          >
            {state ?? (!answer ? <GridLoadingOverlay rows={4} /> : (
              <NexusGrid<LogRow>
                fill
                rows="two-line"
                rowData={rows}
                getRowId={ROW_ID}
                columnDefs={COLUMNS}
                context={context}
                suppressCellFocus={false}
                onGridReady={onGridReady}
              />
            ))}
          </GridCard>
        </div>
      )}
    </div>
  )
}
