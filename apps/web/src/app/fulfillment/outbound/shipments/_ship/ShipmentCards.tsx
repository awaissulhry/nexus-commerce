'use client'

/**
 * Outbound › Shipments on a phone (≤ 760 px, board O18LabelToBuyPhone): the DS card list instead of the grid, 44 px
 * targets (`touch`). One card per parcel:
 *
 *   <order link>                                        [status]   (Exceptions: the problem)
 *   Amazon IT · [FBM] [Prime]
 *   [thumb]  XAVIA Summer Gloves · Red · S / XAVIA-GLV-RED-S × 1 · +1 more   (CardLine: the SKU whole)
 *   Sendcloud · GLS Business Parcel 0-2 kg · rate €6.20         (grey; other tabs: the tracking number)
 *   [ Buy label · €6.20 ] / [ Enter tracking ] / Tracking saved      Label to buy
 *   [ Mark shipped ]                                                 Label printed
 *   [ Open ]                                                         In transit · Delivered · Exceptions · Trash
 *
 * The bar holds the search ("Search or scan"), Filters and Select; under it the count and the cards' own sort ("Newest
 * first / Oldest first", the page's one sort; not in the phone's Filters). While Select is on, the cards' buttons step
 * aside (the board's `showAct`) and the bar offers the tab's bulk button. Five cards, then "Show n more". No key hint.
 */
import { useMemo, type ReactNode } from 'react'
import { Tag as TagIcon, Truck } from 'lucide-react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OrderTags } from '../../_ui/OrderTags'
import { moneyButtonLabel } from '../../_ui/moneyButtonWords'
import { CardLine } from './CardLine'
import { CARD_SORT_CHOICES, cardAction, cardCarrierLine, cardSortOf, shipSortOf } from './phoneModel'
import { PRINTED_HELD } from './printedModel'
import type { ShipGridContext } from './shipmentColumns'
import { READING_RATE, shipRowView, type ShipRow, type ShipSort } from './shipmentsModel'
import s from './shipments.module.css'

const CARD_COLUMNS: ColDef<ShipRow>[] = [
  { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.order?.channelOrderId ?? 'No order' },
  { colId: 'status', headerName: 'Status' },
  { colId: 'channel', headerName: 'Channel' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'carrier', headerName: 'Carrier · tracking' },
  { colId: 'action', headerName: 'Action' },
]

/**
 * The select-all box (it ticks the cards shown, not the ones behind "Show n more"): its name, and its visible words say
 * so too (lead brief 12-11: "Select all shown" on the phone, beside the count).
 */
const CARD_WORDS = { selectAll: 'Select all shown', selected: (n: number) => `Select all shown · ${n} selected` }

/** The card's one button, in the board's words. */
function CardButton({ row, ctx }: { row: ShipRow; ctx: ShipGridContext }) {
  const action = cardAction(row, ctx.tab, ctx.tracked.has(row.id))
  if (action === null) return null
  if (action === 'tracked') return <span className={s.phoneActions}><Tag tone="success">Tracking saved</Tag></span>
  if (action === 'track') {
    return (
      <span className={s.phoneActions}>
        <Button variant="primary" onClick={() => ctx.track(row)} heldReason={ctx.heldReason}>
          <Truck size={13} aria-hidden /> Enter tracking
        </Button>
      </span>
    )
  }
  if (action === 'buy') {
    const rate = ctx.rates[row.id]
    const amount = rate?.state === 'read' ? { value: rate.rate.priceEur, currency: 'EUR' } : null
    const held = ctx.heldReason
      ?? ctx.blocked[row.id]
      ?? (rate?.state === 'none' ? rate.reason : rate?.state === 'read' ? null : READING_RATE)
    return (
      <span className={s.phoneActions}>
        <Button variant="primary" onClick={() => ctx.buy(row)} heldReason={held}>
          <TagIcon size={13} aria-hidden /> {moneyButtonLabel({ verb: 'Buy', noun: 'label', amount })}
        </Button>
      </span>
    )
  }
  if (action === 'ship') {
    // Its own reason first (being worked on, a void with no known outcome …), then "a step is running" on the page.
    const held = ctx.heldReason ?? ctx.blocked[row.id] ?? (ctx.running ? PRINTED_HELD.running : null)
    return (
      <span className={s.phoneActions}>
        <Button variant="primary" onClick={() => ctx.ship(row)} heldReason={held}>
          <Truck size={13} aria-hidden /> Mark shipped
        </Button>
      </span>
    )
  }
  return (
    <span className={s.phoneActions}>
      <Button asChild>
        <Link href={ctx.orderLink(row.orderId as string)} scroll={false} aria-label={`Open ${row.order?.channelOrderId || 'the order'}`}>Open</Link>
      </Button>
    </span>
  )
}

export interface ShipmentCardsProps {
  /** The cards shown (the first five until "Show n more"); null while the first answer is read. */
  rows: readonly ShipRow[] | null
  ctx: ShipGridContext
  count: ReactNode
  search: ReactNode
  tools: ReactNode
  state: ReactNode
  selected: readonly string[]
  onSelect: (ids: string[]) => void
  /** The bulk bar's buttons while cards are ticked; null = no Select on this tab. */
  actions: ReactNode | null
  more: { label: string; onMore: () => void } | null
  /** The page's sort (`?sort=`); the cards' control sets the same one. */
  sort: ShipSort
  onSort: (sort: ShipSort) => void
}

export function ShipmentCards({ rows, ctx, count, search, tools, state, selected, onSelect, actions, more, sort, onSort }: ShipmentCardsProps) {
  const fields = useMemo(() => {
    const v = (r: ShipRow) => shipRowView(r, ctx.tab, ctx.now, ctx.rates[r.id])
    return {
      status: { role: 'aside' as const, draw: (r: ShipRow) => { const w = v(r); return <Tag tone={w.stTone}>{w.stText}</Tag> } },
      channel: {
        role: 'subtitle' as const,
        draw: (r: ShipRow) => { const w = v(r); return w.channel ? <OrderTags channel={w.channel} market={w.market} fulfilment={w.fulfilment} prime={w.prime} business={w.business} /> : 'No channel' },
      },
      items: { role: 'subtitle' as const, draw: (r: ShipRow) => { const w = v(r); return w.lines.length ? <CardLine lines={w.lines} /> : null } },
      carrier: { role: 'subtitle' as const, draw: (r: ShipRow) => cardCarrierLine(v(r), r.trackingNumber, ctx.tab, ctx.rates[r.id]) },
      // While Select is on, the card's button steps aside for the tick (board O18p `showAct`).
      action: { role: 'subtitle' as const, hideWhileSelecting: true, draw: (r: ShipRow) => <CardButton row={r} ctx={ctx} /> },
    }
  }, [ctx])
  return (
    <GridCardList<ShipRow>
      touch
      label="Shipments"
      rows={rows}
      rowId={(r) => r.id}
      columns={CARD_COLUMNS}
      fields={fields}
      hrefOf={(r) => (r.orderId ? ctx.orderLink(r.orderId) : null)}
      count={count}
      search={search}
      tools={tools}
      sort={cardSortOf(sort)}
      onSortChange={(next) => onSort(shipSortOf(next))}
      sortChoices={CARD_SORT_CHOICES}
      state={state}
      selection={actions ? { selected, onChange: onSelect, actions } : undefined}
      more={more}
      linkAs={Link}
      labels={CARD_WORDS}
    />
  )
}
