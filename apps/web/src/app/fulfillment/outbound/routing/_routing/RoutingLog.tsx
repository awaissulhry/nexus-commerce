'use client'

/**
 * Outbound › Warehouse routing › Log (plan U16, board O32bRoutingLog drawn as its "Planned" half — the log is live):
 *
 *   flow     visual pass: the counts per step moved to the page's "How a warehouse is chosen" flow (RoutingFlow); a step
 *            filters the Log, as the Method chip does
 *   toolbar  "The newest 50 of 312 decisions" · Method · Channel · Warehouse · Date · Clear
 *   grid     When · Order (the number opens /orders/<id>; Enter opens the order popup here, `?order=`) · Ships to · Chosen by · Warehouse · Rule · Scores
 *
 * `useRoutingLog` reads GET /api/orders/routing-log?limit=50 (orders.routing.manage) once the page opens, so the Log tab
 * shows its count, again each time the Log tab is opened, and when a shipment is created (that is when a decision is
 * saved; the page mounts the outbound event stream once, so that event arrives). With a filter the page reads a second time: the
 * server looks through the whole log (`logQuery`). The filters are in the address. The rule and warehouse names are joined in
 * `routingLogModel` (a deleted rule shows its id).
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, History } from 'lucide-react'
import { EmptyState, useNarrow } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridSheetFooter, IdentityCell, NexusGrid,
  useGridShortcuts, type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { usePageKeys } from '@/lib/page-keys'
import { needsPermission } from '../../../_lib/heldWords'
import { ReadError } from '../../../_ui/ReadError'
import { CHANNELS, type RoutingRule, type Warehouse } from './routingModel'
import { MethodTag } from './RoutingParts'
import {
  LOG_FOOT_NOTE, LOG_KEY_HINTS, LOG_LIMIT, LOG_PERMISSION, LOG_PERMISSION_NAME, METHOD_OPTIONS, NO_FILTERS,
  SCORE_MAX, emptyWords, filterCount, logCountWords, logRows, warehouseChoices, type LogAnswer, type LogFilters, type LogRow,
} from './routingLogModel'
import s from './routing.module.css'

export interface LogRead { answer: LogAnswer | null; error: string | null; status: number | null }

/** The log read: once the page opens, again on every created shipment. Null until the first answer. `query`: another read than the last 50 (`logQuery`); null = none. */
export function useRoutingLog(query: string | null = `limit=${LOG_LIMIT}`): { read: LogRead | null; reload: () => void } {
  const { status: authStatus, has } = useAuth()
  const allowed = authStatus !== 'authed' || has(LOG_PERMISSION)
  const [read, setRead] = useState<LogRead | null>(null)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    if (query === null) return
    const controller = new AbortController()
    abort.current = controller
    try {
      const res = await fetch(`${getBackendUrl()}/api/orders/routing-log?${query}`, { cache: 'no-store', signal: controller.signal })
      const body = (await res.json().catch(() => null)) as (LogAnswer & { error?: string }) | null
      if (controller.signal.aborted) return
      setRead((prev) => (res.ok && Array.isArray(body?.decisions)
        ? { answer: { decisions: body.decisions, warehouses: Array.isArray(body.warehouses) ? body.warehouses : [], total: typeof body.total === 'number' ? body.total : body.decisions.length }, error: null, status: res.status }
        : { answer: prev?.answer ?? null, error: body?.error ?? `Nexus answered ${res.status}.`, status: res.status }))
    } catch (e) {
      if (controller.signal.aborted) return
      setRead((prev) => ({ answer: prev?.answer ?? null, error: e instanceof Error ? e.message : 'The routing log did not answer.', status: null }))
    }
  }, [query])
  useEffect(() => {
    // Another question: the rows of the last one are not its answer.
    setRead(null)
    if (allowed) void load()
    else setRead({ answer: null, error: 'forbidden', status: 403 })
  }, [allowed, load])
  useEffect(() => () => abort.current?.abort(), [])
  useInvalidationChannel(['shipment.created'], () => { if (allowed) void load() })
  const reload = useCallback(() => { if (allowed) void load() }, [allowed, load])
  return { read, reload }
}

// ── Cells ────────────────────────────────────────────────────────────────────────────────────────────────────────────

type CellProps = ICellRendererParams<LogRow> & { context: { current: { hrefFor: (orderId: string) => string } } }

