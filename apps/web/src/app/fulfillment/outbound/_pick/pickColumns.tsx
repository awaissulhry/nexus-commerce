'use client'

/**
 * Outbound › Pick lists — the walk grid's columns and the row's shipments (board O11PickLists): tick · chevron · Bin ·
 * Item (photo, SKU, title · variant) · Qty to pick · On hand (opens the product in Stock) · Shipments (each opens its pack
 * page). Built once, with no row data in them: what changes per render (the order popup's address) comes through the
 * grid's `context`. The list is a walk order (sorted by the model), so no column sorts.
 *
 * The chevron opens the row's shipments under it (AG master / detail, one detail row per walk row): order number (opens
 * the order popup), channel + market · buyer, the order's tags, its batch, the units and a Pack button.
 */
import { memo, useEffect, useState, type RefObject } from 'react'
import { Box, ChevronDown, ChevronRight } from 'lucide-react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OUTBOUND_ROOT } from '../_shell/outbound-nav'
import { crossLinkHref } from '../_lib/outboundLinks'
import { itemWords, lineShipmentsWords, stockWords, type OrderTagView, type PickLine, type PickLineShipment } from './pickModel'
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

export const packHref = (shipmentId: string) => `${OUTBOUND_ROOT}/pack/${shipmentId}`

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
  if (!data) return null
  const words = itemWords(data)
  return (
    <IdentityCell
      image={data.thumbnailUrl}
      title={<span className="nds-cell-sku" title={data.sku}>{data.sku}</span>}
      sub={words ? <span title={words}>{words}</span> : undefined}
    />
  )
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

// TODO(ov2/ui-kit): swap for OrderTags from `_ui/OrderTags.tsx` (the words come from `orderTagsPending`).
function orderTagsViewPending(tags: readonly OrderTagView[]) {
  return tags.map((t) => <Tag key={t.label} tone={t.tone} title={t.title}>{t.label}</Tag>)
}

function ShipmentLine({ x, ctx }: { x: PickLineShipment; ctx: PickGridContext }) {
  return (
    <li className={s.line}>
      {x.orderId
        ? <Link href={ctx.orderLink(x.orderId)} className="nds-cell-title-link" title="Open the order">{x.orderRef}</Link>
        : <span className="nds-cell-strong">{x.orderRef}</span>}
      {x.sub && <span className={s.muted}>{x.sub}</span>}
      <span className={s.tags}>
        {orderTagsViewPending(x.tags)}
        {ctx.showBatch && x.batch && <Tag tone="info" title={`In batch ${x.batch.code}`}>{x.batch.code}</Tag>}
      </span>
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

/** The columns, built once. The warehouse column shows only when rows of several warehouses are on screen. */
export function pickColumns(): ColDef<PickLine>[] {
  return [
    { colId: 'open', headerName: '', headerTooltip: 'Shipments', cellRenderer: ExpandCell, width: 40, minWidth: 40, maxWidth: 40, sortable: false, resizable: false, suppressHeaderMenuButton: true, lockPosition: 'left' },
    { colId: 'bin', headerName: 'Bin', valueGetter: (p) => p.data?.bin ?? '', cellRenderer: BinCell, minWidth: 90, width: 110, sortable: false },
    { colId: 'item', headerName: 'Item', field: 'sku', cellRenderer: ItemCell, minWidth: 200, flex: 1.6, sortable: false },
    { colId: 'quantity', headerName: 'Qty to pick', field: 'quantity', cellRenderer: QtyCell, minWidth: 90, width: 110, sortable: false, type: 'rightAligned' },
    { colId: 'onHand', headerName: 'On hand', valueGetter: (p) => p.data?.onHand ?? null, cellRenderer: OnHandCell, minWidth: 110, width: 130, sortable: false },
    { colId: 'warehouse', headerName: 'Warehouse', field: 'warehouseCode', minWidth: 110, width: 130, sortable: false, hide: true },
    { colId: 'shipments', headerName: 'Shipments', valueGetter: (p) => (p.data ? lineShipmentsWords(p.data) : ''), cellRenderer: ShipmentsCell, minWidth: 180, flex: 1.2, sortable: false },
  ]
}
