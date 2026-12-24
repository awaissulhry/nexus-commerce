'use client'

/**
 * ISR v2 ST-14 — Stock sync › History (`?tab=history`, board S18; `/sync-control/history` opens it). The full audit,
 * server paged: When, Actor, Scope, Target, Field, Before, After, Why / source. Scope and Field filter on the server;
 * 50 · 100 · 200 rows; the columns you pick are kept (`stock.syncControl.history.columns`, the old page's key).
 *
 * Held "Coming later" (RULINGS L6), the API has no such read yet: the per-day chart (and "tap a day"), the Actor and When
 * filters, the search, Export CSV.
 */
import { useMemo, useState } from 'react'
import { Download, Search } from 'lucide-react'
import { EmptyState } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { GridSheetFooter, type KeyHint } from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Pill } from '@/design-system/primitives'
import { usePageKeys } from '@/lib/page-keys'
import { comingLater } from '../../_lib/heldWords'
import { whenWords } from '../../_lib/whenWords'
import { rangeWords } from '../../_ui/AreaGridFooter'
import { ReadError } from '../../_ui/ReadError'
import { HISTORY_FIELDS, actorWords, historyEmptyWords, scopeWords, targetWords, valueWords, type AuditPage, type AuditRow } from './syncHistoryModel'
import { HISTORY_PAGE_SIZES, HISTORY_SCOPES, type HistoryScope, type SyncParams } from './syncParams'
import s from './sync.module.css'

export const CHART_LATER = comingLater('the audit read gives no count per day and no date filter yet')
export const ACTOR_LATER = comingLater('the audit read filters by scope and field only')
export const WHEN_LATER = comingLater('the audit read has no date filter yet')
export const SEARCH_LATER = comingLater('the audit read has no search yet')
export const CSV_LATER = comingLater('History has no export yet')
const KEY_HINTS: KeyHint[] = [{ keyLabel: 'r', label: 'Refresh' }]
const STORAGE_KEY = 'stock.syncControl.history.columns'
const ROW_KEY = (r: AuditRow) => r.id
const time = (iso: string) => whenWords(iso)

export interface SyncHistoryProps {
  read: { data: AuditPage | null; error: string | null; loading: boolean; lastFetchedAt: number | null; refetch: () => void }
  state: Pick<SyncParams, 'scope' | 'field' | 'page' | 'pageSize'>
  /** Change the filters (back to page 1). */
  set: (patch: Partial<Pick<SyncParams, 'scope' | 'field'>>) => void
  setPage: (page: number) => void
  setPageSize: (size: number) => void
  phone?: boolean
}

