'use client'

/**
 * Outbound › MCF orders on a phone (below 720 px, board O27McfOrdersPhone): the DS card list instead of the grid.
 *
 *   <order link>
 *   ●●●◉○ Processing  Step 4 of 5 · read Today 10:30     (the step line, visual pass)
 *   Shopify · Hanna Klein · [MCF]
 *   [thumb]  GALE Touring Jacket · Black · L  /  GALE-JKT-BLK-L × 1   (OrderLine, card size)
 *   MCF-4460 · Tue 8 Dec 18:07 · ○   (the tracking dot; the number once Amazon gave one)
 *   [ Sync ] [ Cancel… ]
 *
 * No key hint and no Refresh on a phone: the list still reads itself every 2 minutes and on focus.
 */
import { useMemo, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OrderLine } from '../../_ui/OrderLine'
import { OrderTags } from '../../_ui/OrderTags'
import type { McfRowView } from './mcfModel'
import { StatusCell, TrackDot } from './McfParts'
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
  { colId: 'action', headerName: 'Action' },
]

export interface McfCardsProps {
  rows: readonly McfRowView[] | null
  count: ReactNode
  /** The empty or read-failed card instead of the cards. */
  state: ReactNode
  verbs: McfVerbs
  /** The list's search field and its filters (R-V10: one "Filters (n)" button on a phone). */
  search?: ReactNode
  tools?: ReactNode
}

export function McfCards({ rows, count, state, verbs, search, tools }: McfCardsProps) {
  const fields = useMemo(() => ({
    status: { role: 'subtitle' as const, draw: (r: McfRowView) => <StatusCell data={r} /> },
    channel: {
      role: 'subtitle' as const,
      draw: (r: McfRowView) => <>{r.chmk} · {r.buyer} · <span className={s.inlineTags}><OrderTags channel={r.channel} fulfilment="MCF" prime={r.prime} business={r.business} hideChannel /></span></>,
    },
    items: { role: 'subtitle' as const, draw: (r: McfRowView) => (r.lines.length ? <OrderLine lines={r.lines} size="card" /> : null) },
    ref: { role: 'subtitle' as const, draw: (r: McfRowView) => <><span className="nds-cell-sku">{r.ref}</span> · {r.created} · <TrackDot row={r} /></> },
    action: {
      role: 'subtitle' as const,
      draw: (r: McfRowView) => (
        <span className={s.phoneActions}>
          <Button aria-label={`Sync ${r.orderNumber} from Amazon`} onClick={() => verbs.sync(r)} heldReason={verbs.heldReason ?? (verbs.syncing.has(r.id) ? 'Reading from Amazon…' : null)}>
            <RefreshCw size={14} aria-hidden /> Sync
          </Button>
          {r.canCancel && (
            // Board O27Phone: "Cancel" (the name still says a question follows).
            <Button variant="danger-outline" aria-label={`Cancel ${r.orderNumber} at Amazon…`} onClick={() => verbs.cancel(r)} heldReason={verbs.heldReason}>Cancel</Button>
          )}
        </span>
      ),
    },
  }), [verbs])
  return (
    <GridCardList<McfRowView>
      label="MCF orders"
      className={s.cardList}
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
