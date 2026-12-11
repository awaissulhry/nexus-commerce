'use client'

/**
 * Outbound › Shipments — the sheet's columns (board O18LabelToBuy): tick · Order (number, tags, channel · buyer) · Items
 * (OrderLine) · Status or Problem · Carrier · tracking · the tab's date · Label cost · To channel · Action (pinned right).
 * Which of them a tab shows and their heads come from `tabColumns` (the board's rules). Built per tab with no row data in
 * them; the page's state (rates, busy rows, held reason, the order link) comes through the grid's `context`. The server
 * sorts (the Sort filter): no column sorts on the client.
 *
 * Action: Label to buy — "Buy label · €price" (the rate read for the row; held with the reason while it is not known)
 * or "Enter tracking" for a manual carrier ("Tracking saved" after). Label printed, In transit, Delivered — the
 * LaterTabActions (Mark shipped, Reprint; Mark delivered (Coming later); Open). Exceptions and Trash — the
 * ExcTrashActions (the problem's button and the ⋯ menu; Restore).
 */
import { memo, type RefObject } from 'react'
import { Tag as TagIcon, Truck } from 'lucide-react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { MoreLines } from '../../_ui/OrderLine'
import { lineRest, orderLineWords } from '../../_lib/orderLineModel'
import { OrderTags } from '../../_ui/OrderTags'
import { moneyButtonLabel } from '../../_ui/moneyButtonWords'
import { ExcTrashActions } from './ExcTrashActions'
import { LaterTabActions } from './LaterTabActions'
import { GiveWay, Keep, SubLine } from './SubLine'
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
  /** A step runs on the page (a buy, a Mark shipped, a void run): every other row's steps wait for it. */
  running: boolean
  orderLink: (orderId: string) => string
  buy: (row: ShipRow) => void
  track: (row: ShipRow) => void
  /** Label printed: the row's steps (usePrintedSteps). */
  ship: (row: ShipRow) => void
  reprint: (row: ShipRow) => void
  voidOne: (row: ShipRow) => void
  openOrder: (orderId: string) => void
  /** Exceptions and Trash: the row's steps (useExcTrashSteps). */
  retry: (row: ShipRow) => void
  release: (row: ShipRow) => void
  contact: (row: ShipRow) => void
  /** Exceptions: the carrier's tracking page (Track). */
  openTracking: (row: ShipRow) => void
  restore: (row: ShipRow) => void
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

/**
 * The order's first line (OrderLine's list form: title over "SKU · variant · × qty · +n more"), with the SKU and the
 * "+n more" trigger whole and the variant words giving way (SubLine).
 */
const ItemsCell = memo(function ItemsCell({ data }: Cell) {
  if (!data) return null
  const lines = data.items.map((it) => ({ sku: it.sku, title: it.title, variant: it.variant, qty: it.quantity, image: it.thumbnailUrl }))
  const first = lines[0]
  if (!first) return <IdentityCell noImage title="—" />
  const w = orderLineWords(lines)
  const rest = lineRest(first)
  return (
    <IdentityCell
      image={w.image}
      title={<span className="nds-cell-value-text" title={w.firstTitle}>{w.firstTitle}</span>}
      sub={<SubLine>
        <Keep mono title={first.sku}>{first.sku}</Keep>
        <GiveWay title={rest}>{rest}</GiveWay>
        {w.more > 0 && <Keep>· <MoreLines lines={lines} more={w.more} /></Keep>}
      </SubLine>}
    />
  )
})

const StatusCell = memo(function StatusCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  // The sub (Problem: "eBay refused the carrier name: …") ends in an ellipsis when the column is narrow, never a bare cut.
  return <IdentityCell noImage title={<Tag tone={v.stTone}>{v.stText}</Tag>} sub={v.stSub ? <SubLine><GiveWay title={v.stSub}>{v.stSub}</GiveWay></SubLine> : undefined} />
})

const CarrierCell = memo(function CarrierCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  // The tracking number is drawn whole (people copy it); the service name gives way. No service → no empty span (and no
  // stray gap) before the number.
  return (
    <IdentityCell
      noImage
      title={v.carrier}
      sub={<SubLine>{v.service && <GiveWay title={v.service}>{v.service}</GiveWay>}{v.sep && <Keep>·</Keep>}{v.tracking && <Keep mono title={v.tracking}>{v.tracking}</Keep>}</SubLine>}
    />
  )
})

/** End of day (board O34): "carrier · service" on the title line, the tracking number whole under it. */
const CarrierServiceCell = memo(function CarrierServiceCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  const title = [v.carrier, v.service].filter(Boolean).join(' · ')
  return <IdentityCell noImage title={<span className="nds-cell-value-text" title={title}>{title}</span>} sub={<SubLine><Keep mono title={v.tracking}>{v.tracking}</Keep></SubLine>} />
})

