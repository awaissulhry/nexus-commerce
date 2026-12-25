'use client'

/**
 * ISR v2 ST-8 — the Counts sheet's columns (board S07, table rules wave 1): Count (chevron = its first
 * 50 lines, read when opened; name → the count, "12 lines") · Location · Lines (applied ·
 * counted · ignored · open as one bar with its words) · Booked (net units the applied lines moved, from the ledger) ·
 * Status · Last step · the row's one button (Continue an open count, Start a draft, Open the rest).
 * And the due list's columns: Product (→ the product window) · ABC · Every · Last counted · Overdue · On hand.
 */
import { memo, type RefObject } from 'react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { IdentityCell, SkuTag, numericColumn, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import type { ChildRowsControl } from '../../_ui/table/useChildRows'
import { day, lineCountWords, signed, type CountRow, type DueRow } from './countsModel'
import s from './counts.module.css'

export interface CountsGridContext {
  tree: ChildRowsControl<CountRow>
  productHref: (sku: string) => string
  countHref: (id: string) => string
  /** Why Start cannot run (permission, a write running); null = it can. */
  held: string | null
  onStart: (row: CountRow) => void
}

type Cell = ICellRendererParams<CountRow, unknown, { ref: RefObject<CountsGridContext> }>

export function LinesBar({ row, small }: { row: Pick<CountRow, 'mix'>; small?: boolean }) {
  const m = row.mix
  const words = <><b>{m.applied}</b> applied · {m.counted} counted · {m.ignored} ignored{m.open ? <> · <b>{m.open}</b> open</> : null}</>
  return (
    <StageBar
      variant="meter"
      size={small ? 'sm' : 'md'}
      label="Lines"
      max={Math.max(1, m.total)}
      segments={[
        { id: 'applied', label: 'applied', value: m.applied, tone: 'good' },
        { id: 'counted', label: 'counted', value: m.counted, tone: 'cat-1' },
        { id: 'ignored', label: 'ignored', value: m.ignored, tone: 'neutral' },
      ]}
      words={words}
      wordsText={`${m.applied} applied, ${m.counted} counted, ${m.ignored} ignored, ${m.open} open`}
    />
  )
}

/** A row under a count carries the count's id before the "~". */
export const countIdOf = (r: Pick<CountRow, 'id'>): string => r.id.split('~')[0]

const NameCell = memo(function NameCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (data.line) {
    return (
      <RowIdentity tree={ctx.tree} row={data} image={data.line.thumbnailUrl} sku={data.line.sku}
        title={<Link href={ctx.productHref(data.line.sku)} className="nds-cell-title-link" scroll={false} title={`Open ${data.name}`} onClick={(e) => e.stopPropagation()}>{data.name}</Link>} />
    )
  }
  if (data.more) return <RowIdentity tree={ctx.tree} row={data} noPhoto title={<Link href={ctx.countHref(countIdOf(data))} className="nds-cell-title-link" onClick={(e) => e.stopPropagation()}>Open the count</Link>} sub={data.name} />
  return (
    <RowIdentity tree={ctx.tree} row={data} noPhoto
      title={<Link href={ctx.countHref(data.id)} className="nds-cell-title-link" title={data.name} onClick={(e) => e.stopPropagation()}>{data.name}</Link>}
      sub={`${data.lines} ${data.lines === 1 ? 'line' : 'lines'}`} />
  )
})

const LinesCell = memo(function LinesCell({ data }: Cell) {
  if (!data || data.more) return null
  if (data.line) return <span>{lineCountWords(data.line)}</span>
  return <span className={s.linesCell}><LinesBar row={data} small /></span>
})

export function BookedWords({ booked, open }: { booked: number | null | undefined; open?: boolean }) {
  if (booked == null) return <span className={s.muted} title="Older than the ledger read: open the count for its movements">—</span>
  if (booked === 0) return <span className={s.muted} title={open ? 'Nothing applied yet' : 'Nothing booked'}>—</span>
  return <span className={booked < 0 ? s.out : s.in}>{signed(booked)}</span>
}

const BookedCell = memo(function BookedCell({ data }: Cell) {
  if (!data || data.more) return null
  return <BookedWords booked={data.booked} open={data.open} />
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data || data.more) return null
  return <Tag tone={data.statusTone}>{data.statusWords}</Tag>
})

