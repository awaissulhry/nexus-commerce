'use client'

/**
 * Outbound › Shipments — the sheet's columns (boards O18–O21, visual pass P1 §3.5): tick · Order (number, tags, channel ·
 * buyer) · Items (OrderLine) · Problem (Exceptions) or Status (Trash) · Where it is (the row's stage line, every tab but
 * Trash) · Carrier · tracking (with the warehouse Pill) · Moved to trash (Trash) · Label cost ("est." Pill) · To channel
 * (a dot Pill; In transit, Delivered) · Action (pinned right). Which of them a tab shows and their heads come from
 * `tabColumns` (the board's rules). Built per tab with no row data in
 * them; the page's state (rates, busy rows, held reason, the order link) comes through the grid's `context`. The server
 * sorts (the Sort filter): no column sorts on the client.
 *
 * Action: Label to buy — "Buy label · €price" (the rate read for the row; held with the reason while it is not known)
 * or "Enter tracking" for a manual carrier ("Mark shipped" and "Change" once it has its number). Label printed, In transit, Delivered — the
 * LaterTabActions (Mark shipped, Reprint; Mark delivered; Open). Exceptions and Trash — the
 * ExcTrashActions (the problem's button and the ⋯ menu; Restore).
 */
import { memo, type RefObject } from 'react'
import { Tag as TagIcon, Truck } from 'lucide-react'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { DueCell } from '@/design-system/components/DueCell'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { Button, Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { MoreLines } from '../../_ui/OrderLine'
import { orderLineWords } from '../../_lib/orderLineModel'
import { AskLine } from '../../_ui/AskLine'
import { OrderTags } from '../../_ui/OrderTags'
import { moneyButtonLabel } from '../../_ui/moneyButtonWords'
import { OWN_COURIER } from '../../_order/parcelsModel'
import { outboundHref } from '../../_lib/outboundRoutes'
import { hasTypedTracking } from './phoneModel'
import { PRINTED_HELD } from './printedModel'
import { ExcTrashActions } from './ExcTrashActions'
import { DUE_BAR_WORDS } from '../../../_lib/ageWords'
import { LaterTabActions } from './LaterTabActions'
import { GiveWay, Keep, SkuPart, SubLine } from './SubLine'
import { READING_RATE, exceptionWords, shipRowView, tabColumns, waitHeld, type RateRead, type ShipRow, type ShipTab } from './shipmentsModel'
import { costView, problemView, stageSteps, uploadPillTone } from './stageModel'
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
  /** "I use my own courier": no label, the number is typed. */
  ownCourier: (row: ShipRow) => void
  /** Label printed: the row's steps (usePrintedSteps). */
  ship: (row: ShipRow) => void
  reprint: (row: ShipRow) => void
  /** In transit: the parcel arrived, and the carrier did not say so. Asks first. */
  deliver: (row: ShipRow) => void
  voidOne: (row: ShipRow) => void
  /** A cancelled order: a person saw at the carrier that its label is void. */
  labelSettled: (row: ShipRow) => void
  /** The buyer has a new address at the shop: a person says that the label is right all the same. */
  labelRight: (row: ShipRow) => void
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
        <span className={s.tags}><OrderTags channel={v.channel} market={v.market} fulfilment={v.fulfilment} prime={v.prime} business={v.business} payment={v.payment} hideChannel /></span>
      </div>
      <div className="nds-cell-sub">
        {data.askFirst ? <AskLine why={data.askFirst} after={<span title={v.chanBuyer}>{v.chanBuyer}</span>} /> : <span className="nds-cell-value-text" title={v.chanBuyer}>{v.chanBuyer}</span>}
      </div>
    </div>
  )
})

/**
 * The order's first line, in the order of the ship queue: the title with "+n more", over "SKU · × qty · variant". What stands last
 * gives way: at 1280 the old order ("… · × qty · +n more" at the end) cut how many. The SKU says colour and size too.
 */
const ItemsCell = memo(function ItemsCell({ data }: Cell) {
  if (!data) return null
  const lines = data.items.map((it) => ({ sku: it.sku, title: it.title, variant: it.variant, qty: it.quantity, image: it.thumbnailUrl }))
  const first = lines[0]
  if (!first) return <IdentityCell noImage title="—" />
  const w = orderLineWords(lines)
  const kind = first.variant?.trim()
  return (
    <IdentityCell
      image={w.image}
      title={<><span className="nds-cell-value-text" title={w.firstTitle}>{w.firstTitle}</span>{w.more > 0 && <Keep><MoreLines lines={lines} more={w.more} /></Keep>}</>}
      sub={<SubLine>
        <SkuPart beside="qty">{first.sku}</SkuPart>
        <Keep>× {first.qty}</Keep>
        {kind && <GiveWay title={kind}>· {kind}</GiveWay>}
      </SubLine>}
    />
  )
})

