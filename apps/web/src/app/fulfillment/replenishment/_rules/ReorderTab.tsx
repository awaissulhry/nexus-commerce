'use client'

/**
 * Rules › Reorder settings (board R17).
 *
 *   Notice    old Stock reorder points (N1), only when some differ from these settings (GET …/old-reorder-points): Review
 *             lists them beside the number of now; a person opens the SKU and types it. Nothing is taken over by itself
 *   List      Product · Supplier · lead · MOQ · Reorder point (auto / by hand) · Reorder qty · Safety (worked out) ·
 *             Auto-PO (switch; "Not replenished" when off) · ✎
 *             The sizes of one product stand under it (look/TABLE-RULES.md); its ✎ and its tick take all its sizes.
 *             toolbar = count · search · Supplier · Buy or make · Set by hand · Auto-PO · Active · Clear | Views ·
 *             Export CSV; ticks → "Edit N…" · "Apply to every match (N)…" · Clear
 *   Form      ReorderModal: PUT …/replenishment/rules/:productId with the stored updatedAt (409 STALE_RULE → the
 *             inline banner); lead time / MOQ → PATCH …/suppliers/:supplierId/products/:productId; bulk → PUT …/rules
 *
 * The rows are the suggestion rows (every product the page knows, with the worked-out numbers) joined with the stored
 * settings (`StoredRulesRead`, read by the page). One Idempotency-Key per press.
 */
import { useCallback, useMemo, useState } from 'react'
import { Pencil, Search } from 'lucide-react'
import { Banner, EmptyState, Modal, SummaryTable, useToast } from '@/design-system/components'
import { GridCard, GridSelectionActions, SelectionLabel, SkuTag, csvFileName, downloadCsv, type ColDef } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Pill, Select, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { usePolledList, type UsePolledListResult } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import { useChildRows } from '../../_ui/table/useChildRows'
import { childrenOfFamily, familyRows, inFamilyOrder, sizesWords, type FamilyRow } from '../_lib/families'
import { applyTicks, tickedRows as boxesOn } from '../_lib/treeTicks'
import { useOpenFamilies } from '../_lib/useOpenFamilies'
import { windowHref } from '../../_area/window/windowParam'
import { PlanFooter } from '../_plan/PlanFooter'
import { answerError, csvLines, plural, readFailedWords } from '../_plan/planWords'
import { SKU_WINDOW } from '../_lib/replParams'
import {
  NO_REORDER_FILTERS, REORDER_FAMILY, REORDER_VIEWS, bulkRows, bulkWords, familySupplier, filterReorder, oldPointWords, pointCell, qtyCell, reorderCsvRows, reorderFiltered,
  reorderRows, rulePatch, safetyWords, spanWords, staleWords, supplierLine, supplierMissing, supplierPatch,
  type BulkAnswer, type ByHand, type BuyMake, type OldPoint, type OnOff, type ReorderFilters, type ReorderForm, type ReorderRow, type ReorderSource,
} from './reorderModel'
import { ReorderModal, type CatalogRow } from './ReorderModal'
import { RULES_API, RULES_PATH, type RulesContext, type StoredRulesRead } from './rulesShared'
import s from './rules.module.css'

const ON_OFF = [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]

/** A product with its sizes on this page, or one SKU. */
type ShownRow = FamilyRow<ReorderRow> & { sizes?: FamilyRow<ReorderRow>[] }
const rowIdOf = (d: ShownRow) => d.id
const isFamily = (d: ShownRow) => d.kind === 'family'
const sizesOf = (d: ShownRow) => d.sizes ?? null
/** The SKUs a row stands for: every size on the list, or itself. */
const membersOf = (d: ShownRow): ReorderRow[] => (d.kind === 'family' ? d.members : [d.row])
const lowest = (d: ShownRow, of: (r: ReorderRow) => number) => Math.min(...membersOf(d).map(of))

/** The phone card: photo, name, SKU, the numbers, Edit at the foot. */
const CARD_COLUMNS: ColDef<ShownRow>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: p => (p.data ? (p.data.kind === 'family' ? p.data.head.name ?? p.data.head.sku : p.data.row.name) : '') },
  { colId: 'sku', headerName: 'SKU' },
  { colId: 'supplier', headerName: 'Supplier' },
  { colId: 'point', headerName: 'Reorder point' },
  { colId: 'qty', headerName: 'Reorder qty' },
  { colId: 'autoPo', headerName: 'Auto-PO' },
  { colId: 'edit', headerName: 'Edit' },
]

