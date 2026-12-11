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
 * order says "Amazon ships it". Its ⋯ menu keeps the two old row actions that are not shipping: Manage invoice
 * (`/orders/<id>?tab=fiscal`) and Refund (`/orders/<id>?tab=fulfillment#refund`). Create shipment, Print packing slip
 * and Mark shipped are gone.
 *
 * Order, Buyer, Status and Total sort ON THE SERVER (the address's sortBy / sortDir; the grid only draws the arrow and
 * never re-sorts the page it holds).
 *
 * `FulfillmentPill` stays exported for the order page (`[id]/OrderDetailClient.tsx`), which still draws it.
 */
import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import { ArrowRight, MoreHorizontal } from 'lucide-react'
import { usePathname as useAddressPathname } from 'next/navigation'
import { Menu, type MenuItemDef } from '@/design-system/components'
import {
  GridDensityProvider, IdentityCell, NexusGrid, gridSelection,
  type ColDef, type GridReadyEvent, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'
import { OrderLine } from '../../fulfillment/outbound/_ui/OrderLine'
import { StatusTag } from '../../fulfillment/outbound/_ui/StatusTags'
import { OrderTags } from '../../fulfillment/outbound/_ui/OrderTags'
import type { FulfilmentInput } from '../../fulfillment/outbound/_lib/outboundWords'
import type { ListDensity, OrderLens, OrderRowView } from '../_lib/ordersListOutbound'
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
  return <IdentityCell noImage title={<StatusTag word={data.status.word} />} sub={<span>{data.parcels}</span>} />
})

/**
 * "Open in Outbound" → the Outbound page of the order's stage (board O33: Label to buy, In transit, Tracking failed, …;
 * its title names it, as the board's `where`); FBA: "Amazon ships it". `touch`: 44 px on a phone (R9).
 */
export function OutboundLink({ row, size = 'sm', touch }: { row: OrderRowView; size?: 'sm' | 'md'; touch?: boolean }) {
  if (!row.outboundHref) return <span className={s.muted}>{row.outboundWords}</span>
  return (
    <Button size={size} touch={touch} asChild>
      <Link href={row.outboundHref} title={`Open order ${row.no} in Outbound › ${row.outboundWhere}`} data-outbound-link={row.id} onClick={(e) => e.stopPropagation()}>
        <ArrowRight size={13} aria-hidden /> {row.outboundWords}
      </Link>
    </Button>
  )
}

/** The row's ⋯ menu: Manage invoice and Refund on the order page (real links, so a new tab works). */
function RowMenu({ row }: { row: OrderRowView }) {
  const workspaceId = workspaceFromPath(useAddressPathname() ?? '')
  const items: MenuItemDef[] = [
    { id: 'invoice', label: 'Manage invoice', href: workspaceHref(workspaceId, `/orders/${row.id}?tab=fiscal`) },
    { id: 'refund', label: 'Refund', href: workspaceHref(workspaceId, `/orders/${row.id}?tab=fulfillment#refund`) },
  ]
  return (
    <Menu
      label={<MoreHorizontal size={14} aria-hidden />}
      items={items}
      align="right"
      triggerProps={{ className: 'nds-btn sm icon', 'aria-label': `More for order ${row.no}`, onClick: (e) => e.stopPropagation() }}
    />
  )
}

const OutboundCell = memo(function OutboundCell({ data }: Cell) {
  return data ? <span className={s.rowActions}><OutboundLink row={data} /><RowMenu row={data} /></span> : null
})

const fixed = { sortable: false, suppressHeaderMenuButton: true } as const
const num = { ...fixed, type: 'rightAligned' } as const
/** Sorted by the server: the grid shows the arrow and keeps the server's order (comparator 0). */
const serverSort: Pick<ColDef<OrderRowView>, 'sortable' | 'comparator' | 'sortingOrder'> = { sortable: true, comparator: () => 0, sortingOrder: ['desc', 'asc'] }

