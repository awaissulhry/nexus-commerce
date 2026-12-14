'use client'

/**
 * Rules › Reorder settings (board R17).
 *
 *   Notice    old Stock reorder points (N1) — Coming later: no read lists them yet
 *   List      Product · Supplier · lead · MOQ · Reorder point (auto / by hand) · Reorder qty · Safety (worked out) ·
 *             Auto-PO (switch; "Not replenished" when off) · ✎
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
import { Banner, EmptyState, useToast } from '@/design-system/components'
import { GridCard, GridSelectionActions, IdentityCell, SelectionLabel, csvFileName, downloadCsv } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { FilterBar, GridToolbar } from '@/design-system/patterns'
import { Button, Input, Pill, Select, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { usePolledList, type UsePolledListResult } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { windowHref } from '../../_area/window/windowParam'
import { PlanFooter } from '../_plan/PlanFooter'
import { answerError, csvLines, plural, readFailedWords } from '../_plan/planWords'
import { SKU_WINDOW } from '../_lib/replParams'
import {
  NO_REORDER_FILTERS, REORDER_VIEWS, bulkRows, bulkWords, filterReorder, pointCell, qtyCell, reorderCsvRows, reorderFiltered,
  reorderRows, rulePatch, safetyWords, staleWords, supplierLine, supplierMissing, supplierPatch,
  type BulkAnswer, type ByHand, type BuyMake, type OnOff, type ReorderFilters, type ReorderForm, type ReorderRow, type ReorderSource,
} from './reorderModel'
import { ReorderModal, type CatalogRow } from './ReorderModal'
import { RULES_API, RULES_PATH, type RulesContext, type StoredRulesRead } from './rulesShared'
import s from './rules.module.css'

const OLD_POINTS_LATER = 'Coming later: Nexus cannot yet list the SKUs whose old Stock reorder point differs from these settings.'
const ON_OFF = [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]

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
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<string[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [formError, setFormError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const [formConflict, setFormConflict] = useState<string | null>(null)
  const [noticeOff, setNoticeOff] = useState(false)

  const sources = useMemo(() => (Array.isArray(read.data?.suggestions) ? read.data!.suggestions : null), [read.data])
  const rows = useMemo(() => (sources && stored.data ? reorderRows(sources, stored.data) : null), [sources, stored.data])
  const shown = useMemo(() => (rows ? filterReorder(rows, filters) : []), [rows, filters])
  const page = shown.slice(offset, offset + pageSize)
  const filtered = reorderFiltered(filters)
  const supplierList = suppliers.data?.items ?? []
  const byId = useMemo(() => new Map((rows ?? []).map(r => [r.productId, r])), [rows])
  const editRows = (editing ?? []).map(id => byId.get(id)).filter((r): r is ReorderRow => !!r)
  const tickedRows = [...ticked].map(id => byId.get(id)).filter((r): r is ReorderRow => !!r)
  const refresh = useCallback(() => { read.refetch(); stored.refetch(); suppliers.refetch() }, [read, stored, suppliers])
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
      toast(`${r.sku} saved. Suggestions use it at the next recompute.`, 'success')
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

  const columns: Column<ReorderRow>[] = [
    {
      // Set widths + wrapping text for the two long cells: every column fits the card at 1440.
      key: 'product', label: 'Product', width: 300, render: r => (
        <IdentityCell
          image={r.thumbnailUrl}
          title={<Link href={hrefFor(r.sku)} scroll={false} className={`nds-cell-title-link ${s.wrap}`} title="Open the SKU window">{r.name}</Link>}
          sub={(
            <span className={s.row}>
              <span className={s.mono}>{r.sku}</span>
              {r.isManufactured ? <Tag tone="neutral">Made here</Tag> : r.channels.map(c => <Tag key={c} tone={c === 'FBA' ? 'info' : 'neutral'}>{c}</Tag>)}
            </span>
          )}
        />
      ),
    },
    {
      key: 'supplier', label: 'Supplier · lead · MOQ', width: 230, render: r => (
        <span className={`${s.cellStack} ${s.wrap}`}>
          {supplierMissing(r) ? <span><Pill tone="warning">Not set</Pill></span> : <span>{r.isManufactured ? 'Made in house' : r.supplierName ?? '—'}</span>}
          <span className={s.cellSub}>{supplierLine(r)}</span>
        </span>
      ),
    },
    {
      key: 'point', label: 'Reorder point', numeric: true, sortable: true, sortValue: r => pointCell(r).value, render: r => {
        const c = pointCell(r)
        return <span className={s.row}><strong className={s.num}>{c.value.toLocaleString('en-GB')}</strong>{c.by === 'by hand' ? <Pill tone="warning">by hand</Pill> : <span className={s.cellSub}>auto</span>}</span>
      },
    },
    {
      key: 'qty', label: 'Reorder qty', numeric: true, sortable: true, sortValue: r => qtyCell(r).value, render: r => {
        const c = qtyCell(r)
        return <span className={s.row}><strong className={s.num}>{c.value.toLocaleString('en-GB')}</strong>{c.by === 'by hand' ? <Pill tone="warning">by hand</Pill> : <span className={s.cellSub}>auto</span>}</span>
      },
    },
    { key: 'safety', label: 'Safety (worked out)', render: r => safetyWords(r) },
    {
      key: 'autoPo', label: 'Auto-PO', render: r => (
        <span className={s.row}>
          <Toggle size="sm" checked={r.autoPo} aria-label={`Auto-PO for ${r.sku}`} disabled={!!ctx.heldReason || busy.has(r.productId)} title={ctx.heldReason ?? (busy.has(r.productId) ? 'Saving…' : undefined)} onChange={v => void toggleAutoPo(r, v)} />
          {!r.isActive && <Tag tone="neutral">Not replenished</Tag>}
        </span>
      ),
    },
    {
      key: 'edit', label: <span className="sr-only">Edit</span>, render: r => (
        <Button size="sm" variant="quiet" className="icon" touch={ctx.narrow} aria-label={`Edit ${r.sku}`} heldReason={ctx.heldReason} onClick={() => open([r.productId])}><Pencil size={14} aria-hidden /></Button>
      ),
    },
  ]

  const body = failed
    ? <ReadError thing="the reorder settings" error={readFailedWords(read.error ?? stored.error)} shown={false} onRetry={refresh} reading={read.loading || stored.loading} />
    : !rows
      ? <div className={s.skeleton} aria-busy="true" aria-label="Reorder settings · loading">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} height={28} />)}</div>
      : shown.length === 0
        ? (filtered
          ? <EmptyState title="No SKU matches" description="Clear a filter or the search to see more." action={<Button size="sm" onClick={() => setF(NO_REORDER_FILTERS)}>Clear filters</Button>} />
          : <EmptyState title="No SKU to set yet" description="A SKU shows here once it has stock or sales Nexus can work out a reorder point from." />)
        : (
          <DataGrid<ReorderRow>
            ariaLabel="Reorder settings"
            size="md"
            columns={columns}
            rows={page}
            rowKey={r => r.productId}
            selectable={!ctx.heldReason}
            selected={ticked}
            onSelectedChange={setTicked}
          />
        )

  const supplierOptions = [{ value: 'none', label: 'No supplier' }, ...supplierList.map(x => ({ value: x.id, label: x.name }))]
  const toolbar = ticked.size > 0
    ? (
      <GridToolbar count={`${ticked.size} of ${shown.length.toLocaleString('en-GB')} ticked`}>
        <GridSelectionActions>
          <Button size="sm" variant="primary" heldReason={ctx.heldReason} onClick={() => open(tickedRows.map(r => r.productId))}><SelectionLabel>Edit {ticked.size}…</SelectionLabel></Button>
          <Button size="sm" heldReason={ctx.heldReason} onClick={() => open(shown.map(r => r.productId))}><SelectionLabel>Apply to every match ({shown.length})…</SelectionLabel></Button>
          <Button size="sm" variant="link" onClick={() => setTicked(new Set())}>Clear</Button>
        </GridSelectionActions>
      </GridToolbar>
    )
    : (
      <GridToolbar
        count={rows ? `${filtered ? `${shown.length.toLocaleString('en-GB')} of ` : ''}${plural(rows.length, 'SKU', 'SKUs')} with reorder settings` : failed ? 'Not read' : 'Reading…'}
        right={(
          <>
            <Select size="sm" aria-label="Views" value={view} onChange={e => { const v = REORDER_VIEWS.find(x => x.id === e.target.value); if (v) setF(v.filters) }}>
              {!view && <option value="">Views: Custom</option>}
              {REORDER_VIEWS.map(v => <option key={v.id} value={v.id}>Views: {v.label}</option>)}
            </Select>
            <Button size="sm" heldReason={shown.length ? null : 'No rows to export'} onClick={() => downloadCsv(csvFileName('replenishment-reorder-settings', { filtered }), csvLines(reorderCsvRows(shown)))}>Export CSV</Button>
          </>
        )}
      >
        <span className={s.toolbarSearch}>
          <Input size="sm" type="search" aria-label="Search a SKU" placeholder="Search a SKU" leadingIcon={<Search size={13} aria-hidden />} value={filters.q} onChange={e => setF({ q: e.target.value })} />
        </span>
        <FilterBar
          layout="chips"
          dimensions={[
            { key: 'supplier', label: 'Supplier', kind: 'multiselect', allLabel: 'Every supplier', value: filters.suppliers, options: supplierOptions, onChange: next => setF({ suppliers: [...next] }) },
            { key: 'buy', label: 'Buy or make', kind: 'multiselect', allLabel: 'Buy and make', value: filters.buyMake, options: [{ value: 'buy', label: 'Buy' }, { value: 'make', label: 'Make' }], onChange: next => setF({ buyMake: next as BuyMake[] }) },
            { key: 'hand', label: 'Set by hand', kind: 'multiselect', allLabel: 'Any', value: filters.byHand, options: [{ value: 'point', label: 'Reorder point' }, { value: 'qty', label: 'Reorder qty' }, { value: 'none', label: 'Nothing by hand' }], onChange: next => setF({ byHand: next as ByHand[] }) },
            { key: 'autoPo', label: 'Auto-PO', kind: 'multiselect', allLabel: 'On and off', value: filters.autoPo, options: ON_OFF, onChange: next => setF({ autoPo: next as OnOff[] }) },
            { key: 'active', label: 'Active', kind: 'multiselect', allLabel: 'On and off', value: filters.active, options: ON_OFF, onChange: next => setF({ active: next as OnOff[] }) },
          ]}
          onClear={filtered ? () => setF(NO_REORDER_FILTERS) : undefined}
          activeCount={(filters.q.trim() ? 1 : 0) + filters.suppliers.length + filters.buyMake.length + filters.byHand.length + filters.autoPo.length + filters.active.length}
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
      {!noticeOff && (
        <Banner tone="info" title="Old Stock reorder points" onDismiss={() => setNoticeOff(true)} action={<Button size="sm" touch={ctx.narrow} heldReason={OLD_POINTS_LATER}>Review</Button>}>
          A reorder point typed on the old Stock page can be used as a reorder point here. {OLD_POINTS_LATER}
        </Banner>
      )}
      <GridCard
        toolbar={toolbar}
        footer={rows && shown.length > 0 ? (
          <PlanFooter offset={offset} pageSize={pageSize} total={shown.length} noun="SKUs" note="a number set by hand wins over auto; empty = auto" onPage={setOffset} onPageSize={n => { setPageSize(n); setOffset(0) }} />
        ) : undefined}
      >
        {body}
      </GridCard>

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
