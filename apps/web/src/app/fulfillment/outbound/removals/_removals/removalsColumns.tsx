'use client'

/**
 * Outbound › Removals — the list's columns (board O28Removals): Removal · Type · Items · From → to · Where it is · Made in
 * · Created. Read-only cells; nothing here writes. Visual pass: From → to as two chips and an arrow; Where it is as the
 * DS compact step line (no dates: nothing is read).
 */
import { memo } from 'react'
import { ArrowRight } from 'lucide-react'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Tag } from '@/design-system/primitives'
import type { RemovalRow } from './removalsModel'
import s from './removals.module.css'

type Cell = ICellRendererParams<RemovalRow>

export const RemovalCell = memo(function RemovalCell({ data }: Cell) {
  return data ? <span className="nds-cell-sku">{data.id}</span> : null
})

/** The product: a neutral photo slot (the page reads no photo), the title, and SKU · variant · × units. */
export const ItemsCell = memo(function ItemsCell({ data }: Cell) {
  if (!data) return null
  return (
    <IdentityCell
      image={null}
      title={data.title}
      sub={<><span className="nds-cell-sku">{data.sku}</span><span>{data.itemSub}</span></>}
    />
  )
})

/** "Amazon IT FBA → IT-MAIN": two chips and an arrow; the words once for a screen reader. */
export const RouteCell = memo(function RouteCell({ data }: { data?: RemovalRow }) {
  if (!data) return null
  return (
    <span className={s.route}>
      <span aria-hidden className={s.routeParts}><Tag tone="neutral">{data.from}</Tag><ArrowRight size={13} /><Tag tone="neutral">{data.to}</Tag></span>
      <span className="nds-vh">{data.route}</span>
    </span>
  )
})

/** Where it is: Requested → Shipped by Amazon → Received → Checked, the current step lit ("Step 2 of 4 · in progress"). */
export const WhereCell = memo(function WhereCell({ data }: { data?: RemovalRow }) {
  if (!data) return null
  return (
    <span className={s.where}>
      <MilestoneTracker layout="compact" steps={data.where} label={`${data.id}: where it is`} />
    </span>
  )
})

export const CreatedCell = memo(function CreatedCell({ data }: Cell) {
  return data ? <span className="nds-cell-date">{data.created}</span> : null
})

export const REMOVAL_COLUMNS: ColDef<RemovalRow>[] = [
  { colId: 'id', headerName: 'Removal', valueGetter: (p) => p.data?.id ?? '', cellRenderer: RemovalCell, minWidth: 92, flex: 0.6 },
  { colId: 'type', headerName: 'Type', valueGetter: (p) => p.data?.typeText ?? '', minWidth: 178, flex: 1 },
  { colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.title ?? '', cellRenderer: ItemsCell, minWidth: 190, flex: 1.5 },
  { colId: 'route', headerName: 'From → to', valueGetter: (p) => p.data?.route ?? '', cellRenderer: RouteCell, minWidth: 208, flex: 1.25 },
  { colId: 'where', headerName: 'Where it is', valueGetter: (p) => p.data?.statusText ?? '', cellRenderer: WhereCell, minWidth: 336, flex: 2.2 },
  { colId: 'source', headerName: 'Made in', valueGetter: (p) => p.data?.source ?? '', minWidth: 112, flex: 0.7 },
  { colId: 'created', headerName: 'Created', valueGetter: (p) => p.data?.created ?? '', cellRenderer: CreatedCell, minWidth: 96, flex: 0.6 },
]
export const REMOVAL_DEFAULT_COLDEF: ColDef<RemovalRow> = { suppressHeaderMenuButton: true, sortable: false }
