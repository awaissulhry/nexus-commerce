'use client'

/**
 * Outbound › Ship queue on a phone (≤ 760 px, board O02ShipQueuePhone): the DS card list instead of the grid. One card
 * per order:
 *
 *   [Overdue] 21h late                                   [Short 2]
 *   402-8812345-1102231                                   (opens the order, as a row does)
 *   Amazon IT · [FBM] [Prime]
 *   [thumb]  GALE Touring Jacket +1 more / GALE-JKT-BLK-L × 1 · Black · L    (OrderLine, queue form, card size)
 *   Customer  Giulia Ferri · IT
 *   Stock     Stock covers every line  ("Held: …", "Snoozed until …")
 *   Value     €228.90
 *   [ Create shipment ]  or  [ Create anyway… ] [ Ship what we have ]  ·  [ Wake now ]  ·  [ Release ]   (44 px)
 *
 * The card's buttons are the grid's Action cell (`rowActionsOf`, `rowHeld`, the same verbs ref): one handler, one
 * confirm, one run at a time. The bar holds the search, "Filters (n)" and Select; ticked cards get the page's bulk bar.
 * No key hint on a phone.
 */
import type { ReactNode } from 'react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { moneyWords } from '../_lib/money'
import { whenWords } from '../_lib/whenWords'
import { OrderLine } from '../_ui/OrderLine'
import { OrderTags } from '../_ui/OrderTags'
import { PART_SHIP_LABEL } from './PartShipButton'
import { rowActionsOf, rowHeld, stockDetailOf, type RowVerbs } from './queueColumns'
import { createWords, queueLines, shipByWords, shipToCountryOfRow, stockWords, urgencyOfRow, type QueueOrder } from './queueModel'
import s from './queue.module.css'

/** The board's word for Wake on a card. */
export const WAKE_NOW = 'Wake now'

/**
 * The card's parts, in the board's order. The title is the ship-by line (no link: the order number under it is the
 * link); its value is the order number, so a card's tick box is named "Select <order number>".
 */
const CARD_COLUMNS: ColDef<QueueOrder>[] = [
  { colId: 'shipBy', headerName: 'Ship by', valueGetter: (p) => p.data?.channelOrderId ?? '' },
  { colId: 'stockTag', headerName: 'Stock' },
  { colId: 'order', headerName: 'Order' },
  { colId: 'channel', headerName: 'Channel' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'customer', headerName: 'Customer' },
  { colId: 'stock', headerName: 'Stock' },
  { colId: 'value', headerName: 'Value' },
  { colId: 'action', headerName: 'Action' },
]

export interface QueueCardsProps {
  /** The page's orders; null while the first answer is read (skeleton cards). */
  rows: readonly QueueOrder[] | null
  /** The grid's verbs (the same object its cells read). */
  verbs: RowVerbs
  count: ReactNode
  search: ReactNode
  tools: ReactNode
  /** Drawn instead of the cards: a failed read, an empty tab, nothing matching. */
  state: ReactNode
  selected: readonly string[]
  onSelect: (ids: string[]) => void
  /** The bulk bar's buttons while cards are ticked. */
  actions: ReactNode
}

/** The card's buttons: the grid's Action cell, one per line. */
function CardActions({ row, verbs: v }: { row: QueueOrder; verbs: RowVerbs }) {
  const act = rowActionsOf(row, v.tab)
  const held = rowHeld(v, row.id)
  if (act.release) return <Button variant="primary" onClick={() => v.release(row.id)} heldReason={held}>Release</Button>
  const words = createWords(row)
  const createHeld = held ?? v.createHeld ?? undefined
  return (
    <>
      <Button variant="primary" onClick={() => v.create(row.id)} heldReason={createHeld} aria-label={words.label}>{words.word}</Button>
      {act.partShip && <Button onClick={() => v.partShip(row.id)} heldReason={held}>{PART_SHIP_LABEL}</Button>}
      {act.wake && <Button onClick={() => v.wake(row.id)} heldReason={held}>{WAKE_NOW}</Button>}
    </>
  )
}

/** Each part's drawing on a card. */
function cardFields(v: RowVerbs, now: number) {
  return {
    shipBy: {
      role: 'title' as const,
      draw: (r: QueueOrder) => {
        const u = urgencyOfRow(r.urgency)
        return <span className={s.cardWhen}><Tag tone={u.tone}>{u.label}</Tag><span title={whenWords(r.shipByDate)}>{shipByWords(r.shipByDate, now)}</span></span>
      },
    },
    stockTag: { role: 'aside' as const, draw: (r: QueueOrder) => { const w = stockWords(r); return <Tag tone={w.tone} title={w.detail}>{w.label}</Tag> } },
    order: {
      role: 'subtitle' as const,
      draw: (r: QueueOrder) => <Link href={v.orderHref(r.id)} className={`nds-cardlist-link ${s.cardOrder}`} scroll={false}>{r.channelOrderId}</Link>,
    },
    channel: {
      role: 'subtitle' as const,
      draw: (r: QueueOrder) => <OrderTags channel={r.channel} market={r.marketplace} fulfilment={r.fulfilment ?? null} prime={!!r.isPrime} business={!!r.isBusinessOrder} />,
    },
    items: { role: 'subtitle' as const, draw: (r: QueueOrder) => <OrderLine form="queue" size="card" lines={queueLines(r)} /> },
    customer: {
      role: 'field' as const,
      draw: (r: QueueOrder) => { const cc = shipToCountryOfRow(r); return `${r.customerName || 'No name'}${cc ? ` · ${cc}` : ''}` },
    },
    stock: { role: 'field' as const, draw: (r: QueueOrder) => stockDetailOf(r) },
    value: { role: 'field' as const, draw: (r: QueueOrder) => moneyWords(r.totalPrice, r.currencyCode) },
    action: { role: 'footer' as const, draw: (r: QueueOrder) => <CardActions row={r} verbs={v} /> },
  }
}

export function QueueCards({ rows, verbs, count, search, tools, state, selected, onSelect, actions }: QueueCardsProps) {
  return (
    <GridCardList<QueueOrder>
      touch
      label="Ship queue"
      rows={rows}
      rowId={(r) => r.id}
      columns={CARD_COLUMNS}
      fields={cardFields(verbs, Date.now())}
      count={count}
      search={search}
      tools={tools}
      state={state}
      selection={{ selected, onChange: onSelect, actions }}
      linkAs={Link}
    />
  )
}
