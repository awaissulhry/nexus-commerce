'use client'

/**
 * Orders › All orders — the grid (Outbound v2 U17; board O33OrdersList): the DS NexusGrid inside the page's GridCard.
 *
 *   ☐ · Order · <lens columns> · Status · Total · Outbound (pinned right)
 *   Grid        Product (the shared OrderLine, list form: "SKU · variant · × qty · +n more") · Fulfilment (OrderTags)
 *   Customer    Buyer (name / e-mail) · Ships to
 *   Financials  Items · Shipping · Money moves
 *   Returns     Return
 *
 * Shipping moved to Outbound: the Outbound column opens the order there (`/fulfillment/outbound?order=<id>`); an FBA
 * order says "Amazon ships it". The old row actions (Create shipment, Print packing slip, …) are gone.
 *
 * `FulfillmentPill` stays exported for the order page (`[id]/OrderDetailClient.tsx`), which still draws it.
 */
import { memo, useMemo } from 'react'
import { ArrowUpRight } from 'lucide-react'
import {
  IdentityCell, NexusGrid, gridSelection,
  type ColDef, type GridReadyEvent, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OrderLine } from '../../fulfillment/outbound/_ui/OrderLine'
import { OrderTags } from '../../fulfillment/outbound/_ui/OrderTags'
import type { FulfilmentInput } from '../../fulfillment/outbound/_lib/outboundWords'
import type { OrderLens, OrderRowView } from '../_lib/ordersListOutbound'
import s from '../orders.module.css'

type Cell = ICellRendererParams<OrderRowView>

/** "402-8812345-1102231" (a link to the order) / "Amazon IT · Mon 7 Dec 21:14". */
const OrderCell = memo(function OrderCell({ data }: Cell) {
  if (!data) return null
  const title = (
    <Link href={`/orders/${data.id}`} className="nds-cell-title-link" title={data.no} onClick={(e) => e.stopPropagation()}>{data.no}</Link>
  )
  return <IdentityCell noImage title={title} sub={<span>{data.sub}</span>} />
})

const ProductCell = memo(function ProductCell({ data }: Cell) {
  return data ? <OrderLine lines={data.lines} form="list" /> : null
})

/** The fulfilment Tag, Prime and Business (the channel is in the Order cell already). */
export function RowTags({ row }: { row: OrderRowView }) {
  return (
    <OrderTags
      channel={row.channel}
      fulfilment={row.fulfilment as FulfilmentInput | null}
      prime={row.prime}
      business={row.business}
      hideChannel
    />
  )
}

const FulfilmentCell = memo(function FulfilmentCell({ data }: Cell) {
  return data ? <span className={s.tags}><RowTags row={data} /></span> : null
})

const BuyerCell = memo(function BuyerCell({ data }: Cell) {
  return data ? <IdentityCell noImage title={data.buyer} sub={data.email ? <span>{data.email}</span> : undefined} /> : null
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={<Tag tone={data.status.tone}>{data.status.word}</Tag>} sub={<span>{data.parcels}</span>} />
})

/** "Open in Outbound" → the order's popup in Outbound; FBA: "Amazon ships it". */
export function OutboundLink({ row, size = 'sm' }: { row: OrderRowView; size?: 'sm' | 'md' }) {
  if (!row.outboundHref) return <span className={s.muted}>{row.outboundWords}</span>
  return (
    <Button size={size} asChild>
      <Link href={row.outboundHref} title={`Open order ${row.no} in Outbound`} data-outbound-link={row.id} onClick={(e) => e.stopPropagation()}>
        <ArrowUpRight size={13} aria-hidden /> {row.outboundWords}
      </Link>
    </Button>
  )
}

const OutboundCell = memo(function OutboundCell({ data }: Cell) {
  return data ? <OutboundLink row={data} /> : null
})

const fixed = { sortable: false, suppressHeaderMenuButton: true } as const
const num = { ...fixed, type: 'rightAligned' } as const

