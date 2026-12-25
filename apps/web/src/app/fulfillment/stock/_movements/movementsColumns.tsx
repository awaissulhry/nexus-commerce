'use client'

/**
 * ISR v2 ST-5 — the Movements sheet's columns (board S04, table rules wave 1): Product (chevron = the other
 * lines of its document; photo, title → the product window, SKU) · When · Where · bin ·
 * Change (signed, green in / red out) · After · Reason (with the sub-reason; the Italian fiscal ones named) · By ·
 * Reference (→ that document's lines) · Lot · Note. An Amazon FBA read has a lock in Where (Amazon's number; Nexus did not change it). The grid
 * sorts nothing: the ledger is newest first, as the server reads it.
 */
import { memo, type RefObject } from 'react'
import { Lock } from 'lucide-react'
import { numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import Link from '@/lib/workspaces/Link'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import type { ChildRowsControl } from '../../_ui/table/useChildRows'
import type { MovementRow } from './movementsModel'
import s from './movements.module.css'

export interface MovementsGridContext {
  productHref: (sku: string) => string
  /** The ledger with this document's lines only; null = it is already so. */
  documentHref: ((key: string) => string) | null
  tree: ChildRowsControl<MovementRow>
}

type Cell = ICellRendererParams<MovementRow, unknown, { ref: RefObject<MovementsGridContext> }>

const ProductCell = memo(function ProductCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const title = data.sku === '—'
    ? <span className={s.plainTitle} title={data.title}>{data.title}</span>
    : <Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false} title={`Open ${data.title}`} onClick={(e) => e.stopPropagation()}>{data.title}</Link>
  return <RowIdentity tree={ctx.tree} row={data} image={data.image} title={title} sku={data.sku} />
})

const WhereCell = memo(function WhereCell({ data }: Cell) {
  if (!data) return null
  if (!data.fba) return <span>{data.where}</span>
  return <span className={s.lockLabel} title="Amazon’s number, read only: Nexus did not change it"><Lock size={11} aria-hidden />{data.where}</span>
})

const ChangeCell = memo(function ChangeCell({ data }: Cell) {
  if (!data) return null
  const cls = data.fba ? s.muted : data.change > 0 ? s.in : data.change < 0 ? s.out : s.muted
  return <b className={cls}>{data.changeWords}</b>
})

const ReasonCell = memo(function ReasonCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.twoLine}>
      <span>{data.reason}</span>
      {data.sub && <span className={s.sub}>{data.sub}</span>}
    </span>
  )
})

const MonoCell = memo(function MonoCell({ value }: Cell) {
  const v = typeof value === 'string' && value ? value : '—'
  return <span className={v === '—' ? s.muted : s.mono}>{v}</span>
})

const ReferenceCell = memo(function ReferenceCell({ data, context }: Cell) {
  const href = data?.document ? context?.ref.current.documentHref?.(data.document) : null
  if (!data || !href) return <span className={data?.reference && data.reference !== '—' ? s.mono : s.muted}>{data?.reference || '—'}</span>
  return <Link href={href} className={`nds-cell-title-link ${s.mono}`} scroll={false} title={`Show every line of ${data.reference}`} onClick={(e) => e.stopPropagation()}>{data.reference}</Link>
})

const NoteCell = memo(function NoteCell({ data }: Cell) {
  if (!data?.note) return null
  return <span className={s.note} title={data.note}>{data.note}</span>
})

export const MOVEMENT_COLUMNS: ColDef<MovementRow>[] = [
  { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, width: 280, lockVisible: true, pinned: 'left' },
  { colId: 'when', headerName: 'When', valueGetter: (p) => p.data?.when, width: 112 },
  { colId: 'where', headerName: 'Where · bin', cellRenderer: WhereCell, width: 168 },
  { colId: 'change', headerName: 'Change', cellRenderer: ChangeCell, width: 76, ...numericColumn },
  { colId: 'after', headerName: 'After', valueGetter: (p) => p.data?.after ?? null, width: 64, ...numericColumn },
  { colId: 'reason', headerName: 'Reason', cellRenderer: ReasonCell, width: 184 },
  { colId: 'by', headerName: 'By', valueGetter: (p) => p.data?.by, width: 120 },
  { colId: 'reference', headerName: 'Reference', valueGetter: (p) => p.data?.reference, cellRenderer: ReferenceCell, width: 176 },
  { colId: 'lot', headerName: 'Lot', valueGetter: (p) => p.data?.lot ?? '', cellRenderer: MonoCell, width: 112 },
  { colId: 'note', headerName: 'Note', cellRenderer: NoteCell, minWidth: 180, flex: 1 },
]

export const MOVEMENT_DEFAULT_COLDEF: ColDef<MovementRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

export const MOVEMENT_COLUMN_SPECS = MOVEMENT_COLUMNS.map((c) => ({ key: c.colId as string, label: c.headerName as string, locked: c.colId === 'product' }))
export const MOVEMENT_DEFAULT_VISIBLE = MOVEMENT_COLUMN_SPECS.map((c) => c.key)
