'use client'

/**
 * Orders › All orders on a phone (below 720 px; board O33OrdersListPhone): the DS card list instead of the grid. One
 * card per order:
 *
 *   <order number>                                   €228.90
 *   Amazon IT · Mon 7 Dec 21:14
 *   [thumb]  GALE Touring Jacket / GALE-JKT-BLK-L · Black · L · × 1 · +1 more   (OrderLine, list form, card size)
 *   [Ready to ship] [FBM] [Prime]
 *   [ Open in Outbound ]                             (FBA: "Amazon ships it")
 *
 * The bar holds the search and the Filters button; the count sits under it; "Show n more" at the end. No ticks and no key
 * hint on a phone (as drawn).
 */
import { useMemo, type ReactNode } from 'react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import Link from '@/lib/workspaces/Link'
import { OrderLine } from '../../fulfillment/outbound/_ui/OrderLine'
import { StatusTag } from '../../fulfillment/outbound/_ui/StatusTags'
import type { OrderRowView } from '../_lib/ordersListOutbound'
import { OutboundLink, RowTags } from '../_lenses/GridLens'
import s from '../orders.module.css'

/** The card's parts, in the board's order: the title, the total aside, then the lines. */
const CARD_COLUMNS: ColDef<OrderRowView>[] = [
  { colId: 'order', headerName: 'Order', field: 'no' },
  { colId: 'total', headerName: 'Total', field: 'total' },
  { colId: 'sub', headerName: 'Channel', field: 'sub' },
  { colId: 'product', headerName: 'Product' },
  { colId: 'tags', headerName: 'Status' },
  { colId: 'outbound', headerName: 'Outbound' },
]

const hrefOf = (r: OrderRowView) => `/orders/${r.id}`

export interface OrderCardsProps {
  rows: readonly OrderRowView[] | null
  count: ReactNode
  search: ReactNode
  tools: ReactNode
  /** The empty or read-failed card instead of the cards. */
  state: ReactNode
  more: { label: string; onMore: () => void } | null
}

export function OrderCards({ rows, count, search, tools, state, more }: OrderCardsProps) {
  const fields = useMemo(() => ({
    total: { role: 'aside' as const },
    sub: { role: 'subtitle' as const },
    product: { role: 'subtitle' as const, draw: (r: OrderRowView) => (r.lines.length ? <OrderLine lines={r.lines} size="card" form="list" /> : null) },
    tags: {
      role: 'subtitle' as const,
      draw: (r: OrderRowView) => (
        <span className={s.tags}>
          <StatusTag word={r.status.word} />
          <RowTags row={r} />
        </span>
      ),
    },
    outbound: { role: 'subtitle' as const, draw: (r: OrderRowView) => <span className={s.phoneAction}><OutboundLink row={r} size="md" touch /></span> },
  }), [])
  return (
    <GridCardList<OrderRowView>
      label="Orders"
      rows={rows}
      rowId={(r) => r.id}
      columns={CARD_COLUMNS}
      fields={fields}
      hrefOf={hrefOf}
      count={count}
      search={search}
      tools={tools}
      state={state}
      more={more}
      linkAs={Link}
    />
  )
}
