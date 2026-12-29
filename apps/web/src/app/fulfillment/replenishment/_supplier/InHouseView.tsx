'use client'

/**
 * Replenishment › By supplier › Made in house (`?view=in-house`, board R09): the made SKUs that need stock (made SKUs
 * never become POs) and the work orders (GET /fulfillment/work-orders, no screen before).
 *
 *   SKUs to make   ticks → "Work orders · n" (the bulk draft dialog: one keyed request) · Product · Supply status · Cover ·Suggest · Make at · Action: "Plan work order" (POST /fulfillment/work-orders
 *                  as today, with its recommendation, RP-1e) or the open work order that already covers it
 *   Work orders    ref · Product · Status · Made · Created · Source ("from suggestion · 14 Dec" / "by hand") · Action
 *   New work order the header's button: a made SKU, a quantity, a note
 *
 * The work-order route takes no Idempotency-Key: a client guard (`woPressGate`) refuses a second press for a product
 * while the first runs, and the button holds "Planning…". Complete… (POST …/:id/complete, `CompleteWorkOrder.tsx`) asks how
 * many pieces are made and where they go; the server books them once.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { Hammer, Search } from 'lucide-react'
import { SUPPLY_LEVELS, type SupplyLevel } from '@nexus/shared/supply-status'
import { EmptyState, Field, Modal, ProgressBar, useNarrow, useToast } from '@/design-system/components'
import { GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridDensityProvider, GridSelectionActions, IdentityCell, NexusGrid, SelectionLabel, SkuTag, type ColDef, type ICellRendererParams, type NexusGridProps } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar } from '@/design-system/patterns'
import { Button, Input, NumberStepper, Pill, Select, Tag } from '@/design-system/primitives'
import { SupplyLevelPill } from '@/design-system/viz/supply'
import { useAuth } from '@/lib/auth/AuthProvider'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner } from '../../_ui/AreaStates'
import { childRowSelection } from '../../_ui/table/useChildRows'
import { useTreeTicks } from '../_lib/useTreeTicks'
import { BulkDraftModal } from '../_suggestions/BulkDraftModal'
import type { SuggestionRow } from '../_suggestions/suggestionsModel'
import { LEVEL_WORDS, levelOf } from '../_suggestions/supplyModel'
import { CompleteWorkOrder } from './CompleteWorkOrder'
import { planRequest, planWords, recentOrders, toMake, woPressGate, woRef, workOrderRows, isOpen, type MakePlaces, type MakeRow, type WorkOrder, type WorkOrderRow } from './inHouseModel'
import s from './supplier.module.css'

/** A SKU's supply status, as on Suggestions. */
const LevelPill = ({ r }: { r: SuggestionRow }) => <SupplyLevelPill level={levelOf(r)} title={r.supply?.rule} />

export const NO_ADJUST = 'You need the right "Adjust inventory" to book pieces into stock. Ask an owner of this business.'

export interface InHouseViewProps {
  rows: readonly SuggestionRow[]
  /** null = not read yet. */
  orders: readonly WorkOrder[] | null
  ordersFailed: string | null
  /** The own warehouses the pieces can go into (the same read as `orders`); null = not read yet. */
  places: MakePlaces | null
  windowHref: (sku: string, tab?: string) => string
  heldReason: string | null
  onChanged: () => void
}

type MakeCell = ICellRendererParams<MakeRow> & { ctx: { plan: (r: SuggestionRow) => void; busy: ReadonlySet<string>; held: string | null; windowHref: (sku: string) => string } }
type WoCell = ICellRendererParams<WorkOrderRow> & { ctx: { windowHref: (sku: string) => string; complete: (r: WorkOrderRow) => void; held: string | null } }

const GONE = 'A product no longer in Replenishment'
const openWords = (wo: WorkOrder) => `${woRef(wo.id)} ${wo.status === 'IN_PROGRESS' ? 'in progress' : 'planned'}`

function MadeProduct({ sku, name, image, href }: { sku: string | null; name: string | null; image: string | null; href: string | null }) {
  return (
    <IdentityCell
      image={image}
      title={href && name ? <Link href={href} scroll={false} className="nds-cell-title-link">{name}</Link> : name ?? GONE}
      sub={<>{sku && <SkuTag>{sku}</SkuTag>}<Tag>Made here</Tag></>}
    />
  )
}

function MakeAction({ m: { row, open }, ctx, touch }: { m: MakeRow; ctx: MakeCell['ctx']; touch?: boolean }) {
  if (open) return <span>{openWords(open)}</span>
  const busy = ctx.busy.has(row.productId)
  return <Button size={touch ? undefined : 'sm'} touch={touch} block={touch} variant="primary" heldReason={ctx.held ?? (busy ? 'Planning…' : null)} onClick={() => ctx.plan(row)}><SteadyWords now={busy ? 'Planning…' : 'Plan work order'} all={['Plan work order', 'Planning…']} /></Button>
}

function WoAction({ r, ctx, touch }: { r: WorkOrderRow; ctx: WoCell['ctx']; touch?: boolean }) {
  if (r.booked) return <span className={s.cellSub}>{r.booked}</span>
  if (!isOpen(r.wo)) return <span className={s.cellSub}>—</span>
  return <Button size={touch ? undefined : 'sm'} touch={touch} block={touch} variant="primary" heldReason={ctx.held} aria-label={`Complete ${r.ref}`} onClick={() => ctx.complete(r)}>Complete…</Button>
}

const MAKE_COLUMNS: ColDef<MakeRow>[] = [
  { colId: 'product', headerName: 'Product', minWidth: 260, flex: 2, sortable: false, cellRenderer: (p: MakeCell) => p.data ? <MadeProduct sku={p.data.row.sku} name={p.data.row.name} image={makePhoto(p.data)} href={p.ctx.windowHref(p.data.row.sku)} /> : null },
  { colId: 'supply', headerName: 'Supply status', width: 140, sortable: false, cellRenderer: (p: MakeCell) => p.data ? <LevelPill r={p.data.row} /> : null },
  { colId: 'cover', headerName: 'Cover', width: 90, sortable: false, headerClass: 'ag-right-aligned-header', cellClass: 'ag-right-aligned-cell', valueGetter: p => (p.data?.row.daysOfStockLeft == null ? '—' : `${p.data.row.daysOfStockLeft} d`) },
  { colId: 'suggest', headerName: 'Suggest', width: 100, sortable: false, headerClass: 'ag-right-aligned-header', cellClass: 'ag-right-aligned-cell', valueGetter: p => p.data?.row.reorderQuantity ?? '' },
  { colId: 'at', headerName: 'Make at', width: 170, sortable: false, valueGetter: () => 'Our workshop' },
  {
    colId: 'action', headerName: 'Action', width: 180, sortable: false,
    cellRenderer: (p: MakeCell) => (p.data ? <MakeAction m={p.data} ctx={p.ctx} /> : null),
  },
]

const WO_COLUMNS: ColDef<WorkOrderRow>[] = [
  { colId: 'product', headerName: 'Product', minWidth: 240, flex: 2, sortable: false, cellRenderer: (p: WoCell) => p.data ? <MadeProduct sku={p.data.sku} name={p.data.name} image={p.data.thumbnailUrl} href={p.data.sku ? p.ctx.windowHref(p.data.sku) : null} /> : null },
  { colId: 'ref', headerName: 'Work order', width: 120, sortable: false, cellRenderer: (p: WoCell) => (p.data ? <b>{p.data.ref}</b> : null) },
  { colId: 'status', headerName: 'Status', width: 130, sortable: false, cellRenderer: (p: WoCell) => (p.data ? <Pill tone={p.data.status.tone} dot>{p.data.status.words}</Pill> : null) },
  {
    colId: 'made', headerName: 'Made', width: 170, sortable: false,
    cellRenderer: (p: WoCell) => p.data ? (
      <div className={s.cellStack}>
        <ProgressBar ariaLabel={`${p.data.ref}: ${p.data.made}`} value={p.data.madePct} />
        <span className={s.cellSub}>{p.data.made}</span>
      </div>
    ) : null,
  },
  { colId: 'created', headerName: 'Created', width: 110, sortable: false, valueGetter: p => (p.data ? dayWords(p.data.wo.createdAt) : '') },
  { colId: 'source', headerName: 'Source', width: 190, sortable: false, valueGetter: p => p.data?.source ?? '' },
  {
    colId: 'action', headerName: 'Action', width: 200, sortable: false,
    cellRenderer: (p: WoCell) => (p.data ? <WoAction r={p.data} ctx={p.ctx} /> : null),
  },
]

const dayWords = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short' }).format(new Date(iso))

