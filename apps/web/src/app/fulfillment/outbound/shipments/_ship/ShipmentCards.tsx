'use client'

/**
 * Outbound › Shipments on a phone (≤ 760 px, board O18LabelToBuyPhone): the DS card list instead of the grid, 44 px
 * targets (`touch`). One card per parcel:
 *
 *   <order link>                                        [status]   (Exceptions: the problem; Trash: the status)
 *   ●●◉○○○ Label  Step 3 of 6  3 h                                  (the stage line; not on Trash)
 *   Amazon IT · [FBM] [Prime]
 *   Moved to trash Yesterday 16:10 · by M. Prova                    (Trash only)
 *   [thumb]  XAVIA Summer Gloves · Red · S / XAVIA-GLV-RED-S × 1 · +1 more   (CardLine: the SKU whole)
 *   Sendcloud · GLS Business Parcel 0-2 kg · rate €6.20         (grey; other tabs: the tracking number)
 *   [ Buy label · €6.20 ] / [ Enter tracking ] / [ Mark shipped ]    Label to buy (a manual parcel with its number)
 *   [ Mark shipped ]                                                 Label printed
 *   [ Open ]                                                         In transit · Delivered · Exceptions · Trash
 *
 * The bar holds the search ("Search"), Filters and Select; under it the count and the cards' own sort ("Newest
 * first / Oldest first", the page's one sort; not in the phone's Filters), with the "Trash n" chip beside the count. While Select is on, the cards' buttons step
 * aside (the board's `showAct`) and the bar offers the tab's bulk button. Five cards, then "Show n more". No key hint.
 */
import { useMemo, type ReactNode } from 'react'
import { Tag as TagIcon, Truck } from 'lucide-react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OWN_COURIER } from '../../_order/parcelsModel'
import { AskWords } from '../../_ui/AskLine'
import { OrderTags } from '../../_ui/OrderTags'
import { moneyButtonLabel } from '../../_ui/moneyButtonWords'
import { CardLine } from './CardLine'
import { CARD_SORT_CHOICES, cardAction, cardCarrierLine, cardSortOf, shipSortOf, tickedWords } from './phoneModel'
import { PRINTED_HELD } from './printedModel'
import type { ShipGridContext } from './shipmentColumns'
import { READING_RATE, shipRowView, waitHeld, type ShipRow, type ShipSort } from './shipmentsModel'
import { stageSteps } from './stageModel'
import s from './shipments.module.css'

const CARD_COLUMNS: ColDef<ShipRow>[] = [
  { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.order?.channelOrderId ?? 'No order' },
  { colId: 'status', headerName: 'Status' },
  { colId: 'stage', headerName: 'Where it is' },
  { colId: 'moved', headerName: 'Moved to trash' },
  { colId: 'channel', headerName: 'Channel' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'carrier', headerName: 'Carrier · tracking' },
  { colId: 'action', headerName: 'Action' },
]

/**
 * The select-all box's name (it ticks the cards shown, not the ones behind "Show n more"), for a screen reader; its
 * visible words are "n selected" (board O18ShipmentsPhone), and with more cards behind it how to take them (`tickedWords`).
 */
const CARD_WORDS = { selectAll: 'Select all shown' }

