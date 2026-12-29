'use client'

import { useCallback, useMemo, useRef } from 'react'
import { Bot, Search, Undo2, UserRound, Workflow, Zap } from 'lucide-react'
import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { ChangeValue, GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, NexusGrid, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, FilterChip, Input, Skeleton, Tag } from '@/design-system/primitives'
import { query, useRead } from '../../channels/_lib/api'
import type { HistoryKind, HistoryPage as Page, HistoryRow, Who } from '../../channels/_lib/types'
import { changeLine, clock, count, dayWords, plural } from '../../channels/_lib/words'
import { useUndoChange } from '../../channels/_parts/UndoAsk'
import { AreaGridFooter } from '../../fulfillment/_ui/AreaGridFooter'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { Thing } from './Thing'
import { useSheetQuery } from './useSheetQuery'
import { changesAsk } from './changesAsk'
import s from './history.module.css'

const BY: Record<Who['kind'], typeof Zap> = { person: UserRound, rule: Workflow, claude: Bot, order: Zap, nexus: Zap }
const KINDS: ReadonlyArray<[HistoryKind, string]> = [['prices', 'Prices'], ['stock', 'Stock'], ['texts', 'Texts and photos'], ['listings', 'Listings'], ['orders', 'Orders'], ['settings', 'Settings'], ['channels', 'Channels'], ['ads', 'Advertising'], ['other', 'Other']]
const CHANNELS: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }
const LOADING = { label: 'Reading the changes' }, ROW_ID = (p: { data: HistoryRow }) => p.data.id
type C = ICellRendererParams<HistoryRow>

/** The first change in one line, cut with dots; the rest is counted, and the pointer shows all of it. */
function Before({ changes }: { changes: HistoryRow['changes'] }) {
  const lines = changes.map((c) => ({ ...changeLine(c), ...(c.unknownBefore ? { from: 'not kept' } : {}) }))
  return <span className={s.before} title={lines.map((l) => `${l.label}: ${l.from ?? 'nothing'} → ${l.to ?? 'nothing'}`).join('\n')}><ChangeValue compact changes={lines.slice(0, 1)} more={lines.length - 1 || undefined} /></span>
}

