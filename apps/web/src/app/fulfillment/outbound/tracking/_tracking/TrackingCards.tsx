'use client'

/**
 * Outbound › Tracking to channels on a phone (below 720 px, board O23TrackingFailedPhone): the DS card list instead of the
 * grid. One card per row:
 *
 *   <order link>                                   [status]
 *   eBay IT · [Own warehouse] [Prime] [Cannot change once sent]
 *   [thumb]  GALE Touring Jacket · Black · M  /  GALE-JKT-BLK-M × 1
 *   Sendcloud · BRT Express · 00009921447233
 *   eBay refused the carrier name… · 3 / 8
 *   [ Retry ] [ Details ]      (Missing: [ Send ])
 *
 * The bar holds the search and the filter button; the count sits under it. No key hint on a phone.
 */
import { useMemo, type ReactNode } from 'react'
import { RotateCcw, Send } from 'lucide-react'
import { Thumbnail } from '@/design-system/components'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { cardLastLine, type TrackingRowView } from './trackingModel'
import type { RowVerbs } from './TrackingClient'
import s from './tracking.module.css'

/** The card's parts, in the board's order: the title, the status aside, then the lines. */
const CARD_COLUMNS: ColDef<TrackingRowView>[] = [
  { colId: 'order', headerName: 'Order', field: 'orderNumber' },
  { colId: 'status', headerName: 'Status' },
  { colId: 'channel', headerName: 'Channel' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'carrier', headerName: 'Carrier · tracking' },
  { colId: 'a', headerName: 'Last' },
  { colId: 'action', headerName: 'Action' },
]

// TODO(ov2/ui-kit): OrderTags — the fulfilment / Prime / Business / Etsy tags come from `_ui/OrderTags.tsx`.
function cardTagsPending(row: TrackingRowView) {
  return (
    <>
      {row.chmk}
      {(row.fulfilment || row.prime || row.business || row.etsy) && ' · '}
      <span className={s.cardTags}>
        {row.fulfilment && <Tag tone="neutral">{row.fulfilment}</Tag>}
        {row.prime && <Tag tone="info">Prime</Tag>}
        {row.business && <Tag tone="neutral">Business</Tag>}
        {row.etsy && <Tag tone="warning" title="Etsy keeps the first tracking number it gets">Cannot change once sent</Tag>}
      </span>
    </>
  )
}

// TODO(ov2/ui-kit): OrderLine — `_ui/OrderLine.tsx` (phone size: the 48 px thumb) replaces this function's body.
function cardLinePending(row: TrackingRowView) {
  if (!row.item) return null
  const { title, sku, image, variant, qty, more } = row.item
  return (
    <div className={s.line}>
      <Thumbnail src={image} size="lg" alt={title} hoverPreview={false} />
      <div className={s.lineText}>
        <span className={s.lineTitle}>{[title, variant].filter(Boolean).join(' · ')}</span>
        <span><span className="nds-cell-sku">{sku}</span> {qty}{more ? ` · ${more}` : ''}</span>
      </div>
    </div>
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
    channel: { role: 'subtitle' as const, draw: cardTagsPending },
    items: { role: 'subtitle' as const, draw: cardLinePending },
    carrier: {
      role: 'subtitle' as const,
      draw: (r: TrackingRowView) => <>{r.carrier} · <span className="nds-cell-sku">{r.tracking}</span></>,
    },
    a: { role: 'subtitle' as const, draw: (r: TrackingRowView) => cardLastLine(r) },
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