const ROW_ID_MAKE = (p: { data: MakeRow }) => p.data.row.productId
/** A SKU that an open work order covers already has no box: nothing is made twice. */
const tickable = (m: MakeRow) => !m.open
const SELECTION = childRowSelection<MakeRow>({ selectAll: 'currentPage', canTick: tickable }) as NexusGridProps<MakeRow>['rowSelection']
const ROW_ID_WO = (p: { data: WorkOrderRow }) => p.data.wo.id

export function useWorkOrderPlanner(onChanged: () => void) {
  const { toast } = useToast()
  const gate = useRef(woPressGate())
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const plan = useCallback(async (row: SuggestionRow, qty?: number, note?: string): Promise<boolean> => {
    if (!gate.current.start(row.productId)) return false // a second press while the first runs: nothing is sent
    setBusy(b => new Set(b).add(row.productId))
    const body = planRequest(row, qty, note)
    let status: number | null = null
    let answer: { id?: string; error?: string } | null = null
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/work-orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      status = res.status
      answer = await res.json().catch(() => null)
    } catch { /* no answer: said below */ }
    gate.current.end(row.productId)
    setBusy(b => { const n = new Set(b); n.delete(row.productId); return n })
    const out = planWords(row.sku, body.quantity, status, answer)
    toast(out.text, out.ok ? 'success' : 'danger')
    if (out.ok || status == null) onChanged()
    return out.ok
  }, [toast, onChanged])
  return { plan, busy }
}

