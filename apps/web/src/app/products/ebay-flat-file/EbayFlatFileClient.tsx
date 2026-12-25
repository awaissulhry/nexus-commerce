'use client'

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react'
import {
  AlertCircle, ArrowRightLeft, CheckCircle2, Download, ExternalLink, FileText, GitBranch, GitFork, History, ImageIcon, Loader2, ListOrdered, Pin, Plus, RefreshCw, RotateCcw, Search, Send, Trash2, Unlink, Upload, X, Zap,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { getBackendUrl } from '@/lib/backend-url'
import { keptLong } from '@/lib/workspaces/kept'
import { OldDrafts } from '@/components/flat-file/OldDrafts'
import { oldEbayDraft, type OldDraft } from '@/components/flat-file/oldDrafts'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import { useToast } from '@/components/ui/Toast'
import { Button } from '@/components/ui/Button'
import { useConfirm } from '@/components/ui/ConfirmProvider'
import { applyBulkFollow, applyBulkBuffer } from '@/lib/follow-master'
import { Badge } from '@/components/ui/Badge'
import FlatFileGrid from '@/components/flat-file/FlatFileGrid'
import type { BaseRow, FlatFileColumn, ModalsCtx, ToolbarFetchCtx, ToolbarImportCtx, PushExtrasCtx, RenderCellContent, GridContextMenuCtx } from '@/components/flat-file/FlatFileGrid.types'
import { FlatFileContextMenu } from '@/components/flat-file/FlatFileContextMenu'
import { materializeGhostPatch } from '@/components/flat-file/ghost-rows'
import { Modal } from '@/design-system/components/Modal'
import { Menu } from '@/design-system/components/Menu'
import { Banner } from '@/design-system/components/Banner'
import { Combobox } from '@/design-system/components/Combobox'
import { Skeleton } from '@/design-system/primitives/Skeleton'
import { pinBlankRowsLast } from './rowOrder'
import { moveRowsToParent, detachRowsToStandalone } from './moveRows'
import { parseThemeAxes } from './themeAxes'
import { unionThemeOptions } from './resolvedAxes.pure'
import { AddListingPopover } from './AddListingPopover'
import { localizedAxisName } from './axisDefaults.pure'
import { scanAspectConflicts, buildPrePublishIssues, type PrePublishIssue } from './prePublishIssues.pure'
import { PrePublishWarningModal } from './PrePublishWarningModal'
import { EbayImportWizard, type WizardColumn } from './EbayImportWizard'
import { stampUnderParent } from './importUnderParent'
import { planFamilyImport } from './importFamilies.pure'
// DS-2 — Description Studio replaces EbayDescriptionThemesModal (old modal kept
// in-tree for instant revert: swap this import back).
import { EbayDescriptionStudio } from './DescriptionStudio'
import { RelinkItemIdModal } from './RelinkItemIdModal'
import { Listbox } from '@/design-system/components/Listbox'
import { EbayFlatFileImageDrawer } from './EbayFlatFileImageModal'
import { deriveImageFamilies, type FamilyDeriveRow, type ImageFamilySummary } from './imageFamilies.pure'
import { AspectsPanel } from './AspectsPanel'
import { ChannelStrip } from './ChannelStrip'
import { HistoryModal } from '@/components/flat-file/HistoryModal'
import { OverrideBadge } from '../_shared/OverrideBadge'
import { CascadeModal } from '../_shared/CascadeModal'
// IE.1 — load the H10 design-system CSS so DS components (Menu, the import wizard)
// render styled on this page (namespaced --nds-*/.nds-* — inert for the rest).
import '@/design-system/styles/tokens.css'
import '@/design-system/styles/primitives.css'
import '@/design-system/styles/components.css'
import '@/design-system/styles/patterns.css'
import { FlatFileAiPanel } from '../_shared/FlatFileAiPanel'
import type { AiPanelCtx } from '@/components/flat-file/FlatFileGrid.types'
import {
  EBAY_FIXED_GROUPS, MARKET_COLUMN_GROUPS, buildCategoryColumns,
  mergeCategoryGroups, buildGhostAspectColumns, computeAspectKeySignature,
  aspectRoutesToPanel,
  EBAY_CONDITION_LABELS, EBAY_MARKETPLACES,
  type CategoryAspect, type EbayColumn, type EbayColumnGroup,
} from './ebay-columns'
import { FlatFileMarketStrip } from '@/components/flat-file/FlatFileMarketStrip'
import { PullDiffModal, type PullDiffApplyResult } from '../amazon-flat-file/PullDiffModal'
// PullHistoryDrawer removed — merged into HistoryModal (H.1–H.4)
import { PendingPullBanner } from '../_shared/PendingPullBanner'
import { TbBtn as SharedTbBtn } from '../_shared/FlatFileIconToolbar'
import { PULL_GROUPS, pullFieldGroup, type PullGroupId } from '../_shared/pull-field-groups'
import { VariationValueOrderModal } from './VariationValueOrderModal'
import { useFlatFileCore } from '@/components/flat-file/useFlatFileCore'
import { ColumnGroupModal } from '@/components/flat-file/ColumnGroupModal'
import { EBAY_FILTER_DEFAULT, type EbayFilterDims } from '../_shared/flat-file-filter.types'
import { isSharedDuplicateAllowed, truthyFlag } from './validateRows.shared'
import { draftKey, readDraft, writeDraft, clearDraft, mergeDraftRows, removeRowsFromDraft, SYSTEM_KEYS } from './draftStore'
import { diffSavedRowsAgainstServer } from './saveVerify.pure'
import { computePendingSyncSummary, type PendingSyncSummary } from '@/components/flat-file/pendingSync.pure'
import { useOrderEventsRefresh } from '@/hooks/use-order-events-refresh'

/** What the server says of a row; an old draft never says it. */
const SERVER_COLUMNS: ReadonlySet<string> = new Set(SYSTEM_KEYS)


// ── Types ─────────────────────────────────────────────────────────────────

export interface EbayRow extends BaseRow {
  sku: string
  ebay_item_id?: string
  ean?: string
  mpn?: string
  title?: string
  condition?: string
  category_id?: string
  subtitle?: string
  description?: string
  price?: number | string
  best_offer_enabled?: boolean
  best_offer_floor?: number | string
  best_offer_ceiling?: number | string
  quantity?: number | string
  handling_time?: number | string
  image_1?: string; image_2?: string; image_3?: string
  image_4?: string; image_5?: string; image_6?: string
  fulfillment_policy_id?: string
  payment_policy_id?: string
  return_policy_id?: string
  listing_status?: string
  last_pushed_at?: string
  sync_status?: string
  platformProductId?: string
  /** true on the family container (no parentId); false on variant children. */
  _isParent?: boolean
  /** Phase 4 — publish this family via the Trading-API shared-SKU path (parent-level). */
  shared_sku_listing?: boolean
  /** Task 5 (shared-mgmt) — synthesized membership row from GET /rows; grid must not allow edits. */
  _shared?: boolean
  /** Task 5 (shared-mgmt) — row must be treated as non-editable by the grid. */
  _readonly?: boolean
  /** P2.B2 — explicit parentage column value: 'parent' | 'child' | '' | undefined */
  parentage?: '' | 'parent' | 'child'
  /** FFP.6 — per-row lifecycle action applied on Push: '' publish · deactivate (qty 0, ItemID kept) · end · skip */
  row_action?: '' | 'deactivate' | 'end' | 'skip'
  /** P2.B2 — parent row's SKU for child rows (drives live grouping + orphan validation) */
  parent_sku?: string
  it_price?: number | null; it_qty?: number | null; it_item_id?: string | null
  it_status?: string | null; it_listing_id?: string | null
  de_price?: number | null; de_qty?: number | null; de_item_id?: string | null
  de_status?: string | null; de_listing_id?: string | null
  fr_price?: number | null; fr_qty?: number | null; fr_item_id?: string | null
  fr_status?: string | null; fr_listing_id?: string | null
  es_price?: number | null; es_qty?: number | null; es_item_id?: string | null
  es_status?: string | null; es_listing_id?: string | null
  uk_price?: number | null; uk_qty?: number | null; uk_item_id?: string | null
  uk_status?: string | null; uk_listing_id?: string | null
}

interface PushResult { sku: string; market: string; status: 'PUSHED' | 'ERROR'; message: string; itemId?: string }
interface FeedStatus { taskId: string; status: string; completionDate?: string; summaryCount?: number; failureCount?: number }
interface CategoryResult { id: string; name: string; path: string; matchScore: number }

// ── Factory ───────────────────────────────────────────────────────────────

function makeBlankRow(): EbayRow {
  return {
    _rowId: `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    _isNew: true, _dirty: true, _status: 'idle', sku: '',
  }
}

// ── Sheet-parents derivation (DRY) ─────────────────────────────────────────
// Single source of truth for the parent-picker used by AddListingPopover,
// EbayImportWizard, and the Move-to-parent action.

function deriveSheetParents(rows: BaseRow[]) {
  return rows
    .filter((r) => (r as EbayRow)._isParent === true)
    .map((r) => ({
      id: String((r as EbayRow)._productId ?? (r as EbayRow).platformProductId ?? r._rowId),
      sku: String((r as EbayRow).sku ?? ''),
      variationTheme: (r as EbayRow).variation_theme
        ? String((r as EbayRow).variation_theme)
        : undefined,
    }))
}

// ── DS-3 — description-sync dot eligibility ───────────────────────────────
// ONE predicate shared by the staleness fetch and renderRowMeta: family
// PARENT rows plus STANDALONE root products (a real sku + product id that is
// neither a parent container nor a variant child). Synthesized shared-
// membership rows and ghost rows never carry a dot. The staleness endpoint
// resolves every id to its family root, so both kinds key their entry by the
// row's own product id.

/** Server-side MAX_IDS of GET /ebay/description-themes/staleness. */
const DESC_SYNC_PAGE = 200

function isDescSyncEligible(row: EbayRow): boolean {
  const pid = row.platformProductId ?? row._productId
  if (!pid || !String(row.sku ?? '').trim()) return false
  if (row._shared || row._ghost) return false
  if (row._isParent === true || row.parentage === 'parent') return true
  // Standalone root: not flagged a parent, but linked under no parent either.
  return row._isParent !== false && row.parentage !== 'child' && !String(row.parent_sku ?? '').trim()
}

// ── Validation ────────────────────────────────────────────────────────────

export { isSharedDuplicateAllowed } from './validateRows.shared'

export function validateRows(rows: BaseRow[], allRows: BaseRow[] = rows) {
  const issues: Array<{ level: 'error' | 'warn'; sku: string; field: string; msg: string; rowId?: string }> = []

  // G.1 — parent/child integrity. Build the set of parent identifiers from the
  // WHOLE sheet (robust to either rowId- or productId-based variant linkage) and
  // a SKU frequency map for duplicate detection. eBay rejects duplicate SKUs and
  // orphaned variants, so catch them here instead of after a failed push.
  const parentIds = new Set<string>()
  const skuCount = new Map<string, number>()
  // G.2 — explicit parent SKU set: rows with parentage='parent'|'' or _isParent legacy flag.
  // Used by the orphan-child check below (P2.B2).
  const parentSkuSet = new Set<string>()
  for (const r of allRows) {
    const er = r as EbayRow & Record<string, unknown>
    if (er._isParent === true) {
      for (const k of [er._rowId, er._productId, er.platformProductId]) if (k) parentIds.add(String(k))
    }
    // Collect explicit parent SKUs (covers P2.B2 explicit-parentage rows and legacy _isParent rows).
    if (er.parentage === 'parent' || er.parentage === '' || er._isParent === true) {
      const ps = String(r.sku ?? '').trim()
      if (ps) parentSkuSet.add(ps)
    }
    const s = String(r.sku ?? '')
    if (s) skuCount.set(s, (skuCount.get(s) ?? 0) + 1)
  }

  for (const row of rows) {
    const er = row as EbayRow & Record<string, unknown>
    const sku = String(row.sku ?? '')
    const rowId = String(row._rowId ?? '')
    if (!sku) { issues.push({ level: 'error', sku: '?', field: 'sku', msg: 'SKU is required', rowId }); continue }
    if ((skuCount.get(sku) ?? 0) > 1 && !isSharedDuplicateAllowed(sku, allRows as EbayRow[])) issues.push({ level: 'error', sku, field: 'sku', msg: 'Duplicate SKU — each listing needs a unique SKU', rowId })
    const title = String(row.title ?? '')
    if (!title) issues.push({ level: 'warn', sku, field: 'title', msg: 'Title is empty', rowId })
    if (title.length > 80) {
      // Only PARENT/standalone titles go to eBay (a variation child's title is
      // display-only — the listing carries the parent's). A long child title is
      // advice, not a blocker: making it an error poisoned whole publishes via
      // shared SKUs (2026-07-18 "unable to click Full Publish").
      const isChildRow = er._isParent === false || er.parentage === 'child'
      issues.push({ level: isChildRow ? 'warn' : 'error', sku, field: 'title', msg: `Title exceeds 80 chars (${title.length})`, rowId })
    }

    if (er._isParent === true) {
      // A parent groups its variants by an axis — without a theme they won't group.
      if (!String(er.variation_theme ?? '').trim()) issues.push({ level: 'warn', sku, field: 'variation_theme', msg: "Parent has no variation theme (e.g. Color, Size) — variants won't group" })
    } else if (er._isParent === false) {
      // A variant must belong to a parent present in this sheet.
      const link = String(er.platformProductId ?? '')
      if (link && !parentIds.has(link)) issues.push({ level: 'error', sku, field: 'parent', msg: "Variant's parent isn't in this sheet — load the family before pushing", rowId })
    }

    // G.2 — P2.B2 orphan-child: explicit child whose parent_sku matches no parent row's SKU in
    // this sheet. isSharedDuplicateAllowed guards the DUPLICATE-SKU path above; this check is
    // orthogonal (looking at the parent SKU, not the child's own SKU) so no skip needed there.
    if (er.parentage === 'child') {
      const pSku = String(er.parent_sku ?? '').trim()
      if (pSku && !parentSkuSet.has(pSku)) {
        issues.push({ level: 'warn', sku, field: 'parent_sku', msg: `Parent SKU '${pSku}' not found in this sheet` })
      }
    }
  }
  return issues
}

// ── Description modal ─────────────────────────────────────────────────────

function DescriptionModal({ value, onSave, onClose, productId, marketplace }: {
  value: string; onSave: (v: string) => void; onClose: () => void
  /** ED.3 — enables the Themed tab (renders exactly what a push would send). */
  productId?: string; marketplace?: string
}) {
  const [text, setText] = useState(value)
  const [tab, setTab] = useState<'edit' | 'preview' | 'themed'>('edit')
  // ED.3 — server-rendered themed preview (theme + auto galleries + specs).
  const [themed, setThemed] = useState<{ html: string; themed: boolean; themeName?: string; warnings: string[] } | null>(null)
  const [themedBusy, setThemedBusy] = useState(false)
  const loadThemed = async () => {
    if (!productId) return
    setThemedBusy(true)
    try {
      const r = await fetch(`${getBackendUrl()}/api/ebay/description-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, marketplace: marketplace ?? 'IT', body: text, mode: 'group' }),
      })
      setThemed(r.ok ? await r.json() : null)
    } catch {
      setThemed(null)
    } finally {
      setThemedBusy(false)
    }
  }
  const remaining = 4000 - text.length
  return (
    <Modal
      open
      onClose={onClose}
      title="Description Editor"
      subtitle={<span className={cn(remaining < 0 ? 'text-red-500 font-medium' : '')}>{remaining} chars remaining</span>}
      size="xl"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={() => { onSave(text); onClose() }}>Save</Button>
        </>
      }
    >
      {/* Tab switcher */}
      <div className="flex gap-1 mb-3 border-b border-slate-200 dark:border-slate-700 -mx-[18px] px-[18px]">
        {(['edit', 'preview', ...(productId ? (['themed'] as const) : [])] as Array<'edit' | 'preview' | 'themed'>).map((t) => (
          <button key={t} type="button"
            onClick={() => { setTab(t); if (t === 'themed') void loadThemed() }}
            className={cn('px-3 py-1.5 text-xs font-medium capitalize rounded-t transition-colors',
              tab === t
                ? 'text-blue-700 dark:text-blue-300 border-b-2 border-blue-500'
                : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            )}
          >{t === 'themed' ? 'Themed (as pushed)' : t}</button>
        ))}
      </div>
      {tab === 'edit' ? (
        <>
          <textarea
            className="w-full min-h-[380px] border border-slate-300 dark:border-slate-600 rounded-lg p-3 text-xs font-mono resize-none focus:outline-none focus:ring-2 focus:ring-blue-500 dark:bg-slate-800 dark:text-slate-100"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Enter HTML description…"
          />
          <p className="mt-2 text-xs text-slate-400">HTML is supported: &lt;p&gt;, &lt;ul&gt;, &lt;li&gt;, &lt;br&gt;… This is the BODY copy — the Description Theme column controls the wrapper pushed to eBay (see the “Themed” tab).</p>
        </>
      ) : tab === 'preview' ? (
        <div
          className="min-h-[380px] border border-slate-200 dark:border-slate-700 rounded-lg p-4 prose prose-sm dark:prose-invert max-w-none text-sm overflow-y-auto"
          // This is operator-entered content previewed in their own admin UI — no external source
          dangerouslySetInnerHTML={{ __html: text || '<p class="text-slate-400 italic">No content yet…</p>' }}
        />
      ) : (
        <div className="min-h-[380px]">
          <div className="mb-2 flex items-center gap-2 text-xs">
            {themedBusy ? (
              <span className="text-slate-400">Rendering exactly what a push would send…</span>
            ) : themed ? (
              themed.themed
                ? <span className="text-emerald-600 dark:text-emerald-400 font-medium">Theme: {themed.themeName}</span>
                : <span className="text-slate-500">No theme assigned — the raw body is pushed. Pick one in the “Description Theme” column.</span>
            ) : (
              <span className="text-slate-400">Preview unavailable (unsaved new row?) — save the row first.</span>
            )}
            {themed && themed.warnings.length > 0 && (
              <span className="text-amber-600 dark:text-amber-400" title={themed.warnings.join('\n')}>⚠ {themed.warnings.length} warning{themed.warnings.length !== 1 ? 's' : ''}</span>
            )}
            <button type="button" onClick={() => void loadThemed()} disabled={themedBusy}
              className="ml-auto px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50">
              Refresh
            </button>
          </div>
          <div
            className="border border-slate-200 dark:border-slate-700 rounded-lg p-4 max-w-none text-sm overflow-y-auto bg-white"
            // Server-rendered from the operator's own theme + data, active-content-sanitized.
            dangerouslySetInnerHTML={{ __html: themed?.html || '<p style="color:#94a3b8;font-style:italic;">Nothing rendered yet.</p>' }}
          />
        </div>
      )}
    </Modal>
  )
}

// ── Category search panel ─────────────────────────────────────────────────