const StatusCell = memo(function StatusCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (ctx.tab === 'exceptions') return <ProblemCell row={data} ctx={ctx} />
  const v = view(data, ctx)
  // The sub (Problem: "eBay refused the carrier name: …") ends in an ellipsis when the column is narrow, never a bare cut.
  return <IdentityCell noImage title={<Tag tone={v.stTone}>{v.stText}</Tag>} sub={v.stSub ? <SubLine><GiveWay title={v.stSub}>{v.stSub}</GiveWay></SubLine> : undefined} />
})

/**
 * Exceptions' Problem (board O20): the reason as a dot Pill (its whole sentence in the tip) and, for the two timed reasons,
 * the age bar (hours since the label / since shipped, full at 72 h); Upload failed links to the Tracking detail; the
 * others keep their line ("Carrier sent it back 2 days ago").
 */
function ProblemCell({ row, ctx }: { row: ShipRow; ctx: ShipGridContext }) {
  const words = exceptionWords(row, ctx.now)
  const p = problemView(row, ctx.now, words)
  return (
    <div className={s.problem}>
      <Pill tone={p.tone} dot title={p.title}>{p.text}</Pill>
      {p.age ? (
        <DueCell variant="bar" value={{ due: p.age.since }} now={ctx.now} lateInHours labels={DUE_BAR_WORDS} title={p.age.title} />
      ) : p.text === 'Upload failed' ? (
        <Link href={outboundHref('tracking', { tab: 'failed', upload: p.uploadId ?? undefined })} className={`nds-cell-title-link ${s.problemLink}`} title={p.title}>Tracking detail</Link>
      ) : words.sub ? (
        <span className="nds-cell-sub"><span className="nds-cell-value-text" title={words.sub}>{words.sub}</span></span>
      ) : null}
    </div>
  )
}

/**
 * Where it is (P1 §3.5, boards O18–O20): the row's stage line — six dots, the current step's name and how long it has
 * waited there; a stalled step is red with its age. On Exceptions the Problem says what is late: no late words here.
 */
const StageCell = memo(function StageCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  let steps = stageSteps(data, ctx.now)
  // The step keeps its age ("First scan 191 h", audit V NIT): every row of the tab says how long it has waited.
  if (ctx.tab === 'exceptions' && steps.some((st) => st.late)) steps = steps.map((st) => ({ ...st, late: undefined }))
  return <div className={s.stage}><MilestoneTracker steps={steps} layout="compact" stepOf={false} label="Where it is" /></div>
})