/** The card's one button, in the board's words. */
function CardButton({ row, ctx }: { row: ShipRow; ctx: ShipGridContext }) {
  const action = cardAction(row, ctx.tab, ctx.tracked.has(row.id))
  if (action === null) return null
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
      ?? waitHeld(row)
      ?? (rate?.state === 'none' ? rate.reason : rate?.state === 'read' ? null : READING_RATE)
    return (
      <span className={s.phoneActions}>
        <Button variant="primary" onClick={() => ctx.buy(row)} heldReason={held}>
          <TagIcon size={13} aria-hidden /> {moneyButtonLabel({ verb: 'Buy', noun: 'label', amount })}
        </Button>
        <Button onClick={() => ctx.ownCourier(row)} heldReason={ctx.heldReason ?? ctx.blocked[row.id] ?? null}>{OWN_COURIER}</Button>
      </span>
    )
  }
  if (action === 'ship') {
    // Its own reason first (being worked on, a void with no known outcome …), then "a step is running" on the page.
    const held = ctx.heldReason ?? ctx.blocked[row.id] ?? waitHeld(row) ?? (ctx.running ? PRINTED_HELD.running : null)
    return (
      <span className={s.phoneActions}>
        <Button variant="primary" onClick={() => ctx.ship(row)} heldReason={held}>
          <Truck size={13} aria-hidden /> Mark shipped
        </Button>
        {ctx.tab === 'label_to_buy' && <Button onClick={() => ctx.track(row)} heldReason={ctx.heldReason}>Change tracking</Button>}
      </span>
    )
  }
  return (
    <span className={s.phoneActions}>
      {ctx.tab === 'in_transit' && <Button onClick={() => ctx.deliver(row)} heldReason={ctx.heldReason ?? ctx.blocked[row.id] ?? (ctx.running ? PRINTED_HELD.running : null)}>Mark delivered</Button>}
      <Button asChild>
        <Link href={ctx.orderLink(row.orderId as string)} scroll={false} aria-label={`Open ${row.order?.channelOrderId || 'the order'}`}>Open</Link>
      </Button>
    </span>
  )
}

export interface ShipmentCardsProps {
  /** The cards shown (the first five until "Show n more"); null while the first answer is read. */
  rows: readonly ShipRow[] | null
  /** How many cards there are with the ones behind "Show n more". */
  loaded: number
  ctx: ShipGridContext
  count: ReactNode
  /** Beside the count: the "Trash n" chip. */
  meta?: ReactNode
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

export function ShipmentCards({ rows, loaded, ctx, count, meta, search, tools, state, selected, onSelect, actions, more, sort, onSort }: ShipmentCardsProps) {
  const fields = useMemo(() => {
    const v = (r: ShipRow) => shipRowView(r, ctx.tab, ctx.now, ctx.rates[r.id])
    return {
      // The status tag only where the desktop keeps the column (Exceptions: the problem; Trash: "Draft"); else the stage line says it.
      // (A column with no override and no value draws nothing.)
      ...(ctx.tab === 'exceptions' || ctx.tab === 'trash'
        ? { status: { role: 'aside' as const, draw: (r: ShipRow) => { const w = v(r); return <Tag tone={w.stTone}>{w.stText}</Tag> } } }
        : {}),
      // The stage line (P1 §3.5: "Step 3 of 6 · label 51 h"), compact, at the top of the card.
      ...(ctx.tab !== 'trash'
        ? { stage: { role: 'subtitle' as const, draw: (r: ShipRow) => <MilestoneTracker steps={stageSteps(r, ctx.now)} layout="compact" label="Where it is" /> } }
        : {}),
      // Trash (audit V): when it was moved and by whom, as the desktop's "Moved to trash" column says it.
      ...(ctx.tab === 'trash'
        ? { moved: { role: 'subtitle' as const, draw: (r: ShipRow) => { const w = v(r); const words = [`Moved to trash ${w.date}`, w.dateSub].filter(Boolean).join(' · '); return <span className="nds-cell-sub" title={words}>{words}</span> } } }
        : {}),
      channel: {
        role: 'subtitle' as const,
        draw: (r: ShipRow) => { const w = v(r); return <>{r.askFirst && <div><AskWords why={r.askFirst} /></div>}{w.channel ? <OrderTags channel={w.channel} market={w.market} fulfilment={w.fulfilment} prime={w.prime} business={w.business} payment={w.payment} /> : 'No channel'}</> },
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
      meta={meta}
      search={search}
      tools={tools}
      sort={cardSortOf(sort)}
      onSortChange={(next) => onSort(shipSortOf(next))}
      sortChoices={CARD_SORT_CHOICES}
      state={state}
      selection={actions ? { selected, onChange: onSelect, actions } : undefined}
      more={more}
      linkAs={Link}
      labels={{ ...CARD_WORDS, selected: (n) => tickedWords(n, rows?.length ?? 0, loaded) }}
    />
  )
}
