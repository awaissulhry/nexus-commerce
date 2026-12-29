'use client'

/**
 * ISR v2 ST-14 — Stock sync › History (`?tab=history`, board S18; `/sync-control/history` opens it). The full audit,
 * server paged: When, Actor, Scope, Target, Field, Before, After, Why / source. 50 · 100 · 200 rows; the columns you pick
 * are kept (`stock.syncControl.history.columns`, the old page's key).
 *
 *   Chart    the changes of each of the last 14 days, for the filters without the days; a press on a day shows that day
 *   Filters  Scope, Field, Actor (several), When (from–to), and the search (the target or the reason): all on the server, in the address
 *   File     Export CSV: every change the filters match (10,000 at most), in the page's words
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Download, Search } from 'lucide-react'
import { DayBars } from '@/design-system/charts/day-bars'
import { EmptyState, useToast } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { GridSheetFooter, csvFileName, downloadCsv, toCsv, type KeyHint } from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Pill } from '@/design-system/primitives'
import { usePageKeys } from '@/lib/page-keys'
import { whenWords } from '../../_lib/whenWords'
import { rangeWords } from '../../_ui/AreaGridFooter'
import { ReadError } from '../../_ui/ReadError'
import { AUDIT_FILE_MAX, AUDIT_FILE_FULL, readAuditRows } from './syncApi'
import {
  HISTORY_FIELDS, HISTORY_FILE, actorOptions, actorWords, calendarDay, changeDays, historyEmptyWords, scopeWords, targetWords, valueWords,
  type AuditFacets, type AuditPage, type AuditRow,
} from './syncHistoryModel'
import { HISTORY_PAGE_SIZES, HISTORY_SCOPES, type HistoryScope, type SyncParams } from './syncParams'
import s from './sync.module.css'

const KEY_HINTS: KeyHint[] = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'r', label: 'Refresh' }]
const STORAGE_KEY = 'stock.syncControl.history.columns'
const ROW_KEY = (r: AuditRow) => r.id
const time = (iso: string) => whenWords(iso)

export interface SyncHistoryProps {
  read: { data: AuditPage | null; error: string | null; loading: boolean; lastFetchedAt: number | null; refetch: () => void }
  /** Who and each day; null while it is read. */
  facets: { data: AuditFacets | null; error: string | null }
  state: Pick<SyncParams, 'scope' | 'field' | 'actors' | 'from' | 'to' | 'hq' | 'page' | 'pageSize'>
  /** Change the filters (back to page 1). */
  set: (patch: Partial<Pick<SyncParams, 'scope' | 'field' | 'actors' | 'from' | 'to' | 'hq'>>) => void
  setPage: (page: number) => void
  setPageSize: (size: number) => void
  /** The page's "/" key goes here. */
  searchRef: RefObject<HTMLInputElement | null>
  phone?: boolean
}