export function InHouseView({ rows, orders, ordersFailed, places, windowHref, heldReason, onChanged }: InHouseViewProps) {
  const narrow = useNarrow()
  const { toast } = useToast()
  const { status, has } = useAuth()
  const noAdjust = status === 'authed' && has('inventory.adjust') ? null : NO_ADJUST
  const [completing, setCompleting] = useState<WorkOrderRow | null>(null)
  const { plan, busy } = useWorkOrderPlanner(onChanged)
  const [q, setQ] = useState('')
  const [levels, setLevels] = useState<SupplyLevel[]>([])
  const [woQ, setWoQ] = useState('')
  const [woStatus, setWoStatus] = useState<'recent' | 'open' | 'all'>('recent')
  const [woPage, setWoPage] = useState({ offset: 0, size: 50 })

  const make = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return toMake(rows, orders).filter(m => (!needle || m.row.sku.toLowerCase().includes(needle) || m.row.name.toLowerCase().includes(needle)) && (!levels.length || levels.includes(levelOf(m.row))))
  }, [rows, orders, q, levels])
  const woRows = useMemo(() => {
    if (!orders) return null
    const shown = woStatus === 'all' ? orders : woStatus === 'open' ? orders.filter(isOpen) : recentOrders(orders)
    const needle = woQ.trim().toLowerCase()
    return workOrderRows(shown, rows).filter(r => !needle || r.ref.toLowerCase().includes(needle) || (r.sku ?? '').toLowerCase().includes(needle) || (r.name ?? '').toLowerCase().includes(needle))
  }, [orders, rows, woStatus, woQ])

  const ids = useMemo(() => make.filter(tickable).map(m => m.row.productId), [make])
  const ticks = useTreeTicks<MakeRow>(useMemo(() => ids.map(id => ({ id, leaves: [id] })), [ids]), useMemo(() => new Set(ids), [ids]))
  const ticked = make.filter(m => ticks.ticked.has(m.row.productId)).map(m => m.row)
  const bindTicks = ticks.bind
  const onReady = useCallback<NonNullable<NexusGridProps<MakeRow>['onGridReady']>>(e => bindTicks(e.api), [bindTicks])
  const [bulk, setBulk] = useState<SuggestionRow[] | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)

  const makeCtx = useMemo(() => ({ plan: (r: SuggestionRow) => void plan(r), busy, held: heldReason, windowHref: (sku: string) => windowHref(sku) }), [plan, busy, heldReason, windowHref])
  const makeCols = useMemo(() => MAKE_COLUMNS.map(c => ({ ...c, ...fixedRight(c), cellRendererParams: { ctx: makeCtx } })), [makeCtx])
  const woCtx = useMemo(() => ({ windowHref: (sku: string) => windowHref(sku), complete: setCompleting, held: noAdjust }), [windowHref, noAdjust])
  const woCols = useMemo(() => WO_COLUMNS.map(c => ({ ...c, ...fixedRight(c), cellRendererParams: { ctx: woCtx } })), [woCtx])

  const levelDim = [{
    key: 'supply', label: 'Supply status', kind: 'multiselect' as const, allLabel: 'Every status', value: levels,
    options: SUPPLY_LEVELS.map(l => ({ value: l, label: LEVEL_WORDS[l] })), onChange: (next: string[]) => setLevels(SUPPLY_LEVELS.filter(l => next.includes(l))),
  }]
  const statusDim = [{
    key: 'status', label: 'Status', kind: 'select' as const, value: woStatus,
    options: [{ value: 'recent', label: 'Open + done 30 d' }, { value: 'open', label: 'Open' }, { value: 'all', label: 'All (last 200)' }],
    onChange: (next: string) => setWoStatus(next === 'open' || next === 'all' ? next : 'recent'),
  }]

  const conflictBanner = conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); onChanged() }} reading={false} />
  const nothingToMake = make.length === 0 && rows.length > 0
    ? <EmptyState title="Nothing to make" description="Every made SKU has enough stock, or an open work order covers it." />
    : undefined
  const noOrders = ordersFailed && !orders
    ? <EmptyState title="Could not read the work orders" description={ordersFailed} action={<Button size="sm" touch={narrow} onClick={onChanged}>Try again</Button>} />
    : woRows && woRows.length === 0
      ? <EmptyState title="No work order" description="Plan one from a made SKU above, or with New work order." />
      : undefined
  const woShown = (woRows ?? []).slice(woPage.offset, woPage.offset + woPage.size)
  const woFooter = <AreaGridFooter offset={woPage.offset} pageSize={woPage.size} total={woRows ? woRows.length : null} onPage={offset => setWoPage(p => ({ ...p, offset }))} onPageSize={size => setWoPage({ offset: 0, size })} />
  const searchWo = (text: string) => { setWoQ(text); setWoPage(p => ({ ...p, offset: 0 })) }
  const bulkModal = bulk && (
    <BulkDraftModal
      rows={bulk}
      fills={[]}
      heldReason={heldReason}
      windowHref={windowHref}
      onClose={() => setBulk(null)}
      onDone={() => { ticks.clear(); onChanged() }}
      onConflict={sentence => { setBulk(null); setConflict(sentence) }}
    />
  )

  const completeModal = completing && (
    <CompleteWorkOrder
      key={completing.wo.id}
      row={completing}
      at={places}
      onClose={changed => { setCompleting(null); if (changed) onChanged() }}
      onDone={words => { setCompleting(null); toast(words, 'success'); onChanged() }}
    />
  )

  if (narrow) {
    return (
      <div className={s.phone}>
        {conflictBanner}
        <GridCardList<MakeRow>
          touch
          label="SKUs to make"
          rows={!orders && !ordersFailed ? null : make}
          rowId={m => m.row.productId}
          columns={MAKE_CARD}
          fields={makeFields(makeCtx)}
          photo={m => ({ src: makePhoto(m) })}
          count={`${make.length} ${make.length === 1 ? 'SKU' : 'SKUs'} to make`}
          search={<Input type="search" touch fieldClassName={s.phoneSearch} aria-label="Search a SKU" placeholder="Search" leadingIcon={<Search size={15} aria-hidden />} value={q} onChange={e => setQ(e.target.value)} />}
          tools={<FilterBar layout="chips" dimensions={levelDim} activeCount={levels.length} onClear={levels.length ? () => setLevels([]) : undefined} />}
          state={nothingToMake}
          selection={{
            selected: ticks.rowIds,
            onChange: ticks.setRows,
            actions: <Button touch variant="primary" heldReason={heldReason} onClick={() => setBulk(ticked)}><Hammer size={15} aria-hidden /> Work orders · {ticked.length}</Button>,
          }}
          isRowSelectable={m => (m.open ? `${openWords(m.open)}: it is not made twice` : null)}
          linkAs={Link}
        />
        <GridCardList<WorkOrderRow>
          touch
          label="Work orders"
          rows={ordersFailed && !orders ? [] : woRows ? woShown : null}
          rowId={r => r.wo.id}
          columns={WO_CARD}
          fields={woFields(woCtx)}
          photo={r => ({ src: r.thumbnailUrl })}
          count={woRows ? `${woRows.length} work ${woRows.length === 1 ? 'order' : 'orders'}` : undefined}
          search={<Input type="search" touch fieldClassName={s.phoneSearch} aria-label="Search a work order or SKU" placeholder="Search" leadingIcon={<Search size={15} aria-hidden />} value={woQ} onChange={e => searchWo(e.target.value)} />}
          tools={<FilterBar layout="chips" dimensions={statusDim} activeCount={woStatus === 'recent' ? 0 : 1} />}
          state={noOrders}
          linkAs={Link}
        />
        {woRows && woRows.length > woPage.size && woFooter}
        {bulkModal}
        {completeModal}
      </div>
    )
  }

  return (
    <GridDensityProvider value="compact">
      {conflictBanner}
      <GridCard toolbar={ticked.length ? (
        <GridToolbar count={`${ticked.length} ${ticked.length === 1 ? 'SKU' : 'SKUs'} ticked`}>
          <GridSelectionActions>
            <Button size="sm" touch={narrow} variant="primary" heldReason={heldReason} onClick={() => setBulk(ticked)}><Hammer size={13} aria-hidden /> <SelectionLabel>Work orders · {ticked.length}</SelectionLabel></Button>
            <Button size="sm" touch={narrow} variant="link" onClick={ticks.clear}>Clear</Button>
          </GridSelectionActions>
        </GridToolbar>
      ) : (
        <GridToolbar count={`${make.length} ${make.length === 1 ? 'SKU' : 'SKUs'} to make`}>
          <span className={s.search}><Input size="sm" type="search" touch={narrow} fieldClassName={s.searchField} aria-label="Search a SKU" placeholder="Search a SKU" leadingIcon={<Search size={13} aria-hidden />} value={q} onChange={e => setQ(e.target.value)} /></span>
          <FilterBar layout="chips" dimensions={levelDim} activeCount={levels.length} onClear={levels.length ? () => setLevels([]) : undefined} />
        </GridToolbar>
      )}>
        {nothingToMake ?? (
          <NexusGrid<MakeRow> domLayout="autoHeight" rows="two-line" rowData={make} getRowId={ROW_ID_MAKE} columnDefs={makeCols} rowSelection={SELECTION} suppressCellFocus={false} onGridReady={onReady} {...ticks.gridProps} loading={!orders && !ordersFailed} loadingOverlayComponent={GridLoadingOverlay} noRowsOverlayComponent={GridNoRowsOverlay} />
        )}
      </GridCard>
      <GridCard
        toolbar={(
          <GridToolbar count={woRows ? `${woRows.length} work ${woRows.length === 1 ? 'order' : 'orders'}` : 'Reading…'}>
            <span className={s.search}><Input size="sm" type="search" touch={narrow} fieldClassName={s.searchField} aria-label="Search a work order or SKU" placeholder="Search a work order or SKU" leadingIcon={<Search size={13} aria-hidden />} value={woQ} onChange={e => searchWo(e.target.value)} /></span>
            <FilterBar layout="chips" dimensions={statusDim} activeCount={woStatus === 'recent' ? 0 : 1} />
          </GridToolbar>
        )}
        footer={woFooter}
      >
        {noOrders ?? (
          <NexusGrid<WorkOrderRow> domLayout="autoHeight" rows="two-line" rowData={woShown} getRowId={ROW_ID_WO} columnDefs={woCols} suppressCellFocus={false} loading={!woRows} loadingOverlayComponent={GridLoadingOverlay} noRowsOverlayComponent={GridNoRowsOverlay} />
        )}
      </GridCard>
      {bulkModal}
      {completeModal}
    </GridDensityProvider>
  )
}

