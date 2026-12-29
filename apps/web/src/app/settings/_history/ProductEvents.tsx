'use client'

/** What products went through, as the shop wrote it down: made, changed, photos, sent, arrived, published. Nothing here can be undone: the change itself stands under "All changes". */
import { useMemo, useRef } from 'react'
import { Search } from 'lucide-react'
import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, NexusGrid, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, FilterChip, Input, Pill, Skeleton } from '@/design-system/primitives'
import { query, useRead } from '../../channels/_lib/api'
import type { EventRow, EventsPage } from '../../channels/_lib/types'
import { clock, count, dayWords, plural } from '../../channels/_lib/words'
import { AreaGridFooter } from '../../fulfillment/_ui/AreaGridFooter'
import { Thing } from './Thing'
import { useSheetQuery } from './useSheetQuery'
import s from './history.module.css'

type C = ICellRendererParams<EventRow>
const TONE = { plain: 'neutral', good: 'success', bad: 'danger' } as const
const CHIPS = 6, LOADING = { label: 'Reading the events' }, ROW_ID = (p: { data: EventRow }) => p.data.id
export function ProductEvents() {
  const narrow = useNarrow(), sheet = useSheetQuery()
  const type = sheet.get('type'), days = sheet.get('days')
  const read = useRead<EventsPage>(query('/change-history/events', { type, q: sheet.get('q'), days: days === 'all' ? 730 : days || 7, page: sheet.page, pageSize: sheet.size }), 60_000)
  const last = useRef<EventsPage | null>(null)
  if (read.data) last.current = read.data
  const page = read.data ?? (read.error ? null : last.current), rows = page?.rows ?? [], total = page?.total ?? null
  const cols = useMemo<ColDef<EventRow>[]>(() => [
    { colId: 'thing', headerName: 'What', flex: 1.2, minWidth: 220, sortable: false, cellRenderer: ({ data }: C) => data && <Thing kind="product" photo={data.photo} title={data.title} detail={data.detail} href={data.href} /> },
    { colId: 'event', headerName: 'What happened', width: 210, sortable: false, cellRenderer: ({ data }: C) => data && <Pill tone={TONE[data.tone]} dot size="sm">{data.words}</Pill> },
    { colId: 'facts', headerName: 'Details', flex: 1.2, minWidth: 200, sortable: false, cellRenderer: ({ data }: C) => { const words = data?.facts.map((f) => `${f.label}: ${f.value}`).join(' · '); return <span className={s.facts} title={words}>{words}</span> } },
    { colId: 'who', headerName: 'Who', width: 150, sortable: false, valueGetter: (p) => p.data?.who?.name ?? 'Nexus' },
    { colId: 'when', headerName: 'When', width: 104, sortable: false, cellRenderer: ({ data }: C) => { if (!data) return null; const at = new Date(data.at); return <span className={s.two}><span>{clock(at)}</span><small>{dayWords(at, new Date())}</small></span> } },
  ], [])
  const dims: FilterDimension[] = [
    { key: 'type', label: 'What happened', kind: 'listbox', placeholder: 'Everything', options: [{ value: '', label: 'Everything' }, ...(page?.counts ?? []).map((c) => ({ value: c.type, label: c.words, count: c.count }))], value: type, onChange: (v) => sheet.go({ type: v }) },
    { key: 'days', label: 'Day', kind: 'listbox', options: [{ value: '1', label: 'Today and yesterday' }, { value: '', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: 'all', label: 'All, 2 years' }], value: days, onChange: (v) => sheet.go({ days: v }) },
  ]
  const active = [type, days, sheet.get('q')].filter(Boolean).length
  const clear = () => { sheet.setWords(''); sheet.go({ type: '', days: '', q: '' }) }
  const search = <Input size="sm" type="search" aria-label="Search the events" placeholder="Product, SKU or file" leadingIcon={<Search size={13} aria-hidden />} value={sheet.words} onChange={(e) => sheet.setWords(e.target.value)} />, bar = <FilterBar layout="chips" dimensions={dims} activeCount={active} onClear={clear} />
  const footer = <AreaGridFooter offset={(sheet.page - 1) * sheet.size} pageSize={sheet.size} total={total} onPage={sheet.onPage} onPageSize={sheet.onSize} hints={null} />
  const failedRead = read.error && !page && <div className={s.state}><Banner tone="danger" title="The events could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner></div>
  const nothing = { title: active ? 'No event fits' : 'Nothing in the last 7 days', ...(active ? { action: { label: 'Clear', onClick: clear } } : {}) }
  return (
    <GridDensityProvider value="compact">
      <div className={s.chips} role="group" aria-label="What happened">
        <FilterChip pressed={!type} count={page ? count(page.counts.reduce((n, c) => n + c.count, 0)) : undefined} onClick={() => sheet.go({ type: '' })}>All</FilterChip>
        {page?.counts.slice(0, CHIPS).map((c) => <FilterChip key={c.type} pressed={type === c.type} count={count(c.count)} onClick={() => sheet.go({ type: c.type })}>{c.words}</FilterChip>)}
      </div>
      {narrow ? <><div className={s.phoneTools}>{search}{bar}</div>{failedRead || (!page ? <div className={s.state}><Skeleton height={300} /></div> : rows.length === 0 ? <div className={s.state}><EmptyState title={nothing.title} /></div> : <><GridCardList<EventRow> label="Product events" rows={rows} rowId={(r) => r.id} columns={cols} />{footer}</>)}</> : (
        <div className={s.sheet}>
          <GridCard className={s.card} toolbar={<GridToolbar count={<b className={s.count}>{total === null ? 'Reading…' : plural(total, 'event')}{read.error && page && <span role="alert"> · could not refresh, from {clock(new Date(read.at!))}</span>}</b>}><span className={s.search}>{search}</span>{bar}</GridToolbar>} footer={footer}>
            {failedRead || <NexusGrid<EventRow> rowData={rows} columnDefs={cols} getRowId={ROW_ID} density="compact" rows="two-line" fill loading={!page} loadingOverlayComponent={GridLoadingOverlay} loadingOverlayComponentParams={LOADING} noRowsOverlayComponent={GridNoRowsOverlay} noRowsOverlayComponentParams={nothing} />}
          </GridCard>
        </div>
      )}
    </GridDensityProvider>
  )
}
