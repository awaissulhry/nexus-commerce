'use client'

import { StateChip } from '../../order-cells/view/StateChip'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { formatNumber } from '../../i18n/format'
import type { OrdersSheetOrder, SheetKind } from '../model'
import { targetOf } from '../rows'
import { dayWords, OrderPictureButton } from './SheetCells'

/**
 * owb-of3, re-faced in owb-of-lm13 (LOOK MATCH, prototype office.js / portal ocardHTML): the sheet on a phone (its room under 640 px) —
 * one card per order, never the grid: the picture (its own button: the camera always shows) and the card's door to the order with
 * "number · subject", "customer · n pieces" (the office) and the state with its promised day. No tick box and no act buttons on a phone,
 * as the prototype's cards: the order page does the acts. 48 px to touch (orders-sheet.css).
 */
export function SheetCards({ orders, kind, t, locale, onOpen }: { orders: readonly OrdersSheetOrder[]; kind: SheetKind; t: Translate; locale: Locale; onOpen: (target: string) => void }) {
  if (orders.length === 0) return <p className="fw-osh-muted fw-osh-cards-empty">{t('part.empty')}</p>
  return (
    <ul className="fw-osh-cards" aria-label={t('part.cards.label')}>
      {orders.map((order) => {
        const number = order.number ?? t('part.noNumber')
        const pieces = t('part.cards.pieces', { count: order.pieces, pieces: formatNumber(order.pieces, locale) })
        return (
          <li key={order.key} className={order.life === 'WITHDRAWN' ? 'fw-osh-card is-gone' : 'fw-osh-card'}>
            <OrderPictureButton order={order} number={number} onOpen={() => onOpen(targetOf('picture', order.key))} t={t} size="phone" />
            <button type="button" className="fw-osh-card-door" onClick={() => onOpen(targetOf('open', order.key))}>
              <span className="fw-osh-strong">{`${number} · ${order.subject ?? t('part.noSubject')}`}</span>
              <span className="fw-osh-muted">{kind === 'office' && order.customer ? `${order.customer.name} · ${pieces}` : pieces}</span>
              <span className="fw-osh-card-facts">
                <StateChip life={order.life} />
                {order.promised && order.life !== 'DRAFT' && order.life !== 'SENT' && <span className="fw-osh-muted">{t('part.cards.promised', { day: dayWords(order.promised, locale) })}</span>}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
