'use client'

/**
 * Outbound › Pick lists — the grid's columns (plan U4, P3 §3.4): Bin · Item (SKU, product) · Qty to pick · On hand ·
 * Shipments. Built once, with no row data in them. The list is a walk order (sorted by the model), so no column sorts.
 * A shipment chip opens its pack page: pick, then pack, without a detour.
 */
import { memo } from 'react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OUTBOUND_ROOT } from '../_shell/outbound-nav'
import { lineShipmentsWords, stockWords, type PickLine } from './pickModel'

type Cell = ICellRendererParams<PickLine>

/** Chips shown per row before "+n more". */
const SHOWN_SHIPMENTS = 3

const BinCell = memo(function BinCell({ data }: Cell) {
  if (!data) return null
  return data.bin ? <Tag tone="neutral">{data.bin}</Tag> : <Tag tone="warning">No bin</Tag>
})

const ItemCell = memo(function ItemCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={data.sku} titleAttr={data.sku} sub={data.productName ? <span title={data.productName}>{data.productName}</span> : undefined} />
})

const OnHandCell = memo(function OnHandCell({ data }: Cell) {
  if (!data) return null
  const stock = stockWords(data)
  return (
    <IdentityCell
      noImage
      title={data.onHand === null ? '—' : String(data.onHand)}
      sub={<Tag tone={stock.tone} title={stock.detail}>{stock.label}</Tag>}
    />
  )
})

const ShipmentsCell = memo(function ShipmentsCell({ data }: Cell) {
  if (!data) return null
  const more = data.shipments.length - SHOWN_SHIPMENTS
  return (
    <span title={lineShipmentsWords(data)}>
      {data.shipments.slice(0, SHOWN_SHIPMENTS).map((s, i) => (
        <span key={s.shipmentId}>
          {i > 0 ? ', ' : null}
          <Link href={`${OUTBOUND_ROOT}/pack/${s.shipmentId}`} aria-label={`Pack ${s.orderRef}`}>{s.orderRef}</Link>
          {s.quantity > 1 ? ` ×${s.quantity}` : null}
        </span>
      ))}
      {more > 0 ? ` +${more} more` : null}
    </span>
  )
})

/** The columns, built once. */
export function pickColumns(): ColDef<PickLine>[] {
  return [
    { colId: 'bin', headerName: 'Bin', valueGetter: (p) => p.data?.bin ?? '', cellRenderer: BinCell, minWidth: 90, width: 120, sortable: false, lockPosition: 'left' },
    { colId: 'item', headerName: 'Item', field: 'sku', cellRenderer: ItemCell, minWidth: 150, flex: 1.4, sortable: false },
    { colId: 'quantity', headerName: 'Qty to pick', field: 'quantity', minWidth: 80, width: 110, sortable: false, type: 'rightAligned' },
    { colId: 'onHand', headerName: 'On hand', valueGetter: (p) => p.data?.onHand ?? null, cellRenderer: OnHandCell, minWidth: 110, width: 130, sortable: false },
    { colId: 'warehouse', headerName: 'Warehouse', field: 'warehouseCode', minWidth: 110, width: 130, sortable: false },
    { colId: 'shipments', headerName: 'Shipments', valueGetter: (p) => (p.data ? lineShipmentsWords(p.data) : ''), cellRenderer: ShipmentsCell, minWidth: 180, flex: 1.2, sortable: false },
  ]
}
