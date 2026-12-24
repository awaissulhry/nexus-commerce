'use client'

/**
 * Targets tab (Ad Group page) — the ad group's keyword/product targets rendered through the
 * shared <AdsDataGrid> (same component as the campaign grids, so they stay in lockstep). Data
 * is adGroup.targets[] (raw AdTarget rows, isNegative = false; metrics in cents). Columns +
 * filters match the H10 Targets grid; the long-tail (Kindle / NTB-* / SameSKU-* / etc.) is
 * hidden-by-default + available via Customize — parity placeholders where Amazon exposes no
 * per-target source, exactly as the campaign grids treat them. Edit Targets inline-edits
 * Status + Bid (PATCH /advertising/ad-targets/:id; status + bid sync to Amazon, deploy-gated).
 */
import { useEffect, useMemo, useState } from 'react'
import { Button, Pill } from '@/design-system/primitives'
import { Plus } from 'lucide-react'
import { AddKeywordsTargetsModal } from './AddKeywordsTargetsModal'
import { AdsDataGrid, type GridColumn, type GridFilter, type GridEditMode } from '../../../../_grid/AdsDataGrid'
import { num, eur, int, STATUS_PILL, latestReportLabel, METRIC_TIPS, acosRank, acosFilterValue } from '../../../../_grid/format'
import { pickMetricFilters } from '../../../../_grid/filters'
import { bulkBid, bulkPatch, AdjustBidModal } from '../../../../_grid/bulkActions'
import { mergeEach, normalOf, splitTargetEdits, type BidMemory } from '../../../../_grid/targetBids'
import { BidCell } from '../../../../_grid/BidCell'
import { ArchiveConfirm } from '../../../../../_shared/ArchiveConfirm'
import { StatusOptions, AD_STATUS_OPTS } from '../../../../FilterDropdown'
import { ColumnNA, naCell } from '../../../../../_shared/RuleColumnCells'
import type { AdGroupDetailData } from '../AdGroupDetail'
import { pillTone } from '../../../../../_shared/pillTone'
import { Listbox, useToast } from '@/design-system/components'
import { adsWriteMany, eachSummary, type EachResult, SEND_NOW } from '../../../../../_shared/adsWrite'
import { LockGlyph } from '@/design-system/grid'
import { isKeptPaused, keptPausedRefusals, keptPausedWords, withoutRefusals } from './keptPaused'
import { useAuth } from '@/lib/auth/AuthProvider'
import { KeptPausedConfirm } from './KeptPausedConfirm'
import { focusText, isFocusRow, scrollToMarked } from '../focusRow'
import focusStyles from '../focusRow.module.css'

interface TargetRow extends BidMemory {
  id: string
  expressionValue: string
  expressionType?: string | null
  kind?: string | null
  status: string
  bidCents?: number | null
  isNegative?: boolean
  impressions?: number
  clicks?: number
  spendCents?: number
  salesCents?: number
  ordersCount?: number
  // ADM-A4 — real metrics at TARGET grain. `saleUnits`/`asp` come from `units7d`, which is alive
  // here (13,055 rows, 152 non-zero); the same-SKU trio and KENP were requested from Amazon for the
  // first time on 2026-08-26 and read null until the next nightly targeting ingest lands.
  saleUnits?: number | null
  asp?: number | null
  sameSkuSales?: number | null
  sameSkuSaleUnits?: number | null
  sameSkuOrders?: number | null
  otherSales?: number | null
  otherSalesPct?: number | null
  lastSyncedAt?: string | null
  // Negative Targeting (2026-10-11) — the kept-paused hold: no rule, Brain or plan turns it on; a person confirms.
  keptPausedAt?: string | null
  keptPausedBy?: string | null
  keptPausedUntil?: string | null
  keptPausedReason?: string | null
}


/**
 * ADM-A4 — a total over a column that can be null per row. Sums only the rows that reported, and
 * when NONE did it repeats the cell's own explanation rather than printing 0 — a total of nothing
 * measured is not zero, and the Total row is exactly where that lie would look most authoritative.
 */
function naTotal(rows: TargetRow[], pick: (r: TargetRow) => number | null | undefined,
                 absence: Parameters<typeof naCell>[0], fmt: (n: number) => string) {
  const vals = rows.map(pick).filter((v): v is number => v != null)
  return vals.length ? fmt(vals.reduce((a, b) => a + b, 0)) : <ColumnNA absence={absence} />
}