const ActionCell = memo(function ActionCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx || data.line || data.more) return null
  if (data.status === 'IN_PROGRESS') return <Button asChild size="sm" variant="primary"><Link href={ctx.countHref(data.id)} onClick={(e) => e.stopPropagation()}>Continue</Link></Button>
  if (data.status === 'DRAFT') return <Button size="sm" heldReason={ctx.held} onClick={(e) => { e.stopPropagation(); ctx.onStart(data) }} aria-label={`Start ${data.name} at ${data.locationCode}`}>Start</Button>
  return <Button asChild size="sm" variant="quiet"><Link href={ctx.countHref(data.id)} onClick={(e) => e.stopPropagation()}>Open</Link></Button>
})

export const COUNTS_COLUMNS: ColDef<CountRow>[] = [
  { colId: 'name', headerName: 'Count', cellRenderer: NameCell, width: 240, lockVisible: true, pinned: 'left' },
  { colId: 'location', headerName: 'Location', valueGetter: (p) => (p.data?.line || p.data?.more ? '' : p.data?.locationCode), width: 110 },
  { colId: 'lines', headerName: 'Lines', cellRenderer: LinesCell, minWidth: 256, flex: 1 },
  { colId: 'booked', headerName: 'Booked', cellRenderer: BookedCell, width: 76, ...numericColumn },
  { colId: 'status', headerName: 'Status', cellRenderer: StatusCell, width: 116 },
  { colId: 'lastStep', headerName: 'Last step', valueGetter: (p) => (p.data?.more ? '' : p.data?.lastStep), minWidth: 200, flex: 1, tooltipValueGetter: (p) => p.data?.lastStep },
  { colId: 'action', headerName: '', cellRenderer: ActionCell, width: 116, lockVisible: true, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]

export const COUNTS_DEFAULT_COLDEF: ColDef<CountRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }
export const COUNTS_COLUMN_SPECS = COUNTS_COLUMNS.map((c) => ({ key: c.colId as string, label: (c.headerName as string) || 'Action', locked: c.colId === 'name' || c.colId === 'action' }))
export const COUNTS_DEFAULT_VISIBLE = COUNTS_COLUMN_SPECS.map((c) => c.key)

// ── The due list ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface DueRowView extends DueRow { title: string; thumbnailUrl: string | null }
export interface DueGridContext { productHref: (sku: string) => string; abcHref: (sku: string) => string }
type DueCell = ICellRendererParams<DueRowView, unknown, { ref: RefObject<DueGridContext> }>

const DueProductCell = memo(function DueProductCell({ data, context }: DueCell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const title = <Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false} title={`Opens the product window (?product=${data.sku})`}>{data.title}</Link>
  return <IdentityCell image={data.thumbnailUrl} title={title} sub={<SkuTag>{data.sku}</SkuTag>} />
})

const AbcCell = memo(function AbcCell({ data, context }: DueCell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (!data.abc) return <span className={s.muted} title="Not classed yet: counted every C days">—</span>
  return <Link href={ctx.abcHref(data.sku)} title="ABC class from Replenishment › Insights (read only here)"><Tag tone="info">{data.abc}</Tag></Link>
})

const OverdueCell = memo(function OverdueCell({ data }: DueCell) {
  if (!data) return null
  return (
    <span className={s.overdue}>
      <span className={s.overdueWords}>{data.overdueDays == null ? 'never counted' : <><b>{data.overdueDays} d</b> overdue</>}</span>
      <span className={s.overdueTrack} aria-hidden><span className={s.overdueFill} style={{ width: `${Math.round(data.overdueShare * 100)}%` }} /></span>
    </span>
  )
})

export const DUE_COLUMNS: ColDef<DueRowView>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: DueProductCell, minWidth: 260, flex: 2 },
  { colId: 'abc', headerName: 'ABC', cellRenderer: AbcCell, width: 70 },
  { colId: 'every', headerName: 'Every', valueGetter: (p) => (p.data ? `${p.data.everyDays} d` : ''), width: 80, ...numericColumn },
  { colId: 'last', headerName: 'Last counted', valueGetter: (p) => (p.data?.lastCountedAt ? day(p.data.lastCountedAt) : 'never'), width: 130 },
  { colId: 'overdue', headerName: 'Overdue', cellRenderer: OverdueCell, minWidth: 200, flex: 1 },
  { colId: 'onHand', headerName: 'On hand', valueGetter: (p) => p.data?.onHand, width: 90, ...numericColumn },
]
export const DUE_DEFAULT_COLDEF: ColDef<DueRowView> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }
