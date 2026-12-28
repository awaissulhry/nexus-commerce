'use client'

/**
 * Outbound › Pick lists — the walk grid's columns and the row's shipments (board O11PickLists): tick · chevron · Bin ·
 * Item (photo, SKU, title · variant) · Qty to pick · On hand (have / need bar, opens the product in Stock) · Ship by · Shipments (each opens its pack
 * page). Built once, with no row data in them: what changes per render (the order popup's address) comes through the
 * grid's `context`. The list is a walk order (sorted by the model), so no column sorts: PICK_DEFAULT_COLDEF turns
 * NexusGrid's default sorting off. The Warehouse column shows only when rows of several warehouses are on screen.
 *
 * A batch's Pile tab (board O13Batch) shows the same rows with fewer columns (`pileColumns`): Bin · Item · Qty · On hand ·
 * Ship by · For (the order numbers it is for).
 *
 * The chevron opens the row's shipments under it (AG master / detail, one detail row per walk row): order number (opens
 * the order popup), channel + market · buyer, the order's tags, its batch, the units and a Pack button.
 */
import { memo, useEffect, useState, type RefObject } from 'react'
import { Box, ChevronDown, ChevronRight } from 'lucide-react'
import type { ColDef, ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { outboundHref } from '../_lib/outboundRoutes'
import { AskWords } from '../_ui/AskLine'
import { OrderTags } from '../_ui/OrderTags'
import { SmallPhotoCell } from '../_ui/SmallPhotoCell'
import { OnHandMeter, ShipByWhen } from './WalkParts'
import { lineForWords, lineShipmentsWords, stockWords, type PickLine, type PickLineShipment } from './pickModel'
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
  return data ? <SmallPhotoCell image={data.thumbnailUrl} sku={data.sku} title={data.title} variant={data.variant} /> : null
})

const QtyCell = memo(function QtyCell({ data }: Cell) {
  return data ? <span className={`nds-cell-strong ${s.qty}`}>{data.quantity}</span> : null
})

/** On hand (visual pass P1 §3.2, boards O11 / O13): the have / need bar, red when short; a row without a bin says so. */
const OnHandCell = memo(function OnHandCell({ data }: Cell) {
  if (!data) return null
  if (data.bin === null || data.onHand === null) {
    const stock = stockWords(data)
    return <Tag tone="warning" title={stock.detail}>{stock.label}</Tag>
  }
  return <OnHandMeter line={data} />
})

/** Ship by (board O11): the DueCell bar for the row's earliest ship-by today or passed, a later day in words. */
const ShipByCell = memo(function ShipByCell({ data }: Cell) {
  return data ? <ShipByWhen iso={data.shipBy} /> : null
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
      {x.askFirst && <AskWords why={x.askFirst} />}
      <OrderTags channel={x.channel ?? ''} market={x.market} fulfilment={x.fulfilment} prime={x.prime} business={x.business} payment={x.payment} hideChannel>
        {ctx.showBatch && x.batch && <Tag tone="info" title={`In batch ${x.batch.code}`}>{x.batch.code}</Tag>}
      </OrderTags>
      {x.shipBy && <ShipByWhen iso={x.shipBy} />}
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
 * Widths as board O11 at 1440, visual pass (tick 44 · chevron 68 · Bin 102 · Item 295 · Qty 106 · On hand 215 · Ship by 225 ·
 * Shipments 285; since the walk of 2026-12-25 Item has more, so that a long SKU stands there whole): the flex columns share what is left in the board's proportions, and each stops at a floor that still
 * reads when the window narrows (the have / need bar and the DueCell bar need their width).
 */
/** On the Picked tab the quantity is already picked: "Qty picked". */
export function pickColumns(showWarehouse: boolean, picked = false): ColDef<PickLine>[] {
  return [
    { colId: CHEVRON_COL, headerName: '', headerTooltip: 'Shipments', cellClass: s.chevronCell, cellRenderer: ExpandCell, width: 68, minWidth: 48, maxWidth: 68, resizable: false, lockPosition: 'left' },
    { colId: 'bin', headerName: 'Bin', valueGetter: (p) => p.data?.bin ?? '', cellRenderer: BinCell, minWidth: 90, width: 102 },
    { colId: 'item', headerName: 'Item', field: 'sku', cellRenderer: ItemCell, minWidth: 240, flex: 380 },
    { colId: 'quantity', headerName: picked ? 'Qty picked' : 'Qty to pick', field: 'quantity', cellRenderer: QtyCell, minWidth: 90, flex: 106, type: 'rightAligned' },
    { colId: 'onHand', headerName: 'On hand', valueGetter: (p) => p.data?.onHand ?? null, cellRenderer: OnHandCell, minWidth: 176, flex: 195 },
    { colId: 'shipBy', headerName: 'Ship by', valueGetter: (p) => p.data?.shipBy ?? '', cellRenderer: ShipByCell, minWidth: 170, flex: 205 },
    { colId: 'warehouse', headerName: 'Warehouse', field: 'warehouseCode', minWidth: 110, width: 130, hide: !showWarehouse },
    { colId: 'shipments', headerName: 'Shipments', valueGetter: (p) => (p.data ? lineShipmentsWords(p.data) : ''), cellRenderer: ShipmentsCell, minWidth: 180, flex: 250 },
  ]
}

const ForCell = memo(function ForCell({ data }: Cell) {
  if (!data) return null
  const words = lineForWords(data)
  return <span className="nds-cell-muted" title={words}>{words}</span>
})

/**
 * A batch's Pile tab (board O13Batch): the same cells, no chevron, the orders it is for as words. Ship by keeps the
 * DueCell bar's whole words ("Today, 3 h left"): its floor is the bar's, Item gives up the room.
 */
export function pileColumns(): ColDef<PickLine>[] {
  return [
    { colId: 'bin', headerName: 'Bin', valueGetter: (p) => p.data?.bin ?? '', cellRenderer: BinCell, minWidth: 90, width: 110 },
    { colId: 'item', headerName: 'Item', field: 'sku', cellRenderer: ItemCell, minWidth: 220, flex: 1.6 },
    { colId: 'quantity', headerName: 'Qty', field: 'quantity', cellRenderer: QtyCell, minWidth: 70, width: 90, type: 'rightAligned' },
    { colId: 'onHand', headerName: 'On hand', valueGetter: (p) => p.data?.onHand ?? null, cellRenderer: OnHandCell, minWidth: 176, flex: 1 },
    { colId: 'shipBy', headerName: 'Ship by', valueGetter: (p) => p.data?.shipBy ?? '', cellRenderer: ShipByCell, minWidth: 220, flex: 1.2 },
    { colId: 'for', headerName: 'For', valueGetter: (p) => (p.data ? lineForWords(p.data) : ''), cellRenderer: ForCell, minWidth: 160, flex: 1.2 },
  ]
}