const spendOf = (r: TargetRow) => num(r.spendCents) / 100
const salesOf = (r: TargetRow) => num(r.salesCents) / 100
const acosOf = (r: TargetRow) => { const s = salesOf(r); return s ? (spendOf(r) / s) * 100 : 0 }
// AM-11 — the one ACoS sort/filter rule: spend with no sales is the WORST value, never 0 %.
const acosSort = (r: TargetRow) => acosRank(null, spendOf(r), salesOf(r))
const acosFilter = (r: TargetRow) => acosFilterValue(null, spendOf(r), salesOf(r))
const roasOf = (r: TargetRow) => { const sp = spendOf(r); return sp ? salesOf(r) / sp : 0 }
const ctrOf = (r: TargetRow) => { const i = num(r.impressions); return i ? (num(r.clicks) / i) * 100 : 0 }
const cpcOf = (r: TargetRow) => { const c = num(r.clicks); return c ? spendOf(r) / c : 0 }
const cvrOf = (r: TargetRow) => { const c = num(r.clicks); return c ? (num(r.ordersCount) / c) * 100 : 0 }
const TYPE_LABEL: Record<string, string> = { EXACT: 'Exact', PHRASE: 'Phrase', BROAD: 'Broad', ASIN: 'Product', CATEGORY: 'Category', CATEGORY_REFINEMENT: 'Category' }