const OrderCell = memo(function OrderCell({ data, context }: CellProps) {
  if (!data) return null
  const link = <Link href={context.current.hrefFor(data.orderId)} className="nds-cell-title-link" title={`Opens Orders in Nexus: order ${data.order}`} onClick={(e) => e.stopPropagation()}>{data.order}</Link>
  return <IdentityCell noImage title={link} sub={data.orderSub || undefined} />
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
  // Audit V: Scores was still cut ("1 = 0 country + 1 default · IT-NOR…"); Warehouse, with room to spare, gives it.
  { colId: 'warehouse', field: 'warehouse', headerName: 'Warehouse', minWidth: 240, flex: 1.2, tooltipField: 'warehouse' },
  { colId: 'rule', field: 'rule', headerName: 'Rule', minWidth: 220, flex: 1, tooltipField: 'rule' },
  { colId: 'scores', field: 'scores', headerName: 'Scores', minWidth: 260, flex: 1.1, tooltipField: 'scores', cellRenderer: ScoreCell },
]
/** No column menus (audit V: board O32b draws none; their ⋮ cut "Ships to" to "Shi…"). */
const LOG_DEFAULT_COLDEF: ColDef<LogRow> = { suppressHeaderMenuButton: true }
const ROW_ID: NonNullable<NexusGridProps<LogRow>['getRowId']> = (p) => p.data.id

/** Board O32b: the chosen warehouse's score as a two-part bar (country + default, on 0–11), the words under it; "—" without. */
function ScoreCell({ data }: { data?: LogRow }) {
  if (!data) return null
  const sc = data.score
  if (!sc) return <span className="nds-cell-muted">—</span>
  return (
    <span className={s.score}>
      <span className={s.scoreTrack} aria-hidden>
        <span className={s.scoreCountry} style={{ width: `${(sc.country / SCORE_MAX) * 100}%` }} />
        <span className={s.scoreDefault} style={{ width: `${(sc.def / SCORE_MAX) * 100}%` }} />
      </span>
      <span className={s.scoreWords}>{sc.words}</span>
    </span>
  )
}

/** A phone card per decision (round 2, L4): the order (a link to its page) · how it was chosen; when under it; Ships to,
 *  Warehouse, Rule and Scores as fields. The cards draw the order as words (the grid's cell reads the grid context). */
const CARD_COLUMNS: ColDef<LogRow>[] = COLUMNS.flatMap((c) => (c.colId === 'order'
  ? [{ ...c, field: 'order', cellRenderer: undefined }, { colId: 'orderSub', headerName: 'Order from', field: 'orderSub' }]
  : [c]))
const CARD_FIELDS = {
  order: { role: 'title' as const },
  // The order's channel · market · buyer under its number, as the desktop row and the board show (audit V).
  orderSub: { role: 'subtitle' as const, draw: (row: LogRow) => row.orderSub || null },
  at: { role: 'subtitle' as const },
  method: { role: 'aside' as const, draw: (row: LogRow) => <MethodTag method={row.method} /> },
} as const

// ── The tab ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function RoutingLog({ read, reload, rules, warehouses, hrefFor, openOrder, keysOn, filters, onFilters }: {
  /** The answer to the filters in the address (without one: the last 50). */
  read: LogRead | null
  reload: () => void
  rules: readonly RoutingRule[]
  warehouses: readonly Warehouse[]
  hrefFor: (orderId: string) => string
  openOrder: (orderId: string) => void
  /** Off while the order (or a modal) is open. */
  keysOn: boolean
  /** From the address ('' = all). */
  filters: LogFilters
  onFilters: (next: Partial<LogFilters>) => void
}) {
  const narrow = useNarrow()
  const phone = useCardList()
  const answer = read?.answer ?? null
  const forbidden = read?.status === 403
  const failed = !!read?.error && !answer
  const rows = useMemo(() => (answer ? logRows(answer.decisions, rules, warehouses, answer.warehouses) : []), [answer, rules, warehouses])
  const active = filterCount(filters)

  const dimensions = useMemo<FilterDimension[]>(() => [
    { key: 'method', label: 'Method', kind: 'select', options: METHOD_OPTIONS.filter((o) => o.value !== ''), value: filters.method, onChange: (method) => onFilters({ method }) },
    { key: 'channel', label: 'Channel', kind: 'select', options: [...CHANNELS], value: filters.channel, onChange: (channel) => onFilters({ channel }) },
    { key: 'warehouse', label: 'Warehouse', kind: 'select', options: warehouseChoices(warehouses, answer?.warehouses ?? [], filters.warehouse), value: filters.warehouse, onChange: (warehouse) => onFilters({ warehouse }) },
    { key: 'day', label: 'Date', kind: 'dateRange', from: filters.from, to: filters.to, onChange: (from, to) => onFilters({ from, to }) },
  ], [filters, onFilters, warehouses, answer])
  const clear = useCallback(() => onFilters(NO_FILTERS), [onFilters])
  const filterBar = <FilterBar layout={phone ? 'inline' : 'chips'} dimensions={dimensions} onClear={active ? clear : undefined} activeCount={active} />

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
  usePageKeys(narrow ? null : LOG_KEY_HINTS)

  const empty = emptyWords(active > 0)
  // R-V1: one error per failed read — the card when nothing is shown, a warning banner over decisions already shown.
  const state = failed ? (forbidden
    ? <EmptyState icon={<AlertTriangle size={20} aria-hidden />} title="You cannot see the routing log" description={needsPermission(LOG_PERMISSION_NAME, 'see the routing log')} />
    : <ReadError thing="the routing log" error={read?.error} shown={false} onRetry={reload} />
  ) : !answer ? null : rows.length === 0 ? (
    <EmptyState icon={<History size={20} aria-hidden />} title={empty.title} description={empty.description} action={active ? <Button size="sm" className={s.touch} onClick={clear}>Clear the filters</Button> : undefined} />
  ) : null
  const count = answer ? logCountWords(rows.length, answer.total, active > 0) : undefined
  // Round 2 (L1 / L4): the tiles and the filter above at the sheet pages' 16 px inset; the grid docked edge to edge under
  // the pinned band, or on a phone the decisions as cards (the order number opens the order's page).
  return (
    <div className={s.logPage}>
      <div className={s.logAbove}>
        {answer && <ReadError thing="the routing log" error={read?.error} shown onRetry={reload} />}
      </div>
      {phone ? (
        <div className={s.cards}>
          <GridCardList<LogRow>
            label="Routing decisions"
            className={s.cardList}
            rows={failed || answer ? rows : null}
            rowId={(row) => row.id}
            columns={CARD_COLUMNS}
            fields={CARD_FIELDS}
            hrefOf={(row) => hrefFor(row.orderId)}
            linkAs={Link}
            count={count}
            tools={filterBar}
            state={state}
          />
        </div>
      ) : (
        <div ref={hostRef} className={s.sheet}>
          <GridCard
            dock
            toolbar={<GridToolbar count={count}>{filterBar}</GridToolbar>}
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
                defaultColDef={LOG_DEFAULT_COLDEF}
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
