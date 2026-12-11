'use client'

/**
 * Outbound › Pick lists — the walk grid's columns and the row's shipments (board O11PickLists): tick · chevron · Bin ·
 * Item (photo, SKU, title · variant) · Qty to pick · On hand (opens the product in Stock) · Shipments (each opens its pack
 * page). Built once, with no row data in them: what changes per render (the order popup's address) comes through the
 * grid's `context`. The list is a walk order (sorted by the model), so no column sorts: PICK_DEFAULT_COLDEF turns
 * NexusGrid's default sorting off. The Warehouse column shows only when rows of several warehouses are on screen.
 *
 * A batch's Pile tab (board O13Batch) shows the same rows with fewer columns (`pileColumns`): Bin · Item · Qty · On hand ·
 * For (the order numbers it is for).
 *
 * The chevron opens the row's shipments under it (AG master / detail, one detail row per walk row): order number (opens
 * the order popup), channel + market · buyer, the order's tags, its batch, the units and a Pack button.
 */
import { memo, useEffect, useState, type RefObject } from 'react'
import { Box, ChevronDown, ChevronRight } from 'lucide-react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { outboundHref } from '../_lib/outboundRoutes'
import { crossLinkHref } from '../_lib/outboundLinks'
import { OrderTags } from '../_ui/OrderTags'
import { SmallPhotoCell } from '../_ui/SmallPhotoCell'
import { itemWords, lineForWords, lineShipmentsWords, stockWords, type PickLine, type PickLineShipment } from './pickModel'
import s from './pick.module.css'

/** What a cell needs from the page now. */
export interface PickGridContext {
  /** The order popup's address for an order (keeps the page's own query). */
  orderLink: (orderId: string) => string
  /** The tab shows each shipment's open batch (To pick only: a picked shipment's batch is done). */
  showBatch: boolean
}

type Cell = ICellRendererParams<PickLine, unknown, { ref: RefObject<PickGridContext> }>

/** Chips shown per row before "+n more". */
const SHOWN_SHIPMENTS = 3

export const packHref = (shipmentId: string) => `${outboundHref('pack')}/${encodeURIComponent(shipmentId)}`