const CarrierCell = memo(function CarrierCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  const wh = data.warehouse?.code
  // The tracking number stands first and whole (people copy it; only one longer than the column ends in "…"); the service name after
  // it gives way. No service → no empty span and no stray dot. The warehouse is a small Pill beside the carrier (P1 §3.5).
  return (
    <IdentityCell
      noImage
      title={<span className={s.carrierTitle}>
        <span className="nds-cell-value-text" title={v.carrier}>{v.carrier}</span>
        {wh && <Pill tone="neutral" title={`Ships from warehouse ${wh}`}>{wh}</Pill>}
      </span>}
      sub={<SubLine>{v.tracking && <SkuPart beside={v.service ? 'words' : undefined}>{v.tracking}</SkuPart>}{v.service && <GiveWay title={v.service}>{v.sep ? '· ' : ''}{v.service}</GiveWay>}</SubLine>}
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

/** Label cost (P1 §3.5): "€9.85" and, when the carrier has not sent the real cost, a small "est." Pill before it. */
const MoneyCell = memo(function MoneyCell({ data }: Cell) {
  if (!data) return null
  const c = costView(data)
  return (
    <div className={s.money}>
      {c.est && <Pill tone="neutral" title={c.title}>est.</Pill>}
      <span className={c.money === '—' ? 'nds-cell-muted' : 'nds-cell-value-text'} title={c.est ? 'Estimated' : c.title}>{c.money}</span>
    </div>
  )
})

/** To channel (P1 §3.5): a dot Pill, the word in its name ("Tracking to eBay: Sent"); nothing to speak of → "—". */
const UploadCell = memo(function UploadCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const v = view(data, ctx)
  if (v.upText === '—') return <span className="nds-cell-muted">—</span>
  const channel = v.chanBuyer.split(' · ')[0] || 'the channel'
  return <Pill tone={uploadPillTone(v.upText)} dot aria-label={`Tracking to ${channel}: ${v.upText}`}>{v.upText}</Pill>
})

/** Label to buy: Buy label · €price; a manual carrier Enter tracking, then Mark shipped (and Change for a wrong number). */
function ActionCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (ctx.tab === 'exceptions' || ctx.tab === 'trash') return <ExcTrashActions row={data} ctx={ctx} />
  if (ctx.tab !== 'label_to_buy') return <LaterTabActions row={data} ctx={ctx} />
  if (data.carrierCode === 'MANUAL') {
    if (hasTypedTracking(data, ctx.tracked.has(data.id))) {
      const held = ctx.heldReason ?? ctx.blocked[data.id] ?? waitHeld(data) ?? (ctx.running ? PRINTED_HELD.running : null)
      return (
        <span className={s.actions}>
          <Button size="sm" variant="primary" onClick={() => ctx.ship(data)} heldReason={held}>Mark shipped</Button>
          <Button size="sm" onClick={() => ctx.track(data)} heldReason={ctx.heldReason} aria-label="Change the tracking number">Change</Button>
        </span>
      )
    }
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
    ?? waitHeld(data)
    ?? (rate?.state === 'none' ? rate.reason : rate?.state === 'read' ? null : READING_RATE)
  return (
    <span className={s.actions}>
      <Button size="sm" variant="primary" onClick={() => ctx.buy(data)} heldReason={held}>
        <TagIcon size={13} aria-hidden /> {moneyButtonLabel({ verb: 'Buy', noun: 'label', amount })}
      </Button>
      <Button size="sm" onClick={() => ctx.ownCourier(data)} heldReason={ctx.heldReason ?? ctx.blocked[data.id] ?? null} aria-label={OWN_COURIER} title={OWN_COURIER}><Truck size={13} aria-hidden /></Button>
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
    { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.order?.channelOrderId ?? '', cellRenderer: OrderCell, ...share(w.order) },
    { colId: 'items', headerName: 'Items', valueGetter: (p) => p.data?.items[0]?.sku ?? '', cellRenderer: ItemsCell, ...share(w.items) },
    { colId: 'status', headerName: c.statusHead, valueGetter: (p) => `${p.data?.status ?? ''}|${p.data?.exceptionReason ?? ''}`, cellRenderer: StatusCell, minWidth: 86, width: w.status, hide: !c.showStatus },
    // The value carries the status and the step's start, so the cell redraws when the parcel moves on.
    { colId: 'stage', headerName: 'Where it is', valueGetter: (p) => `${p.data?.status ?? ''}|${p.data?.lastTrackingAt ?? ''}|${p.data?.shippedAt ?? ''}`, cellRenderer: StageCell, minWidth: 140, width: w.stage, hide: !c.showStage },
    { colId: 'carrier', headerName: 'Carrier · tracking', valueGetter: (p) => p.data?.trackingNumber ?? '', cellRenderer: CarrierCell, ...share(w.carrier) },
    { colId: 'date', headerName: c.dateHead, valueGetter: (p) => p.data?.deletedAt ?? p.data?.createdAt ?? '', cellRenderer: DateCell, minWidth: 100, width: w.date, hide: !c.showDate },
    { colId: 'money', headerName: c.moneyHead, valueGetter: (p) => p.data?.costCents ?? null, cellRenderer: MoneyCell, minWidth: 88, width: w.money, type: 'rightAligned', hide: !c.showMoney },
    { colId: 'upload', headerName: 'To channel', valueGetter: (p) => p.data?.trackingUpload?.status ?? '', cellRenderer: UploadCell, minWidth: 80, width: w.upload, hide: !c.showTrack },
    { colId: 'action', headerName: 'Action', cellRenderer: ActionCell, minWidth: 120, width: w.action, pinned: 'right', resizable: false },
  ]
}

/**
 * The widths per tab (boards O18–O21 at 1440): every column the tab shows fits the 1372 px sheet without a sideways
 * scroll or a column under the pinned Action. Order, Items and Carrier share what is left in the proportion of their numbers,
 * and give way together on a screen of 1280 (as minimums they pushed the rest under the pinned Action there); the rest are fixed. Action holds its buttons whole (Label printed: Mark shipped + Reprint; Exceptions: Retry tracking + ⋯; In
 * transit: Mark delivered). Audit V: the Order column holds "number FBM Prime Business" whole on every tab (≥ 300 px);
 * the sum stays under 1372 − the 40 px tick column, so nothing sits under the pinned Action.
 */
const SHIP_WIDTHS: Record<ShipTab, { order: number; items: number; status: number; stage: number; carrier: number; date: number; money: number; upload: number; action: number }> = {
  label_to_buy: { order: 331, items: 280, status: 0, stage: 176, carrier: 230, date: 0, money: 0, upload: 0, action: 222 },
  label_printed: { order: 340, items: 250, status: 0, stage: 180, carrier: 220, date: 0, money: 110, upload: 0, action: 190 },
  in_transit: { order: 300, items: 230, status: 0, stage: 170, carrier: 220, date: 0, money: 100, upload: 110, action: 160 },
  delivered: { order: 300, items: 240, status: 0, stage: 170, carrier: 220, date: 0, money: 100, upload: 110, action: 130 },
  exceptions: { order: 300, items: 220, status: 168, stage: 140, carrier: 190, date: 0, money: 100, upload: 0, action: 190 },
  trash: { order: 330, items: 290, status: 128, stage: 0, carrier: 250, date: 156, money: 0, upload: 0, action: 130 },
}

/** A column that shares the room: its board width as its part, and a fifth less at the least. */
function share(width: number) { return { minWidth: Math.round(width * 0.8), flex: width / 100 } }

/** The cells, for the markup test. */
export const SHIP_CELLS = { OrderCell, ItemsCell, StatusCell, StageCell, CarrierCell, CarrierServiceCell, DateCell, MoneyCell, UploadCell, ActionCell }