function CategorySearchPanel({ marketplace, onSelect, onClose }: {
  marketplace: string; onSelect: (id: string, name: string) => void; onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CategoryResult[]>([])
  const [loading, setLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { setTimeout(() => inputRef.current?.focus(), 0) }, [])

  useEffect(() => {
    if (query.trim().length < 2) { setResults([]); return }
    const t = setTimeout(async () => {
      setLoading(true)
      try {
        const mpId = marketplace.startsWith('EBAY_') ? marketplace : `EBAY_${marketplace}`
        const res = await fetch(`${getBackendUrl()}/api/ebay/flat-file/category-search?q=${encodeURIComponent(query)}&marketplace=${mpId}`)
        if (res.ok) setResults((await res.json() as { categories: CategoryResult[] }).categories)
      } catch { setResults([]) }
      finally { setLoading(false) }
    }, 300)
    return () => clearTimeout(t)
  }, [query, marketplace])

  return (
    <Modal open onClose={onClose} title="Search eBay Categories" size="md">
      <div className="flex items-center gap-2 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 mb-3">
        <Search className="w-4 h-4 text-slate-400 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search eBay categories…"
          className="flex-1 text-sm bg-transparent outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
        />
        {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400 shrink-0" />}
      </div>

      {loading && !results.length && (
        <div className="space-y-2">
          <Skeleton height={40} radius={6} />
          <Skeleton height={40} radius={6} />
          <Skeleton height={40} radius={6} />
        </div>
      )}

      {!loading && results.length > 0 && (
        <ul className="max-h-72 overflow-y-auto rounded-lg border border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
          {results.map((cat) => (
            <li key={cat.id}>
              <button type="button" onClick={() => { onSelect(cat.id, cat.name); onClose() }}
                className="w-full text-left px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">{cat.path}</div>
                <div className="text-[10px] text-slate-400 font-mono mt-0.5">ID: {cat.id}</div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {!loading && query.trim().length >= 2 && !results.length && (
        <div className="text-xs text-slate-400 text-center py-6">No categories found. Try a different term.</div>
      )}
      {query.trim().length < 2 && (
        <div className="text-xs text-slate-400 text-center py-6">Type at least 2 characters to search…</div>
      )}
    </Modal>
  )
}

// ── Multi-market publish panel ─────────────────────────────────────────────

const ALL_MARKETS = [
  { code: 'IT', label: 'Italy (eBay.it)' },
  { code: 'DE', label: 'Germany (eBay.de)' },
  { code: 'FR', label: 'France (eBay.fr)' },
  { code: 'ES', label: 'Spain (eBay.es)' },
  { code: 'UK', label: 'UK (eBay.co.uk)' },
]

function PublishPanel({ selectedCount, publishTargets, onChangeTargets, onPublish, pushing, onQuickUpdate, quickUpdating, onClose }: {
  selectedCount: number; publishTargets: string[]; onChangeTargets: (t: string[]) => void
  onPublish: () => void; pushing: boolean
  onQuickUpdate: () => void; quickUpdating: boolean
  onClose: () => void
}) {
  const busy = pushing || quickUpdating
  return (
    <div className="absolute right-0 top-full mt-1 z-50 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl p-3 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Push to markets</span>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-600"><X className="w-3.5 h-3.5" /></button>
      </div>
      <div className="space-y-1.5">
        {ALL_MARKETS.map((m) => (
          <label key={m.code} className="flex items-center gap-2 cursor-pointer select-none">
            <input type="checkbox" className="h-3.5 w-3.5 accent-blue-600"
              checked={publishTargets.includes(m.code)}
              onChange={() => onChangeTargets(publishTargets.includes(m.code)
                ? publishTargets.filter((x) => x !== m.code)
                : [...publishTargets, m.code])} />
            <span className="text-xs text-slate-700 dark:text-slate-300">{m.label}</span>
          </label>
        ))}
      </div>
      <p className="text-[10px] text-slate-400">
        {selectedCount > 0 ? `${selectedCount} selected rows` : 'All rows'} will be pushed.
      </p>
      <Button size="sm" className="w-full" disabled={!publishTargets.length || busy} loading={pushing} onClick={onPublish}>
        <Send className="w-3.5 h-3.5 mr-1.5" />Full Publish{publishTargets.length > 0 ? ` → ${publishTargets.join(', ')}` : ''}
      </Button>
      <div className="border-t border-slate-200 dark:border-slate-700 pt-2 space-y-1.5">
        <p className="text-[10px] text-slate-400">Price &amp; quantity only — goes live instantly, no re-publish</p>
        <Button size="sm" variant="ghost" className="w-full" disabled={!publishTargets.length || busy} loading={quickUpdating} onClick={onQuickUpdate}>
          <Zap className="w-3.5 h-3.5 mr-1.5" />Quick Update
        </Button>
      </div>
    </div>
  )
}

// Module-level SWR cache — persists across navigations (Amazon→eBay→Amazon→eBay is instant
// on the second eBay visit because the cache survives the route change).
const _ebay_swr = new Map<string, { rows: EbayRow[], fetchedAt: number }>()
const EBAY_SWR_TTL_MS = 5 * 60 * 1000

// ── Page props ─────────────────────────────────────────────────────────────

interface Props {
  initialRows: EbayRow[]
  initialMarketplace: string
  familyId?: string
}

// Parent/variant field split (grey-out, still editable). The parent row is
// the listing container, not a sellable SKU; these per-variant / offer
// fields don't apply to it. Per-market price/qty (it_price …) handled by
// regex in getCellGuidance.
const PARENT_NOT_NEEDED = new Set([
  'price', 'quantity',
  'best_offer_enabled', 'best_offer_floor', 'best_offer_ceiling',
  'vat_rate', 'ean', 'mpn',
  'package_weight', 'package_length', 'package_width', 'package_height',
])
// Listing-level fields defined once on the parent; not needed per variant.
const VARIANT_NOT_NEEDED = new Set([
  'variation_theme', 'category_id', 'subtitle', 'listing_format', 'listing_duration',
  'shared_sku_listing',
])

// ── Row completeness ─────────────────────────────────────────────────────────

function computeRowCompleteness(
  row: BaseRow,
  groups: Array<{ columns: Array<{ id: string; label: string; required?: boolean; readOnly?: boolean; applicableCategories?: string[]; requiredForCategories?: string[] }> }>,
): { filled: number; total: number; missing: Array<{ id: string; label: string }> } {
  const er = row as EbayRow
  const isVariant = er._isParent === false
  const isParent  = er._isParent === true
  // EFX P4 — category-aware requiredness: an aspect column only counts as
  // required for THIS row when the row's category is one that requires it.
  const rowCat = String(er.category_id ?? '').trim()
  const missing: Array<{ id: string; label: string }> = []
  let total = 0, filled = 0
  for (const group of groups) {
    for (const col of group.columns) {
      if (col.readOnly) continue
      if (col.id.startsWith('aspect_')) {
        // Not part of this row's category at all → never counted.
        if (col.applicableCategories?.length && rowCat && !col.applicableCategories.includes(rowCat)) continue
        // Category tags present → required only for the categories that require it;
        // tags absent (static/ghost column, or row without a category) → col.required.
        const isReq = col.requiredForCategories?.length && rowCat
          ? col.requiredForCategories.includes(rowCat)
          : col.required
        if (!isReq) continue
      } else if (!col.required) continue
      if (isParent && (PARENT_NOT_NEEDED.has(col.id) || /^(it|de|fr|es|uk)_(price|qty)$/.test(col.id))) continue
      if (isVariant && VARIANT_NOT_NEEDED.has(col.id)) continue
      total++
      const val = (row as any)[col.id]
      const isEmpty = val === null || val === undefined || val === ''
      if (!isEmpty) filled++
      else missing.push({ id: col.id, label: col.label.replace(/[\s*○↕⚠]+$/, '').trim() })
    }
  }
  return { filled, total, missing }
}

// ── EFX P4 — helpers for multi-category schema + market-data dots ──────────

/** Distinct non-empty category IDs across the sheet (drafts included when the
 *  caller passes merged rows). */
function collectCategoryIds(rows: Array<Record<string, unknown>>): string[] {
  return [...new Set(rows.map((r) => String(r.category_id ?? '').trim()).filter(Boolean))]
}

/** Markets whose rows carry any data ({mp}_price / {mp}_qty / {mp}_item_id
 *  non-empty). Returns a stable sorted signature like "DE,IT". */
function computeMarketDataSignature(rows: Array<Record<string, unknown>>): string {
  const found = new Set<string>()
  for (const row of rows) {
    for (const mp of EBAY_MARKETPLACES) {
      if (found.has(mp)) continue
      const p = mp.toLowerCase()
      for (const suffix of ['price', 'qty', 'item_id']) {
        const v = row[`${p}_${suffix}`]
        if (v !== null && v !== undefined && v !== '') { found.add(mp); break }
      }
    }
    if (found.size === EBAY_MARKETPLACES.length) break
  }
  return [...found].sort().join(',')
}

// ── P2.D2 — Delete intent derivation + confirm modal ──────────────────────

type DeleteIntent = 'delete-product' | 'delete-family' | 'remove-listing' | 'remove-channel-listing'

/** Determine the delete intent for a given row given the full sheet context. */
function deriveDeleteIntent(row: EbayRow, _allRows: EbayRow[]): DeleteIntent {
  // Synthesized shared-membership rows → remove just that membership.
  if (row._shared === true) return 'remove-listing'
  // All other rows → remove ONLY this channel+market's listing (Product untouched).
  return 'remove-channel-listing'
}

/** Count direct children in the sheet for a parent row. */
function countFamilyChildren(row: EbayRow, allRows: EbayRow[]): number {
  const ownSku = String(row.sku ?? '').trim()
  const parentId = String(row._productId ?? row.platformProductId ?? '')
  return allRows.filter((r) => {
    if (r._rowId === row._rowId) return false
    if (r._isParent === false && parentId && String(r.platformProductId ?? '') === parentId) return true
    if (r.parentage === 'child' && ownSku && String(r.parent_sku ?? '').trim() === ownSku) return true
    return false
  }).length
}

/** Get the most relevant eBay item ID for the row given the active marketplace. */
function getRowItemId(row: EbayRow, marketplace: string): string | undefined {
  const mkt = marketplace.toLowerCase()
  const mktId = (row as any)[`${mkt}_item_id`] as string | null | undefined
  return (mktId ?? row.ebay_item_id) || undefined
}

/**
 * Perf isolation (2026-07-18): interaction state (theme selection / buffer
 * input) lives INSIDE these memoized modals. Held in the parent it re-rendered
 * the entire grid on every keystroke/selection — the operator felt it as
 * "Set description theme is slow".
 */
const ThemeBulkModal = memo(function ThemeBulkModal({
  count, marketplace, themes, onApply, onClose,
}: {
  count: number
  marketplace: string
  themes: Array<{ id: string; name: string; isDefault: boolean }>
  onApply: (value: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState('')
  const def = themes.find((t) => t.isDefault)
  return (
    <Modal
      open
      onClose={onClose}
      title={`Set description theme — ${count} row${count === 1 ? '' : 's'} (${marketplace})`}
      size="sm"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={() => onApply(value)}>Apply</Button>
        </>
      }
    >
      <p className="text-xs text-slate-500 mb-2">Per-market like subtitle: this assigns the {marketplace} theme; other markets keep their own.</p>
      <Listbox
        ariaLabel="Description theme"
        value={value}
        options={[
          { value: '', label: `Default${def ? ` (${def.name})` : ''}` },
          { value: 'none', label: 'None — raw description' },
          ...themes.map((t) => ({ value: t.id, label: t.name })),
        ]}
        onChange={setValue}
      />
    </Modal>
  )
})

const EbayBufferModal = memo(function EbayBufferModal({
  count, onApply, onClose,
}: {
  count: number
  onApply: (buffer: number) => void
  onClose: () => void
}) {
  const [input, setInput] = useState('1')
  const apply = () => onApply(Math.max(0, Math.floor(Number(input) || 0)))
  return (
    <Modal open onClose={onClose} title="Set buffer" size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" onClick={apply}>Set buffer</Button>
        </>
      }>
      <p className="text-sm text-slate-600 dark:text-slate-300 mb-3">
        Reserve units from the shared pool on <strong>{count}</strong> Following listing{count === 1 ? '' : 's'}. Each will then advertise <strong>pool − buffer</strong> — its live quantity may change and a sync is queued.
      </p>
      <label className="block text-xs font-medium text-slate-500 mb-1">Units to hold back</label>
      <input type="number" min={0} value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') apply() }}
        autoFocus
        className="w-28 px-2 py-1.5 border border-slate-300 dark:border-slate-600 rounded text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100" />
    </Modal>
  )
})

function EbayDeleteConfirmModal({
  rows,
  allRows,
  marketplace,
  loading,
  onConfirm,
  onClose,
}: {
  rows: EbayRow[]
  allRows: EbayRow[]
  marketplace: string
  loading: boolean
  onConfirm: (scope: 'channel' | 'product') => void
  onClose: () => void
}) {
  /** Owner-controlled scope for real (non-adopted) rows — LOCAL state so
   *  toggling the radio never re-renders the grid behind the modal:
   *  'channel' = remove the eBay listing only (product leaves this file too)
   *  'product' = also soft-delete the product (recoverable from Products) */
  const [scope, setScope] = useState<'channel' | 'product'>('channel')
  const onScopeChange = setScope
  const isSingle = rows.length === 1
  const intents = rows.map((r) => deriveDeleteIntent(r, allRows))
  const familyCount  = intents.filter((i) => i === 'delete-family').length
  const variantCount = intents.filter((i) => i === 'delete-product').length
  const listingCount = intents.filter((i) => i === 'remove-listing').length
  const channelCount = intents.filter((i) => i === 'remove-channel-listing').length

  const isAllScopedRemoval = channelCount === intents.length

  let mainText: string
  let actionLabel: string

  if (isSingle) {
    const row = rows[0]
    const sku    = String(row.sku ?? '')
    const intent = intents[0]
    if (intent === 'remove-channel-listing') {
      const n = countFamilyChildren(row, allRows)
      mainText    = n > 0
        ? `Remove "${sku}" and its ${n} variant${n !== 1 ? 's' : ''} from eBay ${marketplace}? The product and its stock stay in Nexus, and other channels are untouched.`
        : `Remove "${sku}" from eBay ${marketplace}? The product and its stock stay in Nexus, and other channels are untouched.`
      actionLabel = 'Remove from eBay'
    } else if (intent === 'delete-family') {
      const n = countFamilyChildren(row, allRows)
      mainText    = `Delete family "${sku}" and its ${n} variant${n !== 1 ? 's' : ''}? This is recoverable (soft-delete).`
      actionLabel = 'Delete Family'
    } else if (intent === 'delete-product') {
      mainText    = `Delete variant "${sku}"? Recoverable.`
      actionLabel = 'Delete Variant'
    } else {
      mainText    = `Remove "${sku}" from this listing? The variation is deleted from the live eBay listing (or set to quantity 0 if it has sales history). Other listings carrying this SKU are untouched.`
      actionLabel = 'Remove from Listing'
    }
  } else {
    const parts: string[] = []
    if (channelCount)  parts.push(`${channelCount} listing${channelCount > 1 ? 's' : ''}`)
    if (familyCount)   parts.push(`${familyCount} famil${familyCount  > 1 ? 'ies' : 'y'}`)
    if (variantCount)  parts.push(`${variantCount} variant${variantCount > 1 ? 's' : ''}`)
    if (listingCount)  parts.push(`${listingCount} shared listing${listingCount > 1 ? 's' : ''}`)
    mainText    = channelCount > 0
      ? `Remove ${parts.join(', ')} from eBay ${marketplace}? The product and stock stay in Nexus, and other channels are untouched.`
      : `Delete ${parts.join(', ')}? Soft-delete — recoverable.`
    actionLabel = channelCount > 0 ? `Remove ${rows.length} from eBay` : `Delete ${rows.length} Items`
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isAllScopedRemoval ? `Remove from eBay ${marketplace}` : 'Confirm delete'}
      size="sm"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={loading}>Cancel</Button>
          <Button size="sm" variant="danger" onClick={() => onConfirm(scope)} loading={loading}>
            <Trash2 className="w-3.5 h-3.5 mr-1.5" />
            {actionLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-700 dark:text-slate-300 mb-3">{mainText}</p>
      {channelCount > 0 && (
        <div className="mb-3 space-y-1.5">
          <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input type="radio" name="ebay-delete-scope" className="mt-0.5" checked={scope === 'channel'}
              onChange={() => onScopeChange('channel')} disabled={loading} />
            <span><span className="font-medium">Remove from this eBay file</span> — ends its eBay {marketplace} listing if live; the product and other channels are untouched. The row stays gone until you save this SKU in the file again.</span>
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input type="radio" name="ebay-delete-scope" className="mt-0.5" checked={scope === 'product'}
              onChange={() => onScopeChange('product')} disabled={loading} />
            <span><span className="font-medium">Also delete the product from Nexus</span> — the row leaves this file for good (soft-delete, recoverable from Products).</span>
          </label>
        </div>
      )}
      <Banner variant="warning">
        {isAllScopedRemoval
          ? scope === 'product'
            ? `This ends the eBay ${marketplace} listing AND soft-deletes the product from Nexus (recoverable). If eBay can’t be reached the listing stays live — end it manually in Seller Hub.`
            : `This removes the eBay ${marketplace} listing from Nexus. The product and its stock remain — only this channel’s listing is affected. If eBay can’t be reached the listing stays live — end it manually in Seller Hub.`
          : `This permanently ends the live eBay listing and removes it from Nexus (Nexus record is recoverable; the eBay listing is not). If eBay can’t be reached it stays live — end it manually in Seller Hub.`
        }
      </Banner>
    </Modal>
  )
}

// ── Main component ─────────────────────────────────────────────────────────

export default function EbayFlatFileClient({ initialRows, initialMarketplace, familyId }: Props) {
  const { toast } = useToast()
  const confirm = useConfirm() // FM Phase 3 — bulk Follow/Pinned confirmation
  const [bufferModal, setBufferModal] = useState<{ productIds: string[] } | null>(null) // FM Phase 4 bulk buffer
  const [marketplace, setMarketplace] = useState(initialMarketplace.toUpperCase())
  const BACKEND = getBackendUrl()

  // ── eBay-specific UI state ─────────────────────────────────────────────
  const [pushing, setPushing]                 = useState(false)
  // Audit C2 — synchronous in-flight guards: `pushing`/`quickUpdating` flip
  // only after async pre-save/pre-scan, leaving a double-click window that
  // fired the whole publish flow twice (duplicate offers).
  const publishInFlightRef = useRef(false)
  const quickUpdateInFlightRef = useRef(false)
  const [quickUpdating, setQuickUpdating]     = useState(false)
  // P2.D2 — delete confirm state
  const [deleteConfirmRows, setDeleteConfirmRows] = useState<EbayRow[] | null>(null)
  const [deleteLoading, setDeleteLoading]         = useState(false)

  const [feedStatus, setFeedStatus]           = useState<FeedStatus | null>(null)
  const [publishPanelOpen, setPublishPanelOpen] = useState(false)
  const [historyPanelOpen, setHistoryPanelOpen] = useState(false)
  // historyRefreshKey still incremented after each push (harmless; HistoryModal fetches live on open)
  const [, setHistoryRefreshKey] = useState(0)
  const [imageModalOpen, setImageModalOpen] = useState(false)
  // P1-surface: rows that failed to persist on save — re-injected after reload so they don't vanish
  const [savedErrorRows, setSavedErrorRows] = useState<EbayRow[]>([])
  // Refs so fileMenuItems callbacks can access latest FlatFileGrid ctx without stale closures
  const latestRowsRef = useRef<BaseRow[]>([])
  const latestSelectedRowsRef = useRef<Set<string>>(new Set())
  const latestSetRowsRef = useRef<((rows: BaseRow[]) => void) | null>(null)
  const latestPushHistoryRef = useRef<((rows: BaseRow[]) => void) | null>(null)
  // FFT.4 — pending/failed outbound-sync strip (computed at every server load).
  const [pendingSync, setPendingSync] = useState<PendingSyncSummary | null>(null)
  // FFT.2 (Z1) — flush the draft on pagehide: the 400 ms debounced autosave
  // could lose the last sub-second of edits on a hard reload / tab close.
  useEffect(() => {
    const flush = () => { try { writeDraft(draftKey(marketplaceRef.current, familyId), latestRowsRef.current) } catch { /* best-effort */ } }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyId])
  const [publishTargets, setPublishTargets]   = useState<string[]>([marketplace])
  const [descModal, setDescModal]             = useState<{ rowId: string } | null>(null)
  const [categorySearchOpen, setCategorySearchOpen]   = useState(false)
  const [categorySearchRowId, setCategorySearchRowId] = useState<string | null>(null)
  // ── Phase 3: Pull from eBay (full pull → diff preview → apply) ──────
  const [pullPanelOpen, setPullPanelOpen]     = useState(false)
  const [pulling, setPulling]                 = useState(false)
  const [pullProgress, setPullProgress]       = useState<{ progress: number; total: number } | null>(null)
  const [pullResult, setPullResult]           = useState<{ pulled: number; skipped: number; failed: number } | null>(null)
  const [pullDiffOpen, setPullDiffOpen]       = useState(false)
  const [pullDiffData, setPullDiffData]       = useState<{
    pulledRows: BaseRow[]
    selectedColumns: 'all' | PullGroupId[]
    skusRequested: string[]
    skusReturned: number
    jobId: string
  } | null>(null)
  // pullHistoryOpen removed — merged into historyPanelOpen (HistoryModal H.1–H.4)
  const [pendingPullReview, setPendingPullReview] = useState<{
    jobId: string
    rows: BaseRow[]
    skusRequested: string[]
    skusReturned: number
    doneAt: string | null
  } | null>(null)

  // P5: On mount, surface a "completed while away" banner if there's
  // a recent unreviewed pull for this marketplace.
  useEffect(() => {
    if (!marketplace) return
    let cancelled = false
    void (async () => {
      try {
        const params = new URLSearchParams({ channel: 'EBAY', marketplace })
        const res = await fetch(`${BACKEND}/api/flat-file/pull-job/active?${params}`)
        if (!res.ok || cancelled) return
        const data = await res.json()
        const job = data?.job
        if (!job || cancelled) return
        if (job.status === 'done' && !data.reviewed && Array.isArray(job.rows) && job.rows.length > 0) {
          setPendingPullReview({
            jobId: job.id,
            rows: job.rows as BaseRow[],
            skusRequested: Array.isArray(job.skus) ? job.skus : [],
            skusReturned: typeof job.pulled === 'number' ? job.pulled : (job.rows.length ?? 0),
            doneAt: job.doneAt ?? null,
          })
        }
      } catch {
        // best-effort
      }
    })()
    return () => { cancelled = true }
  }, [marketplace, BACKEND])

  // IN.2 — Cascade button toggle (default on, shared localStorage key with Amazon)
  // B2 — row density (owner 2026-07-16): the SKU-cell badge cluster
  // (Parent/Variant/Shared + completeness chip) and the market status CHIPS
  // inflated eBay rows past the compact baseline. Hidden by default; the View
  // menu re-enables them. Status stays visible as plain text when chips are
  // off. Page-scoped keys (one setting for all markets).
  const [showSkuBadges, setShowSkuBadges] = useState<boolean>(() => {
    try { return localStorage.getItem('ff-ebay-view-skubadges') === '1' } catch { return false }
  })
  useEffect(() => { try { localStorage.setItem('ff-ebay-view-skubadges', showSkuBadges ? '1' : '0') } catch {} }, [showSkuBadges])
  const [showStatusChips, setShowStatusChips] = useState<boolean>(() => {
    try { return localStorage.getItem('ff-ebay-view-statuschips') === '1' } catch { return false }
  })
  useEffect(() => { try { localStorage.setItem('ff-ebay-view-statuschips', showStatusChips ? '1' : '0') } catch {} }, [showStatusChips])

  // ED v2 P5 — 'Description sync' (View-menu opt-in, DEFAULT OFF — rows stay
  // ~25px compact; the signal is a 6px dot in the existing row-meta cluster).
  // DS-3: family parents AND standalone root products. Amber = live
  // description is behind the curation/theme (stale stamp), green = in sync
  // with the last push. Read-only; re-push happens from the Description
  // Studio's push dock. The fetch itself lives below the clientRows loader —
  // it reads the rows the grid actually renders.
  const [showDescSync, setShowDescSync] = useState<boolean>(() => {
    try { return localStorage.getItem('ff-ebay-view-descsync') === '1' } catch { return false }
  })
  useEffect(() => { try { localStorage.setItem('ff-ebay-view-descsync', showDescSync ? '1' : '0') } catch {} }, [showDescSync])
  const [descSync, setDescSync] = useState<Record<string, { stale: boolean; reasons: string[] }>>({})
  // DS-2 — bumped by the Description Studio's onPushed so the staleness fetch
  // re-runs and the amber dots refresh right after a Studio push.
  const [descSyncTick, setDescSyncTick] = useState(0)

  const [showCascadeButtons, setShowCascadeButtons] = useState<boolean>(() => {
    try { return localStorage.getItem('ff-show-cascade') !== '0' } catch { return true }
  })
  useEffect(() => { try { localStorage.setItem('ff-show-cascade', showCascadeButtons ? '1' : '0') } catch {} }, [showCascadeButtons])
  const [cascadeRow, setCascadeRow] = useState<BaseRow | null>(null)

  // Task 4 — scoped view: show only eBay-listed SKUs by default (persisted)
  const [scope, setScope] = useState<'listed' | 'all'>(() => {
    if (typeof window === 'undefined') return 'listed'
    return (window.localStorage.getItem('ebay-ff-scope') as 'listed' | 'all') || 'listed'
  })
  const scopeRef = useRef(scope)
  const isFirstScopeEffect = useRef(true)
  const marketplaceRef = useRef(marketplace)
  const isFirstMarketEffect = useRef(true)
  // Captures ctx.onReload from renderToolbarImport so the scope-change effect
  // can call the SAME reload the toolbar's Reload button uses.
  const onReloadCtxRef = useRef<(() => void) | null>(null)

  const [addListingOpen, setAddListingOpen] = useState(false)
  const [moveParentOpen, setMoveParentOpen] = useState(false)
  const [moveTargetId, setMoveTargetId] = useState('')
  const [detachOpen, setDetachOpen] = useState(false)
  const [importWizardOpen, setImportWizardOpen] = useState(false)
  const [importInitialFile, setImportInitialFile] = useState<File | null>(null)
  const [aspectsPanelRowId, setAspectsPanelRowId] = useState<string | null>(null)
  const [incompleteBefore, setIncompleteBefore] = useState<Array<{ sku: string; count: number }>>([])
  const [blockingErrors, setBlockingErrors] = useState<Array<{ level: 'error' | 'warn'; sku: string; field: string; msg: string }>>([])
  // EI.6 — post-save adoption report (memberships + created products) with
  // per-ItemID read-only eBay verification.
  const [saveReport, setSaveReport] = useState<{
    at: number
    productsCreated: number
    memberships?: { families: number; created: number; updated: number; skipped: Array<{ sku: string; reason: string }>; qtyPoolGoverned?: number }
    adoptedItemIds: string[]
  } | null>(null)
  const [verifyResults, setVerifyResults] = useState<Record<string, string>>({})
  // S2 — warn-only pre-publish gate. When a push has theme/aspect issues we stash
  // the prepared push here and show the modal; "Publish anyway" resumes it.
  const [prePublishGate, setPrePublishGate] = useState<{
    issues: PrePublishIssue[]
    sendRows: BaseRow[]
    skippedByAction: number
    pooledRows: Array<{ sku: string; itemId?: string }>
  } | null>(null)
  const [valueOrderOpen, setValueOrderOpen] = useState(false)

  // IN.1 — Override badges toggle (default on, persisted to localStorage)
  const [showOverrideBadges, setShowOverrideBadges] = useState<boolean>(() => {
    try { return localStorage.getItem('ff-show-overrides') !== '0' } catch { return true }
  })
  useEffect(() => {
    try { localStorage.setItem('ff-show-overrides', showOverrideBadges ? '1' : '0') } catch {}
  }, [showOverrideBadges])

  // B2.2 — the legacy 36px row-height FLOOR is gone. It force-wrote
  // eff-row-height=36 on every load (badge-era fit), which is why eBay rows
  // stayed 37px however the operator resized and why B2's compact default
  // never landed. Density is now owner-controlled: drag handle + the View
  // menu's "Row height: reset to compact". One-time migration: a stored 36
  // (the old floor's own write) snaps back to the 28 default.
  useState(() => {
    try {
      if (localStorage.getItem('eff-row-height') === '36') localStorage.setItem('eff-row-height', '28')
    } catch {}
  })

  // ── Category schema state (drives columnGroups) ────────────────────────
  // EFX P4 — per-category groups are cached individually and merged into ONE
  // union Item Specifics group (never all-or-nothing: one category failing to
  // load must not drop another category's columns).
  const [categoryColumnsCache, setCategoryColumnsCache] = useState<Map<string, EbayColumnGroup>>(new Map())
  // MARKET-SPECIFIC SCHEMA KEY. eBay returns aspect names LOCALIZED per
  // marketplace (Colore on IT, Farbe on DE), so every schema cache must be
  // keyed by market + category. Keyed by categoryId alone, the FIRST market to
  // load won: switching to DE found category 177104 already cached and never
  // fetched the German schema, so the DE grid rendered ITALIAN columns — the
  // "why do I see columns in several languages" defect.
  const schemaKey = (categoryId: string) => `${marketplace}:${categoryId}`
  // Distinct category IDs currently present on the sheet's rows.
  const [activeCategoryIds, setActiveCategoryIds] = useState<string[]>([])
  // FF-EN.2 — allowed conditions, unioned across every loaded category
  const [conditionOptions, setConditionOptions] = useState<Array<{ value: string; label: string }>>([])
  const conditionsCacheRef = useRef<Map<string, Array<{ value: string; label: string }>>>(new Map())
  // FF-EN.3 — variant-eligible axis names, unioned across every loaded category
  // (for the Variation Theme multi-picker). English name preferred to match the
  // canonical "Size,Color" theme convention.
  const [variantAxisNames, setVariantAxisNames] = useState<string[]>([])
  const variantAxisCacheRef = useRef<Map<string, string[]>>(new Map())
  const [categoryLoading, setCategoryLoading] = useState(false)
  // EFX P4 — per-category load failures (categoryId → message); the banner
  // names ONLY the failed categories, the rest keep rendering.
  const [categorySchemaErrors, setCategorySchemaErrors] = useState<Record<string, string>>({})
  // EFX P4.5 — categories served from the durable stored copy (eBay unreachable).
  const staleCategoriesRef = useRef<Set<string>>(new Set())
  const [staleSchemaCategories, setStaleSchemaCategories] = useState<string[]>([])
  // EFX P4 — ghost columns: stable signature of the aspect_* key set present on
  // rows (recomputed only when the SET changes, never per keystroke) + the
  // markets whose rows carry data (drives the market-strip dots).
  const aspectSigRef = useRef<string>('')
  const [ghostAspectSig, setGhostAspectSig] = useState<string>('[]')
  const marketDataSigRef = useRef<string>('')
  const [marketsWithData, setMarketsWithData] = useState<string>('')

  // ── Business policies (fulfillment / payment / return) ─────────────────
  const [policyOptions, setPolicyOptions] = useState<{
    fulfillment: Array<{ id: string; name: string }>
    payment:     Array<{ id: string; name: string }>
    return:      Array<{ id: string; name: string }>
  }>({ fulfillment: [], payment: [], return: [] })

  const ebayKey = `${familyId ?? '__global__'}:${marketplace}`

  // ── FFP.1 — unsaved-edit draft layer (Amazon parity) ────────────────────
  // Dirty rows autosave to a per-market localStorage draft; a reload / tab
  // close / market switch never loses an edit. Restored once per mount (or
  // per market switch) by onReload; explicit Discard / Reload-from-server
  // skip the merge so they stay destructive-by-intent.
  const [draftNotice, setDraftNotice] = useState<{ count: number } | null>(null)
  // Unsaved rows from before the business stood in their name: offered with words, never restored by themselves.
  const [oldDraft, setOldDraft] = useState<OldDraft | null>(null)
  const readOldDraft = useCallback(() => setOldDraft(oldEbayDraft(marketplace, familyId)), [marketplace, familyId])
  useEffect(readOldDraft, [readOldDraft])
  const pendingDraftRestoreRef = useRef(true)
  const draftNoticeShownRef = useRef(false)
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Track whether we have rows ready to pass to FlatFileGrid. Starts false;
  // set to true once the SWR cache or client fetch resolves.
  const [rowsReady, setRowsReady] = useState(false)
  const [clientRows, setClientRows] = useState<EbayRow[]>([])

  // useLayoutEffect fires synchronously before the browser paints.
  // Cache hit → remounts FlatFileGrid with real rows in the same frame (invisible).
  // Cache miss → triggers a client-side fetch; shows skeleton until rows arrive.
  useLayoutEffect(() => {
    const snap = _ebay_swr.get(ebayKey)
    if (snap && Date.now() - snap.fetchedAt < EBAY_SWR_TTL_MS) {
      setClientRows(snap.rows)
      setRowsReady(true)
      return
    }
    // No cache or stale — fetch from the API
    const qs = new URLSearchParams()
    if (familyId) qs.set('familyId', familyId)
    qs.set('scope', scopeRef.current)
    qs.set('marketplace', marketplaceRef.current)
    fetch(`${BACKEND}/api/ebay/flat-file/rows?${qs}`)
      .then((r) => r.json())
      .then((json: { rows: EbayRow[] }) => {
        const rows = json.rows ?? []
        _ebay_swr.set(ebayKey, { rows, fetchedAt: Date.now() })
        setPendingSync(computePendingSyncSummary(rows as unknown as Array<Record<string, unknown>>)) // FFT.4
        setClientRows(rows)
      })
      .catch(() => { setClientRows([]) })
      .finally(() => setRowsReady(true))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ED v2 P5 + DS-3 — the staleness fetch feeding the description-sync dots.
  // Reads clientRows (the rows the grid actually renders) — the initialRows
  // prop has been an empty SSR shell since the client-fetch swap, so keying
  // the fetch off it left the dots permanently dark. DS-3 additions:
  //  - standalone root products are eligible alongside family parents
  //    (isDescSyncEligible — the SAME predicate gates the dot render);
  //  - the endpoint caps productIds at 200 per request, so ids are chunked
  //    into pages and the pages merged instead of silently truncating.
  useEffect(() => {
    if (!showDescSync) return
    const ids = [...new Set(
      clientRows.filter(isDescSyncEligible).map((r) => String(r.platformProductId ?? r._productId)),
    )]
    if (ids.length === 0) { setDescSync({}); return }
    const ctrl = new AbortController()
    void (async () => {
      try {
        const pages: string[][] = []
        for (let i = 0; i < ids.length; i += DESC_SYNC_PAGE) pages.push(ids.slice(i, i + DESC_SYNC_PAGE))
        const results = await Promise.all(pages.map(async (page) => {
          const res = await fetch(
            `${BACKEND}/api/ebay/description-themes/staleness?productIds=${encodeURIComponent(page.join(','))}&marketplace=${encodeURIComponent(marketplace)}`,
            { signal: ctrl.signal },
          )
          if (!res.ok) return null
          return res.json() as Promise<{ products: Array<{ productId: string; stale: boolean; reasons: string[] }> }>
        }))
        const next: Record<string, { stale: boolean; reasons: string[] }> = {}
        for (const d of results) {
          if (!d?.products) continue
          for (const p of d.products) next[p.productId] = { stale: p.stale, reasons: p.reasons }
        }
        setDescSync(next)
      } catch { /* dots just stay hidden — never blocks the grid */ }
    })()
    return () => ctrl.abort()
  }, [showDescSync, clientRows, marketplace, BACKEND, descSyncTick])

  // DS-5 — Studio auto-discovery: every description-eligible family on the
  // open sheet (family parents + standalone roots), in row order, deduped by
  // product id. REUSES isDescSyncEligible — the SAME predicate that gates the
  // staleness dots — and the SAME id resolution as the dot fetch above, so the
  // Studio's seeded chip set and the grid's dots agree forever.
  const studioFamilies = useMemo(() => {
    const seen = new Set<string>()
    const out: Array<{ productId: string; sku: string }> = []
    for (const r of clientRows) {
      if (!isDescSyncEligible(r)) continue
      const pid = String(r.platformProductId ?? r._productId)
      if (seen.has(pid)) continue
      seen.add(pid)
      out.push({ productId: pid, sku: String(r.sku) })
    }
    return out
  }, [clientRows])

  // Task 4 — sync scope ref + localStorage; reload when scope changes
  useEffect(() => {
    scopeRef.current = scope
    try { window.localStorage.setItem('ebay-ff-scope', scope) } catch {}
    if (isFirstScopeEffect.current) { isFirstScopeEffect.current = false; return }
    // Bust SWR cache so the next mount re-fetches with the new scope, then
    // trigger the grid's own reload (same path as the toolbar Reload button).
    _ebay_swr.delete(ebayKey)
    void onReloadCtxRef.current?.()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])

  // Per-market file — re-scope rows to the active market on switch. The SWR cache is
  // keyed per market (ebayKey includes marketplace), so a market we've already loaded
  // shows instantly from cache; a fresh one triggers the grid's reload to fetch only
  // that market's listed products. (Column swap is already handled by the MS-E memo.)
  useEffect(() => {
    const prevMarketplace = marketplaceRef.current
    marketplaceRef.current = marketplace
    if (isFirstMarketEffect.current) { isFirstMarketEffect.current = false; return }
    // FFP.1 — flush the OUTGOING market's unsaved edits to its draft BEFORE the
    // grid rows are replaced: a market switch must never silently drop edits.
    if (prevMarketplace !== marketplace) {
      writeDraft(draftKey(prevMarketplace, familyId), latestRowsRef.current)
    }
    const snap = _ebay_swr.get(ebayKey)
    if (snap && Date.now() - snap.fetchedAt < EBAY_SWR_TTL_MS) {
      // FFP.1 — merge the INCOMING market's draft over its cached server rows.
      const draft = readDraft(draftKey(marketplace, familyId))
      const merged = draft?.rows?.length ? mergeDraftRows(snap.rows, draft.rows).rows : snap.rows
      latestSetRowsRef.current?.(merged)
    } else {
      pendingDraftRestoreRef.current = true
      void onReloadCtxRef.current?.()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketplace])

  // Fetch policies once on mount (non-blocking — column options update when done)
  useEffect(() => {
    fetch(`${BACKEND}/api/ebay/flat-file/policies?marketplace=${marketplace}`)
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (d) setPolicyOptions(d) })
      .catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketplace])

  // ED.3 — description themes for the Description Theme column (non-blocking).
  const [descThemes, setDescThemes] = useState<Array<{ id: string; name: string; isDefault: boolean }>>([])
  const loadDescThemes = useCallback(() => {
    fetch(`${BACKEND}/api/ebay/description-themes`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.themes) setDescThemes(d.themes) })
      .catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { loadDescThemes() }, [loadDescThemes])
  // ED.4 — theme manager modal (File → Description themes…).
  const [themesModalOpen, setThemesModalOpen] = useState(false)
  // Repair a family's stored eBay ItemID after listings are ended/rebuilt.
  const [relinkOpen, setRelinkOpen] = useState(false)
  // ED.5b — bulk "Set description theme…" (Edit menu, selected rows).
  const [themeBulk, setThemeBulk] = useState<null | {
    rows: EbayRow[]
    selected: Set<string>
    setRows: (rows: BaseRow[]) => void
    pushHistory: (rows: BaseRow[]) => void
  }>(null)

  // B3 — category breadcrumbs (English preferred) for the category_id cells.
  // Keyed on activeCategoryIds (the distinct category ids already tracked for
  // the sheet's rows); the cell VALUE stays the numeric id.
  const [categoryBreadcrumbs, setCategoryBreadcrumbs] = useState<Record<string, { en?: string; local?: string }>>({})
  useEffect(() => {
    const missing = activeCategoryIds.filter((id) => id && !(id in categoryBreadcrumbs))
    if (missing.length === 0) return
    fetch(`${BACKEND}/api/ebay/flat-file/category-breadcrumbs?ids=${encodeURIComponent(missing.join(','))}&marketplace=${marketplace}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.breadcrumbs) setCategoryBreadcrumbs((prev) => ({ ...prev, ...d.breadcrumbs }))
      })
      .catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategoryIds, marketplace])

  // ── EFX P4 — union Item Specifics group + ghost columns ────────────────
  // The union merges EVERY loaded category's aspect columns (dedup by
  // lowercase id, required = any category requires, options unioned).
  const categoryUnionGroup = useMemo(() => {
    const entries = activeCategoryIds
      .filter((id) => categoryColumnsCache.has(schemaKey(id)))
      .map((id) => ({ categoryId: id, group: categoryColumnsCache.get(schemaKey(id))! }))
    return entries.length ? mergeCategoryGroups(entries) : null
    // `marketplace` is load-bearing: schemaKey() scopes the lookup, so the
    // union must recompute when the operator switches market (otherwise the
    // previous market's localized columns stay on screen).
  }, [activeCategoryIds, categoryColumnsCache, marketplace])

  // Ghost columns: aspect_* keys with row data that no loaded schema knows.
  // Keyed on the stable signature — recomputes when the key SET changes only.
  const ghostAspectColumns = useMemo(() => {
    let keys: string[] = []
    try { keys = JSON.parse(ghostAspectSig) as string[] } catch { keys = [] }
    return buildGhostAspectColumns(keys, categoryUnionGroup?.columns.map((c) => c.id) ?? [])
  }, [ghostAspectSig, categoryUnionGroup])

  // The rendered Item Specifics group: union + ghosts. Present whenever EITHER
  // is non-empty — dynamic eBay columns can never all vanish because one
  // category schema failed to load.
  const itemSpecificsGroup = useMemo((): EbayColumnGroup | null => {
    if (!categoryUnionGroup && ghostAspectColumns.length === 0) return null
    const base = categoryUnionGroup ?? { id: 'item-specifics', label: 'Item Specifics', color: 'teal', columns: [] as EbayColumn[] }
    return ghostAspectColumns.length ? { ...base, columns: [...base.columns, ...ghostAspectColumns] } : base
  }, [categoryUnionGroup, ghostAspectColumns])

  // EAC Layer A (task 4) — widen the Variation Theme combobox. The old options
  // were ONLY the variation-eligible schema aspects (Size/Colour/Scollatura), so
  // custom axes an operator legitimately uses (e.g. "Tipo di prodotto") weren't
  // discoverable even though enumMode:'open' let them be typed. Union the schema
  // axes with every axis OBSERVED on the loaded rows (aspect_* keys, already
  // client-side via ghostAspectSig), synonym-deduped. enumMode stays 'open'
  // below so free text is always still allowed.
  const variationThemeOptions = useMemo(() => {
    let observed: string[] = []
    try { observed = JSON.parse(ghostAspectSig) as string[] } catch { observed = [] }
    return unionThemeOptions(variantAxisNames, observed)
  }, [variantAxisNames, ghostAspectSig])

  const oldDraftLabel = (id: string): string => { for (const group of columnGroups) { const column = group.columns.find((c) => c.id === id); if (column) return column.label } return id }

  // Inject policy IDs as enum options into the Policies column group,
  // and (FF-EN.2) narrow the Condition column to the category's allowed set.
  const columnGroups = useMemo(() => {
    const patchPolicies = (groups: EbayColumnGroup[]): EbayColumnGroup[] =>
      groups.map((g) => {
        if (g.id !== 'policies') return g
        return {
          ...g,
          columns: g.columns.map((col) => {
            if (col.id === 'fulfillment_policy_id' && policyOptions.fulfillment.length) {
              return { ...col, kind: 'enum' as const, options: policyOptions.fulfillment.map((p) => p.id), optionLabels: Object.fromEntries(policyOptions.fulfillment.map((p) => [p.id, p.name])) }
            }
            if (col.id === 'payment_policy_id' && policyOptions.payment.length) {
              return { ...col, kind: 'enum' as const, options: policyOptions.payment.map((p) => p.id), optionLabels: Object.fromEntries(policyOptions.payment.map((p) => [p.id, p.name])) }
            }
            if (col.id === 'return_policy_id' && policyOptions.return.length) {
              return { ...col, kind: 'enum' as const, options: policyOptions.return.map((p) => p.id), optionLabels: Object.fromEntries(policyOptions.return.map((p) => [p.id, p.name])) }
            }
            return col
          }),
        }
      })
    // FF-EN.2/.3 — when a category is loaded, narrow the Listing group:
    //  - Condition → the category's allowed conditions (strict-overridable),
    //  - Variation Theme → a multi-pick of variant-eligible axis names (open).
    // With nothing loaded the static columns (open) are kept.
    const patchListing = (groups: EbayColumnGroup[]): EbayColumnGroup[] =>
      (conditionOptions.length === 0 && variationThemeOptions.length === 0) ? groups : groups.map((g) => {
        if (g.id !== 'listing') return g
        return {
          ...g,
          columns: g.columns.map((col) => {
            if (col.id === 'condition' && conditionOptions.length) {
              return {
                ...col,
                kind: 'enum' as const,
                options: conditionOptions.map((c) => c.value),
                // Prefer the English label (eBay localises condition descriptions
                // to the marketplace even with Accept-Language: en-US, and
                // operators read English); fall back to eBay's text otherwise.
                optionLabels: Object.fromEntries(conditionOptions.map((c) => [c.value, EBAY_CONDITION_LABELS[c.value] ?? c.label])),
                enumMode: 'strict' as const,
              }
            }
            if (col.id === 'variation_theme' && variationThemeOptions.length) {
              return {
                ...col,
                kind: 'enum' as const,
                // EAC — widest discoverable axis set (schema ∪ observed),
                // enumMode:'open' so custom/free-text axes still work.
                options: variationThemeOptions,
                enumMode: 'open' as const,
                multiValue: true,
              }
            }
            return col
          }),
        }
      })
    // ED.3 — Description Theme column: blank = default theme, 'none' = raw
    // body, else a stored theme id (labelled by name in the dropdown).
    const patchDescTheme = (groups: EbayColumnGroup[]): EbayColumnGroup[] =>
      descThemes.length === 0 ? groups : groups.map((g) => {
        if (g.id !== 'content') return g
        return {
          ...g,
          columns: g.columns.map((col) => col.id === 'description_theme'
            ? {
                ...col,
                options: ['', 'none', ...descThemes.map((t) => t.id)],
                optionLabels: {
                  '': `Default${descThemes.find((t) => t.isDefault) ? ` (${descThemes.find((t) => t.isDefault)!.name})` : ' (no default set)'}`,
                  none: 'None — raw description',
                  ...Object.fromEntries(descThemes.map((t) => [t.id, t.name])),
                },
                enumMode: 'strict' as const,
              }
            : col),
        }
      })
    const patch = (groups: EbayColumnGroup[]) => patchDescTheme(patchListing(patchPolicies(groups)))
    // MS-E — one market at a time: show only the active market's column group
    // (the other markets' data is still loaded, just hidden). Falls back to
    // all markets if the active one has no group (shouldn't happen).
    const activeMarketGroups = MARKET_COLUMN_GROUPS.filter((g) => g.id === `market-${marketplace}`)
    const marketGroups = activeMarketGroups.length ? activeMarketGroups : MARKET_COLUMN_GROUPS
    // EFX P4 — the Item Specifics group renders whenever the union OR the
    // ghost columns are non-empty (never the old all-or-nothing null branch
    // that made every dynamic column vanish on a single schema failure).
    if (!itemSpecificsGroup) return patch([...EBAY_FIXED_GROUPS, ...marketGroups])
    return [
      ...patch(EBAY_FIXED_GROUPS),
      itemSpecificsGroup,
      ...patch(marketGroups),
    ]
  }, [itemSpecificsGroup, policyOptions, conditionOptions, variationThemeOptions, marketplace, descThemes])

  // ── Shared flat-file core (columns modal state, filter state) ─────────
  // initialGroups: the static base groups without category columns or policy
  // patches — the computed `columnGroups` useMemo is passed to FlatFileGrid
  // directly; core only manages visibility/reorder UX state on top of whatever
  // groups come in, so we start from the same base and sync on changes.
  const core = useFlatFileCore<EbayRow, EbayFilterDims>({
    storageKey: `ff-ebay-${marketplace}`,
    initialRows,
    makeBlankRow,
    initialFilter: EBAY_FILTER_DEFAULT,
    initialGroups: columnGroups,
  })
  const {
    columnsOpen, setColumnsOpen,
    closedGroups: coreClosedGroups, applyGroupSettings: coreApplyGroupSettings,
    columnGroups: coreColumnGroups, setColumnGroups: setCoreColumnGroups,
    groupOrder: coreGroupOrder,
  } = core

  // Keep core column groups in sync when marketplace / policy / category changes
  useEffect(() => {
    setCoreColumnGroups(columnGroups)
  }, [columnGroups, setCoreColumnGroups])

  // B5 — group reorder was DEAD on eBay: drags persisted to localStorage via
  // applyGroupSettings, but the CONTROLLED columnGroupState fed the grid the
  // RAW memo order (and the sync effect above re-rawed it after every policy/
  // theme/category fetch), so the saved order never rendered. Apply the
  // persisted order here — new/unknown groups keep their natural position.
  const orderedCoreGroups = useMemo(() => {
    if (!coreGroupOrder.length) return coreColumnGroups
    const byId = new Map(coreColumnGroups.map((g) => [g.id, g]))
    const ordered = coreGroupOrder.map((id) => byId.get(id)).filter(Boolean) as typeof coreColumnGroups
    const rest = coreColumnGroups.filter((g) => !coreGroupOrder.includes(g.id))
    return [...ordered, ...rest]
  }, [coreColumnGroups, coreGroupOrder])

  // ── Category schema loading ────────────────────────────────────────────
  // EFX P4 — loads ALL of the sheet's categories (union manifest). One failed
  // category never drops the others: fetches run via Promise.allSettled, each
  // failure is recorded per-category, and every fulfilled schema still lands.

  const loadCategorySchemas = useCallback(async (categoryIds: string[]) => {
    const ids = [...new Set(categoryIds.map((s) => String(s).trim()).filter(Boolean))]
    setActiveCategoryIds(ids)
    if (ids.length === 0) {
      setConditionOptions([]); setVariantAxisNames([]); setCategorySchemaErrors({}); setStaleSchemaCategories([])
      return
    }

    const toFetch = ids.filter((id) => !categoryColumnsCache.has(schemaKey(id)))
    const failures: Record<string, string> = {}
    if (toFetch.length > 0) {
      setCategoryLoading(true)
      const mpId = marketplace.startsWith('EBAY_') ? marketplace : `EBAY_${marketplace}`
      const settled = await Promise.allSettled(toFetch.map(async (categoryId) => {
        const res = await fetch(`${BACKEND}/api/ebay/flat-file/category-schema?categoryId=${encodeURIComponent(categoryId)}&marketplace=${mpId}`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json = await res.json() as { aspects: CategoryAspect[]; conditions?: Array<{ value: string; label: string }>; staleSchema?: boolean }
        return { categoryId, json }
      }))
      const fetched: Array<{ categoryId: string; group: EbayColumnGroup }> = []
      for (let i = 0; i < settled.length; i++) {
        const r = settled[i]
        if (r.status === 'rejected') {
          failures[toFetch[i]] = r.reason instanceof Error ? r.reason.message : String(r.reason)
          continue
        }
        const { categoryId, json } = r.value
        fetched.push({ categoryId, group: buildCategoryColumns(json.aspects ?? []) })
        conditionsCacheRef.current.set(schemaKey(categoryId), json.conditions ?? [])
        // S1 — variant-eligible axis names: carry the LOCALIZED name (the part
        // before the "(English)" gloss) so a new IT family defaults to
        // Colore/Taglia, not English Color/Size. The full "Name (English)" label
        // is still shown verbatim in UI lists; only the value we persist as the
        // axis/theme name is localized. Custom axes (no gloss) pass through.
        variantAxisCacheRef.current.set(schemaKey(categoryId), (json.aspects ?? [])
          .filter((a) => a.variantEligible)
          // Prefer the EXPLICIT localized name. The header label is now
          // "Color (Colore)" (English first), so parsing the label would return
          // English and re-break S1 (new IT families must default to
          // Colore/Taglia). Parsing stays only as a fallback for older payloads.
          .map((a) => a.localizedName ?? localizedAxisName(a.label)))
        // EFX P4.5 — schema served from the durable stored copy (eBay down).
        if (json.staleSchema) staleCategoriesRef.current.add(schemaKey(categoryId))
        else staleCategoriesRef.current.delete(schemaKey(categoryId))
      }
      if (fetched.length > 0) {
        setCategoryColumnsCache((prev) => {
          const next = new Map(prev)
          for (const f of fetched) next.set(schemaKey(f.categoryId), f.group)
          return next
        })
      }
      setCategoryLoading(false)
    }
    setCategorySchemaErrors(failures)
    setStaleSchemaCategories(ids.filter((id) => staleCategoriesRef.current.has(schemaKey(id))))

    // Union the per-category conditions + variant axes across ACTIVE categories.
    const condSeen = new Set<string>()
    const conds: Array<{ value: string; label: string }> = []
    const axisSeen = new Set<string>()
    const axes: string[] = []
    for (const id of ids) {
      for (const c of conditionsCacheRef.current.get(schemaKey(id)) ?? []) {
        if (!condSeen.has(c.value)) { condSeen.add(c.value); conds.push(c) }
      }
      for (const a of variantAxisCacheRef.current.get(schemaKey(id)) ?? []) {
        const k = a.toLowerCase()
        if (!axisSeen.has(k)) { axisSeen.add(k); axes.push(a) }
      }
    }
    setConditionOptions(conds)
    setVariantAxisNames(axes)
  }, [marketplace, categoryColumnsCache, BACKEND])

  // Auto-load every category schema once rows are ready, so the category-driven
  // columns (Variation Theme axis names, item-specifics aspects, narrowed
  // Condition) show immediately instead of only after a Category cell click.
  // EFX P4 — union across ALL distinct categories (was: first row's category wins).
  useEffect(() => {
    if (!rowsReady) return
    const source = clientRows.length ? clientRows : initialRows
    const ids = collectCategoryIds(source as Array<Record<string, unknown>>)
    if (ids.length) void loadCategorySchemas(ids)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsReady])

  // ── API: reload ────────────────────────────────────────────────────────

  const onReload = useCallback(async (): Promise<BaseRow[]> => {
    const qs = new URLSearchParams()
    if (familyId) qs.set('familyId', familyId)
    qs.set('scope', scopeRef.current)
    qs.set('marketplace', marketplaceRef.current)
    const res = await fetch(`${BACKEND}/api/ebay/flat-file/rows?${qs}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = await res.json() as { rows: EbayRow[] }
    const serverRows = json.rows ?? []

    // P1-surface: re-inject rows that failed to persist on save and are still
    // missing from the DB. Audit C3 — ROW-ID keyed (SKU keying either dropped
    // a failed row because its SKU was live on ANOTHER listing, or resurrected
    // rows the operator had since deleted).
    let rows = serverRows
    if (savedErrorRows.length > 0) {
      const serverRowIds = new Set(serverRows.map((r) => r._rowId))
      const serverSkus = new Set(serverRows.map((r) => r.sku))
      const stillMissing = savedErrorRows.filter((fr) =>
        !serverRowIds.has(fr._rowId) && !(String(fr._rowId).startsWith('temp') === false && serverSkus.has(fr.sku)))
      if (stillMissing.length > 0) {
        rows = [...serverRows, ...stillMissing]
      } else {
        setSavedErrorRows([])
      }
    }

    _ebay_swr.set(ebayKey, { rows, fetchedAt: Date.now() })
    setPendingSync(computePendingSyncSummary(rows as unknown as Array<Record<string, unknown>>)) // FFT.4

    // FFP.1 — restore pending drafts exactly once per mount / market switch.
    // Explicit "Discard" / "Reload from server" leave the flag false, so those
    // stay destructive on purpose (and the autosave loop then clears the draft).
    if (pendingDraftRestoreRef.current) {
      pendingDraftRestoreRef.current = false
      const draft = readDraft(draftKey(marketplaceRef.current, familyId))
      if (draft?.rows?.length) {
        const { rows: merged, restored, dropped } = mergeDraftRows(rows, draft.rows)
        if (restored > 0) {
          if (!draftNoticeShownRef.current) {
            draftNoticeShownRef.current = true
            setDraftNotice({ count: restored })
            if (dropped > 0) {
              toast({
                title: `${dropped} stale unsaved edit${dropped === 1 ? '' : 's'} discarded`,
                description: 'They belonged to rows whose identity changed when the listing published — the published version is the truth and is what you see.',
                tone: 'info',
              })
            }
          }
          // EFX P4 — re-derive category columns from the MERGED rows (drafts
          // included), all distinct categories, so saved Category IDs keep
          // their columns after an in-app reload.
          void loadCategorySchemas(collectCategoryIds(merged as Array<Record<string, unknown>>))
          return merged
        }
      }
    }
    // EFX P4 — union across every category on the reloaded rows (was: the
    // first row's category only).
    void loadCategorySchemas(collectCategoryIds(rows as Array<Record<string, unknown>>))
    return rows
  }, [familyId, BACKEND, ebayKey, savedErrorRows, loadCategorySchemas])

  // ── FFP.5 — real-time grid refresh ─────────────────────────────────────
  // Reload the MOUNTED grid (via the grid's own loadData handle) while
  // preserving any in-progress edits: the draft layer re-merges dirty rows
  // over the fresh server rows, so live itemId/status/qty land without
  // clobbering what the operator is typing.
  const reloadGridPreservingEdits = useCallback(() => {
    try { writeDraft(draftKey(marketplaceRef.current, familyId), latestRowsRef.current) } catch {}
    pendingDraftRestoreRef.current = true
    void onReloadCtxRef.current?.()
  }, [familyId])

  // FM Phase 3 — bulk Set Follow / Set Pinned on the selected eBay rows (active
  // market), via the pool-safe endpoint (never writes the warehouse pool). eBay is
  // always merchant-fulfilled, so there's no FBA skip. Confirms first because Follow
  // re-points quantity at the pool (can change the live eBay quantity).
  const bulkSetFollowEbay = useCallback(async (follow: boolean, ctxRows: EbayRow[], ctxSelectedRows: Set<string>) => {
    const mp = marketplaceRef.current
    const selected = ctxRows.filter((r) => ctxSelectedRows.has(r._rowId))
    const productIds = [...new Set(selected.map((r) => String(r._productId ?? '')).filter(Boolean))]
    if (productIds.length === 0) { toast.error('No listings selected.'); return }
    const verb = follow ? 'Follow' : 'Pinned'
    const ok = await confirm({
      title: `Set ${productIds.length} eBay listing${productIds.length === 1 ? '' : 's'} to ${verb}?`,
      description: follow
        ? `They will track your shared warehouse pool — each listing's live eBay quantity may change to match it, queuing up to ${productIds.length} quantity sync${productIds.length === 1 ? '' : 's'}.`
        : 'They will hold their current quantity and stop tracking the pool.',
      tone: 'warning',
      confirmLabel: `Set ${verb}`,
    })
    if (!ok) return
    try {
      const result = await applyBulkFollow({ productIds, channel: 'EBAY', markets: [mp], follow })
      const parts = [`${result.updated} → ${verb}`]
      if (result.unchanged) parts.push(`${result.unchanged} already ${follow ? 'following' : 'pinned'}`)
      if (result.error) {
        // SCT.3 — chunked service stopped mid-bulk after commits: say so.
        toast.warning(`Partially applied: ${result.error}${result.remaining ? ` — ${result.remaining} row(s) left; run again to continue` : ''}`)
      } else {
        toast.success(parts.join(' · '))
      }
      emitInvalidation({ type: 'listing.updated', meta: { source: 'ebay-flat-file-follow-apply' } })
      reloadGridPreservingEdits()
    } catch (e) {
      toast.error(`Couldn't apply Follow/Pinned — ${e instanceof Error ? e.message : String(e)}`)
    }
  }, [confirm, toast, reloadGridPreservingEdits])

  // FM Phase 4 — bulk "Set buffer" on the selected Following eBay rows (buffer only
  // applies while Following, so Pinned rows are excluded from the target set).
  const openEbayBufferModal = useCallback((ctxRows: EbayRow[], ctxSelectedRows: Set<string>) => {
    const followKey = `${marketplaceRef.current.toLowerCase()}_follow`
    const productIds = [...new Set(ctxRows
      .filter((r) => ctxSelectedRows.has(r._rowId) && (r as Record<string, unknown>)[followKey] === 'Follow')
      .map((r) => String(r._productId ?? '')).filter(Boolean))]
    if (productIds.length === 0) {
      toast.error('Select some Following listings — a buffer only applies while Following.')
      return
    }
    setBufferModal({ productIds })
  }, [toast])

  const applyEbayBufferModal = useCallback(async (buffer: number) => {
    if (!bufferModal) return
    const mp = marketplaceRef.current
    try {
      const res = await applyBulkBuffer({ productIds: bufferModal.productIds, channel: 'EBAY', markets: [mp], buffer })
      const parts = [`${res.updated} → buffer ${buffer}`]
      if (res.unchanged) parts.push(`${res.unchanged} already ${buffer}`)
      if (res.error) {
        toast.warning(`Partially applied: ${res.error}${res.remaining ? ` — ${res.remaining} row(s) left; run again to continue` : ''}`)
      } else {
        toast.success(parts.join(' · '))
      }
      emitInvalidation({ type: 'listing.updated', meta: { source: 'ebay-flat-file-follow-apply' } })
      setBufferModal(null)
      reloadGridPreservingEdits()
    } catch (e) {
      toast.error(`Couldn't set buffer — ${e instanceof Error ? e.message : String(e)}`)
    }
  }, [bufferModal, toast, reloadGridPreservingEdits])

  // Push status changed anywhere (this tab's push, another tab, or the feed
  // poll cron finishing a bulk task) → refresh itemIds/status live.
  useOrderEventsRefresh(() => { reloadGridPreservingEdits() }, {
    eventTypes: ['ebay_push.status_changed'],
    debounceMs: 1500,
  })

  // ── API: save ─────────────────────────────────────────────────────────

  const onSave = useCallback(async (dirty: BaseRow[]): Promise<{ saved: number; createResult?: { errors?: unknown[] } }> => {
    // Incident #28 — network resilience — and #28b: CHUNKED SAVES. A large
    // import's save (100+ row PATCH doing hundreds of writes) outlived the
    // proxy window and was severed mid-request (10 of MOSS's rows landed, the
    // parent didn't). Rows now save in SMALL SEQUENTIAL CHUNKS — parents
    // first so children always find their parent — each chunk fast, each
    // idempotent, each retried once on network failure. Partial progress
    // persists server-side; a re-Save completes the remainder.
    type SaveResult = {
      saved: number
      sharedMembershipsError?: string
      createResult?: {
        idMap: Array<{ tempRowId?: string; sku: string; productId: string }>
        errors: Array<{ sku?: string; tempRowId?: string; reason: string }>
        warnings: Array<{ sku?: string; reason: string }>
        collapsedSkus?: string[]
      }
      sharedMemberships?: { families: number; created: number; updated: number; skipped: Array<{ sku: string; reason: string }>; qtyPoolGoverned?: number }
      resolvedIds?: Array<{ sku: string; productId: string }>
    }
    const CHUNK = 25
    const isParentRow = (r: BaseRow) => (r as EbayRow)._isParent === true || String((r as EbayRow).parentage ?? '').trim().toLowerCase() === 'parent'
    const ordered = [...dirty.filter(isParentRow), ...dirty.filter((r) => !isParentRow(r))]
    const chunks: BaseRow[][] = []
    for (let i = 0; i < ordered.length; i += CHUNK) chunks.push(ordered.slice(i, i + CHUNK))

    const saveChunk = async (rowsChunk: BaseRow[]): Promise<SaveResult> => {
      const doSave = () => fetch(`${BACKEND}/api/ebay/flat-file/rows`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // FFP.1 — marketplace scopes content fields + flatFileSnapshot to the
        // ACTIVE market's listing server-side (each market file is independent).
        body: JSON.stringify({ rows: rowsChunk, marketplace: marketplaceRef.current }),
        signal: AbortSignal.timeout(90_000), // FFT.4 hotfix — a hung request can't freeze Save
      })
      // FFT.4 hotfix — resilient retry LADDER (parity with the Amazon save):
      // contention or a deploy window resolves in seconds; retry with backoff,
      // every attempt time-bounded so a hung request can't freeze Save.
      const BACKOFFS = [2000, 8000, 20000]
      let res: Response | null = null
      for (let attempt = 0; ; attempt++) {
        try {
          res = await doSave()
          break
        } catch {
          if (attempt >= BACKOFFS.length) {
            const reachable = await fetch(`${BACKEND}/api/health`, { signal: AbortSignal.timeout(4000) }).then((h) => h.ok).catch(() => false)
            throw new Error(reachable
              ? 'the connection kept dropping mid-save — your edits are safe in the draft; already-saved rows persisted (idempotent), Save again in a minute to complete the rest'
              : 'the server is unreachable (likely a deploy restart) — your edits are safe in the draft. Wait ~1 minute and Save again')
          }
          await new Promise((r) => setTimeout(r, BACKOFFS[attempt]))
        }
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.json() as SaveResult
    }

    const result: SaveResult = { saved: 0, createResult: { idMap: [], errors: [], warnings: [], collapsedSkus: [] }, resolvedIds: [] }
    for (const rowsChunk of chunks) {
      const part = await saveChunk(rowsChunk)
      result.saved += part.saved ?? 0
      if (part.sharedMembershipsError) result.sharedMembershipsError = part.sharedMembershipsError
      if (part.createResult) {
        result.createResult!.idMap.push(...(part.createResult.idMap ?? []))
        result.createResult!.errors.push(...(part.createResult.errors ?? []))
        result.createResult!.warnings.push(...(part.createResult.warnings ?? []))
        if (part.createResult.collapsedSkus?.length) result.createResult!.collapsedSkus!.push(...part.createResult.collapsedSkus)
      }
      // FFT.1 (Z3) — route-level per-row errors (rows the save could not
      // resolve to a product; previously a SILENT skip) join the same
      // failed-row protection as create errors: kept dirty, kept in the
      // draft, named in the toast. Deduped — the deleted-SKU case reports
      // through both layers.
      const rowErrs = (part as { errors?: Array<{ sku?: string; rowId?: string; error?: string }> }).errors ?? []
      for (const e of rowErrs) {
        const dup = result.createResult!.errors.some((x) => (e.sku && x.sku === e.sku) || (e.rowId && x.tempRowId === e.rowId))
        if (!dup) result.createResult!.errors.push({ sku: e.sku, tempRowId: e.rowId, reason: e.error ?? 'Row not saved' })
      }
      if (part.sharedMemberships) {
        const agg = result.sharedMemberships ?? { families: 0, created: 0, updated: 0, skipped: [], qtyPoolGoverned: 0 }
        agg.families += part.sharedMemberships.families ?? 0
        agg.created += part.sharedMemberships.created ?? 0
        agg.updated += part.sharedMemberships.updated ?? 0
        agg.skipped.push(...(part.sharedMemberships.skipped ?? []))
        agg.qtyPoolGoverned = (agg.qtyPoolGoverned ?? 0) + (part.sharedMemberships.qtyPoolGoverned ?? 0)
        result.sharedMemberships = agg
      }
      if (part.resolvedIds?.length) result.resolvedIds!.push(...part.resolvedIds)
    }
    if (result.sharedMembershipsError) {
      // Audit R9 — the shared model (memberships → adopted rows → fan-out)
      // failed to persist even though the row save succeeded. Never silent.
      toast({ title: 'Save persisted, but the shared-listing links did not', description: `${result.sharedMembershipsError} — reload and save again, or run Reconcile on the affected listing.`, tone: 'warning' })
    }
    if (result.saved > 0) {
      emitInvalidation({ type: 'product.updated', meta: { source: 'ebay-flat-file' } })
      emitInvalidation({ type: 'stock.adjusted', meta: { source: 'ebay-flat-file' } })
      // Audit C5 (2026-07-19): the SWR snapshot predates this save — a market
      // switch within its TTL repainted PRE-save values ("saved cells
      // vanished"). Drop it; the next visit refetches truth.
      try { _ebay_swr.delete(ebayKey) } catch { /* cache is best-effort */ }
    }

    // EI.6 — adoption visibility: what did this save wire up? Adopted ItemIDs
    // come from the saved rows themselves (shared rows carrying a live id).
    {
      const mpKey = marketplaceRef.current.toLowerCase()
      const adopted = new Set<string>()
      for (const r of dirty) {
        const er = r as EbayRow & Record<string, unknown>
        const sharedish = er.shared_sku_listing === true || er._shared === true
        const itemId = String(er[`${mpKey}_item_id`] ?? er.ebay_item_id ?? '').trim()
        if (sharedish && /^\d+$/.test(itemId)) adopted.add(itemId)
      }
      const productsCreated = result.createResult?.idMap?.length ?? 0
      const m = result.sharedMemberships
      if (productsCreated > 0 || (m && (m.created > 0 || m.updated > 0 || m.skipped.length > 0))) {
        setSaveReport({ at: Date.now(), productsCreated, memberships: m, adoptedItemIds: [...adopted] })
        setVerifyResults({})
      }
    }

    const errors = result.createResult?.errors ?? []

    // FB2 — identify the dirty rows whose CONTENT save FAILED (by SKU or tempRowId),
    // so Follow/Buffer is NOT applied to them below. Built once here and reused by
    // both the error-banner block and the follow/buffer capture loops.
    const failedRowIds = new Set<string>()
    if (errors.length > 0) {
      for (const r of dirty) {
        const sku = String((r as EbayRow).sku ?? '')
        const hit = errors.find((e) => (e.sku && e.sku === sku) || (e.tempRowId && e.tempRowId === r._rowId))
        if (hit) failedRowIds.add(r._rowId)
      }
    }

    // FFP.1 → FFT.2 (Z2) — a clean save clears the draft ONLY after read-back
    // verification: the exact GET the next reload would issue must return every
    // saved row as saved. A failed GET keeps the draft (safety net) and never
    // blocks the save.
    if (errors.length === 0) {
      let verdict: 'clean' | 'skipped' | 'mismatch' = 'skipped'
      let detail = ''
      try {
        const vqs = new URLSearchParams()
        if (familyId) vqs.set('familyId', familyId)
        vqs.set('scope', scopeRef.current)
        vqs.set('marketplace', marketplaceRef.current)
        const vres = await fetch(`${BACKEND}/api/ebay/flat-file/rows?${vqs}`, { signal: AbortSignal.timeout(30000) })
        if (vres.ok) {
          const vjson = await vres.json() as { rows?: EbayRow[] }
          const serverRows = (vjson.rows ?? []) as unknown as Array<Record<string, unknown>>
          const { mismatches, missingRows } = diffSavedRowsAgainstServer(
            dirty as unknown as Array<Record<string, unknown>>,
            serverRows,
          )
          if (mismatches.length === 0 && missingRows.length === 0) {
            verdict = 'clean'
            // The verify GET is fresh truth — re-seed the SWR snapshot the C5
            // delete just dropped, so the next visit paints verified data.
            try { _ebay_swr.set(ebayKey, { rows: vjson.rows ?? [], fetchedAt: Date.now() }) } catch { /* best-effort */ }
          } else {
            verdict = 'mismatch'
            const parts: string[] = []
            if (missingRows.length) parts.push(`${missingRows.length} row(s) missing from the read-back (${missingRows.slice(0, 3).join(', ')}${missingRows.length > 3 ? '…' : ''})`)
            if (mismatches.length) parts.push(`${mismatches.length} field(s) read back differently (${mismatches.slice(0, 3).map((m) => `${m.sku}: ${m.field}`).join(', ')}${mismatches.length > 3 ? '…' : ''})`)
            detail = parts.join(' · ')
          }
        }
      } catch { /* verdict stays 'skipped' */ }
      if (verdict === 'clean') {
        clearDraft(draftKey(marketplaceRef.current, familyId))
      } else if (verdict === 'mismatch') {
        toast({ title: 'Save verification found differences', description: `${detail} — your typed values are kept in the local draft; reload to inspect what the server returns.`, tone: 'warning' })
      } else {
        toast({ title: 'Saved — read-back verification skipped (network)', description: 'The local draft is kept as a safety net; it clears on the next verified save.', tone: 'info' })
      }
    }

    if (errors.length === 0 && savedErrorRows.length > 0) {
      // Audit C3 — a clean save clears the failed-row buffer (it previously
      // lived for the component's lifetime and re-injected ghosts on reload).
      setSavedErrorRows([])
    }
    if (errors.length > 0) {
      // Map each failed dirty row to its error entry (by SKU or tempRowId)
      const failedRows: EbayRow[] = dirty.flatMap((r) => {
        const sku = String((r as EbayRow).sku ?? '')
        const errEntry = errors.find(
          (e) => (e.sku && e.sku === sku) || (e.tempRowId && e.tempRowId === r._rowId),
        )
        if (!errEntry) return []
        return [{ ...(r as EbayRow), _dirty: true, _status: 'error' as const, _feedMessage: errEntry.reason }]
      })

      // Store failed rows so onReload can re-inject them if user reloads the grid
      setSavedErrorRows(failedRows)
      // FFP.1 — keep only the failed rows in the draft (saved ones left it)
      writeDraft(draftKey(marketplaceRef.current, familyId), failedRows)

      // Re-mark failed rows in the grid AFTER the grid's own setRows(_dirty:false) call.
      // setTimeout(0) ensures we fire after saveDraft's synchronous state update.
      // (failedRowIds is computed once above and reused here.)
      const toastFn = toast
      const savedCount = result.saved
      const errorCount = errors.length
      const firstReason = errors[0]?.reason ?? 'Save error'
      const moreStr = errors.length > 1 ? ` (+${errors.length - 1} more)` : ''
      setTimeout(() => {
        // Re-apply error state to failed rows (grid cleared _dirty above).
        // latestSetRowsRef takes a concrete array; use latestRowsRef for current state.
        const setRowsFn = latestSetRowsRef.current
        if (setRowsFn && failedRowIds.size > 0) {
          const current = latestRowsRef.current
          const next = current.map((r) => {
            if (!failedRowIds.has(r._rowId)) return r
            const fr = failedRows.find((f) => f._rowId === r._rowId)
            return { ...r, _dirty: true, _status: 'error' as const, _feedMessage: fr?._feedMessage }
          })
          setRowsFn(next)
        }
        // Show combined info toast (grid's generic toast is suppressed when errors are present).
        toastFn({
          title: `Saved ${savedCount} · ${errorCount} couldn't save`,
          description: `${firstReason}${moreStr}`,
          tone: 'info',
        })
      }, 0)
    }

    // FB-S1 — Follow/Buffer intent that can't land (row not yet published, i.e. no
    // _productId): warn instead of silently dropping. FB-S1 also flags a matched:0
    // response for rows we DID send (product has no ChannelListing on this market yet).
    const unpublishedIntent = new Set<string>()
    let sentAnyApply = false
    let matchedTotal = 0
    // FB2/FB-S2 — a row is capturable only when its content save SUCCEEDED
    // (!failedRowIds), it's a real editable row (not a synthesized read-only /
    // shared-membership VIEW row), and it has a productId. Mirrors the push filter.
    const capturable = (r: BaseRow) => {
      const er = r as EbayRow
      return !failedRowIds.has(r._rowId) && !er._readonly && !er._shared
    }
    // Multi-listing incident fix: two false "unpublished" classes killed the
    // Follow/Buffer capture after an import-save. (1) Rows the save JUST
    // created have products now — resolve their ids from createResult.idMap
    // instead of dropping intent. (2) Extra shared occurrences of a SKU are
    // Lane-B rows: quantities fan out via memberships, so per-market
    // Follow/Buffer intent belongs to the FIRST (Lane-A) occurrence only —
    // never counted as "publish first".
    const createdIdBySkuFB = new Map<string, string>([
      // resolvedIds covers EVERY saved row (existing products included — the
      // "4 parents still warn" gap); idMap kept as fallback for older servers.
      ...(result.createResult?.idMap ?? []).map((e) => [e.sku, e.productId] as const),
      ...(result.resolvedIds ?? []).map((e) => [e.sku, e.productId] as const),
    ])
    // Resolved ONCE per dirty row (both the Follow and Buffer loops read it):
    // rowId → productId, or 'lane-b' for extra shared occurrences.
    const fbPidByRowId = new Map<string, string>()
    {
      const laneASeenFB = new Set<string>()
      for (const r of dirty) {
        const er = r as EbayRow & Record<string, unknown>
        const sku = String(er.sku ?? '').trim()
        if (sku && laneASeenFB.has(sku)) { fbPidByRowId.set(r._rowId, 'lane-b'); continue }
        if (sku) laneASeenFB.add(sku)
        fbPidByRowId.set(r._rowId, String(er._productId ?? (sku ? createdIdBySkuFB.get(sku) ?? '' : '')))
      }
    }
    const resolveFbProductId = (r: BaseRow): string => fbPidByRowId.get(r._rowId) ?? ''

    // FM Phase 2 — apply per-market Follow/Pinned through the dedicated endpoint
    // (pool-safe, FBA-skipping, and it no-op-skips anything unchanged so a routine
    // save fires no needless pushes). Runs AFTER the content save so a Pin
    // snapshots the just-saved quantity. Grouped by follow value; failures are
    // surfaced but never block the content save.
    try {
      const mp = marketplaceRef.current
      const followKey = `${mp.toLowerCase()}_follow`
      const byFollow = new Map<boolean, Set<string>>()
      for (const r of dirty) {
        if (!capturable(r)) continue
        const fv = (r as Record<string, unknown>)[followKey]
        if (fv !== 'Follow' && fv !== 'Pinned') continue
        const pid = resolveFbProductId(r)
        if (pid === 'lane-b') continue // extra shared occurrence — fan-out governs
        if (!pid) { unpublishedIntent.add(r._rowId); continue }
        const follow = fv === 'Follow'
        if (!byFollow.has(follow)) byFollow.set(follow, new Set())
        byFollow.get(follow)!.add(pid)
      }
      let followChanged = 0
      for (const [follow, ids] of byFollow) {
        if (ids.size === 0) continue
        sentAnyApply = true
        const fr = await fetch(`${BACKEND}/api/listings/follow-master-quantity`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productIds: [...ids], channel: 'EBAY', markets: [mp], follow }),
        })
        if (fr.ok) {
          const body = await fr.json().catch(() => ({}))
          followChanged += body?.updated ?? 0
          matchedTotal += body?.matched ?? 0
        } else throw new Error(`follow apply HTTP ${fr.status}`)
      }
      if (followChanged > 0) {
        toast({ title: `${followChanged} market listing${followChanged === 1 ? '' : 's'} updated (Follow/Pinned)`, tone: 'success' })
      }
    } catch (e) {
      toast({ title: 'Follow/Pinned change failed to apply', description: e instanceof Error ? e.message : String(e), tone: 'error' })
    }

    // FM Phase 4 — apply per-market Buffer changes (grouped by value) via the pool-safe
    // stock-buffer endpoint. Following markets republish pool−buffer; Pinned markets
    // just store it. Runs AFTER the follow-apply; the endpoint no-op-skips unchanged.
    try {
      const mp = marketplaceRef.current
      const bufferKey = `${mp.toLowerCase()}_buffer`
      const byBuffer = new Map<number, Set<string>>()
      for (const r of dirty) {
        if (!capturable(r)) continue
        const bv = (r as Record<string, unknown>)[bufferKey]
        if (bv === '' || bv == null) continue
        const n = Math.max(0, Math.floor(Number(bv)))
        if (!Number.isFinite(n)) continue
        const pid = resolveFbProductId(r)
        if (pid === 'lane-b') continue // extra shared occurrence — fan-out governs
        if (!pid) { unpublishedIntent.add(r._rowId); continue }
        if (!byBuffer.has(n)) byBuffer.set(n, new Set())
        byBuffer.get(n)!.add(pid)
      }
      let bufferChanged = 0
      for (const [buf, ids] of byBuffer) {
        if (ids.size === 0) continue
        sentAnyApply = true
        const res = await applyBulkBuffer({ productIds: [...ids], channel: 'EBAY', markets: [mp], buffer: buf })
        bufferChanged += res.updated
        matchedTotal += res.matched ?? 0
      }
      if (bufferChanged > 0) {
        toast({ title: `${bufferChanged} market listing${bufferChanged === 1 ? '' : 's'} buffer updated`, tone: 'success' })
      }
    } catch (e) {
      toast({ title: 'Buffer change failed to apply', description: e instanceof Error ? e.message : String(e), tone: 'error' })
    }

    // FB-S1 — surface dropped Follow/Buffer intent instead of a silent no-op.
    if (unpublishedIntent.size > 0 || (sentAnyApply && matchedTotal === 0)) {
      const parts: string[] = []
      if (unpublishedIntent.size > 0) {
        const n = unpublishedIntent.size
        parts.push(`${n} unpublished row${n === 1 ? '' : 's'} — publish first, then set Follow/Buffer`)
      }
      if (sentAnyApply && matchedTotal === 0) {
        parts.push('no matching live listing yet for the rows you edited')
      }
      toast({ title: 'Follow/Buffer not applied', description: parts.join(' · '), tone: 'warning' })
    }

    return { saved: result.saved, createResult: result.createResult }
  }, [BACKEND, toast, familyId, savedErrorRows])

  // ── P2.D2 — API: delete rows ──────────────────────────────────────────

  const handleExecuteDelete = useCallback(async (deleteScope: 'channel' | 'product' = 'channel') => {
    if (!deleteConfirmRows || !deleteConfirmRows.length) return
    const allRows = latestRowsRef.current as EbayRow[]
    const targets = deleteConfirmRows.map((r) => {
      const base = deriveDeleteIntent(r, allRows)
      // Owner chose "also delete the product": escalate real-row removals to a
      // soft-delete so the row leaves the family file for good.
      const intent = deleteScope === 'product' && base === 'remove-channel-listing'
        ? ('delete-product' as const)
        : base
      return {
        productId: r._productId ? String(r._productId) : undefined,
        sku: String(r.sku ?? ''),
        marketplace,
        itemId: getRowItemId(r, marketplace),
        parentSku: r.parent_sku ?? undefined,
        intent,
      }
    })
    setDeleteLoading(true)
    try {
      const res = await fetch(`${BACKEND}/api/ebay/flat-file/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targets }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = await res.json() as {
        results: Array<{ sku: string; intent: string; softDeleted: string[]; membershipsRemoved: number; channelListingsRemoved?: number; excludedFromFile?: number; delisted: boolean; variationRemoval?: 'removed' | 'zeroed' | 'failed'; error?: string }>
      }

      // Per-result accounting. Rows the server found NOTHING for (no listing,
      // no membership, nothing soft-deleted) are pure browser residue — e.g.
      // extra shared occurrences whose Lane-A write was deliberately skipped.
      // They MUST still leave the grid (and the draft), otherwise they "come
      // back again and again" with Save reporting nothing to save.
      const removedSkus = new Set<string>()
      // Audit C4 — ONLY family soft-deletes may remove rows beyond the exact
      // confirmed targets. removedSkus previously included every deleted
      // target's SKU, which collaterally removed (and draft-purged) OTHER
      // rows sharing that SKU on different listings.
      const familyDeletedSkus = new Set<string>()
      const residueSkus = new Set<string>()
      let warnCount = 0
      for (const r of json.results) {
        if (r.error) { warnCount++; continue }
        const removedAnything =
          (r.softDeleted?.length ?? 0) > 0 ||
          (r.membershipsRemoved ?? 0) > 0 ||
          (r.channelListingsRemoved ?? 0) > 0 ||
          (r.excludedFromFile ?? 0) > 0
        if (removedAnything) {
          removedSkus.add(r.sku)
          if (r.intent === 'delete-family' || r.intent === 'delete-product') {
            for (const s of (r.softDeleted ?? [])) familyDeletedSkus.add(s)
          }
        } else {
          residueSkus.add(r.sku) // nothing server-side — clear the residue row
        }
      }

      // Remove rows by the CONFIRMED targets' rowIds (SKU-global removal would
      // take out the primary family's twin of a shared SKU as collateral),
      // plus family soft-delete SKUs from the backend.
      const targetRowIds = new Set(deleteConfirmRows.map((r) => r._rowId))
      const removableSku = (s: string) => removedSkus.has(s) || residueSkus.has(s)
      const current = latestRowsRef.current as EbayRow[]
      const next = current.filter((r) => {
        if (targetRowIds.has(r._rowId) && removableSku(String(r.sku ?? ''))) return false
        // backend family/product soft-deletes cover children beyond the
        // selection — ONLY those may take out non-target rows (audit C4).
        if (!targetRowIds.has(r._rowId) && familyDeletedSkus.has(String(r.sku ?? '')) && r._shared !== true) return false
        return true
      })
      _ebay_swr.set(ebayKey, { rows: next, fetchedAt: Date.now() })
      latestSetRowsRef.current?.(next)

      // Draft purge — the other resurrection engine: a deleted row's draft twin
      // re-appended on every reload before this.
      setSavedErrorRows((prev) => prev.filter((fr) => !targetRowIds.has(fr._rowId)))
      removeRowsFromDraft(draftKey(marketplaceRef.current, familyId), {
        skus: [...familyDeletedSkus, ...residueSkus],
        rowIds: targetRowIds,
      })

      const succeeded = json.results.filter((r) => !r.error)
      const deleted = succeeded.length
      // Variation-scoped removals (adopted child rows) report via
      // variationRemoval, NOT delisted — never count them as "couldn't end".
      const varRemoved = succeeded.filter((r) => r.variationRemoval === 'removed').length
      const varZeroed  = succeeded.filter((r) => r.variationRemoval === 'zeroed').length
      const varFailed  = succeeded.filter((r) => r.variationRemoval === 'failed').length
      const delistEligible = succeeded.filter((r) => r.variationRemoval === undefined)
      const notDelistedCount = delistEligible.filter((r) => !r.delisted && r.intent !== 'delete-product' && r.intent !== 'delete-family').length
      const softDeletedCount = succeeded.filter((r) => (r.softDeleted?.length ?? 0) > 0).length
      const label = deleted !== 1 ? 'rows' : 'row'
      const bits: string[] = []
      if (varRemoved > 0) bits.push(`${varRemoved} variation${varRemoved !== 1 ? 's' : ''} removed from the live listing`)
      if (varZeroed  > 0) bits.push(`${varZeroed} kept live with quantity 0 (sales history blocks removal)`)
      if (varFailed  > 0) bits.push(`${varFailed} could NOT be removed on eBay — run Reconcile or remove in Seller Hub, or the row returns`)
      if (softDeletedCount > 0) bits.push(`${softDeletedCount} product${softDeletedCount !== 1 ? 's' : ''} soft-deleted from Nexus (recoverable)`)
      const excludedCount = succeeded.reduce((n, r) => n + (r.excludedFromFile ?? 0), 0)
      if (excludedCount > 0) bits.push(`${excludedCount} removed from this file — re-add any time by saving the SKU again`)
      if (notDelistedCount > 0) bits.push(`couldn't end ${notDelistedCount} on eBay — end manually in Seller Hub`)
      if (residueSkus.size > 0) bits.push(`${residueSkus.size} row${residueSkus.size !== 1 ? 's were' : ' was'} only in your browser — cleared`)
      if (warnCount > 0) bits.push(`${warnCount} failed — see errors`)
      const title = `Removed ${deleted} ${label} from eBay ${marketplace}${softDeletedCount === 0 ? ' — product and stock kept' : ''}.`
      if (varFailed > 0 || notDelistedCount > 0 || warnCount > 0) {
        toast({ title, description: bits.join(' · '), tone: 'warning' })
      } else if (bits.length > 0) {
        toast({ title, description: bits.join(' · '), tone: 'info' })
      } else {
        toast.success(title)
      }
      setDeleteConfirmRows(null)
    } catch (err) {
      toast.error('Delete failed: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      setDeleteLoading(false)
    }
  }, [deleteConfirmRows, marketplace, BACKEND, ebayKey, toast])

  // ── API: push to eBay ─────────────────────────────────────────────────

  async function pushToEbay(rows: BaseRow[], selectedRows: Set<string>) {
    if (publishInFlightRef.current) return
    publishInFlightRef.current = true
    try {
      await pushToEbayInner(rows, selectedRows)
    } catch (err) {
      // A silent throw here was indistinguishable from a dead button — never again.
      console.error('[eBay publish] failed before sending', err)
      toast.error('Publish failed before sending: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      publishInFlightRef.current = false
    }
  }

  async function pushToEbayInner(rows: BaseRow[], selectedRows: Set<string>) {
    // Full Publish semantics (2026-07-18): no selection = the WHOLE file.
    // The old dirty-rows-only default made the button appear completely dead
    // on a saved grid (nothing dirty → tiny toast → "not working at all");
    // ticking mostly-adopted rows died the same way after the C2 filter.
    const scoped = (selectedRows.size > 0
      ? rows.filter((r) => selectedRows.has(r._rowId))
      : rows.filter((r) => !r._ghost && String((r as EbayRow).sku ?? '').trim()))
    // C2 — synthesized shared-membership rows are read-only VIEW rows; never a push
    // source (they'd create a phantom Inventory-API listing). Mirror the grid's edit block.
    const toPush = scoped.filter((r) => !(r as EbayRow)._readonly && !(r as EbayRow)._shared)
    const adoptedExcluded = scoped.length - toPush.length
    // Count integrity: adopted rows are EXCLUDED from direct push but must be
    // ACCOUNTED in push history ("66 pushed" vs a 105-row file read as a bug).
    const pooledRows = scoped
      .filter((r) => (r as EbayRow)._shared === true || (r as EbayRow)._readonly === true)
      .map((r) => ({ sku: String((r as EbayRow).sku ?? ''), itemId: getRowItemId(r as EbayRow, marketplaceRef.current) }))
      .filter((p) => p.sku)
    if (!toPush.length) {
      toast({
        title: 'Nothing to push directly',
        description: adoptedExcluded > 0
          ? `The ${adoptedExcluded} row${adoptedExcluded === 1 ? ' is' : 's are'} adopted listing variations — quantities sync automatically via the pool fan-out, and new sizes are added by publishing their family (select the parent row too).`
          : 'The grid has no pushable rows.',
        tone: 'info',
      })
      return
    }
    if (adoptedExcluded > 0) {
      toast({
        title: `${adoptedExcluded} adopted row${adoptedExcluded === 1 ? '' : 's'} managed automatically (pool fan-out)`,
        description: `Publishing the ${toPush.length} directly-pushable row${toPush.length === 1 ? '' : 's'}.`,
        tone: 'info',
      })
    }
    console.info(`[eBay publish] scoped=${scoped.length} pushable=${toPush.length} adoptedExcluded=${adoptedExcluded} selection=${selectedRows.size}`)

    // FFP.6 — Action column: 'skip' rows never leave the client; deactivate/end
    // rows go to the server but are exempt from publish validation (an 'end'
    // doesn't need a title).
    const actionOf = (r: BaseRow) => String((r as EbayRow).row_action ?? '').trim().toLowerCase()
    let sendRows = toPush.filter((r) => actionOf(r) !== 'skip')
    const skippedByAction = toPush.length - sendRows.length
    if (!sendRows.length) { toast({ title: 'All rows are set to skip — nothing to push', tone: 'info' }); return }
    const publishRows = sendRows.filter((r) => !['deactivate', 'end'].includes(actionOf(r)))

    // G.1 — structural errors (duplicate SKU, orphan variant, oversized title),
    // surfaced persistently rather than as a vanishing toast. FFP.6 — no longer
    // an unconditional wall: when every blocked row is UNPUBLISHED (not live on
    // this market and not a parent), the operator can push the rest without
    // them — the blocked rows simply stay untouched on eBay.
    const blocking = validateRows(publishRows, rows).filter((i) => i.level === 'error')
    if (blocking.length) {
      setBlockingErrors(blocking)
      setPublishPanelOpen(true)
      // Row-IDENTITY blocking (2026-07-18): keying by SKU let one bad ADD row
      // poison every same-SKU row in the sheet — with shared SKUs, the primary
      // family's LIVE rows matched too, tripping the hard block and making
      // Full Publish appear dead. An error blocks ITS row, nothing else.
      const blockedRowIds = new Set(blocking.map((b) => b.rowId).filter(Boolean))
      const blockedSkusLegacy = new Set(blocking.filter((b) => !b.rowId).map((b) => b.sku))
      const mpKey = marketplace.toLowerCase()
      const isLiveHere = (r: BaseRow) =>
        Boolean(String((r as EbayRow)[`${mpKey}_item_id` as keyof EbayRow] ?? '').trim()) ||
        String((r as EbayRow)[`${mpKey}_status` as keyof EbayRow] ?? '').toUpperCase() === 'ACTIVE'
      const isBlocked = (r: BaseRow) =>
        blockedRowIds.has(String(r._rowId)) || blockedSkusLegacy.has(String((r as EbayRow).sku ?? ''))
      const hardBlocked = publishRows.filter((r) => isBlocked(r) && ((r as EbayRow)._isParent === true || isLiveHere(r)))
      const rest = sendRows.filter((r) => !isBlocked(r))
      const excludableCount = publishRows.filter(isBlocked).length - hardBlocked.length
      if (hardBlocked.length > 0 || rest.length === 0 || excludableCount === 0) {
        toast.error(`${blocking.length} blocking issue${blocking.length > 1 ? 's' : ''} — fix before pushing`)
        return
      }
      const proceed = await confirm({
        title: `${excludableCount} row${excludableCount === 1 ? ' has' : 's have'} blocking issues`,
        description: `They aren't live on eBay ${marketplace} yet. Push the other ${rest.length} row${rest.length === 1 ? '' : 's'} without them? The blocked rows stay untouched on eBay.`,
        confirmLabel: `Push ${rest.length} row${rest.length === 1 ? '' : 's'}`,
      })
      if (!proceed) { console.info('[eBay publish] operator declined partial push'); return }
      sendRows = rest
    } else {
      setBlockingErrors([])
    }

    // EFF.3 — pre-push completeness check (warn, not block)
    const incomplete = sendRows.flatMap((r) => {
      const { missing } = computeRowCompleteness(r, columnGroups)
      return missing.length ? [{ sku: String((r as EbayRow).sku ?? ''), count: missing.length }] : []
    })
    setIncompleteBefore(incomplete)

    // S2 — warn-only pre-publish scan (NEVER blocks). Gather theme/aspect issues
    // BEFORE firing the push; if any exist, show the modal and pause. The
    // operator can always "Publish anyway". Best-effort — a failing scan never
    // stops a push.
    let issues: PrePublishIssue[] = []
    try {
      issues = await gatherPrePublishIssues(sendRows, rows)
    } catch { /* ignore — warn scan must never block the push */ }
    if (issues.length > 0) {
      console.info(`[eBay publish] pre-publish review: ${issues.length} issue(s) — dialog opened`, issues.map((i) => i.message))
      toast({ title: `${issues.length} pre-publish check${issues.length === 1 ? '' : 's'} to review`, description: 'A review dialog is open — "Publish anyway" proceeds.', tone: 'warning' })
      setPrePublishGate({ issues, sendRows, skippedByAction, pooledRows })
      return
    }

    console.info(`[eBay publish] executing push: ${sendRows.length} rows → ${publishTargets.join(',')}`)
    await executePush(rows, sendRows, skippedByAction, pooledRows)
  }

  /**
   * S2 — gather warn-only pre-publish issues for the rows about to be pushed:
   *   • client conflict scan — synonym-equivalent aspect_* keys with differing
   *     values on one variant (e.g. Color=Red vs Colore=Rosso);
   *   • Layer A resolvedAxisWarnings + resolvedAxisSuppressed for each REAL
   *     parent family in the push (new families have no DB id → skipped; the
   *     conflict scan still covers them).
   * Never throws to the caller in a way that stops the push (caller wraps it).
   */
  async function gatherPrePublishIssues(sendRows: BaseRow[], allRows: BaseRow[]): Promise<PrePublishIssue[]> {
    const variantRows = sendRows.filter((r) => (r as EbayRow)._isParent !== true)
    const conflicts = scanAspectConflicts(variantRows as Array<Record<string, unknown>>)

    // Real DB parent product ids present in this push.
    const rowById = new Map(allRows.map((r) => [r._rowId, r as EbayRow]))
    const parentIds = new Set<string>()
    for (const r of sendRows) {
      const er = r as EbayRow
      if (er._isParent === true && er._productId) {
        parentIds.add(String(er._productId))
      } else if (er.platformProductId) {
        const parent = rowById.get(String(er.platformProductId))
        if (parent?._productId) parentIds.add(String(parent._productId))
      }
    }

    const axisWarnings: string[] = []
    const suppressed: string[] = []
    await Promise.allSettled([...parentIds].map(async (pid) => {
      const res = await fetch(`${BACKEND}/api/ebay/cockpit/variation-cells?parentProductId=${encodeURIComponent(pid)}&marketplace=${encodeURIComponent(marketplace)}`)
      if (!res.ok) return
      const d = await res.json() as { resolvedAxisWarnings?: string[]; resolvedAxisSuppressed?: string[] }
      if (Array.isArray(d.resolvedAxisWarnings)) axisWarnings.push(...d.resolvedAxisWarnings)
      if (Array.isArray(d.resolvedAxisSuppressed)) suppressed.push(...d.resolvedAxisSuppressed)
    }))

    return buildPrePublishIssues({ conflicts, axisWarnings, suppressed })
  }

  /** S2 — the actual push request. Extracted from pushToEbay so the warn gate
   *  can resume it unchanged when the operator clicks "Publish anyway". */
  async function executePush(rows: BaseRow[], sendRows: BaseRow[], skippedByAction: number, pooledRows: Array<{ sku: string; itemId?: string }> = []) {
    setPushing(true)
    try {
      // DSP.7 — pre-save dirty rows BEFORE pushing to eBay. Pre-DSP.7
      // the push went out but the parent grid's localStorage / server
      // state didn't reflect the rows that just shipped — operator
      // refreshing then saw older data while eBay already had the new
      // version. Match Amazon's submit pre-save guarantee.
      const dirty = rows.filter((r) => r._dirty)
      if (dirty.length > 0) {
        try {
          await onSave(dirty)
        } catch (err) {
          toast.error('Save failed before push: ' + (err instanceof Error ? err.message : String(err)))
          return
        }
      }
      // Incident #21 — a deploy restart mid-request surfaced as a bare
      // "Failed to fetch" while the server actually completed the push.
      // (1) pre-flight ping: if the API is unreachable, say so and DON'T send;
      // (2) if the POST itself dies at the network layer, say the truth: the
      // push may have completed — history is authoritative.
      try {
        const ping = await fetch(`${BACKEND}/api/health`, { signal: AbortSignal.timeout(4000) })
        if (!ping.ok) throw new Error(`health ${ping.status}`)
      } catch {
        toast({
          title: 'The server is unreachable right now (likely a deploy restart)',
          description: 'Nothing was sent. Wait ~1 minute and press Publish again.',
          tone: 'warning',
        })
        return
      }
      let res: Response
      try {
        res = await fetch(`${BACKEND}/api/ebay/flat-file/push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rows: sendRows, markets: publishTargets, pooledRows }),
        })
      } catch (netErr) {
        setHistoryRefreshKey((k) => k + 1)
        setHistoryPanelOpen(true)
        toast({
          title: 'Connection lost while publishing',
          description: 'The push may still have completed on the server — Push History (just opened) is the truth. Check it before publishing again to avoid duplicates.',
          tone: 'warning',
        })
        console.error('[eBay publish] network failure mid-request', netErr)
        return
      }
      if (!res.ok) {
        // Surface the server's real message, not a bare "HTTP 500". The push
        // route returns { error } on every failure path.
        const body = await res.json().catch(() => null) as { error?: string } | null
        if (res.status === 409) {
          setHistoryRefreshKey((k) => k + 1)
          setHistoryPanelOpen(true)
          toast({ title: 'A publish is already running', description: 'Push History (just opened) shows its live status — push again when it finishes.', tone: 'warning' })
          return
        }
        throw new Error(body?.error ? `${body.error} (HTTP ${res.status})` : `HTTP ${res.status}`)
      }
      const json = await res.json() as { results?: PushResult[]; taskId?: string; axisWarnings?: string[]; pushed?: number; pooled?: number; async?: boolean; jobId?: string }
      // Incident #23 — pushes run in the BACKGROUND now: the response arrives
      // instantly (no connection to lose); history + SSE carry live results.
      if (json.async) {
        setHistoryRefreshKey((k) => k + 1)
        setHistoryPanelOpen(true)
        toast({
          title: 'Publishing in the background',
          description: 'Live results appear in Push History (just opened) — the grid refreshes automatically when it completes.',
          tone: 'info',
        })
        return
      }
      if (skippedByAction > 0) {
        toast({ title: `${skippedByAction} row${skippedByAction !== 1 ? 's' : ''} skipped (Action = skip)`, tone: 'info' })
      }
      // A push just landed — refresh the durable history, and auto-open it on
      // errors so the operator sees the full per-SKU result, not a vanishing toast.
      setHistoryRefreshKey((k) => k + 1)
      if (json.taskId) {
        setFeedStatus({ taskId: json.taskId, status: 'IN_PROGRESS' })
        toast({ title: `Feed job started: ${json.taskId}`, tone: 'info' })
      } else if (json.results) {
        const errors = json.results.filter((r) => r.status === 'ERROR')
        if (errors.length) {
          const first = errors[0]
          const more = errors.length > 1 ? ` (+${errors.length - 1} more)` : ''
          toast.error(`${first.sku}: ${first.message}${more}`)
          setHistoryPanelOpen(true)
        } else {
          // Honest counts: results now include FAMILY/POOL accounting lines —
          // "pushed" must mean directly pushed, with the pool shown separately.
          const directPushed = json.pushed ?? json.results.filter((r) => r.status === 'PUSHED').length
          const pooledCount = json.pooled ?? json.results.filter((r) => (r as { status?: string }).status === 'POOL').length
          toast.success(
            pooledCount > 0
              ? `Pushed ${directPushed} rows · ${pooledCount} pool-managed — ${json.results.length} total accounted`
              : `Pushed ${directPushed} rows`,
          )
        }
        // FFP.5 — refresh the MOUNTED grid (old onReload only warmed the SWR
        // cache; the new Item ID / status columns never appeared until a manual
        // reload). Edits in progress survive via the draft merge.
        reloadGridPreservingEdits()
      }
      // EFX D7 — surface the push's variation-axis warnings (undeclared varying
      // axis / declared axis missing or single-valued). Non-blocking, additive:
      // never alters the push flow. Deduped; if more than 3, show first 3 + more.
      if (json.axisWarnings?.length) {
        const uniq = [...new Set(json.axisWarnings.filter(Boolean))]
        if (uniq.length) {
          const shown = uniq.slice(0, 3)
          const extra = uniq.length > 3 ? `\n…and ${uniq.length - 3} more` : ''
          toast({ title: 'Variation axis warnings', description: shown.join('\n') + extra, tone: 'warning' })
        }
      }
    } catch (err) {
      toast.error('Push failed: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      setPushing(false)
      setPublishPanelOpen(false)
    }
  }

  async function quickUpdateToEbay(rows: BaseRow[], selectedRows: Set<string>) {
    if (quickUpdateInFlightRef.current) return
    quickUpdateInFlightRef.current = true
    try { await quickUpdateToEbayInner(rows, selectedRows) } finally { quickUpdateInFlightRef.current = false }
  }
  async function quickUpdateToEbayInner(rows: BaseRow[], selectedRows: Set<string>) {
    const toPush = (selectedRows.size > 0
      ? rows.filter((r) => selectedRows.has(r._rowId))
      : rows.filter((r) => r._dirty))
      // C2 — exclude synthesized shared-membership VIEW rows from offer-only updates too.
      .filter((r) => !(r as EbayRow)._readonly && !(r as EbayRow)._shared)
    if (!toPush.length) { toast({ title: 'Nothing to update', tone: 'info' }); return }
    const dirty = rows.filter((r) => r._dirty)
    if (dirty.length > 0) {
      try { await onSave(dirty) } catch (err) {
        toast.error('Save failed before update: ' + (err instanceof Error ? err.message : String(err)))
        return
      }
    }
    setQuickUpdating(true)
    try {
      const res = await fetch(`${BACKEND}/api/ebay/flat-file/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: toPush, markets: publishTargets, strategy: 'offers-only' }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string } | null
        throw new Error(body?.error ? `${body.error} (HTTP ${res.status})` : `HTTP ${res.status}`)
      }
      const json = await res.json() as { results?: PushResult[]; async?: boolean; jobId?: string }
      setHistoryRefreshKey((k) => k + 1)
      if (json.async) {
        setHistoryPanelOpen(true)
        toast({ title: 'Quick Update running in the background', description: 'Live results in Push History; the grid refreshes when it completes.', tone: 'info' })
        return
      }
      if (json.results) {
        const errors = json.results.filter((r) => r.status === 'ERROR')
        if (errors.length) {
          const first = errors[0]
          const more = errors.length > 1 ? ` (+${errors.length - 1} more)` : ''
          toast.error(`${first.sku}: ${first.message}${more}`)
          setHistoryPanelOpen(true)
        } else {
          toast.success(`Updated ${json.results.length} offer${json.results.length !== 1 ? 's' : ''} — live on eBay`)
        }
        // FFP.5 — refresh the mounted grid (see pushToEbay note).
        reloadGridPreservingEdits()
      }
    } catch (err) {
      toast.error('Quick update failed: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      setQuickUpdating(false)
      setPublishPanelOpen(false)
    }
  }

  // ── Pull from eBay (Phase 3) ──────────────────────────────────────────
  // Async pull job. Receives the SKU list + column-group filter from
  // the PullFromEbayPanel, polls the backend until done, then stashes
  // results in pullDiffData so renderModals can show PullDiffModal.
  const startPullJob = useCallback(async (opts: {
    skus: string[]
    columns: 'all' | PullGroupId[]
  }) => {
    if (!opts.skus.length) {
      toast.error('No SKUs to pull')
      return
    }

    setPullPanelOpen(false)
    setPulling(true)
    setPullProgress({ progress: 0, total: opts.skus.length })
    setPullResult(null)

    try {
      const startRes = await fetch(`${BACKEND}/api/ebay/flat-file/pull-preview/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketplace, skus: opts.skus }),
      })
      const startData = await startRes.json()
      if (!startRes.ok) throw new Error(startData.error ?? 'Pull failed to start')
      const { jobId } = startData

      let job: any = null
      for (let i = 0; i < 1200; i++) {
        await new Promise((r) => setTimeout(r, 1500))
        const statusRes = await fetch(`${BACKEND}/api/ebay/flat-file/pull-preview/status/${jobId}`)
        if (!statusRes.ok) throw new Error('Pull status check failed')
        job = await statusRes.json()
        setPullProgress({ progress: job.progress, total: job.total })
        if (job.status === 'done' || job.status === 'failed') break
      }

      if (!job || job.status !== 'done') {
        throw new Error(job?.fatalError ?? 'Pull timed out')
      }

      const pulledRows: BaseRow[] = Array.isArray(job.rows) ? job.rows : []
      setPullDiffData({
        pulledRows,
        selectedColumns: opts.columns,
        skusRequested: opts.skus,
        skusReturned: pulledRows.length,
        jobId,
      })
      setPullDiffOpen(true)
    } catch (e: any) {
      toast.error(e?.message ?? 'Pull from eBay failed')
    } finally {
      setPulling(false)
      setPullProgress(null)
    }
  }, [BACKEND, marketplace, toast])

  // Apply selection from PullDiffModal — runs inside the renderModals
  // slot so it can use slot-provided rows/setRows/pushHistory. The
  // callback factory below is invoked from there.
  const makePullDiffApplyHandler = useCallback((
    rows: BaseRow[],
    setRows: React.Dispatch<React.SetStateAction<BaseRow[]>>,
    pushHistory: (r: BaseRow[]) => void,
  ) => async (result: PullDiffApplyResult) => {
    if (!pullDiffData) return

    const { pulledRows, selectedColumns, skusRequested, skusReturned, jobId } = pullDiffData
    const bySku = new Map<string, BaseRow>()
    for (const r of pulledRows) bySku.set(String((r as any).item_sku ?? (r as any).sku ?? ''), r)

    const selectedSet = new Set(result.selectedRowIds)
    const isAllColumns = selectedColumns === 'all'
    const groupFilter = new Set(isAllColumns ? [] : (selectedColumns as PullGroupId[]))

    const next: BaseRow[] = rows.map((row) => {
      if (!selectedSet.has(String(row._rowId))) return row
      const sku = String((row as any).sku ?? '')
      const pulled = bySku.get(sku)
      if (!pulled) return row

      const merged: BaseRow = { ...row }
      let changed = false
      for (const [k, v] of Object.entries(pulled)) {
        if (k.startsWith('_')) continue
        if (k === 'item_sku') continue  // eBay uses 'sku', not 'item_sku'
        if (!isAllColumns && !groupFilter.has(pullFieldGroup(k))) continue
        if ((merged as any)[k] === v) continue
        ;(merged as any)[k] = v
        changed = true
      }
      if (changed) merged._dirty = true
      return changed ? merged : row
    })

    pushHistory(next)
    setRows(next)

    setPullResult({
      pulled: result.selectedRowIds.length,
      skipped: skusReturned - result.selectedRowIds.length,
      failed: 0,
    })
    setTimeout(() => setPullResult(null), 10000)
    setPullDiffOpen(false)
    setPullDiffData(null)

    void fetch(`${BACKEND}/api/ebay/flat-file/pull-preview/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId,
        marketplace,
        skusRequested,
        skusReturned,
        columnsApplied: isAllColumns ? ['all'] : result.groupsApplied,
        rowsApplied: result.selectedRowIds.length,
        fieldsApplied: result.fieldsApplied,
      }),
    }).catch(() => { /* best-effort */ })
  }, [pullDiffData, marketplace, BACKEND])

  // ── API: import from Amazon ────────────────────────────────────────────
  // Slot-agnostic — both ToolbarFetchCtx and ToolbarImportCtx expose
  // setRows + pushHistory, which is all this needs.

  async function importFromAmazon(ctx: {
    setRows: (rows: BaseRow[]) => void
    pushHistory: (rows: BaseRow[]) => void
  }) {
    try {
      // The route is `amazon-import` — this called `import-amazon` (the two
      // words transposed), so the button 404'd every time it was pressed.
      const res = await fetch(`${BACKEND}/api/ebay/flat-file/amazon-import?marketplace=${marketplace}`)
      if (!res.ok) {
        // Surface the server's real message — a bare `HTTP 500` turns every
        // distinct backend failure into the same useless toast.
        const body = await res.json().catch(() => null) as { error?: string } | null
        throw new Error(body?.error ?? `HTTP ${res.status}`)
      }
      const json = await res.json() as { rows: EbayRow[] }
      const imported = json.rows.map((r) => ({ ...r, _dirty: true, _isNew: !r._productId }))
      ctx.pushHistory(imported)
      ctx.setRows(imported)
      toast.success(`Imported ${imported.length} rows from Amazon`)
    } catch (err) {
      toast.error('Import failed: ' + (err instanceof Error ? err.message : String(err)))
    }
  }

  // ── onCellChange: trigger category schema load ─────────────────────────
  // EFX P4 — recompute the FULL category list (union), replacing the old
  // last-edit-wins single-category load. The grid's rows state may not yet
  // include this edit, so exclude the edited row's old value and add the new.

  const onCellChange = useCallback((rowId: string, colId: string, value: unknown) => {
    if (colId === 'category_id' && typeof value === 'string') {
      const others = (latestRowsRef.current as Array<Record<string, unknown>>)
        .filter((r) => r._rowId !== rowId)
      const ids = collectCategoryIds(others)
      const v = value.trim()
      if (v) ids.push(v)
      void loadCategorySchemas(ids)
    }
  }, [loadCategorySchemas])

  // ── Market link URLs ───────────────────────────────────────────────────
  const MARKET_URLS: Record<string, string> = {
    IT: 'https://www.ebay.it/itm/', DE: 'https://www.ebay.de/itm/',
    FR: 'https://www.ebay.fr/itm/', ES: 'https://www.ebay.es/itm/',
    UK: 'https://www.ebay.co.uk/itm/',
  }

  // EFX P6 — SSR-snapshot family derivation is kept ONLY as the toolbar
  // button's visibility gate (cheap, stable). The drawer itself snapshots the
  // grid's CURRENT rows at open time (openImageDrawer below) so families
  // added/removed after page load — imports, re-parenting, Add listing —
  // are covered.
  const hasImageFamilies = useMemo(
    () => deriveImageFamilies(initialRows as FamilyDeriveRow[], familyId).length > 0,
    [familyId, initialRows],
  )
  const [imageDrawerFamilies, setImageDrawerFamilies] = useState<ImageFamilySummary[]>([])
  const openImageDrawer = useCallback(() => {
    const live = latestRowsRef.current
    const rows = (live.length > 0 ? live : initialRows) as FamilyDeriveRow[]
    setImageDrawerFamilies(deriveImageFamilies(rows, familyId))
    setImageModalOpen(true)
  }, [familyId, initialRows])

  // Parent ids that actually have variant rows loaded — so the SKU badge
  // shows "Parent" only on a true variation parent, not a standalone product
  // (which also has _isParent=true). Variants' platformProductId is the
  // parent's id, so a parent's own id appearing here means it has children.
  const familyParentIds = useMemo(
    () => new Set(
      initialRows
        .filter((r) => r._isParent === false && r.platformProductId)
        .map((r) => String(r.platformProductId)),
    ),
    [initialRows],
  )

  // ── Cell content overrides ─────────────────────────────────────────────
  const renderCellContent = useCallback<RenderCellContent>((col, _row, value, displayVal) => {
    // UFX P5 — ghost canvas rows (trailing blank rows, UFX P2d) render plain
    // default (empty) cells: no red 0/N completeness chip, no Parent/Variant
    // badges, no '—' / 'Click to search…' placeholders. The blank canvas
    // looks blank until the first real edit materializes the row.
    if (_row._ghost === true) return null
    // FFP.1 — typed price is authoritative; when the live DB price diverges
    // (repricer/external) the row carries `_live_price_{mp}` and we show a
    // subtle amber dot with the live value in the tooltip.
    if (/^(it|de|fr|es|uk)_price$/.test(col.id)) {
      const mp = col.id.split('_')[0]
      const live = (_row as Record<string, unknown>)[`_live_price_${mp}`]
      if (live != null && displayVal != null && displayVal !== '') {
        return (
          <span className="inline-flex items-center gap-1 min-w-0">
            <span className="truncate">{displayVal}</span>
            <span
              title={`Live ${mp.toUpperCase()} price is €${live} (repricer/external). Your value is shown — it's what gets saved and pushed.`}
              className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
            />
          </span>
        )
      }
      return undefined
    }
    // SKU — parent / variant cue + completeness chip
    if (col.id === 'sku') {
      const er = _row as EbayRow
      const isVariant = er._isParent === false
      const isParent = er._isParent === true && familyParentIds.has(String(er.platformProductId ?? ''))
      const { filled, total } = computeRowCompleteness(_row, columnGroups)
      const complete = total > 0 && filled === total
      const partial  = total > 0 && filled > 0 && filled < total
      const empty    = total > 0 && filled === 0
      return (
        <span className="flex items-center gap-1.5 min-w-0">
          {isVariant && <span className="text-slate-300 dark:text-slate-600 shrink-0 font-mono" aria-hidden>└</span>}
          <span className={cn('truncate', isParent && 'font-semibold text-slate-900 dark:text-slate-100')}>{displayVal}</span>
          {/* B2 — badge cluster behind View → SKU badges (default off; the └ tree
              cue + parent bolding stay — they cost no height). */}
          {showSkuBadges && isParent && (
            <span className="shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide bg-blue-100 text-blue-700 border border-blue-200 dark:bg-blue-900/40 dark:text-blue-300 dark:border-blue-800">Parent</span>
          )}
          {showSkuBadges && isVariant && (
            <span className="shrink-0 rounded px-1 py-0.5 text-[9px] font-medium uppercase tracking-wide bg-slate-100 text-slate-500 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">Variant</span>
          )}
          {/* Task 5 (shared-mgmt) — synthesized membership row badge */}
          {showSkuBadges && er._shared && (
            <Badge variant="default" size="sm" className="shrink-0 uppercase tracking-wide text-[9px]">Shared</Badge>
          )}
          {showSkuBadges && total > 0 && (
            <span className={cn('ml-auto shrink-0 font-mono text-[9px] rounded px-1 py-0.5 tabular-nums',
              complete ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
              : partial  ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
              : empty    ? 'bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-400'
              : ''
            )} title={`${filled}/${total} required fields filled`}>
              {filled}/{total}
            </span>
          )}
        </span>
      )
    }
    // Market status badge (B2 — chip styling behind View → Status chips; when
    // off the status stays visible as compact plain text, no padded border).
    if (col.id.endsWith('_status') && col.readOnly) {
      if (!displayVal) return <span className="text-slate-300 text-[10px]">—</span>
      if (!showStatusChips) {
        return <span className={cn('text-[10px] font-medium',
          displayVal.toUpperCase() === 'ACTIVE' ? 'text-success-strong'
          : displayVal.toUpperCase() === 'DRAFT' ? 'text-warning-strong'
          : displayVal.toUpperCase() === 'ERROR' ? 'text-danger-strong'
          : 'text-tertiary')}>{displayVal}</span>
      }
      return <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium',
            displayVal.toUpperCase() === 'ACTIVE' ? 'bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300'
            : displayVal.toUpperCase() === 'DRAFT' ? 'bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-900/40 dark:text-amber-300'
            : displayVal.toUpperCase() === 'ERROR' ? 'bg-red-100 text-red-700 border border-red-200 dark:bg-red-900/40 dark:text-red-300'
            : 'bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-400')}>{displayVal}</span>
    }
    // Market item ID with external link
    if (col.id.endsWith('_item_id') && col.readOnly) {
      const marketCode = col.id.slice(0, 2).toUpperCase()
      const baseUrl = MARKET_URLS[marketCode] ?? ''
      return displayVal
        ? <a href={`${baseUrl}${displayVal}`} target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-mono text-[10px]"
            onClick={(e) => e.stopPropagation()}>
            {displayVal}<ExternalLink className="w-2.5 h-2.5 shrink-0" />
          </a>
        : <span className="text-slate-300 text-[10px]">—</span>
    }
    // Title with char count
    if (col.id === 'title') {
      const len = displayVal.length
      return (
        <>
          <span className="flex-1 truncate">{displayVal}</span>
          {len > 0 && <span className={cn('text-[10px] shrink-0', len > 80 ? 'text-danger-strong' : 'text-tertiary')}>{len}</span>}
        </>
      )
    }
    // Description preview
    if (col.id === 'description') {
      return (
        <span className="truncate text-tertiary italic text-[10px]">
          {displayVal ? displayVal.replace(/<[^>]+>/g, '').slice(0, 40) + '…' : 'Double-click to edit…'}
        </span>
      )
    }
    // Category ID — single-click opens search panel
    if (col.id === 'category_id') {
      const openSearch = (e: React.MouseEvent) => {
        e.stopPropagation()
        setCategorySearchRowId(_row._rowId)
        setCategorySearchOpen(true)
      }
      if (categoryLoading && displayVal) {
        return (
          <button type="button" className="flex items-center gap-1 text-[10px] w-full text-left" onClick={openSearch}>
            <Loader2 className="w-3 h-3 animate-spin shrink-0 text-slate-400" />
            <span className="font-mono text-slate-500 dark:text-slate-400">{displayVal}</span>
          </button>
        )
      }
      // B3 — show the full breadcrumb (English preferred, localized fallback)
      // instead of a blind numeric id; the id stays the cell VALUE (pushes
      // unchanged) and is kept visible as a small suffix + full tooltip.
      const crumb = displayVal ? categoryBreadcrumbs[displayVal] : undefined
      const path = crumb?.en ?? crumb?.local
      return (
        <button type="button" className="flex items-center gap-1 w-full h-full text-left min-w-0" onClick={openSearch}
          title={path ? `${path}${crumb?.local && crumb.local !== path ? `\n${crumb.local}` : ''}\n#${displayVal}` : undefined}>
          {displayVal
            ? path
              ? <>
                  <span className="truncate text-[10px] text-slate-700 dark:text-slate-200">{path}</span>
                  <span className="shrink-0 font-mono text-[9px] text-blue-600/70 dark:text-blue-300/70">#{displayVal}</span>
                </>
              : <span className="font-mono text-[10px] text-blue-700 dark:text-blue-300">{displayVal}</span>
            : <span className="text-placeholder text-[10px]">Click to search categories…</span>}
        </button>
      )
    }
    // Boolean display
    if (col.kind === 'boolean') {
      return (value === true || value === 'true')
        ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
        : <span className="text-slate-300">—</span>
    }
    // listing_status badge
    if (col.id === 'listing_status') {
      return displayVal
        ? <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium',
            displayVal.toUpperCase() === 'ACTIVE' ? 'bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300'
            : displayVal.toUpperCase() === 'DRAFT' ? 'bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-900/40 dark:text-amber-300'
            : 'bg-red-100 text-red-700 border border-red-200 dark:bg-red-900/40 dark:text-red-300')}>{displayVal}</span>
        : null
    }
    // last_pushed_at date
    if (col.id === 'last_pushed_at') {
      const d = displayVal ? new Date(displayVal) : null
      return <span className="truncate text-tertiary text-[10px]">
        {d ? d.toLocaleDateString('it-IT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}
      </span>
    }
    // sync_status icon
    if (col.id === 'sync_status') {
      if (displayVal === 'synced')  return <CheckCircle2 className="h-3 w-3 text-emerald-500" />
      if (displayVal === 'pending') return <Loader2 className="h-3 w-3 text-amber-500 animate-spin" />
      if (displayVal === 'error')   return <AlertCircle className="h-3 w-3 text-red-500" />
      return <span className="text-slate-300 text-[10px]">—</span>
    }
    return null
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyParentIds, categoryLoading, columnGroups, showSkuBadges, showStatusChips, categoryBreadcrumbs])

  // ── Edit intercept for modal-based editing ─────────────────────────────
  const onBeforeEditCell = useCallback((col: FlatFileColumn, row: BaseRow): boolean => {
    // 2026-07-18 — adopted (_shared) rows are fully editable by owner decision:
    // edits persist via the membership flatFileSnapshot (qty stays
    // pool-governed; axis cells re-read live identity on reload).
    if (col.kind === 'longtext') {
      setDescModal({ rowId: row._rowId })
      return true
    }
    if (col.id === 'category_id') {
      setCategorySearchRowId(row._rowId)
      setCategorySearchOpen(true)
      return true
    }
    // EFF.4 — Item Specifics aspects: open structured panel instead of inline
    // editor. UFX P5 — ghost aspect columns (data outside every loaded schema,
    // `ghost: true`, ' ⚠' label) fall through to the inline editor instead:
    // the panel is schema-driven and can't edit them, which left typing /
    // double-click / F2 dead on ghost cells (only paste worked).
    if (aspectRoutesToPanel(col) && itemSpecificsGroup) {
      setAspectsPanelRowId(row._rowId)
      return true
    }
    return false
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemSpecificsGroup])

  // ── Per-cell lock (UFX P5) — RETIRED 2026-07-18 ────────────────────────
  // Adopted rows are fully editable (owner decision). Stale cached/draft rows
  // may still carry _readonly:true from older builds — deliberately ignored.
  const getCellReadOnly = useCallback((_col: FlatFileColumn, _row: BaseRow): boolean => false, [])

  // ── Listing guidance ──────────────────────────────────────────────────
  const getCellGuidance = useCallback((col: FlatFileColumn, row: BaseRow): 'not-applicable' | 'optional' | null => {
    const er = row as EbayRow
    const isVariant = er._isParent === false
    const isFamilyParent = er._isParent === true && familyParentIds.has(String(er.platformProductId ?? ''))

    // Parent / variant field split — the parent is the listing container
    // (not a sellable SKU), variants are the SKUs. Greyed cells stay fully
    // editable; this only shades + tooltips the fields that row type doesn't
    // drive on eBay.
    if (isFamilyParent) {
      // Per-variant / offer concepts the parent container doesn't carry.
      if (PARENT_NOT_NEEDED.has(col.id) || /^(it|de|fr|es|uk)_(price|qty)$/.test(col.id)) {
        return 'not-applicable'
      }
    } else if (isVariant) {
      // Listing-level fields defined once on the parent.
      if (VARIANT_NOT_NEEDED.has(col.id)) return 'not-applicable'
    }

    // Best Offer floor/ceiling only meaningful when Best Offer is enabled
    if (col.id === 'best_offer_floor' || col.id === 'best_offer_ceiling') {
      const enabled = row.best_offer_enabled === true || row.best_offer_enabled === 'true'
      if (!enabled) return 'not-applicable'
    }
    // Item specifics: per-row applicability + guidance from eBay category API
    if (col.id.startsWith('aspect_')) {
      // EFX P4 — an aspect column that belongs to OTHER categories' schemas is
      // not applicable to a row whose category doesn't include it (union grid:
      // every category's columns show, only the relevant ones apply per row).
      const ac = (col as { applicableCategories?: string[] }).applicableCategories
      const rowCat = String(er.category_id ?? '').trim()
      if (ac?.length && rowCat && !ac.includes(rowCat)) return 'not-applicable'
      if (col.guidance === 'OPTIONAL') return 'optional'
    }
    return null
  }, [familyParentIds])

  // ── Market switch (MS-E) — one market at a time ────────────────────────
  // Instant client-side re-scope: every market's data is already loaded, so
  // switching just changes which market's columns are shown. No reload, no
  // lost edits.
  const handleMarketSwitch = useCallback((m: string) => {
    const up = m.toUpperCase()
    // Sync the market into the URL via the History API (shallow — no Next.js server
    // round-trip), matching the Amazon flat file, so the switch is visible in the URL,
    // bookmarkable, and survives a hard refresh (page.tsx reads ?marketplace on load).
    // eBay loads every market's data up front, so the column swap stays instant.
    try {
      const params = new URLSearchParams(window.location.search)
      params.set('marketplace', up)
      window.history.replaceState(null, '', `?${params.toString()}`)
    } catch { /* non-fatal — fall back to state-only switch */ }
    // FFP.4 — market memory: deep links without ?marketplace adopt this.
    keptLong.set('ff-ebay-last-market', up)
    setMarketplace(up)
    // Market-specific: default Publish / Quick-update to the market you're now on
    // (the panel still lets you add other markets before pushing).
    setPublishTargets([up])
  }, [])

  // FFP.4 — market memory: entering WITHOUT an explicit ?marketplace adopts
  // the last market you worked on (deep links no longer hardcode a market).
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      if (params.has('marketplace')) return
      const last = keptLong.get('ff-ebay-last-market', 'ff-ebay-last-market')?.toUpperCase()
      if (last && (EBAY_MARKETPLACES as readonly string[]).includes(last) && last !== marketplace) {
        handleMarketSwitch(last)
      }
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Slot: channel strip ────────────────────────────────────────────────

  const renderChannelStrip = () => (
    <ChannelStrip channel="ebay" marketplace={marketplace} familyId={familyId} />
  )

  // ── Slot: push extras (after Save button) ─────────────────────────────

  const renderPushExtras = ({ rows, selectedRows }: PushExtrasCtx) => (
    <div className="relative flex flex-col items-end gap-1">
      {blockingErrors.length > 0 && publishPanelOpen && (
        <div className="absolute bottom-full mb-1.5 right-0 w-80 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 dark:border-red-800 px-3 py-2 shadow-sm z-50">
          <p className="text-xs font-semibold text-red-800 dark:text-red-300 mb-1">
            {blockingErrors.length} issue{blockingErrors.length !== 1 ? 's' : ''} block this push
          </p>
          <ul className="text-[10px] text-red-700 dark:text-red-400 space-y-0.5 max-h-28 overflow-y-auto">
            {blockingErrors.map((e, i) => (
              <li key={`${e.sku}-${e.field}-${i}`} className="flex gap-1">
                <span className="font-mono shrink-0">{e.sku}</span>
                <span className="truncate">· {e.msg}</span>
              </li>
            ))}
          </ul>
          <p className="text-[10px] text-red-600 dark:text-red-500 mt-1">Fix these, then push again.</p>
        </div>
      )}
      {incompleteBefore.length > 0 && publishPanelOpen && (
        <div className="absolute bottom-full mb-1.5 right-0 w-72 rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 px-3 py-2 shadow-sm z-50">
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 mb-1">
            {incompleteBefore.length} row{incompleteBefore.length !== 1 ? 's' : ''} have missing required fields
          </p>
          <ul className="text-[10px] text-amber-700 dark:text-amber-400 space-y-0.5 max-h-24 overflow-y-auto">
            {incompleteBefore.map(({ sku, count }) => (
              <li key={sku} className="flex justify-between">
                <span className="font-mono truncate">{sku}</span>
                <span className="shrink-0 ml-2">{count} missing</span>
              </li>
            ))}
          </ul>
          <p className="text-[10px] text-amber-600 dark:text-amber-500 mt-1">eBay may reject these rows. Push anyway?</p>
        </div>
      )}
      {publishPanelOpen && rows.some((r) => (r as EbayRow)._isParent && (r as EbayRow).shared_sku_listing) && (
        <div className="absolute bottom-full mb-28 right-0 w-80 z-50">
          <Banner variant="warning" title="Shared-SKU listing (Trading API)">
            One or more families publish as Trading-API multi-variation listings whose variant SKUs may
            also appear in other listings. Use this ONLY for genuinely-different products that legitimately
            share stock. Listing the same item as multiple listings violates eBay&rsquo;s duplicate-listing policy.
          </Banner>
        </div>
      )}
      <div className="flex items-center gap-2">
        {feedStatus && (() => {
          const done = ['COMPLETED', 'COMPLETED_WITH_ERROR'].includes(feedStatus.status)
          const failed = feedStatus.status === 'FAILED'
          return (
            <span className={cn(
              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium leading-none',
              !done && !failed ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                : done && !failed ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300',
            )}>
              {!done && !failed && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
              {feedStatus.status === 'COMPLETED' ? 'Sent'
                : feedStatus.status === 'FAILED' ? 'Failed'
                : feedStatus.status === 'COMPLETED_WITH_ERROR' ? 'Partial'
                : 'Sending…'}
              {feedStatus.failureCount != null && feedStatus.failureCount > 0 && ` · ${feedStatus.failureCount} err`}
            </span>
          )
        })()}
        <Button size="sm" onClick={() => setPublishPanelOpen((o) => !o)} disabled={pushing || quickUpdating} loading={pushing || quickUpdating}>
          <Send className="w-3.5 h-3.5 mr-1.5" />
          Push to eBay
        </Button>
      </div>
      {publishPanelOpen && (
        <PublishPanel
          selectedCount={selectedRows.size}
          publishTargets={publishTargets}
          onChangeTargets={setPublishTargets}
          onPublish={() => void pushToEbay(rows, selectedRows)}
          pushing={pushing}
          onQuickUpdate={() => void quickUpdateToEbay(rows, selectedRows)}
          quickUpdating={quickUpdating}
          onClose={() => { setPublishPanelOpen(false); setIncompleteBefore([]); setBlockingErrors([]) }}
        />
      )}
    </div>
  )

  // ── Slot: feed banner ──────────────────────────────────────────────────

  // Feed status is shown inline in Bar 1 (renderPushExtras chip) — no longer needed as a banner below the toolbar.
  // If the category schema failed to load, surface a dismissible danger banner here.
  // Task 4 — also show a muted "Showing SKUs listed on eBay / Show all products" cue when scoped.
  const renderFeedBanner = () => {
    const hasCue = scope === 'listed' && !familyId
    const failedCategories = Object.keys(categorySchemaErrors)
    if (!draftNotice && !oldDraft && !hasCue && failedCategories.length === 0 && staleSchemaCategories.length === 0) return null
    return (
      <>
        {oldDraft && (
          <OldDrafts key={marketplace} draft={oldDraft} skuId="sku" skip={SERVER_COLUMNS} sheet={() => latestRowsRef.current} label={(id) => oldDraftLabel(id)}
            onPut={(next) => { latestPushHistoryRef.current?.(latestRowsRef.current); latestSetRowsRef.current?.(next) }} onChanged={readOldDraft} />
        )}
        {draftNotice && (
          <Banner tone="warning" onDismiss={() => setDraftNotice(null)}>
            Restored {draftNotice.count} unsaved edit{draftNotice.count === 1 ? '' : 's'} from your last
            session on eBay {marketplace} — Save to persist {draftNotice.count === 1 ? 'it' : 'them'}.{' '}
            <button
              type="button"
              className="underline text-red-600 dark:text-red-400"
              onClick={() => {
                clearDraft(draftKey(marketplaceRef.current, familyId))
                setDraftNotice(null)
                void onReloadCtxRef.current?.()
              }}
            >
              Discard drafts
            </button>
          </Banner>
        )}
        {pendingSync && (pendingSync.pending > 0 || pendingSync.failed > 0) && (
          <Banner tone={pendingSync.failed > 0 ? 'warning' : 'info'}>
            {pendingSync.pending > 0 && (
              <span title={pendingSync.pendingSkus.slice(0, 30).join(', ')}>
                ⏳ {pendingSync.pending} row{pendingSync.pending === 1 ? '' : 's'} with changes still syncing to eBay…{' '}
              </span>
            )}
            {pendingSync.failed > 0 && (
              <span className="font-medium" title={pendingSync.failedSkus.slice(0, 30).join(', ')}>
                ⚠ {pendingSync.failed} row{pendingSync.failed === 1 ? '' : 's'} with a FAILED sync — {pendingSync.failedSkus.slice(0, 3).join(', ')}{pendingSync.failedSkus.length > 3 ? '…' : ''}
              </span>
            )}
          </Banner>
        )}
        {saveReport && (
          <Banner tone="success" onDismiss={() => setSaveReport(null)}>
            <span className="font-medium">Save wired up:</span>{' '}
            {saveReport.productsCreated > 0 && <>{saveReport.productsCreated} product{saveReport.productsCreated === 1 ? '' : 's'} created · </>}
            {saveReport.memberships && (
              <>
                {saveReport.memberships.families} listing{saveReport.memberships.families === 1 ? '' : 's'} ·{' '}
                {saveReport.memberships.created} membership{saveReport.memberships.created === 1 ? '' : 's'} created ·{' '}
                {saveReport.memberships.updated} updated
                {saveReport.memberships.skipped.length > 0 && (
                  <> · {saveReport.memberships.skipped.length} skipped ({saveReport.memberships.skipped[0].reason}{saveReport.memberships.skipped.length > 1 ? ', …' : ''})</>
                )}
                {(saveReport.memberships.qtyPoolGoverned ?? 0) > 0 && (
                  <> · quantities on {saveReport.memberships.qtyPoolGoverned} shared row{saveReport.memberships.qtyPoolGoverned === 1 ? '' : 's'} follow the pool (set stock on the Stock page)</>
                )}
              </>
            )}
            {' '}— pool untouched; quantity fan-out live.
            {saveReport.adoptedItemIds.length > 0 && (
              <span className="inline-flex items-center gap-2 ml-2 flex-wrap">
                {saveReport.adoptedItemIds.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="underline text-blue-700 dark:text-blue-300"
                    onClick={() => {
                      setVerifyResults((prev) => ({ ...prev, [id]: 'checking…' }))
                      void fetch(`${BACKEND}/api/ebay/flat-file/verify-item?itemId=${id}&marketplace=${marketplaceRef.current}`)
                        .then((r) => r.json())
                        .then((d) => {
                          const msg = d.error
                            ? `error: ${d.error}`
                            : `${d.status} · ${d.matched}/${d.memberships} SKUs matched${d.missingOnEbay?.length ? ` · missing on eBay: ${d.missingOnEbay.slice(0, 3).join(', ')}` : ''}${d.unlinked?.length ? ` · ${d.unlinked.length} not pool-linked` : ''}`
                          setVerifyResults((prev) => ({ ...prev, [id]: msg }))
                        })
                        .catch(() => setVerifyResults((prev) => ({ ...prev, [id]: 'verify failed' })))
                    }}
                  >
                    Verify {id}{verifyResults[id] ? ` — ${verifyResults[id]}` : ''}
                  </button>
                ))}
                {saveReport.adoptedItemIds.map((id) => (
                  <button
                    key={`rec-${id}`}
                    type="button"
                    className="underline text-violet-700 dark:text-violet-300"
                    title="Read this listing's REAL variation SKUs from eBay and rewire its memberships to them (fixes listings whose live custom labels differ from the file's SKUs)"
                    onClick={() => {
                      setVerifyResults((prev) => ({ ...prev, [id]: 'reconciling…' }))
                      void fetch(`${BACKEND}/api/ebay/flat-file/reconcile-item`, {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ itemId: id, marketplace: marketplaceRef.current }),
                      })
                        .then((r) => r.json())
                        .then((d) => {
                          const msg = d.error
                            ? `reconcile error: ${d.error}`
                            : `reconciled: ${d.matched}/${d.liveVariations} matched · ${d.rewritten} rewired · ${d.removedStale} stale removed · nothing sent to eBay${d.skuless ? ` · ${d.skuless} without a SKU at eBay: use “Relabel variations to pool SKUs…”` : ''}${d.unmatched?.length ? ` · unmatched: ${d.unmatched.slice(0, 2).join(', ')}…` : ''}`
                          setVerifyResults((prev) => ({ ...prev, [id]: msg }))
                        })
                        .catch(() => setVerifyResults((prev) => ({ ...prev, [id]: 'reconcile failed' })))
                    }}
                  >
                    Reconcile {id}
                  </button>
                ))}
              </span>
            )}
          </Banner>
        )}
        {hasCue && (
          <div className="flex items-center gap-1 px-4 py-1 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
            Showing SKUs listed on eBay.{' '}
            <button
              type="button"
              className="text-blue-600 dark:text-blue-400 hover:underline"
              onClick={() => setScope('all')}
            >
              Show all products
            </button>
          </div>
        )}
        {failedCategories.length > 0 && (
          <Banner tone="danger" onDismiss={() => setCategorySchemaErrors({})}>
            Couldn&rsquo;t load the eBay schema for categor{failedCategories.length === 1 ? 'y' : 'ies'}{' '}
            {failedCategories.join(', ')} — {failedCategories.length === 1 ? 'its' : 'their'} Item Specifics
            columns may be incomplete. Columns from the other categories (and any existing row data) are
            still shown. Check the eBay connection or the Category ID.
          </Banner>
        )}
        {staleSchemaCategories.length > 0 && (
          <div className="flex items-center gap-1 px-4 py-1 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
            Schema for categor{staleSchemaCategories.length === 1 ? 'y' : 'ies'} {staleSchemaCategories.join(', ')} is
            served from a saved copy — eBay couldn&rsquo;t be reached. Columns stay visible; options may be slightly out of date.
          </div>
        )}
      </>
    )
  }

  // ── Slot: fetch button ─────────────────────────────────────────────────

  // ── IE.1 — Export (TSV / CSV / XLSX) reusing the shared renderExport ───
  const exportColumns = useMemo(() => {
    const seen = new Set<string>()
    const out: Array<{ id: string; label: string }> = []
    for (const g of columnGroups) for (const c of g.columns) {
      if (!seen.has(c.id)) { seen.add(c.id); out.push({ id: c.id, label: c.label }) }
    }
    return out
  }, [columnGroups])

  // EI.1 — rich wizard columns: full metadata (kind/options/enumMode/min/max)
  // powers typed coercion, and per-market columns for ALL markets are tagged
  // with their market so the wizard's File-market selector scopes them —
  // columnGroups itself carries only the ACTIVE market's group (MS-E).
  const wizardColumns = useMemo<WizardColumn[]>(() => {
    const out: WizardColumn[] = []
    const seen = new Set<string>()
    const push = (c: EbayColumn, market?: string) => {
      if (seen.has(c.id)) return
      seen.add(c.id)
      out.push({
        id: c.id, label: c.label, kind: c.kind, options: c.options,
        optionLabels: c.optionLabels, enumMode: c.enumMode, multiValue: c.multiValue,
        min: c.min, maxLength: c.maxLength, market,
        requiredForCategories: c.requiredForCategories,
      })
    }
    for (const g of columnGroups) {
      const market = g.id.startsWith('market-') ? g.id.slice('market-'.length) : undefined
      for (const c of g.columns) push(c, market)
    }
    for (const g of MARKET_COLUMN_GROUPS) {
      const market = g.id.slice('market-'.length)
      for (const c of g.columns) push(c, market)
    }
    return out
  }, [columnGroups])

  const exportEbay = useCallback(async (
    format: 'tsv' | 'csv' | 'xlsx',
    scope: 'all' | 'selected' | 'template',
    allRows: BaseRow[],
    selected: Set<string>,
  ) => {
    const rowsOut = scope === 'template' ? []
      : scope === 'selected' ? allRows.filter((r) => selected.has(r._rowId))
      : allRows
    try {
      const res = await fetch(`${BACKEND}/api/ebay/flat-file/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: rowsOut, columns: exportColumns, format, marketplace }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `ebay_${marketplace.toLowerCase()}${scope === 'template' ? '_template' : ''}.${format}`
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
      toast.success(scope === 'template' ? 'Blank template downloaded' : `Exported ${rowsOut.length} row${rowsOut.length === 1 ? '' : 's'} as ${format.toUpperCase()}`)
    } catch (e) {
      toast.error('Export failed: ' + (e instanceof Error ? e.message : String(e)))
    }
  }, [BACKEND, exportColumns, marketplace, toast])

  // ── IE.2 — merge imported rows into the grid (fill-missing | overwrite) ──
  const handleImport = useCallback((
    importedRaw: Record<string, unknown>[],
    mode: 'fill-missing' | 'overwrite',
    allRows: BaseRow[],
    setRows: (rows: BaseRow[]) => void,
    pushHistory: (rows: BaseRow[]) => void,
    targetParentId?: string,
  ) => {
    // Files carry booleans as text ('TRUE', 'VERO', '1'…). The grid checkbox and
    // every strict `=== true` check (duplicate-SKU allowance, shared family keys,
    // Trading-API routing) need real booleans — coerce once at the import door.
    // Blank stays blank so fill-missing still treats the cell as empty.
    const imported = importedRaw.map((imp) => {
      const out = { ...imp }
      for (const k of ['shared_sku_listing', 'best_offer_enabled']) {
        const v = out[k]
        if (v == null || v === '' || typeof v === 'boolean') continue
        out[k] = truthyFlag(v)
      }
      return out
    })
    // The shared-SKU flag is STRUCTURAL (it selects the multi-listing publish
    // model), not content: apply it in BOTH merge modes when the file provides
    // a value — under fill-missing a saved `false` would otherwise be
    // unfillable forever, silently downgrading a multi-listing import.
    const applyStructural = (merged: Record<string, unknown>, imp: Record<string, unknown>) => {
      if (typeof imp.shared_sku_listing === 'boolean') merged.shared_sku_listing = imp.shared_sku_listing
    }
    // E2 — family-aware import. Without an explicit "Under parent" override
    // the file's own parent_sku column builds N families in one pass:
    // identity is (family, sku), so the SAME child SKU may land under several
    // parents (the owner's shared-SKU multi-listing model) instead of being
    // collapsed by the old SKU-keyed map. The override keeps legacy behavior.
    if (!targetParentId) {
      const actions = planFamilyImport(imported as Record<string, unknown>[], allRows as Record<string, unknown>[])
      const next = [...allRows]
      const byRowId = new Map(next.map((r, i) => [String(r._rowId), i]))
      let added = 0, updated = 0, families = new Set<string>()
      for (const a of actions) {
        if (a.kind === 'update' && a.targetRowId != null) {
          const idx = byRowId.get(a.targetRowId)
          if (idx == null) continue
          const merged = { ...next[idx] } as Record<string, unknown>
          for (const [k, v] of Object.entries(a.imp)) {
            if (v == null || v === '') continue // audit C3: empty import cell = NO CHANGE, never a blanking
          if (mode === 'overwrite') merged[k] = v
            else if (merged[k] == null || merged[k] === '') merged[k] = v
          }
          applyStructural(merged, a.imp)
          merged._dirty = true
          next[idx] = merged as BaseRow
          updated++
          continue
        }
        const baseRow: Record<string, unknown> = { ...makeBlankRow(), ...a.imp, _isNew: true, _dirty: true }
        // Aspect-split the imported axis values using the family's theme so the
        // variant renders in the right axis columns immediately.
        const axes = parseThemeAxes(a.parent?.theme ?? String(a.imp.variation_theme ?? ''))
        for (const axis of axes) {
          const val = a.imp[axis] ?? a.imp[axis.toLowerCase()] ?? a.imp[`aspect_${axis}`] ?? a.imp[`aspect_${axis.toLowerCase()}`]
          if (val !== undefined && val !== null) {
            const canonKey = `aspect_${axis.replace(/\s+/g, '_')}`
            const lowerKey = `aspect_${axis.toLowerCase().replace(/\s+/g, '_')}`
            baseRow[canonKey] = val
            if (lowerKey !== canonKey) baseRow[lowerKey] = val
          }
        }
        let newRow: Record<string, unknown> = baseRow
        if (a.parent?.platformId) {
          newRow = stampUnderParent(baseRow, a.parent.platformId, a.parent.sku)
        } else if (a.parent) {
          // Parent comes from the same file — link by parent_sku; the save
          // pre-pass creates the products and wires parentage server-side.
          newRow = { ...baseRow, _isParent: false, parentage: 'child', parent_sku: a.parent.sku }
        } else if (a.isParent) {
          newRow = { ...baseRow, _isParent: true, parentage: 'parent' }
        }
        if (a.parent) families.add(a.parent.sku)
        next.push(newRow as BaseRow)
        added++
      }
      const ordered = pinBlankRowsLast(next)
      pushHistory(ordered)
      setRows(ordered)
      toast.success(
        `Imported ${imported.length} row${imported.length === 1 ? '' : 's'} — ${added} added, ${updated} updated` +
        (families.size > 1 ? ` across ${families.size} families` : ''),
      )
      return
    }

    // Audit C6 — with shared SKUs the same child SKU exists under SEVERAL
    // parents; a plain SKU map (last-wins) merged the import into an arbitrary
    // row. Prefer the row under the CHOSEN parent; fall back to first match.
    const chosenParent = allRows.find((r) => String((r as EbayRow)._productId ?? r._rowId) === String(targetParentId))
    const chosenParentSku = String((chosenParent as EbayRow | undefined)?.sku ?? '').trim()
    const bySku = new Map<string, BaseRow>()
    for (const r of allRows) {
      const k = String(r.sku ?? '').trim()
      if (!k) continue
      const underChosen = chosenParentSku && String((r as EbayRow).parent_sku ?? '').trim() === chosenParentSku
      if (!bySku.has(k) || underChosen) bySku.set(k, r)
    }
    const next = [...allRows]
    let added = 0, updated = 0
    for (const imp of imported) {
      const sku = String(imp.sku ?? '').trim()
      const existing = sku ? bySku.get(sku) : undefined
      if (existing) {
        // Update branch: never re-parent an existing SKU.
        const idx = next.findIndex((r) => r._rowId === existing._rowId)
        if (idx === -1) continue
        const merged = { ...next[idx] } as Record<string, unknown>
        for (const [k, v] of Object.entries(imp)) {
          if (v == null || v === '') continue // audit C3: empty import cell = NO CHANGE, never a blanking
          if (mode === 'overwrite') merged[k] = v
          else if (merged[k] == null || merged[k] === '') merged[k] = v
        }
        applyStructural(merged, imp)
        merged._dirty = true
        next[idx] = merged as BaseRow
        updated++
      } else {
        // New-row branch: stamp under a parent when the operator chose "Under parent".
        const baseRow: Record<string, unknown> = { ...makeBlankRow(), ...imp, _isNew: true, _dirty: true }
        // Aspect-split: when nesting under a parent, copy axis values from the
        // imported row into canonical aspect_* fields using the parent's
        // variation_theme. Do this BEFORE stampUnderParent so the grid can render
        // the variant in the correct axis column immediately.
        let importParentRow: BaseRow | undefined
        if (targetParentId) {
          importParentRow = allRows.find(
            (r) =>
              String((r as EbayRow)._productId ?? (r as EbayRow).platformProductId ?? r._rowId) ===
              targetParentId,
          )
          const axes = parseThemeAxes(
            importParentRow ? String((importParentRow as EbayRow).variation_theme ?? '') : '',
          )
          for (const axis of axes) {
            const val =
              imp[axis] ??
              imp[axis.toLowerCase()] ??
              imp[`aspect_${axis}`] ??
              imp[`aspect_${axis.toLowerCase()}`]
            if (val !== undefined && val !== null) {
              // Dual-write: both the canonical casing and lowercase_underscore form.
              const canonKey = `aspect_${axis.replace(/\s+/g, '_')}`
              const lowerKey = `aspect_${axis.toLowerCase().replace(/\s+/g, '_')}`
              baseRow[canonKey] = val
              if (lowerKey !== canonKey) baseRow[lowerKey] = val
            }
          }
        }
        const newRow = targetParentId
          ? stampUnderParent(baseRow, targetParentId, String((importParentRow as EbayRow | undefined)?.sku ?? ''))
          : baseRow
        next.push(newRow as BaseRow)
        added++
      }
    }
    const ordered = pinBlankRowsLast(next)
    pushHistory(ordered)
    setRows(ordered)
    toast.success(`Imported ${imported.length} row${imported.length === 1 ? '' : 's'} — ${added} added, ${updated} updated`)
  }, [toast])

  // ── File menu items (Export + Import) — injected into FlatFileGrid's File menu ──
  const fileMenuItems = useMemo(() => [
    {
      label: 'Export as CSV',
      icon: <Download className="w-3.5 h-3.5" />,
      onClick: () => void exportEbay('csv', 'all', latestRowsRef.current, latestSelectedRowsRef.current),
    },
    {
      label: 'Export as Excel (.xlsx)',
      icon: <Download className="w-3.5 h-3.5" />,
      onClick: () => void exportEbay('xlsx', 'all', latestRowsRef.current, latestSelectedRowsRef.current),
    },
    {
      label: 'Export as TSV',
      icon: <Download className="w-3.5 h-3.5" />,
      onClick: () => void exportEbay('tsv', 'all', latestRowsRef.current, latestSelectedRowsRef.current),
    },
    { separator: true, label: '' },
    {
      label: 'Import from Amazon',
      icon: <ArrowRightLeft className="w-3.5 h-3.5" />,
      onClick: () => {
        const s = latestSetRowsRef.current; const p = latestPushHistoryRef.current
        if (s && p) void importFromAmazon({ setRows: s, pushHistory: p })
      },
    },
    {
      label: 'Import from file',
      icon: <Upload className="w-3.5 h-3.5" />,
      onClick: () => setImportWizardOpen(true),
    },
    { separator: true, label: '' },
    {
      // ED.4 — manage the dynamic description themes (create/edit/duplicate/
      // set default) with a live as-pushed preview.
      label: 'Description themes…',
      icon: <FileText className="w-3.5 h-3.5" />,
      onClick: () => setThemesModalOpen(true),
    },
    {
      // The Item ID column is read-only on purpose — re-pointing a family at a
      // listing is verified against eBay, never typed straight into a save.
      label: 'Re-link Item ID…',
      icon: <FileText className="w-3.5 h-3.5" />,
      onClick: () => setRelinkOpen(true),
    },
  ], [exportEbay])

  // FM Phase 3/4 — bulk Follow/Buffer, injected into the shared grid's Edit menu
  // (kept out of the toolbar so the sheet stays uncluttered). A factory so the items
  // read the grid's live selection: disabled with nothing selected, and each handler
  // acts on exactly the selected rows.
  const editMenuItems = useCallback((ctx: ToolbarFetchCtx) => {
    const noSel = ctx.selectedRows.size === 0
    return [
      { separator: true },
      { label: 'Set to Follow (pool)', icon: <RefreshCw className="w-3.5 h-3.5" />, disabled: noSel, onClick: () => void bulkSetFollowEbay(true, ctx.rows as EbayRow[], ctx.selectedRows) },
      { label: 'Set to Pinned (fixed)', icon: <Pin className="w-3.5 h-3.5" />, disabled: noSel, onClick: () => void bulkSetFollowEbay(false, ctx.rows as EbayRow[], ctx.selectedRows) },
      { label: 'Set buffer…', icon: <ListOrdered className="w-3.5 h-3.5" />, disabled: noSel, onClick: () => openEbayBufferModal(ctx.rows as EbayRow[], ctx.selectedRows) },
      // ED.5b — bulk-assign the description theme for the ACTIVE market on the
      // selected rows (per-market like subtitle; Save persists it).
      {
        label: 'Set description theme…',
        icon: <FileText className="w-3.5 h-3.5" />,
        disabled: noSel || descThemes.length === 0,
        onClick: () => setThemeBulk({
          rows: ctx.rows as EbayRow[],
          selected: new Set(ctx.selectedRows),
          setRows: ctx.setRows,
          pushHistory: ctx.pushHistory,
        }),
      },
    ]
  }, [bulkSetFollowEbay, openEbayBufferModal, descThemes])

  const renderToolbarFetch = ({ rows, selectedRows, setRows, pushHistory }: ToolbarFetchCtx) => {
    // Keep refs current so fileMenuItems callbacks always act on the latest rows
    latestRowsRef.current = rows
    latestSelectedRowsRef.current = selectedRows
    latestSetRowsRef.current = setRows
    latestPushHistoryRef.current = pushHistory

    // FFP.1 — debounced draft autosave. This slot re-renders on every grid
    // rows change, so it doubles as the rows-changed signal (the grid exposes
    // no onRowsChange). Key captured at schedule time so edits flush to the
    // market they were made on even across a market switch.
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current)
    {
      const k = draftKey(marketplaceRef.current, familyId)
      draftTimerRef.current = setTimeout(() => { writeDraft(k, latestRowsRef.current) }, 400)
    }

    // EFX P4 — aspect-key + market-data signatures. This slot re-renders on
    // every rows change (same signal the draft autosave uses); the signatures
    // are stable serializations, so state only updates — and the ghost-column
    // memo / market-strip dots only recompute — when the SET changes, never
    // per keystroke. setState is deferred out of the render pass.
    {
      const sig = computeAspectKeySignature(rows as Array<Record<string, unknown>>)
      const mSig = computeMarketDataSignature(rows as Array<Record<string, unknown>>)
      if (sig !== aspectSigRef.current || mSig !== marketDataSigRef.current) {
        aspectSigRef.current = sig
        marketDataSigRef.current = mSig
        setTimeout(() => { setGhostAspectSig(sig); setMarketsWithData(mSig) }, 0)
      }
    }

    // ── sheetParents (DRY) — single derivation reused by AddListingPopover and Move-to-parent ──
    const sheetParents = deriveSheetParents(rows)

    // Detach: shared-SKU warning — show if any selected row's parent family publishes as shared-SKU
    const showDetachSharedWarning = rows.filter((r) => selectedRows.has(r._rowId)).some((sr) => {
      const parentId = String((sr as EbayRow).platformProductId ?? '')
      if (!parentId) return false
      return (rows as EbayRow[]).some(
        (r) => r._isParent === true &&
          String((r as EbayRow)._productId ?? (r as EbayRow).platformProductId ?? r._rowId) === parentId &&
          (r as EbayRow).shared_sku_listing === true,
      )
    })

    // Move-to-parent: shared-SKU warning — show if target OR source family publishes as shared-SKU
    const showMoveSharedWarning = (() => {
      if (!moveTargetId) return false
      if ((rows as EbayRow[]).some(
        (r) => r._isParent === true &&
          String((r as EbayRow)._productId ?? (r as EbayRow).platformProductId ?? r._rowId) === moveTargetId &&
          (r as EbayRow).shared_sku_listing === true,
      )) return true
      return rows.filter((r) => selectedRows.has(r._rowId)).some((sr) => {
        const parentId = String((sr as EbayRow).platformProductId ?? '')
        if (!parentId) return false
        return (rows as EbayRow[]).some(
          (r) => r._isParent === true &&
            String((r as EbayRow)._productId ?? (r as EbayRow).platformProductId ?? r._rowId) === parentId &&
            (r as EbayRow).shared_sku_listing === true,
        )
      })
    })()

    return (
      <>
        {/* Add listing row generator */}
        <div className="relative">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setAddListingOpen((o) => !o)}
            title="Add a new listing — generates parent + variant rows in the grid"
          >
            <Plus className="w-3.5 h-3.5 mr-1.5" />
            Add listing
          </Button>
          {addListingOpen && (
            <AddListingPopover
              categoryAxisNames={variantAxisNames}
              marketplace={marketplace}
              existingParents={sheetParents}
              onConfirm={(newRows) => {
                const next = pinBlankRowsLast([...rows, ...newRows])
                pushHistory(next)
                setRows(next)
                // Note: no focus-set here — the grid exposes no clean imperative
                // handle for jumping to a row by _rowId from outside the grid tree.
              }}
              onClose={() => setAddListingOpen(false)}
            />
          )}
        </div>

        {/* FFP.9 — selection row-actions live in ONE menu instead of three
            permanent toolbar residents (they only apply to selected rows). */}
        {(() => {
          const deletable = (rows as EbayRow[])
            .filter((r) => selectedRows.has(r._rowId))
            .filter((r) => !!r.sku && !(r._readonly === true && r._shared !== true))
          return (
            <Menu
              label={
                <span className="inline-flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5" />
                  Rows{selectedRows.size > 0 ? ` (${selectedRows.size})` : ''}
                </span>
              }
              triggerProps={{
                disabled: selectedRows.size === 0,
                title: 'Actions for the selected rows — move to a parent, detach to standalone, or delete',
              }}
              items={[
                {
                  id: 'move-to-parent',
                  label: 'Move to parent…',
                  icon: <GitBranch className="w-3.5 h-3.5" />,
                  onSelect: () => { setMoveParentOpen(true); setMoveTargetId('') },
                },
                {
                  id: 'detach-standalone',
                  label: 'Detach to standalone',
                  icon: <Unlink className="w-3.5 h-3.5" />,
                  onSelect: () => setDetachOpen(true),
                },
                {
                  id: 'delete-rows',
                  label: `Delete… (${deletable.length})`,
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  disabled: deletable.length === 0,
                  onSelect: () => setDeleteConfirmRows(deletable),
                },
              ]}
            />
          )
        })()}
        {moveParentOpen && (
          <Modal
            open
            onClose={() => setMoveParentOpen(false)}
            title="Move variants to parent"
            size="sm"
            footer={
              <>
                <Button size="sm" variant="ghost" onClick={() => setMoveParentOpen(false)}>Cancel</Button>
                <Button
                  size="sm"
                  disabled={!moveTargetId}
                  onClick={() => {
                    const moveTargetSku = sheetParents.find((p) => p.id === moveTargetId)?.sku ?? ''
                    const next = pinBlankRowsLast(moveRowsToParent(rows, selectedRows, moveTargetId, moveTargetSku))
                    pushHistory(next)
                    setRows(next)
                    setMoveParentOpen(false)
                  }}
                >
                  Move {selectedRows.size} variant{selectedRows.size !== 1 ? 's' : ''}
                </Button>
              </>
            }
          >
            {showMoveSharedWarning && (
              <Banner variant="warning" className="mb-3">
                This family publishes as a shared-SKU listing; moving a variant is membership-managed and won&rsquo;t re-parent on the server.
              </Banner>
            )}
            <Combobox
              options={sheetParents.map((p) => ({ value: p.id, label: p.sku || p.id }))}
              value={moveTargetId}
              onChange={setMoveTargetId}
              placeholder="Choose parent…"
            />
          </Modal>
        )}

        {detachOpen && (
          <Modal
            open
            onClose={() => setDetachOpen(false)}
            title="Detach to standalone"
            size="sm"
            footer={
              <>
                <Button size="sm" variant="ghost" onClick={() => setDetachOpen(false)}>Cancel</Button>
                <Button
                  size="sm"
                  onClick={() => {
                    const next = pinBlankRowsLast(detachRowsToStandalone(rows, selectedRows))
                    pushHistory(next)
                    setRows(next)
                    setDetachOpen(false)
                  }}
                >
                  Detach {selectedRows.size} variant{selectedRows.size !== 1 ? 's' : ''}
                </Button>
              </>
            }
          >
            <Banner variant="info" className="mb-3">
              Detach {selectedRows.size} variant{selectedRows.size !== 1 ? 's' : ''} to standalone? Their parent link is removed on Save.
            </Banner>
            {showDetachSharedWarning && (
              <Banner variant="warning">
                This family publishes as a shared-SKU listing; the server suppresses detach for shared families.
              </Banner>
            )}
          </Modal>
        )}

        {/* P2.D2 — Delete selected rows: moved into the Rows menu (FFP.9). */}

        {/* Phase 3 — Pull from eBay (full data, undoable, diff preview) */}
        <div className="relative">
          <SharedTbBtn
            icon={pulling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            title={`Pull from eBay ${marketplace} — full listing data with diff preview, undoable with ⌘Z. Does not touch the database until you click Save.`}
            onClick={() => setPullPanelOpen((o) => !o)}
            disabled={!rows.length || pulling}
            active={pullPanelOpen}
          />
          {pullPanelOpen && (
            <PullFromEbayPanel
              selectedCount={selectedRows.size}
              totalCount={rows.length}
              currentMarket={marketplace}
              pulling={pulling}
              onPull={(opts) => {
                let skus: string[]
                if (opts.scope === 'selected') {
                  skus = [...selectedRows]
                    .map((id) => String(rows.find((r) => r._rowId === id)?.sku ?? ''))
                    .filter(Boolean)
                } else {
                  skus = rows.map((r) => String(r.sku ?? '')).filter(Boolean)
                }
                return startPullJob({ skus, columns: opts.columns })
              }}
              onClose={() => setPullPanelOpen(false)}
            />
          )}
        </div>

        {/* History — unified push, pull history + one-click re-pull */}
        <SharedTbBtn
          icon={<History className="w-3.5 h-3.5" />}
          title="History — push submissions, pull log and re-pull"
          onClick={() => setHistoryPanelOpen(true)}
          active={historyPanelOpen}
        />

        {/* Images — drawer covering every family in the sheet (EFX P6) */}
        {hasImageFamilies && (
          <SharedTbBtn
            icon={<ImageIcon className="w-3.5 h-3.5" />}
            title="Manage eBay images — drawer listing every family in this sheet; curate per-variation image sets; publishes to the selected market only"
            onClick={openImageDrawer}
            active={imageModalOpen}
          />
        )}

        {/* Inline progress / result indicator */}
        {pullProgress && (
          <span className="text-[11px] flex items-center gap-1 flex-shrink-0 text-blue-600 dark:text-blue-400 ml-1">
            <RefreshCw className="w-3 h-3 animate-spin" />
            Pulling {pullProgress.progress}/{pullProgress.total || '?'} from {marketplace}…
          </span>
        )}
        {pullResult && !pullProgress && (
          <span className="text-[11px] flex items-center gap-1 flex-shrink-0 text-emerald-600 dark:text-emerald-400 ml-1">
            <CheckCircle2 className="w-3 h-3" />
            Pulled {pullResult.pulled}
            {pullResult.skipped > 0 && ` · ${pullResult.skipped} not on ${marketplace}`}
            {' · ⌘Z to undo'}
          </span>
        )}
      </>
    )
  }

  // ── Slot: import button ────────────────────────────────────────────────

  // View-toggle slot (Override / Cascade / Reset). Import-from-Amazon
  // moved to renderToolbarFetch in Phase C so all data-fetch actions
  // sit together.
  // Task 4 — also captures ctx.onReload (same pattern as renderToolbarFetch captures setRows)
  // so the scope-change useEffect can trigger the grid's own reload mechanism.
  const renderToolbarImport = (ctx: ToolbarImportCtx) => {
    onReloadCtxRef.current = ctx.onReload
    return (
      <>
        {/* Task 4 — This file / All products scope toggle (hidden in family drill-in mode) */}
        {!familyId && (
          <div
            className="flex items-center rounded-md border border-slate-200 dark:border-slate-700 divide-x divide-slate-200 dark:divide-slate-700 overflow-hidden"
            title="Scope: This file shows only eBay-listed SKUs; All products shows the full catalog"
          >
            <Button
              size="sm"
              variant={scope === 'listed' ? 'secondary' : 'ghost'}
              onClick={() => setScope('listed')}
              className="rounded-none border-none px-2.5"
            >
              This file
            </Button>
            <Button
              size="sm"
              variant={scope === 'all' ? 'secondary' : 'ghost'}
              onClick={() => setScope('all')}
              className="rounded-none border-none px-2.5"
            >
              All products
            </Button>
          </div>
        )}

        {/* IN.1 — Override badges toggle */}
        <SharedTbBtn
          icon={<GitBranch className="w-3.5 h-3.5" />}
          title={showOverrideBadges ? 'Hide field-override indicators' : 'Show field-override indicators (amber ⎇ badge on rows with channel overrides)'}
          onClick={() => setShowOverrideBadges((o) => !o)}
          active={showOverrideBadges}
        />

        {/* IN.2 — Cascade buttons toggle */}
        <SharedTbBtn
          icon={<GitFork className="w-3.5 h-3.5" />}
          title={showCascadeButtons ? 'Hide cascade-to-siblings buttons' : 'Show cascade-to-siblings buttons (⎇↓ on each row)'}
          onClick={() => setShowCascadeButtons((o) => !o)}
          active={showCascadeButtons}
        />

        {/* IN.2 — Reset all visible overrides back to master */}
        <SharedTbBtn
          icon={<RotateCcw className="w-3.5 h-3.5" />}
          title="Reset all channel overrides to master values (sets followMaster=true on all visible rows)"
          onClick={async () => {
            const overrideRows = ctx.rows.filter((r) => {
              const fs = (r as any)._fieldStates
              return fs && Object.values(fs).some((v) => v === 'OVERRIDE')
            })
            if (!overrideRows.length) return
            const ids = overrideRows.map((r) => (r as any)._listingId as string).filter(Boolean)
            await Promise.all(
              ids.map((id) =>
                fetch(`${getBackendUrl()}/api/listings/${id}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    followMasterPrice: true, followMasterTitle: true,
                    followMasterDescription: true, followMasterQuantity: true,
                    followMasterBulletPoints: true,
                  }),
                }),
              ),
            )
            void ctx.onReload()
          }}
          disabled={!ctx.rows.length}
        />
      </>
    )
  }

  // ── Slot: Bar3 left ────────────────────────────────────────────────────

  const renderBar3Left = useCallback(() => (
    <FlatFileMarketStrip
      markets={EBAY_MARKETPLACES}
      active={marketplace}
      onSelect={handleMarketSwitch}
      // EFX P4 — dot on inactive markets whose rows carry data (price/qty/item id)
      dataMarkets={marketsWithData ? marketsWithData.split(',') : []}
    />
  ), [marketplace, handleMarketSwitch, marketsWithData])

  // ── Slot: modals ───────────────────────────────────────────────────────

  const renderModals = ({ rows, setRows, pushHistory }: ModalsCtx) => {
    const desc = descModal ? rows.find((r) => r._rowId === descModal.rowId) : null
    const aspectsRow = aspectsPanelRowId ? rows.find((r) => r._rowId === aspectsPanelRowId) ?? null : null
    const parentRow = (rows as EbayRow[]).find((r) => r._isParent === true)
    const parentProductId = String(parentRow?._productId ?? parentRow?.platformProductId ?? familyId ?? '')
    // DS-2 — Studio seed: first PARENT row with a real SKU and a product id.
    // (The old modal seeded the first row with any _productId — often a child
    // row, whose family-root-less preview rendered empty.)
    const studioSeed = (rows as EbayRow[]).find(
      (r) => !r._ghost && r._isParent === true && String(r.sku ?? '').trim() !== '' && r._productId,
    )
    return (
      <>
        {/* EFF.4 — Aspects side panel (EFX P4 — union group incl. ghost columns) */}
        <AspectsPanel
          open={aspectsPanelRowId !== null}
          row={aspectsRow}
          categoryGroup={itemSpecificsGroup}
          onSave={(rowId, values) => {
            // UFX P7 (item 12) — a modal write into a ghost row must materialize
            // it (same patch the grid's own write paths apply), or the edit is
            // invisible to dirty counts / save / validation.
            const next = rows.map((r) => r._rowId === rowId ? { ...r, ...materializeGhostPatch(r), ...values, _dirty: true } : r)
            pushHistory(next)
            setRows(next)
          }}
          onClose={() => setAspectsPanelRowId(null)}
        />

        {/* ED.5b — bulk theme assignment (perf-isolated: selection state is
            local to the modal, so choosing a theme never re-renders the grid) */}
        {themeBulk && (
          <ThemeBulkModal
            count={themeBulk.selected.size}
            marketplace={marketplace}
            themes={descThemes}
            onApply={(value) => {
              const next = (themeBulk.rows as BaseRow[]).map((r) =>
                themeBulk.selected.has(String(r._rowId)) ? { ...r, description_theme: value, _dirty: true } : r,
              )
              themeBulk.pushHistory(next)
              themeBulk.setRows(next)
              toast.success(`Theme set on ${themeBulk.selected.size} row${themeBulk.selected.size === 1 ? '' : 's'} — Save to persist`)
              setThemeBulk(null)
            }}
            onClose={() => setThemeBulk(null)}
          />
        )}

        {/* DS-2 — Description Studio (supersedes EbayDescriptionThemesModal).
            DS-5 — seedProducts auto-discovers EVERY eligible family on the
            sheet (isDescSyncEligible, same as the dots); sampleProductId keeps
            seeding the STAR within that set (first parent row with a real
            SKU), and stays the lone fallback chip if the sheet has no rows. */}
        <RelinkItemIdModal
          open={relinkOpen}
          onClose={() => setRelinkOpen(false)}
          defaultSku={studioSeed?.sku}
          defaultMarketplace={marketplace}
          onApplied={reloadGridPreservingEdits}
        />

        <EbayDescriptionStudio
          open={themesModalOpen}
          onClose={() => setThemesModalOpen(false)}
          marketplace={marketplace}
          seedProducts={studioFamilies}
          sampleProductId={String(studioSeed?._productId ?? '') || undefined}
          sampleProductSku={studioSeed?.sku}
          onChanged={loadDescThemes}
          onPushed={() => setDescSyncTick((t) => t + 1)}
        />

        {desc && descModal && (
          <DescriptionModal
            productId={String(desc._productId ?? '') || undefined}
            marketplace={marketplace}
            value={String(desc.description ?? '')}
            onSave={(v) => {
              // UFX P7 (item 12) — materialize a ghost target (see AspectsPanel note)
              const next = rows.map((r) => r._rowId === descModal.rowId ? { ...r, ...materializeGhostPatch(r), description: v, _dirty: true } : r)
              pushHistory(next)
              setRows(next)
            }}
            onClose={() => setDescModal(null)}
          />
        )}
        {categorySearchOpen && (
          <CategorySearchPanel
            marketplace={marketplace}
            onSelect={(id, _name) => {
              if (categorySearchRowId) {
                // UFX P7 (item 12) — P5 residual: applying a category to a GHOST
                // row via this modal left it a ghost (excluded from dirty/save/
                // validation). Materialize it exactly like the grid's write paths
                // do; the grid's topup effect re-grows the blank canvas below.
                const next = rows.map((r) => r._rowId === categorySearchRowId ? { ...r, ...materializeGhostPatch(r), category_id: id, _dirty: true } : r)
                pushHistory(next)
                setRows(next)
                // EFX P4 — union across ALL categories on the updated rows
                void loadCategorySchemas(collectCategoryIds(next as Array<Record<string, unknown>>))
              }
            }}
            onClose={() => { setCategorySearchOpen(false); setCategorySearchRowId(null) }}
          />
        )}
        {/* VAVO — Variation value order modal */}
        {valueOrderOpen && (
          <VariationValueOrderModal
            open={valueOrderOpen}
            onClose={() => setValueOrderOpen(false)}
            rows={rows as EbayRow[]}
            parentProductId={parentProductId || null}
            marketplace={marketplace}
          />
        )}

        {/* S2 — warn-only pre-publish modal. Never blocks: "Publish anyway"
            always resumes the push; "Go back & fix" just closes it. */}
        {prePublishGate && (
          <PrePublishWarningModal
            open
            issues={prePublishGate.issues}
            publishing={pushing}
            onGoBack={() => setPrePublishGate(null)}
            onPublishAnyway={() => {
              const gate = prePublishGate
              // Traceable audit trail: operator proceeded past N issues.
              console.warn(`[eBay push] Publish anyway — proceeding past ${gate.issues.length} pre-publish issue(s):`, gate.issues.map((i) => i.message))
              setPrePublishGate(null)
              void executePush(rows, gate.sendRows, gate.skippedByAction, gate.pooledRows)
            }}
          />
        )}

        {/* Phase 3 — Pull diff preview */}
        {pullDiffData && pullDiffOpen && (
          <PullDiffModal
            open={pullDiffOpen}
            pulledRows={pullDiffData.pulledRows.map((r) => {
              // PullDiffModal matches rows by item_sku. The eBay editor
              // uses `sku` instead — copy it across so the modal can
              // index correctly. The merge in makePullDiffApplyHandler
              // also looks both keys up.
              const sku = String((r as any).sku ?? (r as any).item_sku ?? '')
              return { ...(r as any), item_sku: sku, _rowId: String(r._rowId ?? sku), _dirty: false } as any
            })}
            currentRows={rows.map((r) => ({ ...r, item_sku: String(r.sku ?? '') } as any))}
            marketplace={marketplace}
            productType="eBay"
            selectedColumns={pullDiffData.selectedColumns}
            onApply={makePullDiffApplyHandler(rows, setRows, pushHistory)}
            onClose={() => { setPullDiffOpen(false); setPullDiffData(null) }}
          />
        )}

        {/* IE.2 — Import wizard (moved from renderToolbarFetch to keep toolbar clean) */}
        <EbayImportWizard
          open={importWizardOpen}
          onClose={() => { setImportWizardOpen(false); setImportInitialFile(null) }}
          columns={wizardColumns}
          existingSkus={new Set(rows.map((r) => String(r.sku ?? '').trim()).filter(Boolean))}
          existingRows={rows as Record<string, unknown>[]}
          existingParents={deriveSheetParents(rows)}
          marketplace={marketplace}
          initialFile={importInitialFile}
          onImport={(imported, mode, targetParentId) => handleImport(imported, mode, rows, setRows, pushHistory, targetParentId)}
        />
      </>
    )
  }

  // ── Slot: right-click context menu (UFX P7 item 1 — shared FlatFileContextMenu) ──
  // Channel-appropriate actions: inserts are local blank rows (same as the
  // grid's Add row), delete routes through eBay's EXISTING delete-confirm flow
  // (soft-delete + live delist — never a bare local row removal), and the add
  // flow opens the AddListingPopover. Reads the latest grid ctx via the
  // renderToolbarFetch refs, so actions never see stale rows.
  // STANDING per-listing actions. Verify / Reconcile used to exist ONLY inside
  // the post-save banner, driven by transient client state (saveReport): they
  // vanished on reload, and a listing not adopted in THIS save could never be
  // verified or reconciled at all. They now live on the row context menu, so
  // any listed row can be checked against eBay at any time. Context menu =>
  // NO row-height cost (the compact rows and the View-menu opt-in are untouched).
  const itemIdOfRow = (r: EbayRow | null | undefined): string => {
    if (!r) return ''
    const mp = String(marketplaceRef.current ?? 'IT').toLowerCase()
    return String((r as Record<string, unknown>)[`${mp}_item_id`] ?? r.ebay_item_id ?? '').trim()
  }
  const verifyItemId = (id: string) => {
    toast.info?.(`Verifying ${id}…`)
    setVerifyResults((prev) => ({ ...prev, [id]: 'checking…' }))
    void fetch(`${BACKEND}/api/ebay/flat-file/verify-item?itemId=${id}&marketplace=${marketplaceRef.current}`)
      .then((r) => r.json())
      .then((d) => {
        const msg = d.error
          ? `error: ${d.error}`
          : `${d.status} · ${d.matched}/${d.memberships} SKUs matched${d.missingOnEbay?.length ? ` · missing on eBay: ${d.missingOnEbay.slice(0, 3).join(', ')}` : ''}${d.unlinked?.length ? ` · ${d.unlinked.length} not pool-linked` : ''}`
        setVerifyResults((prev) => ({ ...prev, [id]: msg }))
        if (d.error) toast.error(`Verify ${id}: ${d.error}`); else toast.success(`Verify ${id} — ${msg}`)
      })
      .catch(() => {
        setVerifyResults((prev) => ({ ...prev, [id]: 'verify failed' }))
        toast.error(`Verify ${id} failed`)
      })
  }
  const reconcileItemId = (id: string) => {
    toast.info?.(`Reconciling ${id}…`)
    setVerifyResults((prev) => ({ ...prev, [id]: 'reconciling…' }))
    void fetch(`${BACKEND}/api/ebay/flat-file/reconcile-item`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: id, marketplace: marketplaceRef.current }),
    })
      .then((r) => r.json())
      .then((d) => {
        const msg = d.error
          ? `reconcile error: ${d.error}`
          : `reconciled: ${d.matched}/${d.liveVariations} matched · ${d.rewritten} rewired · ${d.removedStale} stale removed · nothing sent to eBay${d.skuless ? ` · ${d.skuless} without a SKU at eBay: use “Relabel variations to pool SKUs…”` : ''}${d.unmatched?.length ? ` · unmatched: ${d.unmatched.slice(0, 2).join(', ')}…` : ''}`
        setVerifyResults((prev) => ({ ...prev, [id]: msg }))
        if (d.error) toast.error(`Reconcile ${id}: ${d.error}`); else toast.success(`Reconcile ${id} — ${msg}`)
      })
      .catch(() => {
        setVerifyResults((prev) => ({ ...prev, [id]: 'reconcile failed' }))
        toast.error(`Reconcile ${id} failed`)
      })
  }

  // eBay WRITES — both revise the LIVE listing, so each is gated behind an
  // explicit confirm. These endpoints shipped with no UI at all: the axis drift
  // warning told the operator to "convert the live listing to align it" with no
  // button anywhere to do it, and relabel-item (the documented last step of
  // adoption) was unreachable from every screen.
  const alignAxisNames = async (id: string) => {
    const ok = await confirm({
      title: `Align axis names on listing ${id}?`,
      description: 'Renames this LIVE listing\'s variation axes to your market standard (e.g. Color → Colore, Size → Taglia) on eBay. Variations are matched by SKU and quantities/prices are untouched, but it does revise the live listing.',
      tone: 'warning',
      confirmLabel: 'Align on eBay',
    })
    if (!ok) return
    toast.info?.(`Aligning axis names on ${id}…`)
    try {
      const res = await fetch(`${BACKEND}/api/ebay/flat-file/convert-axes-italian`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: id, marketplace: marketplaceRef.current }),
      })
      const d = await res.json() as { outcome?: string; renames?: Array<{ from: string; to: string }>; after?: string[]; message?: string; error?: string }
      if (!res.ok || d.error) { toast.error(`Align ${id}: ${d.error ?? `HTTP ${res.status}`}`); return }
      const renames = (d.renames ?? []).map((r) => `${r.from}→${r.to}`).join(', ')
      if (d.outcome === 'converted') toast.success(`Aligned ${id}: ${renames}${d.after ? ` · now ${d.after.join(', ')}` : ''}`)
      else if (d.outcome === 'already-italian') toast.success(`${id} already matches your standard`)
      else toast.error(`Align ${id}: ${d.outcome}${d.message ? ` — ${d.message}` : ''}`)
    } catch (e) {
      toast.error(`Align ${id} failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const relabelToPoolSkus = async (id: string) => {
    const ok = await confirm({
      title: `Relabel listing ${id} to pool SKUs?`,
      description: 'Rewrites this LIVE listing\'s variation custom labels to your pool SKUs on eBay, then rewires its memberships to match. Use when a listing\'s live labels differ from the file\'s SKUs. Variations without a SKU get one, and the listing itself gets the parent\'s SKU as its custom label. Prices and quantities are preserved.',
      tone: 'warning',
      confirmLabel: 'Relabel on eBay',
    })
    if (!ok) return
    toast.info?.(`Relabelling ${id}…`)
    try {
      const res = await fetch(`${BACKEND}/api/ebay/flat-file/relabel-item`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: id, marketplace: marketplaceRef.current }),
      })
      const d = await res.json() as Record<string, unknown>
      if (!res.ok || d.error) { toast.error(`Relabel ${id}: ${String(d.error ?? `HTTP ${res.status}`)}`); return }
      toast.success(`Relabelled ${id}: ${JSON.stringify(d).slice(0, 180)}`)
      // Live SKUs changed → pull fresh rows, keeping any unsaved edits.
      reloadGridPreservingEdits()
    } catch (e) {
      toast.error(`Relabel ${id} failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const renderContextMenu = (ctx: GridContextMenuCtx) => {
    const insertAt = (offset: 0 | 1) => {
      const rows = latestRowsRef.current
      const anchorId = ctx.anchorRow?._rowId
      const idx = anchorId ? rows.findIndex((r) => r._rowId === anchorId) : -1
      const next = [...rows]
      const newRow = makeBlankRow()
      if (idx === -1) next.push(newRow); else next.splice(idx + offset, 0, newRow)
      latestPushHistoryRef.current?.(next)
    }
    // Same deletable predicate as the toolbar Rows menu (needs a SKU; synthesized
    // read-only membership rows are only deletable when they're shared memberships).
    const deletable = (ctx.selectionRows as EbayRow[])
      .filter((r) => !!r.sku && !(r._readonly === true && r._shared !== true))
    // The right-clicked row's live eBay ItemID (active market), if it has one.
    const anchorItemId = itemIdOfRow(ctx.anchorRow as EbayRow | undefined)
    return (
      <FlatFileContextMenu
        x={ctx.x}
        y={ctx.y}
        onClose={ctx.close}
        items={[
          { label: 'Cut', shortcut: '⌘X', onClick: ctx.ops.cut, disabled: !ctx.hasSelection },
          { label: 'Copy', shortcut: '⌘C', onClick: ctx.ops.copy, disabled: !ctx.hasSelection },
          { label: 'Paste', shortcut: '⌘V', onClick: ctx.ops.paste },
          { separator: true },
          { label: 'Insert row above', onClick: () => insertAt(0) },
          { label: 'Insert row below', onClick: () => insertAt(1) },
          {
            label: `Delete row${deletable.length !== 1 ? 's' : ''}… (${deletable.length})`,
            danger: true,
            disabled: deletable.length === 0,
            onClick: () => setDeleteConfirmRows(deletable),
          },
          { separator: true },
          { label: 'Add listing…', onClick: () => setAddListingOpen(true) },
          // Live-listing checks, always reachable (were banner-only and lost on reload).
          ...(anchorItemId
            ? [
                { separator: true } as const,
                {
                  label: `Verify ${anchorItemId} against eBay`,
                  onClick: () => verifyItemId(anchorItemId),
                } as const,
                {
                  label: `Reconcile ${anchorItemId} from eBay`,
                  onClick: () => reconcileItemId(anchorItemId),
                } as const,
                // eBay WRITES — confirmed before anything is revised.
                {
                  label: 'Align axis names on eBay…',
                  onClick: () => { void alignAxisNames(anchorItemId) },
                } as const,
                {
                  label: 'Relabel variations to pool SKUs…',
                  onClick: () => { void relabelToPoolSkus(anchorItemId) },
                } as const,
              ]
            : []),
          { separator: true },
          { label: 'Group selected…', onClick: ctx.ops.groupFromSelection, disabled: ctx.selRowCount === 0 },
          { label: 'Clear cells', shortcut: 'Del', onClick: ctx.ops.clearCells, disabled: !ctx.hasSelection },
        ]}
      />
    )
  }

  // ── Group key for eBay variations ──────────────────────────────────────
  // Mirrors server ebayFamilyKey (ebay-flat-file-create.logic.ts:255):
  //   explicit parent/standalone → own sku (fallback _productId/_rowId)
  //   explicit child             → parent_sku (fallback platformProductId)
  //   no explicit parentage      → platformProductId (back-compat, ppid heuristic)
  // Editing parent_sku on a child re-groups it live without a reload.

  const getGroupKey = useCallback((row: BaseRow) => {
    const er = row as EbayRow
    const parentage = er.parentage
    if (parentage === 'parent' || parentage === '') {
      // Explicit parent or standalone: key by own SKU so children with parent_sku=this.sku join it.
      return String(er.sku ?? '').trim() || String(row._productId ?? row._rowId)
    }
    if (parentage === 'child') {
      // Explicit child: key by parent_sku, fallback to platformProductId (transition safety).
      const ps = String(er.parent_sku ?? '').trim()
      return ps || String(er.platformProductId ?? row._rowId)
    }
    // No explicit parentage (legacy data, back-compat): original ppid-based key.
    return String(er.platformProductId ?? row._rowId)
  }, [])

  // ── Replication handler ────────────────────────────────────────────────

  const onReplicate = useCallback(async (
    targets: string[],
    groupIds: Set<string>,
    selectedOnly: boolean,
    { rows, selectedRows, visibleGroups, pushHistory, setRows }: import('@/components/flat-file/FlatFileGrid.types').ReplicateCtx,
  ) => {
    const sourceRows = selectedOnly && selectedRows.size > 0
      ? rows.filter((r) => selectedRows.has(r._rowId))
      : rows
    const colSet = new Set(
      visibleGroups.filter((g) => groupIds.has(g.id)).flatMap((g) => g.columns.map((c) => c.id)),
    )
    let copied = 0
    for (const target of targets) {
      const copiedRows = sourceRows.map((r) => {
        const next: BaseRow = { _rowId: `copy-${r._rowId}-${target}-${Date.now()}`, _isNew: true, _dirty: true, _status: 'idle', sku: String(r.sku ?? '') }
        for (const colId of colSet) { if (r[colId] != null) next[colId] = r[colId] }
        return next
      })
      const allNext = [...rows, ...copiedRows]
      pushHistory(allNext)
      setRows(allNext)
      copied += copiedRows.length
    }
    return { copied, skipped: 0 }
  }, [])

  // ── eBay logo (title icon) ─────────────────────────────────────────────

  const titleIcon = (
    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current text-blue-600 dark:text-blue-400 flex-shrink-0" aria-hidden="true">
      <path d="M.43 8.65H3.6V16H.43V8.65zm5.9 0h1.16L9.3 14.33l1.82-5.68h1.19L9.9 16H8.75L6.33 8.65zM13.36 8.65h3.17c2.13 0 3.06 1.24 3.06 3.68 0 2.44-.93 3.67-3.06 3.67h-3.17V8.65zm1.17 6.35h1.87c1.38 0 1.95-.83 1.95-2.67 0-1.84-.57-2.68-1.95-2.68h-1.87v5.35zm5.56-6.35h1.14V16h-1.14V8.65zM2 5.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm19 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" />
    </svg>
  )

  // ── Render ─────────────────────────────────────────────────────────────

  // IN.2 — Cascade modal fields for eBay (use IT market as primary)
  const ebayCascadeFields = cascadeRow ? [
    { key: 'price', label: 'Price', value: (cascadeRow as any).it_price ?? (cascadeRow as any).price },
    { key: 'title', label: 'Title', value: (cascadeRow as any).title },
    { key: 'description', label: 'Description', value: (cascadeRow as any).description },
    { key: 'quantity', label: 'Quantity', value: (cascadeRow as any).it_qty ?? (cascadeRow as any).quantity },
  ] : []

  return (
    <div
      style={{ display: 'contents' }}
      onDragOver={(e) => { if (!importWizardOpen && e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDrop={(e) => {
        // IE.3 — drop a spreadsheet anywhere on the editor to open the import wizard pre-loaded.
        if (importWizardOpen || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        const f = e.dataTransfer.files?.[0]
        if (f) { setImportInitialFile(f); setImportWizardOpen(true) }
      }}
    >
      {/* Image management drawer — EFX P6 */}
      <EbayFlatFileImageDrawer
        open={imageModalOpen}
        onClose={() => setImageModalOpen(false)}
        marketplace={marketplace}
        families={imageDrawerFamilies}
        onSyncColumns={(productId, urls) => {
          const IMAGE_COLS = ['image_1', 'image_2', 'image_3', 'image_4', 'image_5', 'image_6'] as const
          const cur = latestRowsRef.current
          const next = (cur as EbayRow[]).map((r) => {
            // Only sync rows belonging to the saved family.
            const rowProductId = String((r as EbayRow)._productId ?? (r as EbayRow).platformProductId ?? '')
            if (rowProductId !== productId) return r
            const patch: Partial<EbayRow> = {}
            IMAGE_COLS.forEach((col, i) => { patch[col] = urls[i] ?? '' })
            return { ...r, ...patch, _dirty: true }
          })
          latestPushHistoryRef.current?.(next)
          latestSetRowsRef.current?.(next)
        }}
      />

      {/* Unified history modal — H.1–H.4 */}
      <HistoryModal
        open={historyPanelOpen}
        onClose={() => setHistoryPanelOpen(false)}
        channel="ebay"
        marketplace={marketplace}
        onResubmitErroredSkus={(_skus) => {
          // eBay re-submit: close modal (operator manually pushes after seeing errored SKUs)
          setHistoryPanelOpen(false)
        }}
        onRePull={(rec) => {
          setHistoryPanelOpen(false)
          const isAllCols = rec.columnsApplied.includes('all') || rec.columnsApplied.length === 0
          const cols = (isAllCols ? 'all' : rec.columnsApplied) as 'all' | PullGroupId[]
          if (!rec.skusRequested.length) return
          void startPullJob({ skus: rec.skusRequested, columns: cols })
        }}
      />

      {/* P5: completed-while-away banner */}
      {pendingPullReview && (
        <PendingPullBanner
          channelLabel="eBay"
          marketplace={marketplace}
          rowCount={pendingPullReview.skusReturned}
          doneAt={pendingPullReview.doneAt}
          onReview={() => {
            setPullDiffData({
              pulledRows: pendingPullReview.rows,
              selectedColumns: 'all',
              skusRequested: pendingPullReview.skusRequested,
              skusReturned: pendingPullReview.skusReturned,
              jobId: pendingPullReview.jobId,
            })
            setPullDiffOpen(true)
            setPendingPullReview(null)
          }}
          onDismiss={() => setPendingPullReview(null)}
        />
      )}

      {cascadeRow && cascadeRow._productId && (
        <CascadeModal
          sourceProductId={String(cascadeRow._productId)}
          sourceSku={String((cascadeRow as any).sku ?? cascadeRow._rowId)}
          channel="EBAY"
          marketplace="IT"
          availableFields={ebayCascadeFields}
          onClose={() => setCascadeRow(null)}
          onSuccess={(n) => { if (n > 0) reloadGridPreservingEdits() }}
        />
      )}
      {/* P2.D2 — Delete confirm modal */}
      {deleteConfirmRows && (
        <EbayDeleteConfirmModal
          rows={deleteConfirmRows}
          allRows={latestRowsRef.current as EbayRow[]}
          marketplace={marketplace}
          loading={deleteLoading}
          onConfirm={(scope) => void handleExecuteDelete(scope)}
          onClose={() => setDeleteConfirmRows(null)}
        />
      )}

      {/* FM Phase 4 — bulk Set buffer modal (perf-isolated input state) */}
      {bufferModal && (
        <EbayBufferModal
          count={bufferModal.productIds.length}
          onApply={(buffer) => void applyEbayBufferModal(buffer)}
          onClose={() => setBufferModal(null)}
        />
      )}

      {/* ColumnGroupModal — controlled by useFlatFileCore columnsOpen state */}
      <ColumnGroupModal
        open={columnsOpen}
        onClose={() => setColumnsOpen(false)}
        groups={orderedCoreGroups.map((g) => ({
          id: g.id,
          label: g.label,
          color: g.color,
          columns: g.columns.map((c) => c.id),
          visible: !coreClosedGroups.has(g.id),
        }))}
        onGroupsChange={(updated) => {
          const nextClosed = new Set(updated.filter((g) => !g.visible).map((g) => g.id))
          const nextOrder = updated.map((g) => g.id)
          coreApplyGroupSettings(nextClosed, nextOrder)
        }}
      />

    {!rowsReady ? (
        <div className="flex-1 flex items-center justify-center bg-white dark:bg-slate-900">
          <div className="flex flex-col items-center gap-3 text-slate-400 dark:text-slate-500">
            <div className="w-6 h-6 border-2 border-slate-200 dark:border-slate-700 border-t-blue-500 rounded-full animate-spin" />
            <span className="text-xs">Loading listings…</span>
          </div>
        </div>
      ) : (
    <FlatFileGrid
      key={rowsReady ? 'ready' : 'loading'}
      channel="ebay"
      title="eBay Flat File"
      titleIcon={titleIcon}
      marketplace={marketplace}
      familyId={familyId}
      storageKey="eff"
      enableCustomGroups
      columnGroups={columnGroups}
      columnGroupState={orderedCoreGroups.map((g) => ({
        id: g.id,
        label: g.label,
        color: g.color,
        columns: g.columns.map((c) => c.id),
        visible: !coreClosedGroups.has(g.id),
      }))}
      onGroupStateChange={(closed, order) => coreApplyGroupSettings(closed, order)}
      initialRows={clientRows as BaseRow[]}
      makeBlankRow={makeBlankRow}
      // UFX P2d — Sheets-style ghost canvas replaces the minRows={15} padding:
      // unlike padToMin rows (which makeBlankRow marks _isNew/_dirty and so
      // polluted dirty counts + Save), ghosts are excluded from dirty counts,
      // onSave(dirty), validate() and select-all by the grid, and materialize
      // into plain new rows on first edit.
      ghostRows={10}
      getGroupKey={getGroupKey}
      validate={validateRows}
      onSave={onSave}
      onReload={onReload}
      onCellChange={onCellChange}
      renderCellContent={renderCellContent}
      onBeforeEditCell={onBeforeEditCell}
      getCellReadOnly={getCellReadOnly}
      getCellGuidance={getCellGuidance}
      onReplicate={onReplicate}
      renderContextMenu={renderContextMenu}
      renderChannelStrip={renderChannelStrip}
      renderPushExtras={renderPushExtras}
      renderEmptyAction={() => (
        <Button size="sm" onClick={() => setAddListingOpen(true)}>
          <Plus className="w-3.5 h-3.5 mr-1.5" />Add your first listing
        </Button>
      )}
      fileMenuItems={fileMenuItems}
      editMenuItems={editMenuItems}
      renderFeedBanner={renderFeedBanner}
      renderModals={renderModals as (ctx: ModalsCtx) => React.ReactNode}
      renderToolbarFetch={renderToolbarFetch}
      renderToolbarImport={renderToolbarImport}
      renderBar3Left={renderBar3Left}
      onColumnsClick={() => setColumnsOpen((o) => !o)}
      columnsActive={columnsOpen}
      toolbarTrailing={
        <SharedTbBtn
          icon={<ListOrdered className="w-3.5 h-3.5" />}
          title="Variation order — set which axis buyers pick first (e.g. Colour before Size) and the value order within each, per market"
          onClick={() => setValueOrderOpen(true)}
        />
      }
      renderAiPanel={(ctx: AiPanelCtx) => (
        <FlatFileAiPanel {...ctx} channel="ebay" />
      )}
      viewMenuItems={() => [
        { label: 'SKU badges (Parent · Variant · Shared · completeness)', checked: showSkuBadges, onClick: () => setShowSkuBadges((v) => !v) },
        { label: 'Status chips (plain text when off)', checked: showStatusChips, onClick: () => setShowStatusChips((v) => !v) },
        { separator: true as const },
        { label: 'Override badges', checked: showOverrideBadges, onClick: () => setShowOverrideBadges((v) => !v) },
        { label: 'Cascade buttons', checked: showCascadeButtons, onClick: () => setShowCascadeButtons((v) => !v) },
        { separator: true as const },
        // ED v2 P5 + DS-3 — amber/green dot on family-parent and standalone
        // rows: is the LIVE eBay description in sync with the last push
        // (images + theme)?
        { label: 'Description sync (stale dot on family + standalone rows)', checked: showDescSync, onClick: () => setShowDescSync((v) => !v) },
      ]}
      renderRowMeta={(row) => (
        <div className="flex items-center gap-0.5">
          {/* ED v2 P5 + DS-3 — description-sync dot (View-menu opt-in; 6px,
              adds no row height). Family parents AND standalone roots — the
              SAME predicate as the staleness fetch. Re-push via the
              Description Studio's push dock. */}
          {showDescSync && isDescSyncEligible(row as EbayRow) && (() => {
            const entry = descSync[String(row.platformProductId ?? row._productId ?? '')]
            if (!entry) return null
            // DS-3 — reason-aware tooltip, matching StalenessPill's header
            // logic: a family that was simply never pushed is not the same
            // story as drift after a push.
            const neverPushed = entry.stale && entry.reasons.length > 0 &&
              entry.reasons.every((r) => /never (been )?pushed/i.test(r))
            return (
              <span
                title={entry.stale
                  ? `${neverPushed
                    ? 'Description never pushed to this market yet'
                    : 'Description stale — images or theme changed since last push'} — ${entry.reasons.join(' · ')}\nRe-push from the Description Studio (push dock).`
                  : 'Description in sync with the last push'}
                className={cn('w-1.5 h-1.5 rounded-full shrink-0', entry.stale ? 'bg-amber-400' : 'bg-emerald-400')}
              />
            )
          })()}
          {showOverrideBadges && (
            <OverrideBadge
              listingId={row._listingId as string | null | undefined}
              fieldStates={row._fieldStates as any}
              masterValues={row._masterValues as any}
              marketListingIds={row._marketListingIds as any}
              marketFieldStates={row._marketFieldStates as any}
            />
          )}
          {/* IN.2 — Cascade button */}
          {showCascadeButtons && row._productId && (
            <button
              onClick={(e) => { e.stopPropagation(); setCascadeRow(row) }}
              onPointerDown={(e) => e.stopPropagation()}
              title="Apply this row's values to all sibling variants on eBay"
              className="flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-semibold leading-none transition-colors bg-blue-100 text-blue-700 hover:bg-blue-200 dark:bg-blue-900/40 dark:text-blue-300 dark:hover:bg-blue-900/60"
            >
              <GitFork className="h-2.5 w-2.5" />↓
            </button>
          )}
          {/* P2.D2 — per-row delete removed (inflated row height); delete via the
              toolbar "Delete selected" (select rows → bulk delete) instead. */}
        </div>
      )}
    />
    )}
    </div>
  )
}

// ── PullFromEbayPanel ──────────────────────────────────────────────────
// Phase 3 sibling of PullFromAmazonPanel. Full-listing pull from eBay
// for the current market. Scope: selected rows or all rows in sheet.
// Column-group filter narrows which fields the diff modal will show /
// apply.

interface PullPanelProps {
  selectedCount: number
  totalCount: number
  currentMarket: string
  pulling: boolean
  onPull: (opts: { scope: 'selected' | 'all'; columns: 'all' | PullGroupId[] }) => void
  onClose: () => void
}

function PullFromEbayPanel({
  selectedCount, totalCount, currentMarket, pulling, onPull, onClose,
}: PullPanelProps) {
  const [scope, setScope] = useState<'selected' | 'all'>(
    selectedCount > 0 ? 'selected' : 'all',
  )
  const [allColumns, setAllColumns] = useState(true)
  const [selectedGroups, setSelectedGroups] = useState<Set<PullGroupId>>(
    new Set(['content', 'pricing', 'stock']),
  )
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (!panelRef.current?.contains(e.target as Node)) onClose()
    }
    document.addEventListener('mousedown', handle, true)
    return () => document.removeEventListener('mousedown', handle, true)
  }, [onClose])

  function toggleGroup(g: PullGroupId) {
    setSelectedGroups((prev) => {
      const n = new Set(prev)
      if (n.has(g)) n.delete(g); else n.add(g)
      return n
    })
  }

  const scopeCount = scope === 'selected' ? selectedCount : totalCount
  const canPull = scopeCount > 0 && (allColumns || selectedGroups.size > 0)

  return (
    <div
      ref={panelRef}
      className="absolute left-0 top-full mt-1 z-[60] w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
        <div>
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Pull from eBay {currentMarket}
          </div>
          <div className="text-xs text-slate-400">
            Review every change before it lands. ⌘Z to undo.
          </div>
        </div>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-600">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scope */}
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
        <div className="text-xs font-medium text-slate-500 mb-2">Scope</div>
        {([
          ['selected', `Selected rows (${selectedCount})`, selectedCount > 0],
          ['all',      `All rows in sheet (${totalCount})`, totalCount > 0],
        ] as const).map(([id, label, enabled]) => (
          <label
            key={id}
            className={cn('flex items-center gap-2 py-1',
              enabled ? 'cursor-pointer' : 'opacity-40 cursor-not-allowed')}
          >
            <input
              type="radio"
              name="ebay-pull-scope"
              checked={scope === id}
              disabled={!enabled}
              onChange={() => setScope(id)}
              className="w-3.5 h-3.5 accent-blue-600"
            />
            <span className="text-xs text-slate-700 dark:text-slate-300">{label}</span>
          </label>
        ))}
      </div>

      {/* Columns */}
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
        <label className="flex items-center gap-2 cursor-pointer mb-2">
          <input
            type="checkbox"
            checked={allColumns}
            onChange={(e) => setAllColumns(e.target.checked)}
            className="w-3.5 h-3.5 accent-blue-600"
          />
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
            All columns
          </span>
          <span className="text-[10px] text-slate-400">(every field eBay returns)</span>
        </label>

        {!allColumns && (
          <div className="space-y-0.5 pl-1 mt-1">
            {PULL_GROUPS.map((g) => (
              <label key={g.id} className="flex items-start gap-2 py-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedGroups.has(g.id)}
                  onChange={() => toggleGroup(g.id)}
                  className="w-3.5 h-3.5 mt-0.5 accent-blue-600"
                />
                <div>
                  <div className="text-xs text-slate-700 dark:text-slate-300">{g.label}</div>
                  <div className="text-[10px] text-slate-400">{g.description}</div>
                </div>
              </label>
            ))}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-4 py-3">
        <Button
          size="sm"
          className="w-full justify-center"
          onClick={() => onPull({
            scope,
            columns: allColumns ? 'all' : [...selectedGroups],
          })}
          disabled={!canPull || pulling}
          loading={pulling}
        >
          <Download className="w-3.5 h-3.5 mr-1.5" />
          Pull {scopeCount} SKU{scopeCount !== 1 ? 's' : ''} from {currentMarket}
        </Button>
        <p className="mt-2 text-[10px] text-slate-400 leading-relaxed">
          Fetches inventory + offer data from eBay. Sell API is rate-limited; large pulls take 2–5 min.
        </p>
      </div>
    </div>
  )
}
