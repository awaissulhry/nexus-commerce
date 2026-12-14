'use client'

/**
 * Outbound › Tracking to channels on a phone (below 720 px, board O23TrackingFailedPhone): the DS card list instead of the
 * grid. One card per row:
 *
 *   <order link>                                   [status]
 *   eBay IT · [Own warehouse] [Prime] [Cannot change once sent]
 *   [thumb]  GALE Touring Jacket  /  GALE-JKT-BLK-M · Black · M · × 1 · +1 more   (OrderLine, list form, card size)
 *   Sendcloud · BRT Express · 00009921447233
 *   eBay refused the carrier name…
 *   ●●●○○○○○ 3 of 8 tries    /  next try in 4 min       (visual pass 12-14: the tries as dots, as the grid's Status)
 *   [ Retry ] [ Details ]      (Missing: [ Send ])
 *
 * The bar holds the search and the filter button; the count sits under it. No key hint on a phone.
 */
import { useMemo, type ReactNode } from 'react'
import { RotateCcw, Send } from 'lucide-react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OrderLine } from '../../_ui/OrderLine'
import { OrderTags } from '../../_ui/OrderTags'
import { ETSY_ONCE, cardLastLine, type TrackingRowView } from './trackingModel'
import type { RowVerbs } from './TrackingClient'
import { TriesDots, TriesNext } from './TriesMeter'
import s from './tracking.module.css'

/** The card's parts, in the board's order: the title, the status aside, then the lines. */
const CARD_COLUMNS: ColDef<TrackingRowView>[] = [
  { colId: 'order', headerName: 'Order', field: 'orderNumber' },
  { colId: 'status', headerName: 'Status' },
  { colId: 'channel', headerName: 'Channel' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'carrier', headerName: 'Carrier · tracking' },
  { colId: 'a', headerName: 'Last' },
  { colId: 'tries', headerName: 'Tries' },
  { colId: 'action', headerName: 'Action' },
]

/** "eBay IT" then the order's tags (OrderTags), then Tracking's Etsy tag. A shipment with no order: "No channel". */
function cardTags(row: TrackingRowView) {
  if (!row.channel) return row.chmk
  return (
    <OrderTags channel={row.channel} market={row.market} fulfilment={row.fulfilment} prime={row.prime} business={row.business}>
      {row.etsy && <Tag tone="warning" title={ETSY_ONCE.tip}>{ETSY_ONCE.label}</Tag>}
    </OrderTags>
  )
}

export interface TrackingCardsProps {
  rows: readonly TrackingRowView[] | null
  /** "Uploads" / "Shipments". */
  label: string
  count: ReactNode
  search: ReactNode
  tools: ReactNode
  /** The empty, read-failed card instead of the cards. */
  state: ReactNode
  verbs: RowVerbs
}

export function TrackingCards({ rows, label, count, search, tools, state, verbs }: TrackingCardsProps) {
  const fields = useMemo(() => ({
    status: { role: 'aside' as const, draw: (r: TrackingRowView) => <Tag tone={r.status.tone}>{r.status.label}</Tag> },
    channel: { role: 'subtitle' as const, draw: cardTags },
    items: { role: 'subtitle' as const, draw: (r: TrackingRowView) => (r.lines.length ? <OrderLine lines={r.lines} size="card" /> : null) },
    carrier: {
      role: 'subtitle' as const,
      draw: (r: TrackingRowView) => <>{r.carrier} · <span className="nds-cell-sku">{r.tracking}</span></>,
    },
    a: { role: 'subtitle' as const, draw: (r: TrackingRowView) => cardLastLine(r) },
    tries: {
      role: 'subtitle' as const,
      draw: (r: TrackingRowView) => (r.tries ? (
        <>
          <TriesDots tries={r.tries} />
          <span className={s.triesSub}><TriesNext tries={r.tries} /></span>
        </>
      ) : null),
    },
    action: {
      role: 'subtitle' as const,
      draw: (r: TrackingRowView) => (
        <span className={s.phoneActions}>
          {r.canRetry && (
            <Button variant="primary" onClick={() => verbs.retry(r)} heldReason={verbs.heldReason}>
              <RotateCcw size={14} aria-hidden /> Retry
            </Button>
          )}
          {r.canSend && (
            <Button variant="primary" onClick={() => verbs.send(r)} heldReason={verbs.heldReason}>
              <Send size={14} aria-hidden /> Send
            </Button>
          )}
          {r.hasDetails && <Button onClick={() => verbs.details(r)} data-upload-details={r.id}>Details</Button>}
        </span>
      ),
    },
  }), [verbs])
  return (
    <GridCardList<TrackingRowView>
      label={label}
      rows={rows}
      rowId={(r) => r.id}
      columns={CARD_COLUMNS}
      fields={fields}
      hrefOf={verbs.orderLink}
      count={count}
      search={search}
      tools={tools}
      state={state}
      linkAs={Link}
    />
  )
}