export function Changes({ only }: { only: HistoryKind | null }) {
  const narrow = useNarrow(), sheet = useSheetQuery()
  const { done, failed } = useUndo()
  const kind = only ?? sheet.get('kind'), person = sheet.get('person'), days = sheet.get('days'), channel = sheet.get('channel'), product = sheet.get('product')
  const read = useRead<Page>(query('/change-history', { ...changesAsk(sheet.get, only ?? null), page: sheet.page, pageSize: sheet.size }), 60_000)
  const people = useRead<{ people: Array<{ id: string; name: string }> }>('/change-history/people')
  const reload = useCallback(() => void read.reload(), [read])
  const turn = useUndoChange({ onDone: (_id, words) => { done(words); reload() }, onFailed: (words) => { if (words) failed(words); reload() } })
  const last = useRef<Page | null>(null)
  if (read.data) last.current = read.data
  const page = read.data ?? (read.error ? null : last.current), rows = page?.rows ?? [], total = page?.total ?? null
  const { busy, undo } = turn

  const cols = useMemo<ColDef<HistoryRow>[]>(() => [
    { colId: 'thing', headerName: 'What', flex: 1.2, minWidth: 220, sortable: false, cellRenderer: ({ data }: C) => data && <Thing {...data} /> },
    { colId: 'change', headerName: 'Before and after', flex: 1.1, minWidth: 200, sortable: false, cellRenderer: ({ data }: C) => data && (data.changes.length === 0 ? <span className={s.no}>{data.hidden ? 'You may not see this value' : 'Nothing to show'}</span> : data.changes[0].from === null && data.changes[0].to === null ? data.changes[0].label
      : <Before changes={data.changes} />) },
    { colId: 'who', headerName: 'Who', flex: 0.8, minWidth: 160, sortable: false, cellRenderer: ({ data }: C) => { if (!data) return null; const Icon = BY[data.who.kind]; return <span className={s.who} title={data.who.name}><Icon size={14} aria-hidden /> <span>{data.who.name}</span></span> } },
    { colId: 'when', headerName: 'When', width: 104, sortable: false, cellRenderer: ({ data }: C) => { if (!data) return null; const at = new Date(data.at); return <span className={s.two}><span>{clock(at)}</span><small>{dayWords(at, new Date())}</small></span> } },
    { colId: 'undo', headerName: 'Undo', width: 232, sortable: false, cellRenderer: ({ data }: C) => {
      if (!data) return null
      if (data.undo.done) return <Tag tone="success">{data.undo.words}</Tag>
      return data.undo.can ? <Button size="sm" heldReason={busy === data.id ? 'One moment…' : null} aria-label={`Undo: ${data.title}, ${data.changes[0]?.label ?? ''}`} onClick={() => void undo(data.id)}><Undo2 size={12} aria-hidden /> {data.undo.label ?? 'Undo'}</Button> : <span className={s.no} title={data.undo.words ?? undefined}>{data.undo.words}</span>
    } },
  ], [busy, undo])
  const dims: FilterDimension[] = [
    { key: 'person', label: 'Person', kind: 'listbox', placeholder: 'Everybody', options: [{ value: '', label: 'Everybody' }, ...(people.data?.people ?? []).map((p) => ({ value: p.id, label: p.name }))], value: person, onChange: (v) => sheet.go({ person: v }) },
    { key: 'channel', label: 'Channel', kind: 'listbox', placeholder: 'All', options: [{ value: '', label: 'All channels' }, ...Object.entries(CHANNELS).map(([value, label]) => ({ value, label }))], value: channel, onChange: (v) => sheet.go({ channel: v }) },
    { key: 'days', label: 'Day', kind: 'listbox', options: [{ value: '1', label: 'Today and yesterday' }, { value: '', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: 'all', label: 'All, 2 years' }], value: days, onChange: (v) => sheet.go({ days: v }) },
  ]
  const active = [person, channel, days, sheet.get('q'), product, only ? '' : kind].filter(Boolean).length
  const clear = () => { sheet.setWords(''); sheet.go({ person: '', channel: '', days: '', q: '', product: '', ...(only ? {} : { kind: '' }) }) }
  const bar = <FilterBar layout="chips" dimensions={dims} activeCount={active} onClear={clear} />
  const search = <Input size="sm" type="search" aria-label="Search the changes" placeholder="Product, SKU, order or setting" leadingIcon={<Search size={13} aria-hidden />} value={sheet.words} onChange={(e) => sheet.setWords(e.target.value)} />
  const footer = <AreaGridFooter offset={(sheet.page - 1) * sheet.size} pageSize={sheet.size} total={total} onPage={sheet.onPage} onPageSize={sheet.onSize} hints={null} />
  const nothing = { title: active ? 'No change fits' : 'No change in the last 7 days', ...(active ? { action: { label: 'Clear', onClick: clear } } : { action: { label: 'Look at all', onClick: () => sheet.go({ days: 'all' }) } }) }
  // A read that fails again keeps the rows of before; the count says how old they are.
  const failedRead = read.error && !page && <div className={s.state}><Banner tone="danger" title="The changes could not be read" action={<Button size="sm" onClick={reload}>Try again</Button>}>{read.at ? `Last good read ${clock(new Date(read.at))}. ` : ''}{read.error}</Banner></div>
  return (
    <GridDensityProvider value="compact">
      {!only && (
        <div className={s.chips} role="group" aria-label="Kind of change">
          <FilterChip pressed={!kind} count={page ? count(page.counts.all) : undefined} onClick={() => sheet.go({ kind: '' })}>All</FilterChip>
          {KINDS.filter(([k]) => !page || page.counts[k] > 0 || kind === k).map(([k, label]) => <FilterChip key={k} pressed={kind === k} count={page ? count(page.counts[k]) : undefined} onClick={() => sheet.go({ kind: k })}>{label}</FilterChip>)}
        </div>
      )}
      {narrow ? <><div className={s.phoneTools}>{search}{bar}</div>{failedRead || (!page ? <div className={s.state}><Skeleton height={300} /></div> : rows.length === 0 ? <div className={s.state}><EmptyState title={nothing.title} action={<Button onClick={nothing.action.onClick}>{nothing.action.label}</Button>} /></div> : <><GridCardList<HistoryRow> label="Changes" rows={rows} rowId={(r) => r.id} columns={cols} />{footer}</>)}</> : (
        <div className={s.sheet}>
          <GridCard className={s.card} toolbar={<GridToolbar count={<b className={s.count}>{total === null ? 'Reading…' : plural(total, 'change')}{read.error && page && <span role="alert"> · could not refresh, from {clock(new Date(read.at!))}</span>}</b>}><span className={s.search}>{search}</span>{bar}</GridToolbar>} footer={footer}>
            {failedRead || <NexusGrid<HistoryRow> rowData={rows} columnDefs={cols} getRowId={ROW_ID} density="compact" rows="two-line" fill loading={!page} loadingOverlayComponent={GridLoadingOverlay} loadingOverlayComponentParams={LOADING} noRowsOverlayComponent={GridNoRowsOverlay} noRowsOverlayComponentParams={nothing} />}
          </GridCard>
        </div>
      )}
      {turn.window}
    </GridDensityProvider>
  )
}
