'use client'

/**
 * Outbound › Shipments and End of day on a phone — a card's item line, in the phone boards' form (O18LabelToBuyPhone,
 * O34EndOfDayPhone):
 *
 *   [thumb]  XAVIA Summer Gloves · Red · S
 *            XAVIA-GLV-RED-S × 1 · +1 more
 *
 * The title (with the variant) takes up to two lines, then ends in an ellipsis; the SKU, the quantity and "+n more" are
 * drawn whole and wrap as parts when the card is narrow (Select mode's tick column). "+n more" opens every line (MoreLines).
 */
import { Thumbnail } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { MoreLines } from '../../_ui/OrderLine'
import type { OrderLineItem } from '../../_lib/orderLineModel'
import { cardLineWords } from './phoneModel'
import { Keep, SubLine } from './SubLine'
import s from './shipments.module.css'

export function CardLine({ lines }: { lines: readonly OrderLineItem[] }) {
  const w = cardLineWords(lines)
  if (!w) return null
  return (
    <IdentityCell
      noImage
      leading={<Thumbnail size="lg" src={w.image} alt={w.title} />}
      title={<span className={s.cardTitle} title={w.title}>{w.title}</span>}
      sub={<SubLine wrap>
        <Keep mono title={w.sku}>{w.sku}</Keep>
        <Keep>{w.qty}</Keep>
        {w.more > 0 && <Keep>· <MoreLines lines={lines} more={w.more} triggerClassName={s.touchHit} /></Keep>}
      </SubLine>}
    />
  )
}