export function SyncHistory({ read, facets, state, set, setPage, setPageSize, searchRef, phone }: SyncHistoryProps) {
  const { toast } = useToast()
  const [colsOpen, setColsOpen] = useState(false)
  const [filing, setFiling] = useState(false)
  // The search box: typed now, in the address a moment later.
  const [draft, setDraft] = useState(state.hq)
  const setRef = useRef(set)
  setRef.current = set
  useEffect(() => { setDraft(state.hq) }, [state.hq])
  useEffect(() => {
    if (draft.trim() === state.hq) return
    const t = window.setTimeout(() => setRef.current({ hq: draft.trim() }), 300)
    return () => window.clearTimeout(t)
  }, [draft, state.hq])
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
  const people = useMemo(() => actorOptions(facets.data?.people ?? [], state.actors), [facets.data, state.actors])
  const actorDim: FilterDimension = {
    key: 'actor', label: 'Actor', kind: 'multiselect', searchable: true, value: state.actors, onChange: (v) => set({ actors: v }), options: people,
    heldReason: people.length ? null : facets.data ? 'Nobody changed anything yet.' : facets.error ? 'The names could not be read. Press Refresh.' : 'Reading who made changes…',
  }
  const whenDim: FilterDimension = { key: 'when', label: 'When', kind: 'dateRange', from: state.from, to: state.to, onChange: (from, to) => set({ from, to }) }
  const filtersOn = [state.scope, state.field, state.actors.length, state.from || state.to, state.hq].filter(Boolean).length
  const clearAll = () => { setDraft(''); set({ scope: '', field: '', actors: [], from: '', to: '', hq: '' }) }
  usePageKeys(phone ? null : KEY_HINTS)

  const data = read.data
  const total = data?.total ?? null
  const offset = (state.page - 1) * state.pageSize
  const empty = historyEmptyWords(filtersOn > 0)
  const emptyState = read.error && !data
    ? <ReadError thing="the stock sync history" error={read.error} shown={false} at={read.lastFetchedAt} onRetry={read.refetch} reading={read.loading} />
    : !data ? <span className={s.muted}>Reading…</span>
    : <EmptyState title={empty.title} description={empty.description} action={filtersOn ? <Button size="sm" onClick={clearAll}>Clear filters</Button> : undefined} />

  const days = facets.data ? changeDays(facets.data.days) : null
  const changes = days?.reduce((sum, d) => sum + d.value, 0) ?? 0
  const oneDay = state.from && state.from === state.to ? state.from : null
  const file = async () => {
    setFiling(true)
    try {
      const rows = await readAuditRows(state)
      downloadCsv(csvFileName('stock-sync-history', { filtered: filtersOn > 0 }), toCsv(rows, HISTORY_FILE))
    } catch (e) {
      toast(`The file did not come: ${e instanceof Error ? e.message : String(e)}`, 'danger')
    } finally { setFiling(false) }
  }
  const fileHeld = filing ? 'Preparing the file…' : total == null ? 'Reading…' : total === 0 ? 'No rows to export' : total > AUDIT_FILE_MAX ? AUDIT_FILE_FULL : null

  return (
    <div className={s.historyTab}>
      <section className={s.dayChart} aria-label="Changes per day">
        <b>Changes per day · 14 days</b>
        {days && changes > 0
          ? <DayBars label={`Changes per day, ${changes.toLocaleString('en-GB')} in 14 days`} days={days} height={phone ? 48 : 56} start={calendarDay(days[0]!.id)} end="Today"
              active={oneDay} onPick={(day) => set({ from: day ?? '', to: day ?? '' })} />
          : <span className={s.muted}>{days ? 'No change in the last 14 days for these filters.' : facets.error ? 'The days could not be read. Press Refresh.' : 'Reading…'}</span>}
      </section>
      {read.error && data && <ReadError thing="the stock sync history" error={read.error} shown at={read.lastFetchedAt} onRetry={read.refetch} reading={read.loading} />}
      <div className="nds-gridcard">
        <GridToolbar
          count={phone ? undefined : total == null ? 'Reading…' : `${total.toLocaleString('en')} ${total === 1 ? 'change' : 'changes'}`}
          right={phone ? undefined : <>
            <Button size="sm" onClick={() => setColsOpen(true)}>Columns</Button>
            <Button size="sm" heldReason={fileHeld} onClick={() => void file()}><Download size={13} aria-hidden /> Export CSV</Button>
          </>}>
          <span className={s.toolRow}>
            <Input ref={searchRef} size="sm" type="search" touch={phone} className={phone ? s.phoneSearch : s.search} aria-label="Search the target or the reason"
              placeholder={phone ? 'Search' : 'Search SKU, item or reason'} leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
            <FilterBar layout="chips" dimensions={[scopeDim, fieldDim, actorDim, whenDim]} onClear={clearAll} activeCount={filtersOn} />
          </span>
        </GridToolbar>
        <DataGrid<AuditRow> headerMenus={false} size="sm" columns={columns} rows={read.error && !data ? [] : data?.rows ?? []} rowKey={ROW_KEY}
          customizable storageKey={STORAGE_KEY} customizeOpen={colsOpen} onCustomizeOpenChange={setColsOpen} customizeTitle="Columns"
          emptyState={emptyState} />
        <GridSheetFooter
          count={total == null ? 'Reading…' : `${rangeWords(offset, state.pageSize, total)} changes${phone ? '' : ' · Columns you pick are kept'}`}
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