export function TargetsTab({ adGroup, onRefresh, focus }: { adGroup: AdGroupDetailData | null; onRefresh?: () => void; focus?: string | null }) {
  const rows = useMemo<TargetRow[]>(() => ((adGroup?.targets as TargetRow[] | undefined) ?? []).filter((t) => !t.isNegative), [adGroup])
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows])
  // The person signed in: their own hold reads "You" (never a raw id, audit M8).
  const me = useAuth().user?.id ?? null
  // ?focus=<target id | words>: the search narrows to its words, the row is marked and scrolled into view.
  const [focusSearch] = useState(() => focusText(focus, rows, (r) => r.id, (r) => r.expressionValue))
  useEffect(() => { if (focus) scrollToMarked(focusStyles.focusRow) }, [focus])
  // A turn-on the server refused because the keyword is kept paused: the person confirms the release, or not.
  const [keptAsk, setKeptAsk] = useState<Array<{ id: string; text: string; reason: string }> | null>(null)
  const [keptBusy, setKeptBusy] = useState(false)
  // CM-11 — every write's answer is read and shown (a bid under the floor, a bound, the write gate, a target Amazon no
  // longer has); a refused value was never written, so the refresh shows the old one again.
  const { toast } = useToast()
  const report = useMemo(() => (res: EachResult) => {
    const s = eachSummary(res, 'target')
    toast(s.text, s.tone, { duration: res.failed.length ? 9000 : 4000 })
  }, [toast])

  // ER4 F2 — totals compute from the grid's FILTERED rows (function-form total)
  const tot = (vr: typeof rows) => vr.reduce(
    (a, r) => ({ spend: a.spend + spendOf(r), sales: a.sales + salesOf(r), impr: a.impr + num(r.impressions), clicks: a.clicks + num(r.clicks), orders: a.orders + num(r.ordersCount) }),
    { spend: 0, sales: 0, impr: 0, clicks: 0, orders: 0 },
  )

  const columns: GridColumn<TargetRow>[] = useMemo(() => [
    { key: 'status', label: 'Status', metric: false, sortable: false, render: (r) => { const sp = STATUS_PILL[r.status] ?? { label: r.status, cls: '' }; return <span className={focusStyles.statusCell}>{isKeptPaused(r) && <span title={keptPausedWords(r, me)}><LockGlyph reason={keptPausedWords(r, me)} /></span>}<Pill tone={pillTone(sp.cls)}>{sp.label}</Pill></span> }, total: '' },
    { key: 'bid', label: 'Bid', render: (r) => <BidCell bidCents={r.bidCents} row={r} />, sortValue: (r) => normalOf(r.bidCents, r).cents, filterValue: (r) => normalOf(r.bidCents, r).cents / 100, total: '' },
    { key: 'spend', label: 'Spend', tip: METRIC_TIPS.spend, render: (r) => eur(spendOf(r)), sortValue: spendOf, filterValue: spendOf, total: (vr) => { const T = tot(vr); return eur(T.spend) } },
    { key: 'sales', label: 'Sales', tip: METRIC_TIPS.sales, render: (r) => eur(salesOf(r)), sortValue: salesOf, filterValue: salesOf, total: (vr) => { const T = tot(vr); return eur(T.sales) } },
    { key: 'acos', label: 'ACoS', tip: METRIC_TIPS.acos, render: (r) => <span className="h10-acos">{salesOf(r) ? `${acosOf(r).toFixed(2)}%` : '-%'}<i className="dot" /></span>, sortValue: acosSort, filterValue: acosFilter, total: (vr) => { const T = tot(vr); return <span className="h10-acos">{T.sales ? `${((T.spend / T.sales) * 100).toFixed(2)}%` : '-%'}<i className="dot" /></span> } },
    { key: 'roas', label: 'ROAS', tip: METRIC_TIPS.roas, render: (r) => (roasOf(r) ? roasOf(r).toFixed(2) : '0'), sortValue: roasOf, filterValue: roasOf, total: (vr) => { const T = tot(vr); return (T.spend && T.sales) ? (T.sales / T.spend).toFixed(2) : '0' } },
    { key: 'impressions', label: 'Impressions', tip: METRIC_TIPS.impressions, render: (r) => int(r.impressions), sortValue: (r) => num(r.impressions), filterValue: (r) => num(r.impressions), total: (vr) => { const T = tot(vr); return int(T.impr) } },
    { key: 'clicks', label: 'Clicks', tip: METRIC_TIPS.clicks, render: (r) => int(r.clicks), sortValue: (r) => num(r.clicks), filterValue: (r) => num(r.clicks), total: (vr) => { const T = tot(vr); return int(T.clicks) } },
    { key: 'ctr', label: 'CTR', tip: METRIC_TIPS.ctr, render: (r) => `${ctrOf(r).toFixed(2)}%`, sortValue: ctrOf, filterValue: ctrOf, total: (vr) => { const T = tot(vr); return `${(T.impr ? (T.clicks / T.impr) * 100 : 0).toFixed(2)}%` } },
    { key: 'cpc', label: 'CPC', tip: METRIC_TIPS.cpc, render: (r) => eur(cpcOf(r)), sortValue: cpcOf, filterValue: cpcOf, total: (vr) => { const T = tot(vr); return eur(T.clicks ? T.spend / T.clicks : 0) } },
    { key: 'ppcOrders', label: 'PPC Orders', tip: METRIC_TIPS.ppcOrders, render: (r) => int(r.ordersCount), sortValue: (r) => num(r.ordersCount), filterValue: (r) => num(r.ordersCount), total: (vr) => { const T = tot(vr); return int(T.orders) } },
    { key: 'cvr', label: 'CVR', tip: METRIC_TIPS.cvr, render: (r) => `${cvrOf(r).toFixed(2)}%`, sortValue: cvrOf, filterValue: cvrOf, total: (vr) => { const T = tot(vr); return `${(T.clicks ? (T.orders / T.clicks) * 100 : 0).toFixed(2)}%` } },
    { key: 'kindleReads', label: 'Kindle Reads', defaultHidden: true, sortable: false, render: naCell('awaiting-first-ingest'), total: <ColumnNA absence="awaiting-first-ingest" /> },
    { key: 'kindleRoyalties', label: 'Kindle Royalties', defaultHidden: true, sortable: false, render: naCell('awaiting-first-ingest'), total: <ColumnNA absence="awaiting-first-ingest" /> },
    { key: 'saleUnits', label: 'Sale Units', defaultHidden: true, render: (r) => (r.saleUnits == null ? naCell('nothing-reported')() : int(r.saleUnits)), sortValue: (r) => num(r.saleUnits), total: (vr) => int(vr.reduce((n, r) => n + num(r.saleUnits), 0)) },
    { key: 'cpa', label: 'CPA', tip: 'Cost per acquisition = spend ÷ orders', defaultHidden: true, render: (r) => (num(r.ordersCount) ? eur(spendOf(r) / num(r.ordersCount)) : '—'), sortValue: (r) => (num(r.ordersCount) ? spendOf(r) / num(r.ordersCount) : 0), total: (vr) => { const T = tot(vr); return T.orders ? eur(T.spend / T.orders) : '—' } },
    { key: 'viewImpr', label: 'View Impr.', defaultHidden: true, sortable: false, render: naCell('not-offered-sp'), total: <ColumnNA absence="not-offered-sp" /> },
    { key: 'aov', label: 'AOV', tip: 'Average order value = sales ÷ orders', defaultHidden: true, render: (r) => (num(r.ordersCount) ? eur(salesOf(r) / num(r.ordersCount)) : '—'), sortValue: (r) => (num(r.ordersCount) ? salesOf(r) / num(r.ordersCount) : 0), total: (vr) => { const T = tot(vr); return T.orders ? eur(T.sales / T.orders) : '—' } },
    { key: 'asp', label: 'ASP', defaultHidden: true, render: (r) => (r.asp == null ? naCell('nothing-reported')() : eur(r.asp)), sortValue: (r) => num(r.asp), total: (vr) => { const u = vr.map((r) => r.saleUnits).filter((v): v is number => v != null).reduce((a, b) => a + b, 0); const sa = vr.reduce((n, r) => n + salesOf(r), 0); return u > 0 ? eur(sa / u) : <ColumnNA absence="nothing-reported" /> } },
    { key: 'otherSales', label: 'Other Sales', defaultHidden: true, render: (r) => (r.otherSales == null ? naCell('awaiting-first-ingest')() : eur(r.otherSales)), sortValue: (r) => num(r.otherSales), total: (vr) => naTotal(vr, (r) => r.otherSales, 'awaiting-first-ingest', eur) },
    { key: 'otherSalesPct', label: 'Other Sales %', defaultHidden: true, render: (r) => (r.otherSalesPct == null ? naCell('awaiting-first-ingest')() : `${(r.otherSalesPct * 100).toFixed(2)}%`), sortValue: (r) => num(r.otherSalesPct), total: (vr) => { const o = vr.map((r) => r.otherSales).filter((v): v is number => v != null); const sa = vr.reduce((n, r) => n + salesOf(r), 0); return o.length && sa > 0 ? `${((o.reduce((a, b) => a + b, 0) / sa) * 100).toFixed(2)}%` : <ColumnNA absence="awaiting-first-ingest" /> } },
    { key: 'ntbOrders', label: 'NTB-Orders', defaultHidden: true, sortable: false, render: naCell('not-offered-sp'), total: <ColumnNA absence="not-offered-sp" /> },
    { key: 'ntbOrdersPct', label: 'NTB-Orders%', defaultHidden: true, sortable: false, render: naCell('not-offered-sp'), total: <ColumnNA absence="not-offered-sp" /> },
    { key: 'ntbOrderRate', label: 'NTB-OrderRate', defaultHidden: true, sortable: false, render: naCell('not-offered-sp'), total: <ColumnNA absence="not-offered-sp" /> },
    { key: 'ntbSales', label: 'NTB-Sales', defaultHidden: true, sortable: false, render: naCell('not-offered-sp'), total: <ColumnNA absence="not-offered-sp" /> },
    { key: 'ntbSalesPct', label: 'NTB-Sales%', defaultHidden: true, sortable: false, render: naCell('not-offered-sp'), total: <ColumnNA absence="not-offered-sp" /> },
    { key: 'ntbUnits', label: 'NTB-Units', defaultHidden: true, sortable: false, render: naCell('not-offered-sp'), total: <ColumnNA absence="not-offered-sp" /> },
    { key: 'ntbUnitsPct', label: 'NTB-Units%', defaultHidden: true, sortable: false, render: naCell('not-offered-sp'), total: <ColumnNA absence="not-offered-sp" /> },
    { key: 'sameSkuSales', label: 'SameSKU Sales', defaultHidden: true, render: (r) => (r.sameSkuSales == null ? naCell('awaiting-first-ingest')() : eur(r.sameSkuSales)), sortValue: (r) => num(r.sameSkuSales), total: (vr) => naTotal(vr, (r) => r.sameSkuSales, 'awaiting-first-ingest', eur) },
    { key: 'sameSkuSaleUnits', label: 'SameSKU Sale Units', defaultHidden: true, render: (r) => (r.sameSkuSaleUnits == null ? naCell('awaiting-first-ingest')() : int(r.sameSkuSaleUnits)), sortValue: (r) => num(r.sameSkuSaleUnits), total: (vr) => naTotal(vr, (r) => r.sameSkuSaleUnits, 'awaiting-first-ingest', int) },
    { key: 'sameSkuOrders', label: 'SameSKU Orders', defaultHidden: true, render: (r) => (r.sameSkuOrders == null ? naCell('awaiting-first-ingest')() : int(r.sameSkuOrders)), sortValue: (r) => num(r.sameSkuOrders), total: (vr) => naTotal(vr, (r) => r.sameSkuOrders, 'awaiting-first-ingest', int) },
  ], [])

  const tgtNames = useMemo(() => Array.from(new Set(rows.map((r) => r.expressionValue))), [rows])
  const types = useMemo(() => Array.from(new Set(rows.map((r) => r.expressionType).filter(Boolean) as string[])), [rows])
  const filters: GridFilter[] = useMemo(() => [
    { key: 'target', label: 'Target', kind: 'select', wide: true, searchable: true, placeholder: 'Select a Target', options: tgtNames.map((n) => ({ value: n, label: n })), value: (r) => (r as TargetRow).expressionValue },
    { key: 'status', label: 'Status', kind: 'multiselect', options: [{ value: 'ARCHIVED', label: 'Archived' }, { value: 'ENABLED', label: 'Enabled' }, { value: 'PAUSED', label: 'Paused' }], placeholder: 'Select Status', value: (r) => (r as TargetRow).status },
    { key: 'targetingType', label: 'Targeting Type', kind: 'multiselect', options: (types.length ? types : ['EXACT', 'PHRASE', 'BROAD', 'ASIN']).map((t) => ({ value: t, label: TYPE_LABEL[t] ?? t })), placeholder: 'Select Type', value: (r) => (r as TargetRow).expressionType ?? '' },
    ...pickMetricFilters('acos', 'roas', 'spend', 'sales', 'clicks', 'ppcOrders', 'cpc', 'ctr', 'cvr', 'impressions', 'bid'),
  ], [tgtNames, types])

  const editMode = useMemo<GridEditMode<TargetRow>>(() => ({
    label: 'Edit Targets',
    fields: [
      { key: 'status', initial: (r) => r.status, render: (v, set) => <Listbox width="100%" value={v} onChange={set} options={AD_STATUS_OPTS} ariaLabel="Status" />, renderPopover: (v, set) => <StatusOptions value={v} onChange={set} /> },
      { key: 'bid', initial: (r) => (normalOf(r.bidCents, r).cents / 100).toFixed(2), render: (v, set) => <div className="h10-edit-money"><span className="cur">€</span><input inputMode="decimal" value={v} onChange={(e) => set(e.target.value)} aria-label="Bid" /></div> },
    ],
    // Editing correctness (group 3) — every bid of the save in ONE request (bulk-bid, as the Bid page's Change bid), then
    // each status its own write; a row whose bid box holds no bid sends nothing. Kept-paused asks only for a turn-on.
    onApply: async (edits) => {
      const plan = splitTargetEdits(edits)
      const bids = await bulkBid(plan.bids, 'Edit Targets inline')
      const statuses = plan.statuses.length
        ? await adsWriteMany(plan.statuses.map((e) => ({ id: e.id, path: `/api/advertising/ad-targets/${e.id}`, body: { ...SEND_NOW, reason: 'Edit Targets inline', status: e.status } })))
        : { done: [], queued: 0, failed: [] }
      onRefresh?.()
      reportRest(mergeEach({ done: [], queued: 0, failed: plan.invalid }, bids, askKept(statuses)))
    },
  }), [onRefresh, report, byId]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Kept-paused refusals become the person's question ("Turn on anyway"); the rest are reported as before. */
  /** The toast says only what is not already the person's question (audit S15: no "Nothing to change." under it). */
  const reportRest = (res: EachResult) => { if (res.done.length || res.failed.length) report(res) }
  const askKept = (res: EachResult): EachResult => {
    const kept = keptPausedRefusals(res, byId, me)
    if (!kept.length) return res
    setKeptAsk(kept)
    return withoutRefusals(res, new Set(kept.map((k) => k.id)))
  }
  const releaseKept = async () => {
    if (!keptAsk || keptBusy) return
    setKeptBusy(true)
    try {
      const res = await adsWriteMany(keptAsk.map((k) => ({ id: k.id, path: `/api/advertising/ad-targets/${k.id}`, body: { status: 'ENABLED', releaseKeptPaused: true, reason: 'Turned on anyway: a person released the kept-paused lock', ...SEND_NOW } })))
      setKeptAsk(null)
      onRefresh?.()
      report(res)
    } finally { setKeptBusy(false) }
  }

  // Bulk actions (shown when targets are selected): Adjust Bid + Enable/Archive/Pause.
  const [bulkBusy, setBulkBusy] = useState(false)
  const [adjustBid, setAdjustBid] = useState<{ ids: string[]; clear: () => void } | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  // An archive is permanent at Amazon: it waits for the person's confirm (ArchiveConfirm).
  const [archiveAsk, setArchiveAsk] = useState<{ ids: string[]; clear: () => void } | null>(null)
  const patchEach = async (ids: string[], body: Record<string, unknown>, clear: () => void) => {
    if (bulkBusy) return
    setBulkBusy(true)
    try { const res = await bulkPatch('ad-targets', ids, body); clear(); onRefresh?.(); if (body.status === 'ENABLED') reportRest(askKept(res)); else report(res) } finally { setBulkBusy(false) }
  }
  /** Adjust Bid: the selected targets' bid in ONE request (bulk-bid), as Edit Targets. */
  const bidEach = async (ids: string[], bidCents: number, clear: () => void) => {
    if (bulkBusy) return
    setBulkBusy(true)
    try { const res = await bulkBid(ids.map((id) => ({ id, bidCents })), 'Bulk adjust bid'); clear(); onRefresh?.(); report(res) } finally { setBulkBusy(false) }
  }

  return (
    <>
    <AdsDataGrid<TargetRow>
      rows={rows}
      rowId={(r) => r.id}
      enabledFirst={(r) => r.status}
      noun="Target"
      firstColLabel="Target"
      renderFirst={(r) => <div className="nmw"><span className="t" title={r.expressionValue}>{r.expressionValue}</span>{r.expressionType ? <span className="mk">{TYPE_LABEL[r.expressionType] ?? r.expressionType}</span> : null}</div>}
      firstSortValue={(r) => r.expressionValue.toLowerCase()}
      columns={columns}
      filters={filters}
      showTotal
      searchable={!!focusSearch}
      initialSearch={focusSearch ?? undefined}
      rowClassName={(r) => (isFocusRow(focus, r.id, r.expressionValue) ? focusStyles.focusRow : undefined)}
      defaultSort={{ key: 'spend', dir: 'desc' }}
      storageKey="h10-ag-targets-cols"
      exportable
      reportLabel={latestReportLabel(rows.map((r) => r.lastSyncedAt))}
      editMode={editMode}
      selectionActions={(ids, clear) => (
        <span className="h10-bulkrow">
          <Button variant="ghost" disabled={bulkBusy} onClick={() => setAdjustBid({ ids, clear })}>Adjust Bid</Button>
          <Button variant="ghost" disabled={bulkBusy} onClick={() => void patchEach(ids, { status: 'ENABLED', reason: 'Bulk enable' }, clear)}>Enable</Button>
          <Button variant="ghost" disabled={bulkBusy} onClick={() => setArchiveAsk({ ids, clear })}>Archive</Button>
          <Button variant="ghost" disabled={bulkBusy} onClick={() => void patchEach(ids, { status: 'PAUSED', reason: 'Bulk pause' }, clear)}>Pause</Button>
        </span>
      )}
   toolbarRight={<Button variant="primary" onClick={() => setShowAdd(true)}><Plus size={13} /> Keyword / Target</Button>}
    />
    {archiveAsk && <ArchiveConfirm count={archiveAsk.ids.length} noun={['keyword or target', 'keywords and targets']} busy={bulkBusy} onCancel={() => setArchiveAsk(null)}
      onConfirm={() => void patchEach(archiveAsk.ids, { status: 'ARCHIVED', reason: 'Bulk archive' }, archiveAsk.clear).then(() => setArchiveAsk(null))} />}
    {adjustBid && <AdjustBidModal count={adjustBid.ids.length} noun="target" bidLabel="Bid" onClose={() => setAdjustBid(null)} onApply={(bidEur) => bidEach(adjustBid.ids, Math.round(bidEur * 100), adjustBid.clear).then(() => setAdjustBid(null))} />}
    {keptAsk && <KeptPausedConfirm items={keptAsk} busy={keptBusy} onCancel={() => setKeptAsk(null)} onConfirm={() => void releaseKept()} />}
    {showAdd && adGroup && <AddKeywordsTargetsModal adGroupId={adGroup.id} adGroupName={adGroup.name} campaignName={adGroup.campaign?.name ?? ''} defaultBidEur={adGroup.defaultBidCents != null ? adGroup.defaultBidCents / 100 : 0.75} onClose={() => setShowAdd(false)} onAdded={() => onRefresh?.()} />}
    </>
  )
}
