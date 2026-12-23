'use client'

import { Lock } from 'lucide-react'
import { RowCard, RowCards } from '../../orders-sheet'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { euroWords } from '../decimal-sum'
import { cardEqualOf, cardSubOf, orderNameOf, type PricesDoor } from '../model'
import type { PriceOrder } from '../schema'
import { EqualMark, OrderPicture } from './PriceCells'

/**
 * owr-s4-4 step 4.4 — the phone (its own room under 720 px: no sheet): one card per order in the orders sheet's card look (S2's
 * `RowCards`, imported): the picture (64), the number, the subject; "≠ € n" / "✓ Equal" / "Not priced yet"; the own total (bold); the lock
 * and the official total (muted). A tap opens the order. No order: no card (the design's empty phone). owr-s4-10 (P7, P14): the card is
 * named as the sheet names the order (`orderNameOf`: the portal's "Your order 14" — owr-s4-16: a SENT one's too, "Your order 7" — never the
 * office's series); the design's cards have no coloured edge (prices-sheet.css), and the line reads in the sheet's size. owr-s4-14a (look
 * S4 K11, P14): the card's picture is the order's — its first piece's with "+n" (OrderPicture, prototype js/sheet.js:237 `orderPic(o,
 * 64)`); the office's second line joins only the parts that exist (`cardSubOf`: never "· Seed Racing").
 */
export function PriceCards({ orders, door, t, locale, hrefOf }: { orders: readonly PriceOrder[]; door: PricesDoor; t: Translate; locale: Locale; hrefOf: (order: PriceOrder) => string }) {
  if (orders.length === 0) return null
  return (
    <RowCards>
      {orders.map((order) => {
        const equal = cardEqualOf(order)
        const name = orderNameOf(order, door, t, locale)
        return (
          <RowCard
            key={`${order.kind}:${order.id}`}
            tone={equal.kind === 'notEqual' ? 'red' : equal.kind === 'equal' ? 'emerald' : 'yellow'}
            picture={<OrderPicture order={order} label={name} size="board" />}
            title={name}
            sub={cardSubOf(order, door)}
            href={hrefOf(order)}
            plain
          >
            <span className="fw-prs-cardline">
              {equal.kind === 'open' ? (
                <span className="fw-prs-muted">{t('cell.missing')}</span>
              ) : equal.kind === 'partly' ? (
                <span className="fw-prs-muted">{t('eq.partly', { count: equal.open })}</span>
              ) : (
                <EqualMark state={equal} t={t} locale={locale} />
              )}
              <b className="fw-prs-num">{order.totals.own === null ? '—' : euroWords(order.totals.own, locale)}</b>
              <span className="fw-prs-muted fw-prs-locked">
                <Lock size={12} aria-hidden />
                {order.totals.factory === null ? '—' : euroWords(order.totals.factory, locale)}
              </span>
            </span>
          </RowCard>
        )
      })}
    </RowCards>
  )
}