export interface ReorderTabProps {
  ctx: RulesContext
  enabled: boolean
  stored: StoredRulesRead
  /** The suggestion rows, read by the page (the tab count is the same rows). */
  read: UsePolledListResult<{ suggestions: ReorderSource[] }>
}

export function ReorderTab({ ctx, enabled, stored, read }: ReorderTabProps) {
  const { toast } = useToast()
  const suppliers = usePolledList<{ items: Array<{ id: string; name: string }> }>({ url: enabled ? '/api/fulfillment/suppliers?activeOnly=true' : null, intervalMs: 600_000 })
  const [filters, setFilters] = useState<ReorderFilters>(NO_REORDER_FILTERS)
  const [offset, setOffset] = useState(0)
  const [pageSize, setPageSize] = useState(25)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [editing, setEditing] = useState<string[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [formError, setFormError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const [formConflict, setFormConflict] = useState<string | null>(null)
  const [noticeOff, setNoticeOff] = useState(false)
  const [review, setReview] = useState(false)
  const oldPoints = usePolledList<{ items: OldPoint[] }>({ url: enabled ? `${RULES_API}/old-reorder-points` : null, intervalMs: 600_000 })
  const old = Array.isArray(oldPoints.data?.items) ? oldPoints.data!.items : []

  const sources = useMemo(() => (Array.isArray(read.data?.suggestions) ? read.data!.suggestions : null), [read.data])
  const rows = useMemo(() => (sources && stored.data ? reorderRows(sources, stored.data) : null), [sources, stored.data])
  const shown = useMemo(() => (rows ? filterReorder(rows, filters) : []), [rows, filters])
  // A page is cut by SKUs; a product cut by the page's edge shows on both pages and stands for all its sizes on the list.
  const heads = useMemo(() => {
    const onPage = new Set(inFamilyOrder(shown, REORDER_FAMILY).slice(offset, offset + pageSize).map(r => r.productId))
    return familyRows(shown, REORDER_FAMILY).flatMap((d): ShownRow[] => {
      if (d.kind === 'sku') return onPage.has(d.id) ? [d] : []
      const sizes = childrenOfFamily(d, REORDER_FAMILY).filter(c => onPage.has(c.id))
      return sizes.length ? [{ ...d, sizes }] : []
    })
  }, [shown, offset, pageSize])
  const tree = useChildRows<ShownRow>({
    rows: heads,
    rowId: rowIdOf,
    hasChildren: isFamily,
    childrenOf: sizesOf,
    ...useOpenFamilies(heads),
    linesWords: d => (d.kind === 'family' ? sizesWords(d.sizes?.length ?? 0) : ''),
    nameOf: d => (d.kind === 'family' ? d.head.name ?? d.head.sku ?? 'this product' : d.row.name),
  })
  const nodes = useMemo(() => tree.data.map(d => ({ id: d.id, leaves: membersOf(d).map(r => r.productId) })), [tree.data])
  const boxes = useMemo(() => new Set(boxesOn(ticked, nodes)), [ticked, nodes])
  const filtered = reorderFiltered(filters)
  const supplierList = suppliers.data?.items ?? []
  const byId = useMemo(() => new Map((rows ?? []).map(r => [r.productId, r])), [rows])
  const editRows = (editing ?? []).map(id => byId.get(id)).filter((r): r is ReorderRow => !!r)
  const tickedRows = [...ticked].map(id => byId.get(id)).filter((r): r is ReorderRow => !!r)
  const refresh = useCallback(() => { read.refetch(); stored.refetch(); suppliers.refetch(); oldPoints.refetch() }, [read, stored, suppliers, oldPoints])
  const setF = (patch: Partial<ReorderFilters>) => { setFilters(f => ({ ...f, ...patch })); setOffset(0) }
  const view = REORDER_VIEWS.find(v => JSON.stringify(v.filters) === JSON.stringify(filters))?.id ?? ''
  const hrefFor = (sku: string) => windowHref(SKU_WINDOW, `${RULES_PATH}?tab=reorder`, sku)
  const failed = (read.error && !sources) || (stored.error && !stored.data)

  /** PUT one SKU's rule fields; answers 'ok', 'stale' (banner set) or the words of a failure. */
  const putRule = useCallback(async (r: ReorderRow, patch: Record<string, unknown>, where: 'form' | 'list'): Promise<'ok' | 'stale' | string> => {
    const res = await sendCommand<{ error?: string; code?: string }>(
      commandKeyFor(`repl-reorder:${r.productId}:${JSON.stringify(patch)}`),
      `${getBackendUrl()}${RULES_API}/rules/${encodeURIComponent(r.productId)}`,
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedUpdatedAt: r.stored?.updatedAt ?? null, ...patch }) },
    )
    if (res.conflict) return commandConflictMessage(res.conflict, 'save')
    if (res.response.status === 409) {
      const words = staleWords(r.sku, res.body)
      if (where === 'form') setFormConflict(words)
      else setConflict(words)
      return 'stale'
    }
    if (!res.response.ok) return answerError(res.body, res.response.status)
    return 'ok'
  }, [])

  const saveOne = useCallback(async (r: ReorderRow, form: ReorderForm, cat: CatalogRow | null) => {
    if (!ctx.canRun || saving) return
    setSaving(true)
    setFormError(null)
    try {
      const rp = rulePatch(r, form)
      const sp = cat && r.supplierId && form.supplierId === r.supplierId ? supplierPatch(form, cat) : {}
      if (!Object.keys(rp).length && !Object.keys(sp).length) { setEditing(null); toast('Nothing changed.', 'info'); return }
      if (Object.keys(rp).length) {
        const out = await putRule(r, rp, 'form')
        if (out === 'stale') return
        if (out !== 'ok') { setFormError(out); return }
      }
      if (Object.keys(sp).length) {
        const res = await sendCommand<{ error?: string }>(
          commandKeyFor(`repl-reorder-catalog:${r.supplierId}:${r.productId}:${JSON.stringify(sp)}`),
          `${getBackendUrl()}/api/fulfillment/suppliers/${encodeURIComponent(r.supplierId!)}/products/${encodeURIComponent(r.productId)}`,
          { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sp) },
        )
        if (res.conflict) { setFormError(commandConflictMessage(res.conflict, 'save')); return }
        if (!res.response.ok) { setFormError(`The reorder settings were saved; the lead time / MOQ were not: ${answerError(res.body, res.response.status)}`); refresh(); return }
      }
      setEditing(null)
      setFormConflict(null)
      toast(`${r.sku} saved. The suggestions use it from now on.`, 'success')
      refresh()
    } catch {
      setFormError('Not sure if it was saved: Nexus did not answer. Press Save again: the same request never runs twice.')
    } finally {
      setSaving(false)
    }
  }, [ctx.canRun, saving, putRule, toast, refresh])

  const saveBulk = useCallback(async (list: ReorderRow[], form: ReorderForm) => {
    if (!ctx.canRun || saving) return
    const body = bulkRows(list, form)
    if (!body.length) { setEditing(null); toast('Nothing changed.', 'info'); return }
    setSaving(true)
    setFormError(null)
    try {
      const res = await sendCommand<BulkAnswer & { error?: string }>(
        commandKeyFor(`repl-reorder-bulk:${JSON.stringify(body)}`),
        `${getBackendUrl()}${RULES_API}/rules`,
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: body }) },
      )
      if (res.conflict) { setFormError(commandConflictMessage(res.conflict, 'save')); return }
      if (!res.body || (!res.response.ok && !res.body.saved)) { setFormError(answerError(res.body, res.response.status)); return }
      const w = bulkWords(res.body, id => byId.get(id)?.sku ?? id)
      setEditing(null)
      setTicked(new Set())
      toast(w.text, w.tone)
      refresh()
    } catch {
      setFormError('Not sure if it was saved: Nexus did not answer. Press Apply again: the same request never runs twice.')
    } finally {
      setSaving(false)
    }
  }, [ctx.canRun, saving, toast, refresh, byId])

  const toggleAutoPo = useCallback(async (r: ReorderRow, next: boolean) => {
    if (!ctx.canRun || busy.has(r.productId)) return
    setBusy(b => new Set(b).add(r.productId))
    try {
      const out = await putRule(r, { autoTriggerEnabled: next }, 'list')
      if (out === 'ok') { toast(`Auto-PO for ${r.sku} is ${next ? 'on' : 'off'}.`, 'success'); stored.refetch() }
      else if (out !== 'stale') toast(`${r.sku}: ${out}`, 'danger')
    } catch {
      toast(`Not sure if ${r.sku} was saved: Nexus did not answer. Press again: the same request never runs twice.`, 'danger')
    } finally {
      setBusy(b => { const n = new Set(b); n.delete(r.productId); return n })
    }
  }, [ctx.canRun, busy, putRule, toast, stored])

  const open = (ids: string[]) => { setFormError(null); setFormConflict(null); setEditing(ids) }

  /** A number of one SKU with how it was set; a product shows the span of its sizes. */
  const numberCell = (d: ShownRow, cell: typeof pointCell | typeof qtyCell) => {
    if (d.kind === 'family') {
      const cells = d.members.map(cell)
      const byHand = cells.filter(c => c.by === 'by hand').length
      return <span className={s.row}><strong className={s.num}>{spanWords(cells.map(c => c.value))}</strong>{byHand > 0 && <span className={s.cellSub}>{byHand} by hand</span>}</span>
    }
    const c = cell(d.row)
    return <span className={s.row}><strong className={s.num}>{c.value.toLocaleString('en-GB')}</strong>{c.by === 'by hand' ? <Pill tone="warning">by hand</Pill> : <span className={s.cellSub}>auto</span>}</span>
  }

  const columns: Column<ShownRow>[] = [
    {
      // Set widths + wrapping text for the two long cells: every column fits the card at 1440.
      key: 'product', label: 'Product', width: 330, render: d => {
        if (d.kind === 'family') {
          const name = d.head.name ?? d.head.sku ?? 'Product family'
          return <RowIdentity tree={tree.control} row={d} image={d.head.thumbnailUrl} fallbackImage={d.members[0]?.thumbnailUrl} title={<b className={s.wrap}>{name}</b>} sku={d.head.sku} sub={<span>{sizesWords(d.members.length)}</span>} />
        }
        const r = d.row
        return (
          <RowIdentity
            tree={tree.control}
            row={d}
            image={r.thumbnailUrl}
            fallbackImage={d.parentPhoto}
            title={<Link href={hrefFor(r.sku)} scroll={false} className={`nds-cell-title-link ${s.wrap}`} title={`Open ${r.name}`}>{r.name}</Link>}
            sub={<><SkuTag>{r.sku}</SkuTag>{r.isManufactured ? <Tag tone="neutral">Made here</Tag> : r.channels.map(c => <Tag key={c} tone={c === 'FBA' ? 'info' : 'neutral'}>{c}</Tag>)}</>}
          />
        )
      },
    },
    {
      key: 'supplier', label: 'Supplier · lead · MOQ', width: 220, render: d => {
        if (d.kind === 'family') return <span className={s.wrap}>{familySupplier(d.members)}</span>
        const r = d.row
        return (
          <span className={`${s.cellStack} ${s.wrap}`}>
            {supplierMissing(r) ? <span><Pill tone="warning">Not set</Pill></span> : <span>{r.isManufactured ? 'Made in house' : r.supplierName ?? '—'}</span>}
            <span className={s.cellSub}>{supplierLine(r)}</span>
          </span>
        )
      },
    },
    { key: 'point', label: 'Reorder point', numeric: true, sortable: true, sortValue: d => lowest(d, r => pointCell(r).value), render: d => numberCell(d, pointCell) },
    { key: 'qty', label: 'Reorder qty', numeric: true, sortable: true, sortValue: d => lowest(d, r => qtyCell(r).value), render: d => numberCell(d, qtyCell) },
    { key: 'safety', label: 'Safety (worked out)', render: d => (d.kind === 'family' ? null : safetyWords(d.row)) },
    {
      key: 'autoPo', label: 'Auto-PO', render: d => {
        if (d.kind === 'family') return <span className={s.cellSub}>{d.members.filter(r => r.autoPo).length} of {d.members.length} on</span>
        const r = d.row
        return (
          <span className={s.row}>
            <Toggle size={ctx.narrow ? 'md' : 'sm'} checked={r.autoPo} aria-label={`Auto-PO for ${r.sku}`} disabled={!!ctx.heldReason || busy.has(r.productId)} title={ctx.heldReason ?? (busy.has(r.productId) ? 'Saving…' : undefined)} onChange={v => void toggleAutoPo(r, v)} />
            {!r.isActive && <Tag tone="neutral">Not replenished</Tag>}
          </span>
        )
      },
    },
    {
      key: 'edit', label: <span className="sr-only">Edit</span>, prefsLabel: 'Edit', width: 64, stickyRight: true, render: d => (
        <Button size="sm" variant="quiet" className="icon" touch={ctx.narrow} aria-label={d.kind === 'family' ? `Edit the ${sizesWords(d.members.length)} of ${d.head.name ?? d.head.sku ?? 'this product'}` : `Edit ${d.row.sku}`} heldReason={ctx.heldReason} onClick={() => open(membersOf(d).map(r => r.productId))}><Pencil size={14} aria-hidden /></Button>
      ),
    },
  ]

  const cell = (key: string) => columns.find(c => c.key === key)!.render!
  const cardFields = {
    product: {
      role: 'title' as const,
      draw: (d: ShownRow) => (d.kind === 'family' ? <b>{d.head.name ?? d.head.sku}</b> : <Link href={hrefFor(d.row.sku)} scroll={false} className="nds-cardlist-link">{d.row.name}</Link>),
    },
    sku: { role: 'subtitle' as const, draw: (d: ShownRow) => { const sku = d.kind === 'family' ? d.head.sku : d.row.sku; return sku ? <SkuTag>{sku}</SkuTag> : null } },
    supplier: { role: 'field' as const, draw: cell('supplier') },
    point: { role: 'field' as const, draw: cell('point') },
    qty: { role: 'field' as const, draw: cell('qty') },
    autoPo: { role: 'field' as const, draw: cell('autoPo') },
    edit: {
      role: 'footer' as const,
      hideWhileSelecting: true,
      draw: (d: ShownRow) => <Button touch block heldReason={ctx.heldReason} onClick={() => open(membersOf(d).map(r => r.productId))}><Pencil size={15} aria-hidden /> {d.kind === 'family' ? `Edit ${sizesWords(d.members.length)}` : 'Edit'}</Button>,
    },
  }

  const body = failed
    ? <ReadError thing="the reorder settings" error={readFailedWords(read.error ?? stored.error)} shown={false} onRetry={refresh} reading={read.loading || stored.loading} />
    : !rows
      ? <div className={s.skeleton} aria-busy="true" aria-label="Reorder settings · loading">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} height={28} />)}</div>
      : shown.length === 0
        ? (filtered
          ? <EmptyState title="No SKU matches" description="Clear a filter or the search to see more." action={<Button size="sm" onClick={() => setF(NO_REORDER_FILTERS)}>Clear filters</Button>} />
          : <EmptyState title="No SKU to set yet" description="A SKU shows here once it has stock or sales Nexus can work out a reorder point from." />)
        : (
          <DataGrid<ShownRow>
            ariaLabel="Reorder settings"
            size="md"
            columns={columns}
            rows={heads}
            rowKey={rowIdOf}
            expanded={tree.open}
            getSubRows={d => d.sizes}
            subRowSelectable
            selectable
            rowSelectable={() => !ctx.heldReason}
            rowSelectableHint={ctx.heldReason ?? undefined}
            selected={boxes}
            onSelectedChange={next => setTicked(t => applyTicks(t, nodes, [...next]))}
          />
        )

  const supplierOptions = [{ value: 'none', label: 'No supplier' }, ...supplierList.map(x => ({ value: x.id, label: x.name }))]
  const dimensions: FilterDimension[] = [
    { key: 'supplier', label: 'Supplier', kind: 'multiselect', allLabel: 'Every supplier', value: filters.suppliers, options: supplierOptions, onChange: next => setF({ suppliers: [...next] }) },
    { key: 'buy', label: 'Buy or make', kind: 'multiselect', allLabel: 'Buy and make', value: filters.buyMake, options: [{ value: 'buy', label: 'Buy' }, { value: 'make', label: 'Make' }], onChange: next => setF({ buyMake: next as BuyMake[] }) },
    { key: 'hand', label: 'Set by hand', kind: 'multiselect', allLabel: 'Any', value: filters.byHand, options: [{ value: 'point', label: 'Reorder point' }, { value: 'qty', label: 'Reorder qty' }, { value: 'none', label: 'Nothing by hand' }], onChange: next => setF({ byHand: next as ByHand[] }) },
    { key: 'autoPo', label: 'Auto-PO', kind: 'multiselect', allLabel: 'On and off', value: filters.autoPo, options: ON_OFF, onChange: next => setF({ autoPo: next as OnOff[] }) },
    { key: 'active', label: 'Active', kind: 'multiselect', allLabel: 'On and off', value: filters.active, options: ON_OFF, onChange: next => setF({ active: next as OnOff[] }) },
  ]
  const activeCount = (filters.q.trim() ? 1 : 0) + filters.suppliers.length + filters.buyMake.length + filters.byHand.length + filters.autoPo.length + filters.active.length
  const viewsAndExport = (
    <>
      <Select size="sm" touch={ctx.narrow} aria-label="Views" value={view} onChange={e => { const v = REORDER_VIEWS.find(x => x.id === e.target.value); if (v) setF(v.filters) }}>
        {!view && <option value="">Views: Custom</option>}
        {REORDER_VIEWS.map(v => <option key={v.id} value={v.id}>Views: {v.label}</option>)}
      </Select>
      <Button size="sm" touch={ctx.narrow} heldReason={shown.length ? null : 'No rows to export'} onClick={() => downloadCsv(csvFileName('replenishment-reorder-settings', { filtered }), csvLines(reorderCsvRows(shown)))}>Export CSV</Button>
    </>
  )
  const footer = rows && shown.length > 0 ? (
    <PlanFooter offset={offset} pageSize={pageSize} total={shown.length} noun="SKUs" note="a number set by hand wins over auto; empty = auto" onPage={setOffset} onPageSize={n => { setPageSize(n); setOffset(0) }} />
  ) : undefined
  const bulkButtons = (
    <>
      <Button size={ctx.narrow ? undefined : 'sm'} touch={ctx.narrow} variant="primary" heldReason={ctx.heldReason} onClick={() => open(tickedRows.map(r => r.productId))}><SelectionLabel>Edit {ticked.size}…</SelectionLabel></Button>
      <Button size={ctx.narrow ? undefined : 'sm'} touch={ctx.narrow} heldReason={ctx.heldReason} onClick={() => open(shown.map(r => r.productId))}><SelectionLabel>Apply to every match ({shown.length})…</SelectionLabel></Button>
    </>
  )
  const toolbar = ticked.size > 0
    ? (
      <GridToolbar count={`${ticked.size} of ${shown.length.toLocaleString('en-GB')} ticked`}>
        <GridSelectionActions>
          {bulkButtons}
          <Button size="sm" variant="link" onClick={() => setTicked(new Set())}>Clear</Button>
        </GridSelectionActions>
      </GridToolbar>
    )
    : (
      <GridToolbar
        count={rows ? `${filtered ? `${shown.length.toLocaleString('en-GB')} of ` : ''}${plural(rows.length, 'SKU', 'SKUs')}` : failed ? 'Not read' : 'Reading…'}
        right={viewsAndExport}
      >
        <span className={s.toolbarSearch}>
          <Input size="sm" type="search" aria-label="Search a SKU" placeholder="Search a SKU" leadingIcon={<Search size={13} aria-hidden />} value={filters.q} onChange={e => setF({ q: e.target.value })} />
        </span>
        <FilterBar
          layout="chips"
          dimensions={dimensions}
          onClear={filtered ? () => setF(NO_REORDER_FILTERS) : undefined}
          activeCount={activeCount}
        />
      </GridToolbar>
    )

  const head = {
    updatedAt: read.lastFetchedAt, failed: !!(read.error || stored.error), reading: read.loading || stored.loading, onRefresh: refresh,
  }

  return ctx.frame(head, (
    <>
      {rows && (read.error || stored.error) && <RefreshFailedBanner thing="the reorder settings" error={readFailedWords(read.error ?? stored.error)} at={read.lastFetchedAt} onRetry={refresh} reading={read.loading || stored.loading} />}
      {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refresh() }} reading={stored.loading} />}
      {!ctx.canRun && <Banner tone="info" title="You can look, not change">Your role can read rules and reorder settings. Changes need the &quot;Run replenishment&quot; permission.</Banner>}
      {!noticeOff && old.length > 0 && (
        <Banner tone="info" title={`${plural(old.length, 'SKU has', 'SKUs have')} another reorder point from the old Stock page`} onDismiss={() => setNoticeOff(true)} action={<Button size="sm" touch={ctx.narrow} onClick={() => setReview(true)}>Review</Button>}>
          The suggestions do not use those old numbers. Type one here if it must count.
        </Banner>
      )}
      {ctx.narrow && !failed ? (
        <>
          <div className={s.row}>{viewsAndExport}</div>
          <GridCardList<ShownRow>
            touch
            label="Reorder settings"
            rows={rows ? tree.list : null}
            rowId={rowIdOf}
            tree={tree.cardTree}
            photo={d => ({ src: d.kind === 'family' ? d.head.thumbnailUrl ?? d.members[0]?.thumbnailUrl ?? null : d.row.thumbnailUrl ?? d.parentPhoto })}
            columns={CARD_COLUMNS}
            fields={cardFields}
            count={rows ? `${shown.length.toLocaleString('en-GB')} ${shown.length === 1 ? 'SKU' : 'SKUs'}` : undefined}
            search={<Input type="search" touch fieldClassName={s.phoneSearch} aria-label="Search a SKU" placeholder="Search" leadingIcon={<Search size={15} aria-hidden />} value={filters.q} onChange={e => setF({ q: e.target.value })} />}
            tools={<FilterBar layout="chips" dimensions={dimensions} onClear={filtered ? () => setF(NO_REORDER_FILTERS) : undefined} activeCount={activeCount} />}
            state={rows && shown.length === 0 ? body : undefined}
            selection={{ selected: [...boxes], count: ticked.size, onChange: ids => setTicked(t => applyTicks(t, nodes, ids)), actions: bulkButtons }}
            isRowSelectable={() => ctx.heldReason}
            linkAs={Link}
          />
          {footer}
        </>
      ) : (
        <GridCard
          toolbar={toolbar}
          footer={footer}
        >
          {body}
        </GridCard>
      )}

      {review && (
        <Modal open size="lg" onClose={() => setReview(false)} title="Reorder points from the old Stock page" subtitle="Only the number in Here now counts. Edit opens the SKU: type the number that must count from now on." footer={<Button onClick={() => setReview(false)}>Close</Button>}>
          {old.length === 0 ? <p className={s.muted}>No old number is different any more.</p> : (
            <SummaryTable
              label="Reorder points from the old Stock page"
              stackOnPhone
              columns={['Product', 'Old Stock page', 'Here now', 'Edit']}
              align={[undefined, undefined, 'right', 'right']}
              widths={[undefined, '28%', '110px', '88px']}
              rows={old.map(o => {
                const r = byId.get(o.productId)
                const now = r ? pointCell(r) : null
                return { id: o.productId, cells: [
                  <span key="p" className={s.cellStack}><span>{o.name}</span><SkuTag>{o.sku}</SkuTag></span>,
                  <span key="o" className={s.cellStack}>{o.places.map(p => <span key={p.code}>{oldPointWords({ places: [p] })}</span>)}</span>,
                  now ? `${now.value.toLocaleString('en-GB')} · ${now.by}` : '—',
                  <Button key="e" size="sm" touch={ctx.narrow} aria-label={`Edit ${o.sku}`} heldReason={ctx.heldReason ?? (r ? null : 'This SKU is not in the list of Replenishment')} onClick={() => { setReview(false); open([o.productId]) }}>Edit</Button>,
                ] }
              })}
            />
          )}
        </Modal>
      )}
      {editing && editRows.length > 0 && (
        <ReorderModal
          rows={editRows}
          suppliers={supplierList}
          heldReason={ctx.heldReason}
          busy={saving}
          error={formError}
          conflict={formConflict ? <ConflictBanner sentence={formConflict} onReload={() => { setFormConflict(null); refresh() }} reading={stored.loading} /> : null}
          onClose={() => { setEditing(null); setFormConflict(null) }}
          onSave={(f, cat) => void (editRows.length === 1 ? saveOne(editRows[0]!, f, cat) : saveBulk(editRows, f))}
        />
      )}
    </>
  ))
}
