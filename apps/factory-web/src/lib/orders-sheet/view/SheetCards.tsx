'use client'

import { Pill } from '@nexus/ui/primitives'
import { StateChip } from '../../order-cells/view/StateChip'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { formatNumber } from '../../i18n/format'
import type { Department } from '../../department/model'
import type { OrdersSheetOrder, SheetKind } from '../model'
import { targetOf } from '../rows'
import { DeptDots } from './DeptDots'
import { dayWords, OrderPictureButton } from './SheetCells'

/**
 * owb-of3, re-faced in owb-of-lm13 (LOOK MATCH, prototype office.js / portal ocardHTML): the sheet on a phone (its room under 640 px) —
 * one card per order, never the grid: the picture (its own button: the camera always shows) and the card's door to the order with
 * "number · subject", "customer · n pieces" (the office) and the state with its promised day. No tick box and no act buttons on a phone,
 * as the prototype's cards: the order page does the acts. 48 px to touch (orders-sheet.css).
 * owb-of-lm24 (S1's ask; prototype portal.js portalOrders `card` + oplus.js ocardHTML): the picture 64 px with the camera in its corner
 * (every door); the customer's card says the number, then "subject · n pieces"; the order's departments as the dot strip when the door
 * passes them (`department`: the sheet's lookup; absent, the fixed table).
 */
export function SheetCards({ orders, kind, t, locale, onOpen, department }: { orders: readonly OrdersSheetOrder[]; kind: SheetKind; t: Translate; locale: Locale; onOpen: (target: string) => void; department?: (no: number) => Department | null }) {
  if (orders.length === 0) return <p className="fw-osh-muted fw-osh-cards-empty">{t('part.empty')}</p>
  return (
    <ul className="fw-osh-cards" aria-label={t('part.cards.label')}>
      {orders.map((order) => {
        const number = order.number ?? t('part.noNumber')
        const subject = order.subject ?? t('part.noSubject')
        const pieces = t('part.cards.pieces', { count: order.pieces, pieces: formatNumber(order.pieces, locale) })
        const title = kind === 'portal' ? number : `${number} · ${subject}`
        const sub = kind === 'portal' ? `${subject} · ${pieces}` : order.customer ? `${order.customer.name} · ${pieces}` : pieces
        return (
          <li key={order.key} className={order.life === 'WITHDRAWN' ? 'fw-osh-card is-gone' : 'fw-osh-card'}>
            <OrderPictureButton order={order} number={number} onOpen={() => onOpen(targetOf('picture', order.key))} t={t} size="phone" />
            <button type="button" className="fw-osh-card-door" onClick={() => onOpen(targetOf('open', order.key))}>
              <span className="fw-osh-strong">{title}</span>
              <span className="fw-osh-muted">{sub}</span>
              {/* owr-s2-3 (walk 114; prototype portal.js card, oplus.js ocardHTML): the state and Late, then the department bar, then
                  "Promised …" on its own line */}
              <span className="fw-osh-card-facts">
                <StateChip life={order.life} />
                {order.daysLate !== null && order.daysLate > 0 && <Pill tone="danger">{t('part.late', { count: order.daysLate })}</Pill>}
              </span>
              {order.departments && <DeptDots steps={order.departments} department={department} />}
              {order.promised && order.life !== 'DRAFT' && order.life !== 'SENT' && <span className="fw-osh-muted">{t('part.cards.promised', { day: dayWords(order.promised, locale) })}</span>}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
