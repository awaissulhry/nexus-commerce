'use client'

import { BarChart3, Tag } from 'lucide-react'
import type { OrderRecord } from '../api'
import { cancelledPartsOf, pricesToComeOf, shownLinesOf } from '../model'
import { piecesOfOrder } from '../overview/model' // next round: the list row's PIECES (ordered less closed short)
import { chargesOf } from '../overview/look'
import { useOrderWords } from '../words'
import type { OrderRecordViewModel } from './OrderRecordView'
import { Flow, Row, Section } from './sections'
import { KeyValues } from './overview/LookCards'
import './overview/look.css' // owb-po-lm3

/**
 * Order › Lines of the portal. Session 2 PR 4 (N10, O1; design 3): the order's lines on THE grid (`model.lines`: lines/PortalLines.tsx); under it
 * the lines' options and artwork, then Charges and Totals side by side (owb-po-lm3: two by two, PIECES | LINES / CHARGES | TOTAL). Money only for
 * a price holder. Next round 2026-12-18 (Owner Q1 = A): what was cancelled, under the agreed total, each part in its own words (CANCELLED
 * PIECES − € X, CANCELLED CHARGES − € Y); PIECES is the list row's number (ordered less closed short), the ordered count a note beside it.
 */
export function LinesTab({ model, record }: { model: OrderRecordViewModel; record: OrderRecord }) {
  const words = useOrderWords()
  const { t } = words
  const money = record.seesPrices
  const currency = record.order.currency
  const charges = chargesOf(record.lines)
  // Next round 2026-12-18 (lead, after PR-4): the order's PIECES — the list row's and Order facts' number (ordered less closed short,
  // factory-domain piecesKept); the pieces ordered only as a note beside it when some were closed short.
  const pieces = piecesOfOrder(record)
  const ordered = record.pieces.ordered
  // Nobody set a price yet: the card says that it is to come, never 0.
  const toCome = pricesToComeOf(record).all
  const linesTotal = money ? shownLinesOf(record.lines).reduce((sum, line) => sum + (typeof line.netAmount === 'number' ? line.netAmount : 0), 0) : null
  const chargesTotal = money ? charges.reduce((sum, charge) => sum + (charge.amount ?? 0), 0) : null
  // Next round 2026-12-18 (Owner Q1 = A): the Total stays the agreed one; what was cancelled of it (net, as this card) is under it, by part.
  const cancelled = money ? cancelledPartsOf(record.lines, 'net') : null
  return (
    <>
      {model.lines}
      <div className="fw-pord-tab is-lm">
        {model.options /* B-W2b-374: the lines' options and artwork (drawn only when a line has some) */}
        <Flow>
          <Section
            id="charges"
            wide={false}
            title={t('look.charges.title')}
            icon={<Tag size={16} aria-hidden />}
            tone="slate"
            count={charges.length}
            {...(money ? { info: t('look.charges.info') } : {})}
            answer={charges.length === 0 ? t('look.charges.none') : undefined}
          >
            {charges.length > 0
              ? charges.map((charge) => (
                  <Row key={charge.id} icon={<Tag size={16} aria-hidden />} end={money ? <strong>{words.money(charge.amount, currency)}</strong> : undefined}>
                    {charge.label}
                  </Row>
                ))
              : null}
          </Section>
          <Section
            id="totals"
            wide={false}
            title={t('look.totals.title')}
            icon={<BarChart3 size={16} aria-hidden />}
            tone="emerald"
            // Next round look fault (row 9): the card's amounts are net (the lines' own); it says so, as Overview and Money say theirs with VAT.
            {...(money ? { info: t('look.totals.info'), answer: t('look.totals.net') } : { answer: <strong>{t('look.lines.pieces', { count: pieces })}</strong> }) /* the money wall: without the price right nothing here says that a price is missing */}
          >
            {money ? (
              <KeyValues
                two
                rows={[
                  [t('look.totals.pieces'), pieces === ordered ? String(pieces) : `${pieces} · ${t('look.totals.ordered', { count: ordered })}`],
                  [t('look.totals.lines'), toCome ? t('look.pay.toFollow') : words.money(linesTotal, currency)],
                  [t('look.totals.charges'), words.money(chargesTotal, currency)],
                  // owr-s2-17: the sum of the lines and the charges, as the design (no VAT line: Money says what is paid with VAT).
                  [t('look.totals.total'), <strong key="total">{toCome ? t('look.pay.toFollow') : words.money(linesTotal !== null && chargesTotal !== null ? linesTotal + chargesTotal : null, currency)}</strong>],
                  // Next round 2026-12-18 (Owner Q1 = A): "Cancelled pieces − € X", "Cancelled charges − € Y" under the total; none: no line.
                  cancelled && cancelled.pieces > 0 ? [t('look.totals.cancelled'), `− ${words.money(cancelled.pieces, currency)}`] : null,
                  cancelled && cancelled.charges > 0 ? [t('look.totals.cancelledCharges'), `− ${words.money(cancelled.charges, currency)}`] : null,
                ]}
              />
            ) : null}
          </Section>
        </Flow>
      </div>
    </>
  )
}
