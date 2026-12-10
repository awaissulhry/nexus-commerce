'use client'

/**
 * Outbound › Ship queue — the grid's columns (plan U2, P3 §3.1): Order · Customer · Ship to · Items · Stock · Value ·
 * Ship by · Action. Built once (no row data, no page state in them); the row action reads the page's verbs through a
 * ref, with the row's own id, so it always acts on the row it sits in. The server sorts (the Sort filter): no column
 * sorts on the client.
 */
import { memo, type RefObject } from 'react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import {
  channelWords, dateTimeWords, itemsWords, moneyWords, shipByWords, shipToCountryOfRow, stockWords, urgencyOfRow, type QueueOrder,
} from './queueModel'

export interface RowVerbs {
  create: (id: string) => void
  release: (id: string) => void
  wake: (id: string) => void
  /** Ids whose call is running (their button waits). */
  busy: ReadonlySet<string>
  /** The person may not change the queue: the reason, else null. */
  heldReason: string | null
}

type Cell = ICellRendererParams<QueueOrder>

const OrderCell = memo(function OrderCell({ data }: Cell) {
  if (!data) return null
  const sub = [channelWords(data.channel, data.marketplace), data.isPrime ? 'Prime' : null].filter(Boolean).join(' · ')
  return <IdentityCell noImage title={data.channelOrderId} titleAttr={data.channelOrderId} sub={<span>{sub}</span>} />
})

const CustomerCell = memo(function CustomerCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={data.customerName || 'No name'} sub={data.customerEmail ? <span>{data.customerEmail}</span> : undefined} />
})

const ItemsCell = memo(function ItemsCell({ data }: Cell) {
  if (!data) return null
  const first = data.items[0]?.sku
  return <IdentityCell noImage title={itemsWords(data)} sub={first ? <span>{first}{data.items.length > 1 ? ` +${data.items.length - 1}` : ''}</span> : undefined} />
})

const StockCell = memo(function StockCell({ data }: Cell) {
  if (!data) return null
  const stock = stockWords(data)
  const extra = data.hold ? `Held: ${data.hold.reason ?? 'no reason given'}` : data.snoozedUntil ? `Snoozed until ${dateTimeWords(data.snoozedUntil)}` : null
  return (
    <IdentityCell
      noImage
      title={<Tag tone={stock.tone} title={stock.detail}>{stock.label}</Tag>}
      sub={extra ? <span title={extra}>{extra}</span> : <span title={stock.detail}>{stock.detail}</span>}
    />
  )
})

const ShipByCell = memo(function ShipByCell({ data }: Cell) {
  if (!data) return null
  const urgency = urgencyOfRow(data.urgency)
  return (
    <IdentityCell
      noImage
      title={<Tag tone={urgency.tone}>{urgency.label}</Tag>}
      sub={<span title={dateTimeWords(data.shipByDate)}>{shipByWords(data.shipByDate, Date.now())}</span>}
    />
  )
})

/** Create shipment (Ready, Waiting, Snoozed), Release (On hold) or Wake (a snoozed order): the row's own id. */
function ActionCell({ data, verbs }: Cell & { verbs: RefObject<RowVerbs> }) {
  const v = verbs.current
  if (!data || !v) return null
  const busy = v.busy.has(data.id)
  const held = v.heldReason ?? (busy ? 'Working…' : undefined)
  if (data.hold !== undefined) {
    return <Button size="sm" onClick={() => v.release(data.id)} heldReason={held}>Release</Button>
  }
  return (
    <span>
      <Button size="sm" variant="primary" onClick={() => v.create(data.id)} heldReason={held}>Create shipment</Button>
      {data.snoozedUntil ? <> <Button size="sm" onClick={() => v.wake(data.id)} heldReason={held}>Wake</Button></> : null}
    </span>
  )
}

/** The columns, built once. `verbs` is read when a cell draws. */
export function shipQueueColumns(verbs: RefObject<RowVerbs>): ColDef<QueueOrder>[] {
  return [
    { colId: 'order', headerName: 'Order', field: 'channelOrderId', cellRenderer: OrderCell, minWidth: 190, flex: 1.2, sortable: false, lockPosition: 'left' },
    { colId: 'customer', headerName: 'Customer', field: 'customerName', cellRenderer: CustomerCell, minWidth: 180, flex: 1.2, sortable: false },
    { colId: 'shipTo', headerName: 'Ship to', valueGetter: (p) => (p.data ? shipToCountryOfRow(p.data) || '—' : ''), minWidth: 90, width: 100, sortable: false },
    { colId: 'items', headerName: 'Items', valueGetter: (p) => (p.data ? itemsWords(p.data) : ''), cellRenderer: ItemsCell, minWidth: 150, flex: 0.9, sortable: false },
    { colId: 'stock', headerName: 'Stock', valueGetter: (p) => p.data?.stockState ?? '', cellRenderer: StockCell, minWidth: 170, flex: 1, sortable: false },
    {
      colId: 'value', headerName: 'Value', valueGetter: (p) => (p.data ? moneyWords(p.data.totalPrice, p.data.currencyCode) : ''),
      minWidth: 110, width: 120, sortable: false, type: 'rightAligned',
    },
    { colId: 'shipBy', headerName: 'Ship by', valueGetter: (p) => p.data?.shipByDate ?? '', cellRenderer: ShipByCell, minWidth: 140, width: 150, sortable: false },
    {
      colId: 'action', headerName: 'Action', cellRenderer: ActionCell, cellRendererParams: { verbs }, minWidth: 200, width: 220,
      sortable: false, resizable: false, suppressHeaderMenuButton: true,
    },
  ]
}
