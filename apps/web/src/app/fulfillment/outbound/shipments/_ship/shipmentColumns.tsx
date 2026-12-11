'use client'

/**
 * Outbound › Shipments — the sheet's columns (board O18LabelToBuy): tick · Order (number, tags, channel · buyer) · Items
 * (OrderLine) · Status or Problem · Carrier · tracking · the tab's date · Label cost · To channel · Action (pinned right).
 * Which of them a tab shows and their heads come from `tabColumns` (the board's rules). Built per tab with no row data in
 * them; the page's state (rates, busy rows, held reason, the order link) comes through the grid's `context`. The server
 * sorts (the Sort filter): no column sorts on the client.
 *
 * Action, this PR: Label to buy only — "Buy label · €price" (the rate read for the row; held with the reason while it is
 * not known) or "Enter tracking" for a manual carrier ("Tracking saved" after). A bought parcel leaves the tab on the
 * read that follows the buy. The other tabs' row actions come with their own PRs: there the column is not shown.
 */
import { memo, type RefObject } from 'react'
import { Tag as TagIcon } from 'lucide-react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OrderLine } from '../../_ui/OrderLine'
import { OrderTags } from '../../_ui/OrderTags'
import { moneyButtonLabel } from '../../_ui/moneyButtonWords'
import { READING_RATE, shipRowView, tabColumns, type RateRead, type ShipRow, type ShipTab } from './shipmentsModel'
import s from './shipments.module.css'

/** What a cell needs from the page now. */
export interface ShipGridContext {
  tab: ShipTab
  now: Date
  rates: Readonly<Record<string, RateRead | undefined>>
  /** Why a row may not be bought now (being bought, or its last buy is not settled), by id. */
  blocked: Readonly<Record<string, string>>
  /** Manual rows whose tracking was saved here. */
  tracked: ReadonlySet<string>
  /** The person may not change shipments: the reason, else null. */
  heldReason: string | null
  orderLink: (orderId: string) => string
  buy: (row: ShipRow) => void
  track: (row: ShipRow) => void
}

type Cell = ICellRendererParams<ShipRow, unknown, { ref: RefObject<ShipGridContext> }>

const view = (data: ShipRow, ctx: ShipGridContext) => shipRowView(data, ctx.tab, ctx.now, ctx.rates[data.id])

const OrderCell = memo(function OrderCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  const title = v.orderId
    ? <Link href={ctx.orderLink(v.orderId)} className={`nds-cell-title-link ${s.orderRef}`} title="Open the order">{v.orderRef}</Link>
    : <span className={`nds-cell-strong ${s.orderRef}`}>{v.orderRef}</span>
  // Not IdentityCell: its title row caps at 330 px and cuts the number first. Here the number stays whole and the tags
  // give way when the column is narrow (board O18: number, tags, then channel · buyer under it).
  return (
    <div className={s.orderCell}>
      <div className={s.orderTitle}>
        {title}
        <span className={s.tags}><OrderTags channel={v.channel} market={v.market} fulfilment={v.fulfilment} prime={v.prime} business={v.business} hideChannel /></span>
      </div>
      <div className="nds-cell-sub" title={v.chanBuyer}>{v.chanBuyer}</div>
    </div>
  )
})

const ItemsCell = memo(function ItemsCell({ data }: Cell) {
  return data ? <OrderLine lines={data.items.map((it) => ({ sku: it.sku, title: it.title, variant: it.variant, qty: it.quantity, image: it.thumbnailUrl }))} /> : null
})

const StatusCell = memo(function StatusCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  return <IdentityCell noImage title={<Tag tone={v.stTone}>{v.stText}</Tag>} sub={v.stSub ? <span title={v.stSub}>{v.stSub}</span> : undefined} />
})

const CarrierCell = memo(function CarrierCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  return (
    <IdentityCell
      noImage
      title={v.carrier}
      sub={<><span>{v.service}</span>{v.sep && <span> · </span>}<span className="nds-cell-sku">{v.tracking}</span></>}
    />
  )
})

