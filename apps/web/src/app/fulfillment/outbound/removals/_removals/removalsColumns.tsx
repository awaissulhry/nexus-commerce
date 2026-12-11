'use client'

/**
 * Outbound › Removals — the list's columns (board O28Removals): Removal · Type · Items · From → to · Status · Made in ·
 * Created. Read-only cells; nothing here writes.
 */
import { memo } from 'react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Tag } from '@/design-system/primitives'
import type { RemovalRow } from './removalsModel'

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

export const StatusCell = memo(function StatusCell({ data }: Cell) {
  return data ? <Tag tone={data.statusTone}>{data.statusText}</Tag> : null
})

export const CreatedCell = memo(function CreatedCell({ data }: Cell) {
  return data ? <span className="nds-cell-date">{data.created}</span> : null
})

export const REMOVAL_COLUMNS: ColDef<RemovalRow>[] = [
  { colId: 'id', headerName: 'Removal', valueGetter: (p) => p.data?.id ?? '', cellRenderer: RemovalCell, minWidth: 120, flex: 1 },
  { colId: 'type', headerName: 'Type', valueGetter: (p) => p.data?.typeText ?? '', minWidth: 190, flex: 1 },
  { colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.title ?? '', cellRenderer: ItemsCell, minWidth: 260, flex: 2 },
  { colId: 'route', headerName: 'From → to', valueGetter: (p) => p.data?.route ?? '', minWidth: 200, flex: 1 },
  { colId: 'status', headerName: 'Status', valueGetter: (p) => p.data?.statusText ?? '', cellRenderer: StatusCell, minWidth: 130, flex: 1 },
  { colId: 'source', headerName: 'Made in', valueGetter: (p) => p.data?.source ?? '', minWidth: 180, flex: 1 },
  { colId: 'created', headerName: 'Created', valueGetter: (p) => p.data?.created ?? '', cellRenderer: CreatedCell, minWidth: 110, flex: 1 },
]
export const REMOVAL_DEFAULT_COLDEF: ColDef<RemovalRow> = { suppressHeaderMenuButton: true, sortable: false }
