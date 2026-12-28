'use client'

/**
 * Stock › Amazon FBA › FBA vs Nexus (`?view=recon`): the SKUs that Amazon counts differently from what we sent. Read only.
 *
 *   two sentences   which of our shipments were compared · how Amazon's own book stands (off, never read, read last night)
 *   sheet           Product · We sent · Amazon received · Difference · Shipments (each with its send, and the claim) · Amazon's
 *                   own book; search, the kind of difference, Export CSV (the page's rows); filtered and paged by the server
 *   phone           the DS card list
 *
 * Our own sends answer always; Amazon's book only when its nightly read is on, or has left rows.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Scale, Search } from 'lucide-react'
import { DetailPopover, EmptyState } from '@/design-system/components'
import { GridCard, GridLoadingOverlay, GridSearchSlot, IdentityCell, NexusGrid, SkuTag, csvFileName, downloadCsv, numericColumn, toCsv, type ColDef, type ICellRendererParams, type NexusGridProps } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { outboundHref } from '../../outbound/_lib/outboundRoutes'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ReadError } from '../../_ui/ReadError'
import {
  bookCell, bookParts, bookWords, compareCsv, compareEmpty, compareUrl, differenceParts, sendsWords, shipmentState, shipmentWords, stateOptions, type CompareAnswer, type CompareRow, type CompareShipment,
} from './fbaMore'
import { COMPARE_STATES, n, type FbaParams } from './fbaModel'
import s from './amazonFba.module.css'

const key = (r: CompareRow) => r.productId ?? r.sku
const ROW_ID: NonNullable<NexusGridProps<CompareRow>['getRowId']> = (p) => key(p.data)
export const sendHref = (planId: string) => outboundHref('fbaShipments', { view: 'shipments', plan: planId })

type Cell = ICellRendererParams<CompareRow, unknown, { hrefOf: (sku: string) => string }>

export const ProductCell = memo(function ProductCell({ data, context }: Cell) {
  if (!data) return null
  const title = data.productId ? <Link href={context.hrefOf(data.sku)} className="nds-cell-title-link" scroll={false}>{data.name ?? data.sku}</Link> : 'Not a product in Nexus'
  return <IdentityCell image={data.imageUrl} title={title} sub={<><SkuTag>{data.sku}</SkuTag>{data.variant && <span className={s.variant}>· {data.variant}</span>}</>} />
})

/** The worst first, as a tag; the rest under it. */
export function Difference({ data }: { data?: Pick<CompareRow, 'missing' | 'counting' | 'more'> }) {
  const [first, ...rest] = data ? differenceParts(data) : []
  if (!first) return <span className={s.none}>—</span>
  return <IdentityCell noImage title={<Tag tone={first.tone}>{first.words}</Tag>} sub={rest.length ? rest.map((p) => p.words).join(' · ') : undefined} />
}

export function Book({ data }: { data?: Pick<CompareRow, 'book'> }) {
  const parts = bookParts(data?.book ?? null)
  if (!parts.length) return <span className={s.none}>—</span>
  return <IdentityCell noImage title={<span className={s.plain}>{parts.slice(0, 2).join(', ')}</span>} sub={parts.length > 2 ? parts.slice(2).join(', ') : undefined} />
}

function ShipmentLine({ x }: { x: CompareShipment }) {
  const words = shipmentWords(x)
  return <span className={s.shipmentLine}>{x.planId ? <Link href={sendHref(x.planId)} className="nds-cell-title-link">{words}</Link> : <span>{words}</span>}<span className={s.sub}>{shipmentState(x)}</span></span>
}

/** The first shipment, the rest behind "+n more" (hover, click or Enter). */
export function Shipments({ list }: { list: readonly CompareShipment[] }) {
  const [first, ...rest] = list
  if (!first) return <span className={s.none}>—</span>
  return (
    <span className={s.shipments}>
      <ShipmentLine x={first} />
      {rest.length > 0 && (
        <span className={s.more} onClick={(e) => e.stopPropagation()}>
          <DetailPopover trigger={`+${rest.length} more`} triggerLabel={`Show all ${list.length} shipments`} label={`All ${list.length} shipments`} panelClassName="nds-detailpop-scroll">
            <div className="nds-detailpop-h">{list.length} shipments</div>
            <ul className="nds-detailpop-list">{list.map((x) => <li key={x.id} className="nds-detailpop-item"><ShipmentLine x={x} /></li>)}</ul>
          </DetailPopover>
        </span>
      )}
    </span>
  )
}

const COLUMNS: ColDef<CompareRow>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, valueGetter: (p) => p.data?.sku ?? '', minWidth: 210, flex: 1 },
  { colId: 'sent', headerName: 'We sent', valueGetter: (p) => p.data?.sent, width: 92, ...numericColumn },
  { colId: 'received', headerName: 'Amazon received', valueGetter: (p) => p.data?.received, width: 134, ...numericColumn },
  { colId: 'difference', headerName: 'Difference', valueGetter: (p) => (p.data ? differenceParts(p.data).map((x) => x.words).join(', ') : ''), cellRenderer: Difference, minWidth: 156, flex: 0.5 },
  { colId: 'shipments', headerName: 'Shipments', valueGetter: (p) => p.data?.shipments[0]?.number ?? '', cellRenderer: (p: Cell) => (p.data ? <Shipments list={p.data.shipments} /> : null), minWidth: 316, flex: 1.3 },
  { colId: 'book', headerName: 'Amazon’s own book', valueGetter: (p) => bookCell(p.data?.book ?? null) ?? '—', cellRenderer: Book, minWidth: 186, flex: 0.6 },
]
const DEFAULT_COLDEF: ColDef<CompareRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }
const CARD_COLUMNS: ColDef<CompareRow>[] = [{ colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.name ?? p.data?.sku ?? '' }, { colId: 'numbers', headerName: 'Numbers' }, { colId: 'shipments', headerName: 'Shipments' }]
const CARD_FIELDS = {
  numbers: { role: 'subtitle' as const, draw: (r: CompareRow) => <><SkuTag>{r.sku}</SkuTag> We sent {n(r.sent)}, Amazon received {n(r.received)}: <b>{differenceParts(r).map((p) => p.words).join(', ') || 'no difference in the shipments'}</b>.{bookCell(r.book) ? ` Amazon’s book: ${bookCell(r.book)}` : ''}</> },
  shipments: { role: 'subtitle' as const, draw: (r: CompareRow) => (r.shipments.length ? <Shipments list={r.shipments} /> : null) },
}