const DateCell = memo(function DateCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  // A date that does not fit ends in "…" with the whole words in its tip, never a bare cut (lead L9).
  return (
    <IdentityCell
      noImage
      title={<span className={`nds-cell-date ${s.giveWay}`} title={v.date}>{v.date}</span>}
      sub={v.dateSub ? <SubLine><GiveWay title={v.dateSub}>{v.dateSub}</GiveWay></SubLine> : undefined}
    />
  )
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
  // No upload to speak of: a plain dash (the board draws text tags only, never an empty pill).
  return v.upText === '—' ? <span className="nds-cell-muted">—</span> : <Tag tone={v.upTone}>{v.upText}</Tag>
})

/** Label to buy: Buy label · €price, or Enter tracking (manual carrier). */
function ActionCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (ctx.tab === 'exceptions' || ctx.tab === 'trash') return <ExcTrashActions row={data} ctx={ctx} />
  if (ctx.tab !== 'label_to_buy') return <LaterTabActions row={data} ctx={ctx} />
  if (data.carrierCode === 'MANUAL') {
    if (ctx.tracked.has(data.id)) return <span className={s.actions}><Tag tone="success">Tracking saved</Tag></span>
    return (
      <span className={s.actions}>
        <Button size="sm" variant="primary" onClick={() => ctx.track(data)} heldReason={ctx.heldReason}>
          <Truck size={13} aria-hidden /> Enter tracking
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
  const w = SHIP_WIDTHS[tab]
  return [
    { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.order?.channelOrderId ?? '', cellRenderer: OrderCell, minWidth: w.order, flex: 1.2 },
    { colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.items[0]?.sku ?? '', cellRenderer: ItemsCell, minWidth: w.items, flex: 1.4 },
    { colId: 'status', headerName: c.statusHead, valueGetter: (p) => p.data?.status ?? '', cellRenderer: StatusCell, minWidth: 86, width: w.status, hide: !c.showStatus },
    { colId: 'carrier', headerName: 'Carrier · tracking', valueGetter: (p) => p.data?.trackingNumber ?? '', cellRenderer: CarrierCell, minWidth: w.carrier, flex: 1.2 },
    { colId: 'date', headerName: c.dateHead, valueGetter: (p) => p.data?.createdAt ?? '', cellRenderer: DateCell, minWidth: 100, width: w.date },
    { colId: 'money', headerName: c.moneyHead, valueGetter: (p) => p.data?.costCents ?? null, cellRenderer: MoneyCell, minWidth: 88, width: w.money, type: 'rightAligned', hide: !c.showMoney },
    { colId: 'upload', headerName: 'To channel', valueGetter: (p) => p.data?.trackingUpload?.status ?? '', cellRenderer: UploadCell, minWidth: 80, width: w.upload, hide: !c.showTrack },
    { colId: 'action', headerName: 'Action', cellRenderer: ActionCell, minWidth: 120, width: w.action, pinned: 'right', resizable: false },
  ]
}

/**
 * The widths per tab (measured at 1440, 2026-12-11; lead L9): every column the tab shows fits the 1372 px sheet without a
 * sideways scroll or a column under the pinned Action, and the words the boards show whole stay whole — the order number
 * with "FBM · Prime · Business" (Label to buy, Label printed: 331), the R5 dates ("Shipped Thu 10 Dec · 1 day" on
 * Delivered: 164; "Tue 8 Dec 22:45" on Exceptions: 118), the SKU with "· Red · S · × 1" and "Poste Italiane Crono" (In
 * transit). Order, Items and Carrier are minimums (they share what is left); the rest are fixed. Action holds its
 * buttons whole (Label printed: Mark shipped, Reprint; Exceptions: Retry tracking, ⋯; In transit: Mark delivered).
 */
const SHIP_WIDTHS: Record<ShipTab, { order: number; items: number; status: number; carrier: number; date: number; money: number; upload: number; action: number }> = {
  label_to_buy: { order: 331, items: 322, status: 122, carrier: 220, date: 116, money: 110, upload: 110, action: 190 },
  label_printed: { order: 331, items: 280, status: 150, carrier: 240, date: 116, money: 110, upload: 110, action: 200 },
  in_transit: { order: 262, items: 293, status: 86, carrier: 251, date: 114, money: 90, upload: 82, action: 150 },
  delivered: { order: 300, items: 280, status: 150, carrier: 240, date: 164, money: 104, upload: 100, action: 120 },
  exceptions: { order: 250, items: 260, status: 180, carrier: 225, date: 118, money: 92, upload: 88, action: 190 },
  trash: { order: 300, items: 280, status: 150, carrier: 260, date: 140, money: 110, upload: 110, action: 130 },
}

/** The cells, for the markup test. */
export const SHIP_CELLS = { OrderCell, ItemsCell, StatusCell, CarrierCell, CarrierServiceCell, DateCell, MoneyCell, UploadCell, ActionCell }
