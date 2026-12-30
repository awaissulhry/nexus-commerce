'use client'

import { Info } from 'lucide-react'
import { formatNumber } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { money } from '../../../../quotes/model'
import type { Order } from '../../../api'
import { chargesOf, designTotalsOf, type ServerFigures } from '../../lines-table'

/**
 * F-OL-02 (Order LINES lane; 18-lead-settles F2) — the charges of the order, each "Development · for SEED-JKT-05 · billed once" with its
 * amount for price readers only, and the Totals card's facts (price readers only). Sales and everyone without prices: no money anywhere.
 * Fetches nothing.
 */

const KINDS = new Set(['DEVELOPMENT', 'SAMPLE', 'TOOLING'])

/** The rows only: the design's Charges card draws the head. */
export function ChargesBlock({ order, prices, fromQuote = true }: { order: Order; /** the price grain */ prices: boolean; /** owr-s2-9w G3: "A charge changes from the quote" — false once a charge is added on the order (Add a charge is live) */ fromQuote?: boolean }) {
  const t = useT('orders')
  const locale = useLocale()
  const charges = chargesOf(order)
  if (charges.length === 0) return null
  return (
    <>
      {charges.map((charge) =>
        // owr-s2-9w G3 (prototype rec.js:382): a charge added on the order reads its own words and its amount, nothing else.
        charge.label ? (
          <div key={charge.id} className="fw-lt-charge">
            <span className="fw-lt-head-facts">
              <strong>{charge.label}</strong>
            </span>
            {prices && <span className="fw-lt-head-total">{money(charge.amount, order.currency, locale)}</span>}
          </div>
        ) : (
          <div key={charge.id} className="fw-lt-charge">
            <span className="fw-lt-head-facts">
              <strong>{t(`lines.charges.kind.${charge.kind && KINDS.has(charge.kind) ? charge.kind : 'other'}`)}</strong>
              {charge.forStyle && <span>· {t('lines.charges.forStyle', { style: charge.forStyle })}</span>}
              <span>· {t('lines.charges.once')}</span>
            </span>
            {prices && <span className="fw-lt-head-total">{money(charge.amount, order.currency, locale)}</span>}
          </div>
        ),
      )}
      {fromQuote ? (
        <p className="fw-lt-quiet">
          <Info size={13} aria-hidden /> {t('lines.charges.fromQuote')}
        </p>
      ) : null}
    </>
  )
}

/**
 * owr-s2-16 (look round 2 S2-13; prototype rec.js:381-382, v2.css:883 .kv): the Totals card's body as the design — Pieces · Lines · Charges ·
 * Total in two columns with capital labels (the total before VAT; the VAT is on Money). Price readers only (the card says the pieces else).
 */
export function DesignTotals({ order, figures, pieces }: { order: Order; figures: ServerFigures | null; pieces: number }) {
  const t = useT('orders')
  const locale = useLocale()
  const sums = designTotalsOf(order, figures)
  const cell = (amount: number | null) => (amount === null ? '—' : money(amount, order.currency, locale))
  return (
    // owr-s2-27 (look round 3 S2-13; prototype rec.js linesTab Totals `kv`, a half-width card): two by two — PIECES | LINES / CHARGES | TOTAL.
    <dl className="fw-flow-kv fw-lt-tot2">
      <div>
        <dt>{t('lines.design.pieces')}</dt>
        <dd>{formatNumber(pieces, locale)}</dd>
      </div>
      <div>
        <dt>{t('lines.design.lines')}</dt>
        <dd>{cell(sums.lines)}</dd>
      </div>
      <div>
        <dt>{t('lines.design.charges')}</dt>
        <dd>{cell(sums.charges)}</dd>
      </div>
      <div>
        <dt>{t('lines.design.total')}</dt>
        <dd>{cell(sums.total)}</dd>
        {sums.paid !== null ? <dd className="nds-summary-sub">{t('lines.design.paid', { price: cell(sums.paid) })}</dd> : null}
      </div>
    </dl>
  )
}
