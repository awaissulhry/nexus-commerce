'use client'

/**
 * Outbound › Shipments and End of day on a phone — a card's item line, in the phone boards' form (O18LabelToBuyPhone,
 * O34EndOfDayPhone):
 *
 *   [thumb]  XAVIA Summer Gloves · Red · S
 *            XAVIA-GLV-RED-S × 1 · +1 more
 *
 * The title (with the variant) gives way with an ellipsis; the SKU is drawn whole. "+n more" opens every line (MoreLines).
 */
import { Thumbnail } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { MoreLines } from '../../_ui/OrderLine'
import type { OrderLineItem } from '../../_lib/orderLineModel'
import { cardLineWords } from './phoneModel'
import { Keep, SubLine } from './SubLine'

export function CardLine({ lines }: { lines: readonly OrderLineItem[] }) {
  const w = cardLineWords(lines)
  if (!w) return null
  return (
    <IdentityCell
      noImage
      leading={<Thumbnail size="lg" src={w.image} alt={w.title} />}
      title={<span className="nds-cell-value-text" title={w.title}>{w.title}</span>}
      sub={<SubLine>
        <Keep mono title={w.sku}>{w.sku}</Keep>
        <Keep>{w.qty}</Keep>
        {w.more > 0 && <Keep>· <MoreLines lines={lines} more={w.more} /></Keep>}
      </SubLine>}
    />
  )
}