/** Actions last, fixed right. */
const fixedRight = (c: { colId?: string }) => (c.colId === 'action' ? { pinned: 'right' as const, lockPinned: true } : {})

// ── The phone cards: photo, name, SKU; the pill at the head; the action at the foot (look/TABLE-RULES.md, rule 10) ──

const makePhoto = (m: MakeRow) => m.row.thumbnailUrl ?? m.row.parentThumbnailUrl ?? null

const MAKE_CARD: ColDef<MakeRow>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: p => p.data?.row.name ?? '' },
  { colId: 'level', headerName: 'Level' },
  { colId: 'sku', headerName: 'SKU' },
  { colId: 'suggest', headerName: 'Suggest' },
  { colId: 'action', headerName: 'Action' },
]
// The state is an `aside`, not `cardMeta`: that one cut it ("O…"); an aside goes under a long name as a whole.
const makeFields = (ctx: MakeCell['ctx']) => ({
  level: { role: 'aside' as const, draw: (m: MakeRow) => <LevelPill r={m.row} /> },
  product: { role: 'title' as const, draw: (m: MakeRow) => <Link href={ctx.windowHref(m.row.sku)} scroll={false} className="nds-cardlist-link">{m.row.name}</Link> },
  sku: { role: 'subtitle' as const, draw: (m: MakeRow) => <SkuTag>{m.row.sku}</SkuTag> },
  suggest: { role: 'field' as const, draw: (m: MakeRow) => `${m.row.reorderQuantity.toLocaleString('en-GB')} u · cover ${m.row.daysOfStockLeft == null ? '—' : `${m.row.daysOfStockLeft} d`}` },
  action: { role: 'footer' as const, hideWhileSelecting: true, draw: (m: MakeRow) => <MakeAction m={m} ctx={ctx} touch /> },
})

