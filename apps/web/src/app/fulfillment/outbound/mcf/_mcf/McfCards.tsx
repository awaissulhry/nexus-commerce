'use client'

/**
 * Outbound › MCF orders on a phone (below 720 px, board O27McfOrdersPhone): the DS card list instead of the grid.
 *
 *   <order link>                                   [status]
 *   Shopify · Hanna Klein · [MCF]
 *   [thumb]  GALE Touring Jacket · Black · L  /  GALE-JKT-BLK-L × 1   (OrderLine, card size)
 *   MCF-4460 · Tue 8 Dec 18:07
 *   DHL · JJD000390012345678  (or "No tracking yet")
 *   [ Sync ] [ Cancel… ]
 *
 * No key hint and no Refresh on a phone: the list still reads itself every 2 minutes and on focus.
 */
import { useMemo, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OrderLine } from '../../_ui/OrderLine'
import { OrderTags } from '../../_ui/OrderTags'
import type { McfRowView } from './mcfModel'
import s from './mcf.module.css'

export interface McfVerbs {
  sync: (row: McfRowView) => void
  cancel: (row: McfRowView) => void
  orderLink: (row: McfRowView) => string
  /** Why Sync / Cancel are held for this person (a permission); null when they may. */
  heldReason: string | null
  /** The rows being read from Amazon now. */
  syncing: ReadonlySet<string>
}

const CARD_COLUMNS: ColDef<McfRowView>[] = [
  { colId: 'order', headerName: 'Order', field: 'orderNumber' },
  { colId: 'status', headerName: 'Status' },
  { colId: 'channel', headerName: 'Channel' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'ref', headerName: 'Amazon ref' },
  { colId: 'tracking', headerName: 'Tracking' },
  { colId: 'action', headerName: 'Action' },
]

export interface McfCardsProps {
  rows: readonly McfRowView[] | null
  count: ReactNode
  /** The empty or read-failed card instead of the cards. */
  state: ReactNode
  verbs: McfVerbs
}

export function McfCards({ rows, count, state, verbs }: McfCardsProps) {
  const fields = useMemo(() => ({
    status: { role: 'aside' as const, draw: (r: McfRowView) => <Tag tone={r.status.tone}>{r.status.label}</Tag> },
    channel: {
      role: 'subtitle' as const,
      draw: (r: McfRowView) => <>{r.chmk} · {r.buyer} · <span className={s.inlineTags}><OrderTags channel={r.channel} fulfilment="MCF" prime={r.prime} business={r.business} hideChannel /></span></>,
    },
    items: { role: 'subtitle' as const, draw: (r: McfRowView) => (r.lines.length ? <OrderLine lines={r.lines} size="card" /> : null) },
    ref: { role: 'subtitle' as const, draw: (r: McfRowView) => <><span className="nds-cell-sku">{r.ref}</span> · {r.created}</> },
    tracking: { role: 'subtitle' as const, draw: (r: McfRowView) => r.trackingText },
    action: {
      role: 'subtitle' as const,
      draw: (r: McfRowView) => (
        <span className={s.phoneActions}>
          <Button aria-label={`Sync ${r.orderNumber} from Amazon`} onClick={() => verbs.sync(r)} heldReason={verbs.heldReason ?? (verbs.syncing.has(r.id) ? 'Reading from Amazon…' : null)}>
            <RefreshCw size={14} aria-hidden /> Sync
          </Button>
          {r.canCancel && (
            <Button variant="danger-outline" aria-label={`Cancel ${r.orderNumber} at Amazon…`} onClick={() => verbs.cancel(r)} heldReason={verbs.heldReason}>Cancel…</Button>
          )}
        </span>
      ),
    },
  }), [verbs])
  return (
    <GridCardList<McfRowView>
      label="MCF orders"
      rows={rows}
      rowId={(r) => r.id}
      columns={CARD_COLUMNS}
      fields={fields}
      hrefOf={verbs.orderLink}
      count={count}
      state={state}
      linkAs={Link}
    />
  )
}