export function SyncHistory({ read, state, set, setPage, setPageSize, phone }: SyncHistoryProps) {
  const [colsOpen, setColsOpen] = useState(false)
  const columns = useMemo<Array<Column<AuditRow>>>(() => [
    { key: 'at', label: 'When', width: 130, render: (r) => <span className={s.small}>{whenWords(r.createdAt)}</span> },
    { key: 'actor', label: 'Actor', width: 140, render: (r) => <span className={s.small} title={r.actor}>{actorWords(r.actor)}</span> },
    { key: 'scope', label: 'Scope', width: 110, render: (r) => <Pill tone="neutral">{scopeWords(r.scopeType)}</Pill> },
    { key: 'target', label: 'Target', width: 220, render: (r) => <span className={s.small}>{targetWords(r)}</span> },
    { key: 'field', label: 'Field', width: 190, render: (r) => <span className={s.mono}>{r.field}</span> },
    { key: 'before', label: 'Before', width: 150, render: (r) => <span className={`${s.small} ${s.before}`}>{valueWords(r.before, time)}</span> },
    { key: 'after', label: 'After', width: 170, render: (r) => <b className={s.small}>{valueWords(r.after, time)}</b> },
    { key: 'reason', label: 'Why / source', render: (r) => <span className={s.small}>{r.reason ?? ''}</span> },
  ], [])

  const scopeDim: FilterDimension = {
    key: 'scope', label: 'Scope', kind: 'select', value: state.scope,
    onChange: (v) => set({ scope: (HISTORY_SCOPES as readonly string[]).includes(v) ? (v as HistoryScope) : '' }),
    options: [{ value: '', label: 'All scopes' }, ...HISTORY_SCOPES.map((v) => ({ value: v, label: scopeWords(v) }))],
  }
  const fieldDim: FilterDimension = {
    key: 'field', label: 'Field', kind: 'select', value: state.field,
    onChange: (v) => set({ field: v }), options: [{ value: '', label: 'All fields' }, ...HISTORY_FIELDS.map((f) => ({ value: f, label: f }))],
  }
  const actorDim: FilterDimension = { key: 'actor', label: 'Actor', kind: 'multiselect', value: [], onChange: () => undefined, options: [], heldReason: ACTOR_LATER }
  const whenDim: FilterDimension = { key: 'when', label: 'When', kind: 'multiselect', value: [], onChange: () => undefined, options: [], heldReason: WHEN_LATER }
  const filtersOn = (state.scope ? 1 : 0) + (state.field ? 1 : 0)
  usePageKeys(phone ? null : KEY_HINTS)

  const data = read.data
  const total = data?.total ?? null
  const offset = (state.page - 1) * state.pageSize
  const empty = historyEmptyWords(filtersOn > 0)
  const emptyState = read.error && !data
    ? <ReadError thing="the stock sync history" error={read.error} shown={false} at={read.lastFetchedAt} onRetry={read.refetch} reading={read.loading} />
    : !data ? <span className={s.muted}>Reading…</span>
    : <EmptyState title={empty.title} description={empty.description} action={filtersOn ? <Button size="sm" onClick={() => set({ scope: '', field: '' })}>Clear filters</Button> : undefined} />

  return (
    <div className={s.historyTab}>
      <section className={s.chartLater} aria-label="Changes per day">
        <b>Changes per day</b>
        <span className={s.muted}>{CHART_LATER}</span>
      </section>
      {read.error && data && <ReadError thing="the stock sync history" error={read.error} shown at={read.lastFetchedAt} onRetry={read.refetch} reading={read.loading} />}
      <div className="nds-gridcard">
        <GridToolbar
          count={total == null ? 'Reading…' : `${total.toLocaleString('en')} ${total === 1 ? 'change' : 'changes'}`}
          right={phone ? undefined : <>
            <Button size="sm" onClick={() => setColsOpen(true)}>Columns</Button>
            <Button size="sm" heldReason={CSV_LATER}><Download size={13} aria-hidden /> Export CSV · Coming later</Button>
          </>}>
          <span className={s.toolRow}>
            {!phone && <Input size="sm" type="search" touch={phone} className={phone ? undefined : s.search} aria-label="Search History" disabled
              placeholder="Search SKU, product or item" title={SEARCH_LATER} leadingIcon={<Search size={13} aria-hidden />} />}
            <FilterBar layout="chips" dimensions={[scopeDim, fieldDim, actorDim, whenDim]} onClear={() => set({ scope: '', field: '' })} activeCount={filtersOn} />
          </span>
        </GridToolbar>
        <DataGrid<AuditRow> headerMenus={false} size="sm" columns={columns} rows={read.error && !data ? [] : data?.rows ?? []} rowKey={ROW_KEY}
          customizable storageKey={STORAGE_KEY} customizeOpen={colsOpen} onCustomizeOpenChange={setColsOpen} customizeTitle="Columns"
          emptyState={emptyState} />
        <GridSheetFooter
          count={total == null ? 'Reading…' : `${rangeWords(offset, state.pageSize, total)} changes · Columns you pick are kept`}
          hints={phone ? null : KEY_HINTS}
          touch={phone}
          pager={{
            page: state.page,
            pageCount: Math.max(1, Math.ceil((total ?? 0) / state.pageSize)),
            pageSize: state.pageSize,
            pageSizes: HISTORY_PAGE_SIZES,
            onPage: setPage,
            onPageSize: setPageSize,
          }}
        />
      </div>
      <p className={s.muted}>What committed, not what was asked. Excel rows name their listing, so History joins Excel and actions per listing.</p>
    </div>
  )
}