const WO_CARD: ColDef<WorkOrderRow>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: p => p.data?.name ?? p.data?.ref ?? '' },
  { colId: 'state', headerName: 'State' },
  { colId: 'ref', headerName: 'Work order' },
  { colId: 'made', headerName: 'Made' },
  { colId: 'source', headerName: 'Source' },
  { colId: 'action', headerName: 'Action' },
]
const woFields = (ctx: WoCell['ctx']) => ({
  state: { role: 'aside' as const, draw: (r: WorkOrderRow) => <Pill tone={r.status.tone} dot>{r.status.words}</Pill> },
  product: { role: 'title' as const, draw: (r: WorkOrderRow) => (r.sku && r.name ? <Link href={ctx.windowHref(r.sku)} scroll={false} className="nds-cardlist-link">{r.name}</Link> : <b>{r.name ?? GONE}</b>) },
  ref: { role: 'subtitle' as const, draw: (r: WorkOrderRow) => <span className={s.links}>{r.sku && <SkuTag>{r.sku}</SkuTag>}<span>{r.ref}</span></span> },
  made: { role: 'field' as const, draw: (r: WorkOrderRow) => r.made },
  source: { role: 'field' as const, draw: (r: WorkOrderRow) => `${r.source} · created ${dayWords(r.wo.createdAt)}` },
  action: { role: 'footer' as const, draw: (r: WorkOrderRow) => (r.booked || isOpen(r.wo) ? <WoAction r={r} ctx={ctx} touch /> : null) },
})

/** The header's "New work order": a made SKU, how many, a note. One press at a time (no Idempotency-Key on the route). */
export function NewWorkOrderModal({ rows, heldReason, onClose, onChanged }: { rows: readonly SuggestionRow[]; heldReason: string | null; onClose: () => void; onChanged: () => void }) {
  const made = useMemo(() => rows.filter(r => r.isManufactured).sort((a, b) => a.sku.localeCompare(b.sku)), [rows])
  const [pick, setPick] = useState(made[0]?.productId ?? '')
  const row = made.find(r => r.productId === pick) ?? null
  const [qty, setQty] = useState<number>(row?.reorderQuantity || 1)
  const [note, setNote] = useState('')
  const { plan, busy } = useWorkOrderPlanner(onChanged)
  const running = row ? busy.has(row.productId) : false
  const held = heldReason ?? (!row ? 'No made SKU in Replenishment' : running ? 'Planning…' : qty < 1 ? 'Plan at least 1 unit' : null)
  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      closeHeld={running ? 'The work order is being planned' : null}
      title="New work order"
      subtitle="Made in our workshop. It shows under Work orders as Planned."
      footer={(
        <>
          <Button onClick={onClose} heldReason={running ? 'The work order is being planned' : null}>Cancel</Button>
          <Button variant="primary" heldReason={held} onClick={() => { if (row) void plan(row, qty, note || 'Planned by hand').then(ok => { if (ok) onClose() }) }}><SteadyWords now={running ? 'Planning…' : `Plan ${qty} units`} all={[`Plan ${qty} units`, 'Planning…']} /></Button>
        </>
      )}
    >
      <Field label="Made SKU">
        <Select aria-label="Made SKU" value={pick} onChange={e => { setPick(e.target.value); const r = made.find(x => x.productId === e.target.value); if (r) setQty(r.reorderQuantity || 1) }}>
          {made.map(r => <option key={r.productId} value={r.productId}>{r.sku} · {r.name}</option>)}
        </Select>
      </Field>
      <Field label="Units">
        <NumberStepper value={qty} min={1} onChange={n => setQty(Math.max(1, Math.round(n)))} suffix="u" decrementLabel="Fewer units" incrementLabel="More units" />
      </Field>
      <Field label="Note">
        <Input aria-label="Note" placeholder="Why, for whom" value={note} onChange={e => setNote(e.target.value)} />
      </Field>
    </Modal>
  )
}