export function CompareLead({ answer }: { answer: CompareAnswer | null }) {
  return <p className={s.muted} role="status">{answer ? <>{sendsWords(answer)}<br />{bookWords(answer)}</> : <>Comparing…<br />&nbsp;</>}</p>
}

export function CompareView({ state, setState, phone, productHref, onRowClicked }: {
  state: FbaParams
  setState: (update: (q: FbaParams) => FbaParams) => void
  phone: boolean
  productHref: (sku: string) => string
  onRowClicked: (sku: string) => void
}) {
  const read = useAreaLive<CompareAnswer>({ url: compareUrl(state), stream: 'none', intervalMs: 300_000 })
  const kept = useRef<CompareAnswer | null>(null)
  if (read.data) kept.current = read.data
  const answer = read.data
  const head = answer ?? kept.current
  const rows = answer?.rows ?? []
  const on = (state.q ? 1 : 0) + (state.state ? 1 : 0)
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === state.q) return
    const timer = window.setTimeout(() => setState((q) => ({ ...q, q: draft.trim(), page: 1 })), 300)
    return () => window.clearTimeout(timer)
  }, [draft, state.q, setState])
  const clear = () => { setDraft(''); setState((q) => ({ ...q, q: '', state: null, page: 1 })) }
  const context = useMemo(() => ({ hrefOf: productHref }), [productHref])
  const openRow = useCallback<NonNullable<NexusGridProps<CompareRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (!target?.closest?.('a, button') && e.data?.productId) onRowClicked(e.data.sku)
  }, [onRowClicked])

  const dimensions: FilterDimension[] = [{ key: 'state', label: 'Difference', kind: 'listbox', options: stateOptions(head?.counts ?? null), value: state.state ?? '', onChange: (v) => setState((q) => ({ ...q, state: COMPARE_STATES.find((x) => x === v) ?? null, page: 1 })) }]
  const input = <Input type="search" size="sm" touch={phone} fieldClassName={phone ? s.phoneSearch : undefined} aria-label="Search a SKU, a product or a shipment" placeholder="SKU, product or FBA15…" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
  const filterBar = <FilterBar layout="chips" dimensions={dimensions} onClear={clear} activeCount={on} />
  // A filter pressed: the old number stays until the new one is there, and one or many take the same room.
  const count = head ? <><b>{n(head.total)}</b> <SteadyWords now={head.total === 1 ? 'SKU differs' : 'SKUs differ'} all={['SKU differs', 'SKUs differ']} /></> : 'SKUs that differ'
  const empty = answer && !rows.length ? compareEmpty(answer, state) : null
  const failed = read.readFailed ? <ReadError thing="the comparison" error={read.error ?? 'Nexus did not answer.'} shown={false} onRetry={read.refresh} reading={read.loading} /> : null
  const emptyCard = empty && <EmptyState icon={<Scale size={20} aria-hidden />} title={empty.title} description={empty.text} action={on ? <Button size="sm" onClick={clear}>Clear filters</Button> : undefined} />
  const footer = (
    <AreaGridFooter offset={((answer?.page ?? state.page) - 1) * state.pageSize} pageSize={state.pageSize} total={answer ? answer.total : null}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))} onPageSize={(pageSize) => setState((q) => ({ ...q, pageSize, page: 1 }))} hints={null} />
  )
  return (
    <section className={s.section} aria-labelledby="fba-recon">
      <h2 id="fba-recon" className={s.sectionHead}>What we sent against what Amazon counts</h2>
      <CompareLead answer={head} />
      {phone ? (
        <>
          <GridCardList<CompareRow> touch label="FBA vs Nexus" rows={failed ? [] : answer ? rows : null} rowId={key} columns={CARD_COLUMNS} fields={CARD_FIELDS} hrefOf={(r) => (r.productId ? productHref(r.sku) : null)} linkAs={Link} count={count} search={input} tools={filterBar} state={failed ?? emptyCard} />
          {answer && footer}
        </>
      ) : (
        <GridCard
          toolbar={(
            <GridToolbar count={count} right={<Button size="sm" heldReason={rows.length ? null : 'No rows to export'} onClick={() => downloadCsv(csvFileName('fba-vs-nexus', { filtered: on > 0 }), toCsv(rows, compareCsv()))}>Export CSV</Button>}>
              <GridSearchSlot>{input}</GridSearchSlot>
              {filterBar}
            </GridToolbar>
          )}
          footer={footer}
        >
          {failed || emptyCard ? <div className={s.emptyCentre}>{failed ?? emptyCard}</div> : !answer ? <GridLoadingOverlay rows={6} /> : (
            <NexusGrid<CompareRow> domLayout="autoHeight" rows="two-line" density="compact" rowData={rows} getRowId={ROW_ID} columnDefs={COLUMNS} defaultColDef={DEFAULT_COLDEF} context={context} suppressCellFocus={false}
              onRowClicked={openRow} />
          )}
        </GridCard>
      )}
    </section>
  )
}