/** The columns of a lens, in the board's order. */
export function orderColumns(lens: OrderLens): ColDef<OrderRowView>[] {
  const lensColumns: ColDef<OrderRowView>[] =
    lens === 'customer'
      ? [
          { colId: 'buyer', headerName: 'Buyer', field: 'buyer', cellRenderer: BuyerCell, minWidth: 220, flex: 1.2, ...fixed },
          { colId: 'shipsTo', headerName: 'Ships to', field: 'shipsTo', minWidth: 100, width: 110, ...fixed },
        ]
      : lens === 'financials'
        ? [
            { colId: 'items', headerName: 'Items', field: 'items', minWidth: 110, width: 120, ...num },
            { colId: 'shipping', headerName: 'Shipping', field: 'shipping', minWidth: 110, width: 120, ...num },
            { colId: 'moneyMoves', headerName: 'Money moves', field: 'moneyMoves', minWidth: 120, width: 130, ...num },
          ]
        : lens === 'returns'
          ? [{ colId: 'return', headerName: 'Return', field: 'returnWords', minWidth: 150, flex: 0.8, ...fixed }]
          : [
              { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.lines[0]?.title ?? p.data?.lines[0]?.sku ?? '', cellRenderer: ProductCell, minWidth: 260, flex: 1.6, ...fixed },
              { colId: 'fulfilment', headerName: 'Fulfilment', valueGetter: (p) => p.data?.fulfilment ?? '', cellRenderer: FulfilmentCell, minWidth: 170, width: 190, ...fixed },
            ]
  return [
    { colId: 'order', headerName: 'Order', field: 'no', cellRenderer: OrderCell, minWidth: 210, flex: 1, lockPosition: 'left', ...fixed },
    ...lensColumns,
    { colId: 'status', headerName: 'Status', valueGetter: (p) => p.data?.status.word ?? '', cellRenderer: StatusCell, minWidth: 170, width: 180, ...fixed },
    { colId: 'total', headerName: 'Total', field: 'total', minWidth: 110, width: 120, ...num },
    { colId: 'outbound', headerName: 'Outbound', cellRenderer: OutboundCell, minWidth: 170, width: 180, pinned: 'right', lockPinned: true, resizable: false, ...fixed },
  ]
}

const ROW_ID: NonNullable<NexusGridProps<OrderRowView>['getRowId']> = (p) => p.data.id
const SELECTION = gridSelection<OrderRowView>({ selectAll: 'currentPage' }) as NexusGridProps<OrderRowView>['rowSelection']

export interface GridLensProps {
  lens: OrderLens
  rows: OrderRowView[]
  onGridReady: (e: GridReadyEvent<OrderRowView>) => void
  onSelectionChanged: NonNullable<NexusGridProps<OrderRowView>['onSelectionChanged']>
}

export function GridLens({ lens, rows, onGridReady, onSelectionChanged }: GridLensProps) {
  const columnDefs = useMemo(() => orderColumns(lens), [lens])
  return (
    <NexusGrid<OrderRowView>
      key={lens}
      domLayout="autoHeight"
      rows="media"
      rowData={rows}
      getRowId={ROW_ID}
      columnDefs={columnDefs}
      rowSelection={SELECTION}
      suppressCellFocus={false}
      onGridReady={onGridReady}
      onSelectionChanged={onSelectionChanged}
    />
  )
}

/**
 * OX.18 — colored FBM/FBA pill, kept for the order page (`[id]/OrderDetailClient.tsx`). The list draws the shared
 * OrderTags instead.
 */
export function FulfillmentPill({ method }: { method: string }) {
  const tone =
    method === 'FBA'
      ? 'bg-amber-500 text-white border-amber-600'
      : method === 'FBM'
      ? 'bg-blue-600 text-white border-blue-700'
      : 'bg-slate-200 text-slate-700 border-slate-300'
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0 h-5 text-[10px] font-bold uppercase tracking-wider border rounded ${tone}`}
      title={method === 'FBA' ? 'Fulfilled by Amazon' : method === 'FBM' ? 'Seller fulfilled' : method}
    >
      {method}
    </span>
  )
}
