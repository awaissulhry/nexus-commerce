'use client'

/**
 * Outbound › Shipments on a phone (below 720 px, board O18LabelToBuyPhone): the DS card list instead of the grid. One
 * card per parcel:
 *
 *   <order link>                                        [status]
 *   Amazon IT · [FBM] [Prime]
 *   [thumb]  Racing gloves / XAVIA-GLV-RED-S × 1 +1 more        (OrderLine, card size)
 *   Sendcloud · GLS Business Parcel 0-2 kg · <tracking>
 *   [ Buy label · €6.20 ]   or   [ Enter tracking ]        (Label to buy, 44 px for a thumb; the other tabs: the row's
 *                                                          own actions, LaterTabActions / ExcTrashActions)
 *
 * The bar holds the search and the Filters button; Select ticks cards and the bar then offers "Buy n labels · €total".
 * No key hint on a phone.
 */
import { useMemo, type ReactNode } from 'react'
import { Tag as TagIcon } from 'lucide-react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { OrderLine } from '../../_ui/OrderLine'
import { OrderTags } from '../../_ui/OrderTags'
import { moneyButtonLabel } from '../../_ui/moneyButtonWords'
import { ExcTrashActions } from './ExcTrashActions'
import { LaterTabActions } from './LaterTabActions'
import type { ShipGridContext } from './shipmentColumns'
import { READING_RATE, shipRowView, type ShipRow } from './shipmentsModel'
import s from './shipments.module.css'

const CARD_COLUMNS: ColDef<ShipRow>[] = [
  { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.order?.channelOrderId ?? 'No order' },
  { colId: 'status', headerName: 'Status' },
  { colId: 'channel', headerName: 'Channel' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'carrier', headerName: 'Carrier · tracking' },
  { colId: 'action', headerName: 'Action' },
]

export interface ShipmentCardsProps {
  rows: readonly ShipRow[] | null
  ctx: ShipGridContext
  count: ReactNode
  search: ReactNode
  tools: ReactNode
  state: ReactNode
  selected: readonly string[]
  onSelect: (ids: string[]) => void
  /** The bulk bar's buttons while cards are ticked (Label to buy only); null = no Select. */
  actions: ReactNode | null
}

export function ShipmentCards({ rows, ctx, count, search, tools, state, selected, onSelect, actions }: ShipmentCardsProps) {
  const fields = useMemo(() => {
    const v = (r: ShipRow) => shipRowView(r, ctx.tab, ctx.now, ctx.rates[r.id])
    return {
      status: { role: 'aside' as const, draw: (r: ShipRow) => { const w = v(r); return <Tag tone={w.stTone}>{w.stText}</Tag> } },
      channel: {
        role: 'subtitle' as const,
        draw: (r: ShipRow) => { const w = v(r); return w.channel ? <OrderTags channel={w.channel} market={w.market} fulfilment={w.fulfilment} prime={w.prime} business={w.business} /> : 'No channel' },
      },
      items: { role: 'subtitle' as const, draw: (r: ShipRow) => { const w = v(r); return w.lines.length ? <OrderLine lines={w.lines} size="card" /> : null } },
      carrier: {
        role: 'subtitle' as const,
        draw: (r: ShipRow) => { const w = v(r); return <>{[w.carrier, w.service].filter(Boolean).join(' · ')}{w.tracking && <> · <span className="nds-cell-sku">{w.tracking}</span></>}</> },
      },
      action: {
        role: 'subtitle' as const,
        draw: (r: ShipRow) => {
          if (ctx.tab === 'exceptions' || ctx.tab === 'trash') return <ExcTrashActions row={r} ctx={ctx} phone />
          if (ctx.tab !== 'label_to_buy') return <LaterTabActions row={r} ctx={ctx} phone />
          if (r.carrierCode === 'MANUAL') {
            if (ctx.tracked.has(r.id)) return <span className={s.phoneActions}><Tag tone="success">Tracking saved</Tag></span>
            return (
              <span className={s.phoneActions}>
                <Button variant="primary" onClick={() => ctx.track(r)} heldReason={ctx.heldReason}>
                  <TagIcon size={14} aria-hidden /> Enter tracking
                </Button>
              </span>
            )
          }
          const rate = ctx.rates[r.id]
          const amount = rate?.state === 'read' ? { value: rate.rate.priceEur, currency: 'EUR' } : null
          const held = ctx.heldReason
            ?? ctx.blocked[r.id]
            ?? (rate?.state === 'none' ? rate.reason : rate?.state === 'read' ? null : READING_RATE)
          return (
            <span className={s.phoneActions}>
              <Button variant="primary" onClick={() => ctx.buy(r)} heldReason={held}>
                <TagIcon size={14} aria-hidden /> {moneyButtonLabel({ verb: 'Buy', noun: 'label', amount })}
              </Button>
            </span>
          )
        },
      },
    }
  }, [ctx])
  return (
    <GridCardList<ShipRow>
      label="Shipments"
      rows={rows}
      rowId={(r) => r.id}
      columns={CARD_COLUMNS}
      fields={fields}
      hrefOf={(r) => (r.orderId ? ctx.orderLink(r.orderId) : null)}
      count={count}
      search={search}
      tools={tools}
      state={state}
      selection={actions ? { selected, onChange: onSelect, actions } : undefined}
      linkAs={Link}
    />
  )
}