/** The columns of a lens, in the board's order. */
export function orderColumns(lens: OrderLens): ColDef<OrderRowView>[] {
  const lensColumns: ColDef<OrderRowView>[] =
    lens === 'customer'
      ? [
          { colId: 'buyer', headerName: 'Buyer', field: 'buyer', cellRenderer: BuyerCell, minWidth: 220, flex: 1.2, ...fixed, ...serverSort },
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
              { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.lines[0]?.title ?? p.data?.lines[0]?.sku ?? '', cellRenderer: ProductCell, minWidth: 260, flex: 1.7, ...fixed },
              { colId: 'fulfilment', headerName: 'Fulfilment', valueGetter: (p) => p.data?.fulfilment ?? '', cellRenderer: FulfilmentCell, minWidth: 170, width: 209, ...fixed },
            ]
  return [
    { colId: 'order', headerName: 'Order', field: 'no', cellRenderer: OrderCell, minWidth: 210, flex: 1, lockPosition: 'left', ...fixed, ...serverSort },
    ...lensColumns,
    { colId: 'status', headerName: 'Status', valueGetter: (p) => p.data?.status.word ?? '', cellRenderer: StatusCell, minWidth: 170, width: 209, ...fixed, ...serverSort },
    { colId: 'total', headerName: 'Total', field: 'total', minWidth: 96, width: 104, ...num, ...serverSort },
    { colId: 'outbound', headerName: 'Outbound', cellRenderer: OutboundCell, minWidth: 202, width: 202, pinned: 'right', lockPinned: true, resizable: false, ...fixed },
  ]
}

const ROW_ID: NonNullable<NexusGridProps<OrderRowView>['getRowId']> = (p) => p.data.id
const SELECTION = gridSelection<OrderRowView>({ selectAll: 'currentPage' }) as NexusGridProps<OrderRowView>['rowSelection']

/** The server sort on screen: the column and its direction (null: a sort no column shows). */
export interface GridSort { col: string; dir: 'asc' | 'desc' }

export interface GridLensProps {
  lens: OrderLens
  rows: OrderRowView[]
  sort: GridSort | null
  /** A header was clicked: the page puts the new sort in the address and reads the list again. */
  onSort: (sort: GridSort) => void
  initialState?: NexusGridProps<OrderRowView>['initialState']
  /** Row density (the ⋯ menu; the old list's toggle). Default compact, as board O33. */
  density?: ListDensity
  onGridReady: (e: GridReadyEvent<OrderRowView>) => void
  onSelectionChanged: NonNullable<NexusGridProps<OrderRowView>['onSelectionChanged']>
}

export function GridLens({ lens, rows, sort, onSort, initialState, density = 'compact', onGridReady, onSelectionChanged }: GridLensProps) {
  const sortRef = useRef(sort)
  sortRef.current = sort
  const columnDefs = useMemo(
    () => {
      const start = sortRef.current
      return orderColumns(lens).map((c) => (start && c.colId === start.col ? { ...c, sort: start.dir } : c))
    },
    [lens],
  )
  const apiRef = useRef<GridReadyEvent<OrderRowView>['api'] | null>(null)
  const ready = useCallback((e: GridReadyEvent<OrderRowView>) => { apiRef.current = e.api; onGridReady(e) }, [onGridReady])
  // The address moved (a link, a saved view, Back): the arrow follows it.
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.applyColumnState({ state: sort ? [{ colId: sort.col, sort: sort.dir }] : [], defaultState: { sort: null } })
  }, [sort])
  const onSortChanged = useCallback<NonNullable<NexusGridProps<OrderRowView>['onSortChanged']>>((e) => {
    const col = e.api.getColumnState().find((c) => c.sort)
    if (!col?.sort) return
    const now = sortRef.current
    if (now && now.col === col.colId && now.dir === col.sort) return
    onSort({ col: col.colId, dir: col.sort })
  }, [onSort])
  // Compact (board O33: 49 px rows, a small thumb): the rows AND the photos in them read the density from context, as
  // the ship queue's grid. A compact media row is the DS's 52 px (32 px thumb); a text row (28) would clip the stacks.
  return (
    <GridDensityProvider value={density}>
      <NexusGrid<OrderRowView>
        key={lens}
        domLayout="autoHeight"
        rows="media"
        rowData={rows}
        getRowId={ROW_ID}
        columnDefs={columnDefs}
        initialState={initialState}
        rowSelection={SELECTION}
        suppressCellFocus={false}
        onGridReady={ready}
        onSortChanged={onSortChanged}
        onSelectionChanged={onSelectionChanged}
      />
    </GridDensityProvider>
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