/** The chevron: shows or hides the row's shipments, and follows the row when AG opens or closes it. */
function ExpandCell({ data, node }: Cell) {
  const [open, setOpen] = useState(!!node.expanded)
  useEffect(() => {
    const follow = () => setOpen(!!node.expanded)
    node.addEventListener('expandedChanged', follow)
    return () => node.removeEventListener('expandedChanged', follow)
  }, [node])
  if (!data) return null
  return (
    <Button
      variant="quiet"
      size="sm"
      aria-expanded={open}
      aria-label={`${open ? 'Hide' : 'Show'} the shipments for ${data.sku}`}
      onClick={(e) => { e.stopPropagation(); node.setExpanded(!open) }}
    >
      {open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
    </Button>
  )
}

const BinCell = memo(function BinCell({ data }: Cell) {
  if (!data) return null
  return data.bin ? <Tag tone="neutral" className={s.mono}>{data.bin}</Tag> : <Tag tone="warning" className={s.mono}>No bin</Tag>
})

const ItemCell = memo(function ItemCell({ data }: Cell) {
  return data ? <SmallPhotoCell image={data.thumbnailUrl} sku={data.sku} words={itemWords(data)} /> : null
})

const QtyCell = memo(function QtyCell({ data }: Cell) {
  return data ? <span className={`nds-cell-strong ${s.qty}`}>{data.quantity}</span> : null
})

const OnHandCell = memo(function OnHandCell({ data }: Cell) {
  if (!data) return null
  const stock = stockWords(data)
  return (
    <IdentityCell
      noImage
      title={(
        <Link href={crossLinkHref('stockProduct', data.sku)} className="nds-cell-title-link" title="Opens the product in Stock (bins, holds, movements)">
          {data.onHand === null ? '—' : String(data.onHand)}
        </Link>
      )}
      sub={<Tag tone={stock.tone} title={stock.detail}>{stock.label}</Tag>}
    />
  )
})

/** A batch's pile (board O13Batch): On hand as a count pill — grey when enough, the stock tone when short or binless. */
const PileOnHandCell = memo(function PileOnHandCell({ data }: Cell) {
  if (!data) return null
  const stock = stockWords(data)
  const count = data.onHand === null ? '—' : String(data.onHand)
  return <Tag tone={stock.tone} title={`${stock.label} · ${stock.detail}`}>{count}</Tag>
})

const ShipmentsCell = memo(function ShipmentsCell({ data }: Cell) {
  if (!data) return null
  const more = data.shipments.length - SHOWN_SHIPMENTS
  return (
    <span title={lineShipmentsWords(data)}>
      {data.shipments.slice(0, SHOWN_SHIPMENTS).map((x, i) => (
        <span key={x.shipmentId}>
          {i > 0 ? ', ' : null}
          <Link href={packHref(x.shipmentId)} className="nds-cell-title-link" aria-label={`Pack ${x.orderRef}`}>{x.orderRef}</Link>
          {x.quantity > 1 ? ` ×${x.quantity}` : null}
        </span>
      ))}
      {more > 0 ? ` +${more} more` : null}
    </span>
  )
})

function ShipmentLine({ x, ctx }: { x: PickLineShipment; ctx: PickGridContext }) {
  return (
    <li className={s.line}>
      {x.orderId
        ? <Link href={ctx.orderLink(x.orderId)} className="nds-cell-title-link" title="Open the order">{x.orderRef}</Link>
        : <span className="nds-cell-strong">{x.orderRef}</span>}
      {x.sub && <span className={s.muted}>{x.sub}</span>}
      <OrderTags channel={x.channel ?? ''} market={x.market} fulfilment={x.fulfilment} prime={x.prime} business={x.business} hideChannel>
        {ctx.showBatch && x.batch && <Tag tone="info" title={`In batch ${x.batch.code}`}>{x.batch.code}</Tag>}
      </OrderTags>
      <span className={s.grow} />
      <span className="nds-cell-strong">×{x.quantity}</span>
      <Button asChild size="sm">
        <Link href={packHref(x.shipmentId)} aria-label={`Pack ${x.orderRef}`}><Box size={13} aria-hidden /> Pack</Link>
      </Button>
    </li>
  )
}

/** The detail row under an open walk row: its shipments. */
export function ShipmentsDetail({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <div className={s.detail}>
      <ul className={s.lines} aria-label={`Shipments for ${data.sku}`}>
        {data.shipments.map((x) => <ShipmentLine key={x.shipmentId} x={x} ctx={ctx} />)}
      </ul>
    </div>
  )
}

/** No column menus: the walk order is the model's, nothing to sort, filter or hide (board O11). */
export const PICK_DEFAULT_COLDEF: ColDef<PickLine> = { suppressHeaderMenuButton: true, sortable: false }

/** The chevron's column: a click there only opens or closes the shipments, it never ticks the row. */
export const CHEVRON_COL = 'open'

/**
 * The columns, built once. The warehouse column shows only when rows of several warehouses are on screen.
 * Widths as board O11 at 1440 (tick 43 · chevron 68 · Bin 111 · Item 350 · Qty 121 · On hand 113 · Shipments 534): the
 * four flex columns share what is left in the board's proportions, so Shipments is the wide one, and each stops at a
 * floor that still reads when the window narrows.
 */
export function pickColumns(showWarehouse: boolean): ColDef<PickLine>[] {
  return [
    { colId: CHEVRON_COL, headerName: '', headerTooltip: 'Shipments', cellClass: s.chevronCell, cellRenderer: ExpandCell, width: 68, minWidth: 48, maxWidth: 68, resizable: false, lockPosition: 'left' },
    { colId: 'bin', headerName: 'Bin', valueGetter: (p) => p.data?.bin ?? '', cellRenderer: BinCell, minWidth: 90, width: 110 },
    { colId: 'item', headerName: 'Item', field: 'sku', cellRenderer: ItemCell, minWidth: 200, flex: 350 },
    { colId: 'quantity', headerName: 'Qty to pick', field: 'quantity', cellRenderer: QtyCell, minWidth: 90, flex: 121, type: 'rightAligned' },
    { colId: 'onHand', headerName: 'On hand', valueGetter: (p) => p.data?.onHand ?? null, cellRenderer: OnHandCell, minWidth: 100, flex: 113 },
    { colId: 'warehouse', headerName: 'Warehouse', field: 'warehouseCode', minWidth: 110, width: 130, hide: !showWarehouse },
    { colId: 'shipments', headerName: 'Shipments', valueGetter: (p) => (p.data ? lineShipmentsWords(p.data) : ''), cellRenderer: ShipmentsCell, minWidth: 180, flex: 534 },
  ]
}

const ForCell = memo(function ForCell({ data }: Cell) {
  if (!data) return null
  const words = lineForWords(data)
  return <span className="nds-cell-muted" title={words}>{words}</span>
})

/** A batch's Pile tab (board O13Batch): the same cells, no chevron, the orders it is for as words. */
export function pileColumns(): ColDef<PickLine>[] {
  return [
    { colId: 'bin', headerName: 'Bin', valueGetter: (p) => p.data?.bin ?? '', cellRenderer: BinCell, minWidth: 90, width: 110 },
    { colId: 'item', headerName: 'Item', field: 'sku', cellRenderer: ItemCell, minWidth: 200, flex: 1.6 },
    { colId: 'quantity', headerName: 'Qty', field: 'quantity', cellRenderer: QtyCell, minWidth: 70, width: 90, type: 'rightAligned' },
    { colId: 'onHand', headerName: 'On hand', valueGetter: (p) => p.data?.onHand ?? null, cellRenderer: PileOnHandCell, minWidth: 110, width: 130 },
    { colId: 'for', headerName: 'For', valueGetter: (p) => (p.data ? lineForWords(p.data) : ''), cellRenderer: ForCell, minWidth: 160, flex: 1.2 },
  ]
}
