'use client'

import type { ReactNode } from 'react'
import { Pill, Skeleton } from '@nexus/ui/primitives'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { formatNumber } from '../../i18n/format'
import { departmentByNo, fixedDepartments, type Department } from '../../department/model'
import { useDepartmentWords } from '../../department/words'
import type { OrdersSheetOrder, SheetKind } from '../model'
import { cardDueOf, targetOf } from '../rows'
import { DeptDots } from './DeptDots'
import { sheetIconOf } from '../icons'
import { dayWords, OrderPictureButton, UnreadDot, WhereChip } from './SheetCells'
import { lateKeyOf, lateOfOrder } from '../../production/late'

/**
 * owb-of3, re-faced in owb-of-lm13 (LOOK MATCH, prototype office.js / portal ocardHTML): the sheet on a phone (its room under 640 px) —
 * one card per order, never the grid: the picture (its own button: the camera always shows) and the card's door to the order with
 * "number · subject", "customer · n pieces" (the office) and the state with its promised day. No tick box and no act buttons on a phone,
 * as the prototype's cards: the order page does the acts. 48 px to touch (orders-sheet.css).
 * owb-of-lm24 (S1's ask; prototype portal.js portalOrders `card` + oplus.js ocardHTML): the picture 64 px with the camera in its corner
 * (every door); the customer's card says the number, then "subject · n pieces"; the order's departments as the dot strip when the door
 * passes them (`department`: the sheet's lookup; absent, the fixed table).
 * owr-s2-15 (look round 2, S2-4 / S2-3; prototype office.js `card`, portal.js `card`, v2.css `.ocard .o1` 15 px bold): the title in
 * 15 px bold, wrapping (never cut); the state chip is the sheet's "Where it is" chip (the department now); the office card ends with the
 * department bar (no date line), the customer's with "Promised …" / "Wanted for …" / "No date yet".
 * owr-s2-26 (look round 3, M-114 / S2-3: at 390 px the page said "All 0 · No order here" for the seconds of its first read): while the
 * first read runs (`loading`, no order yet) the cards are three quiet placeholders that say "Loading the orders…", as the grid's own
 * loading rows — never "No order here" before the answer. The state chip is the design's full chip (prototype v2.css `.chip` in the
 * card: 13 px, 26 px high; orders-sheet.css `.fw-osh-card-facts`).
 */
export function SheetCards({ orders, kind, t, locale, onOpen, department, loading = false, empty, aside, stateOf }: { /** The door's own state of an order in place of the sheet's chip and Late; absent: the sheet's. */ stateOf?: (order: OrdersSheetOrder) => ReactNode; /** What stands at a card's end, outside its door (the portal: the one button that waits and its menu); absent: nothing. */ aside?: (order: OrdersSheetOrder) => ReactNode; orders: readonly OrdersSheetOrder[]; kind: SheetKind; t: Translate; locale: Locale; onOpen: (target: string) => void; department?: (no: number) => Department | null; loading?: boolean; /** N33: in place of the part's own words. */ empty?: ReactNode }) {
  const say = useDepartmentWords()
  const lookup = department ?? ((no: number) => departmentByNo(fixedDepartments(say), no))
  if (orders.length === 0 && loading) {
    return (
      <div className="fw-osh-cards" role="status" aria-busy="true" aria-label={t('part.cards.loading')}>
        {[0, 1, 2].map((at) => (
          <div key={at} className="fw-osh-card" aria-hidden>
            <Skeleton width={64} height={64} radius="var(--nds-radius-lg)" />
            <span className="fw-osh-card-skel">
              <Skeleton width="55%" height={15} />
              <Skeleton width="80%" height={13} />
              <Skeleton width={96} height={26} radius="var(--nds-radius-pill)" />
            </span>
          </div>
        ))}
      </div>
    )
  }
  if (orders.length === 0) return empty ? <>{empty}</> : <p className="fw-osh-muted fw-osh-cards-empty">{t('part.empty')}</p>
  return (
    <ul className="fw-osh-cards" aria-label={t('part.cards.label')}>
      {orders.map((order) => {
        const number = order.number ?? t('part.noNumber')
        const subject = order.subject ?? t('part.noSubject')
        const pieces = t('part.cards.pieces', { count: order.pieces, pieces: formatNumber(order.pieces, locale) })
        const title = kind === 'portal' ? number : `${number} · ${subject}`
        const sub = kind === 'portal' ? `${subject} · ${pieces}` : order.customer ? `${order.customer.name} · ${pieces}` : pieces
        const due = cardDueOf(order, kind)
        const late = lateOfOrder(order)
        return (
          <li key={order.key} className={`fw-osh-card${order.life === 'WITHDRAWN' ? ' is-gone' : ''}${order.unread ? ' is-unread' : '' /* N15 */}`}>
            <OrderPictureButton order={order} number={number} onOpen={() => onOpen(targetOf('picture', order.key))} t={t} size="phone" />
            <button type="button" className="fw-osh-card-door" onClick={() => onOpen(targetOf('open', order.key))}>
              <span className="fw-osh-card-title">
                <UnreadDot order={order} t={t} />
                {title}
              </span>
              <span className="fw-osh-card-sub">{sub}</span>
              {/* N32 (Session 3 PR 2; picture 13): the first words of the message */}
              {order.snippet ? <span className="fw-osh-card-sub fw-osh-snip">{order.snippet}</span> : null}
              {/* owr-s2-3 (walk 114; prototype portal.js card, oplus.js ocardHTML): the state and Late, then the department bar, then
                  (the customer's card) the day on its own line */}
              <span className="fw-osh-card-facts">
                {stateOf ? (
                  stateOf(order)
                ) : (
                  <>
                    <WhereChip order={order} department={lookup} size="md" />
                    {late ? <Pill tone="danger">{t(lateKeyOf('part', late), { count: late.days })}</Pill> : null}
                  </>
                )}
                {/* N14, N15 (picture 13): "2 for you" and what is new — words here, the card is the one door (the order's page opens them) */}
                {order.chips
                  .filter((chip) => chip.mark)
                  .map((chip) => {
                    const Icon = sheetIconOf(chip.icon)
                    return (
                      <Pill key={chip.words} tone={chip.tone} icon={Icon ? <Icon size={11} aria-hidden /> : undefined} {...(chip.mark === 'you' ? { className: 'fw-osh-foryou' } : {})}>
                        {chip.words}
                      </Pill>
                    )
                  })}
              </span>
              {order.departments && <DeptDots steps={order.departments} department={lookup} />}
              {due ? <span className="fw-osh-card-sub">{due.kind === 'none' ? t('part.cards.noDate') : t(due.kind === 'promised' ? 'part.cards.promised' : 'part.cards.wanted', { day: dayWords(due.day, locale) })}</span> : null}
            </button>
            {aside?.(order) ?? null}
          </li>
        )
      })}
    </ul>
  )
}