const DateCell = memo(function DateCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  return <IdentityCell noImage title={<span className="nds-cell-date">{v.date}</span>} sub={v.dateSub ? <span>{v.dateSub}</span> : undefined} />
})

const MoneyCell = memo(function MoneyCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  return <div className={s.money}><IdentityCell noImage title={v.money} sub={<span>{v.moneySub}</span>} /></div>
})

const UploadCell = memo(function UploadCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  return <Tag tone={v.upTone}>{v.upText}</Tag>
})

/** Label to buy: Buy label · €price, or Enter tracking (manual carrier). */
function ActionCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx || ctx.tab !== 'label_to_buy') return null
  if (data.carrierCode === 'MANUAL') {
    if (ctx.tracked.has(data.id)) return <span className={s.actions}><Tag tone="success">Tracking saved</Tag></span>
    return (
      <span className={s.actions}>
        <Button size="sm" variant="primary" onClick={() => ctx.track(data)} heldReason={ctx.heldReason}>
          <TagIcon size={13} aria-hidden /> Enter tracking
        </Button>
      </span>
    )
  }
  const rate = ctx.rates[data.id]
  const amount = rate?.state === 'read' ? { value: rate.rate.priceEur, currency: 'EUR' } : null
  const held = ctx.heldReason
    ?? ctx.blocked[data.id]
    ?? (rate?.state === 'none' ? rate.reason : rate?.state === 'read' ? null : READING_RATE)
  return (
    <span className={s.actions}>
      <Button size="sm" variant="primary" onClick={() => ctx.buy(data)} heldReason={held}>
        <TagIcon size={13} aria-hidden /> {moneyButtonLabel({ verb: 'Buy', noun: 'label', amount })}
      </Button>
    </span>
  )
}

/** No column menus and no client sort: the server orders the rows (Sort filter). */
export const SHIP_DEFAULT_COLDEF: ColDef<ShipRow> = { suppressHeaderMenuButton: true, sortable: false }

/** The columns of a tab: the board's rules decide which show and what their heads say. */
export function shipColumns(tab: ShipTab): ColDef<ShipRow>[] {
  const c = tabColumns(tab)
  return [
    { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.order?.channelOrderId ?? '', cellRenderer: OrderCell, minWidth: 300, flex: 1.4 },
    { colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.items[0]?.sku ?? '', cellRenderer: ItemsCell, minWidth: 240, flex: 1.4 },
    { colId: 'status', headerName: c.statusHead, valueGetter: (p) => p.data?.status ?? '', cellRenderer: StatusCell, minWidth: 150, width: 170, hide: !c.showStatus },
    { colId: 'carrier', headerName: 'Carrier · tracking', valueGetter: (p) => p.data?.trackingNumber ?? '', cellRenderer: CarrierCell, minWidth: 200, flex: 1.1 },
    { colId: 'date', headerName: c.dateHead, valueGetter: (p) => p.data?.createdAt ?? '', cellRenderer: DateCell, minWidth: 130, width: 150 },
    { colId: 'money', headerName: c.moneyHead, valueGetter: (p) => p.data?.costCents ?? null, cellRenderer: MoneyCell, minWidth: 110, width: 120, type: 'rightAligned', hide: !c.showMoney },
    { colId: 'upload', headerName: 'To channel', valueGetter: (p) => p.data?.trackingUpload?.status ?? '', cellRenderer: UploadCell, minWidth: 110, width: 120, hide: !c.showTrack },
    { colId: 'action', headerName: 'Action', cellRenderer: ActionCell, minWidth: 160, width: 190, pinned: 'right', resizable: false, hide: tab !== 'label_to_buy' },
  ]
}

/** The cells, for the markup test. */
export const SHIP_CELLS = { OrderCell, ItemsCell, StatusCell, CarrierCell, DateCell, MoneyCell, UploadCell, ActionCell }
