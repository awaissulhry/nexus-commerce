'use client'

import { Fragment } from 'react'
import { Info, Receipt } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { InfoTip } from '@nexus/ui/primitives'
import { formatNumber } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { money } from '../../../../quotes/model'
import type { Order } from '../../../api'
import { chargesOf, designTotalsOf, natureKindOf, type LinesReader, type TaxBasis, type TotalRow } from '../../lines-table'

/**
 * F-OL-02 (Order LINES lane; 10-design-tab §7, §10; 18-lead-settles F2) — the charges in their own small READ-ONLY block ("A charge
 * changes from the quote": no add, no ⋯), each "Development · for SEED-JKT-05 · billed once" with its amount for price readers only;
 * and the totals in plain words by the order's tax basis (price readers only): VAT on a net order "Subtotal (excl. VAT) · VAT 22 % ·
 * Total (VAT incl.)", no VAT on the sale "VAT: none · export outside the EU" (the code only in a tooltip), a consumer's gross "Total
 * (VAT incl.) · of which VAT". Sales and everyone without prices: no money anywhere. Fetches nothing.
 */

const KINDS = new Set(['DEVELOPMENT', 'SAMPLE', 'TOOLING'])
const rateText = (rate: string | null, locale: 'it' | 'en') => (rate === null ? null : formatNumber(Number(rate), locale, { maximumFractionDigits: 2 }))

export function ChargesBlock({ order, reader, bare = false, fromQuote = true }: { order: Order; reader: LinesReader; /** owb-of-lm4: the rows only (the design's Charges card draws the head) */ bare?: boolean; /** owr-s2-9w G3: "A charge changes from the quote" — false once a charge is added on the order (Add a charge is live) */ fromQuote?: boolean }) {
  const t = useT('orders')
  const locale = useLocale()
  const charges = chargesOf(order)
  if (charges.length === 0) return null
  if (bare) {
    return (
      <>
        {charges.map((charge) =>
          // owr-s2-9w G3 (prototype rec.js:382): a charge added on the order reads its own words and its amount, nothing else.
          charge.label ? (
            <div key={charge.id} className="fw-lt-charge">
              <span className="fw-lt-head-facts">
                <strong>{charge.label}</strong>
              </span>
              {reader.prices && <span className="fw-lt-head-total">{money(charge.amount, order.currency, locale)}</span>}
            </div>
          ) : (
            <div key={charge.id} className="fw-lt-charge">
              <span className="fw-lt-head-facts">
                <strong>{t(`lines.charges.kind.${charge.kind && KINDS.has(charge.kind) ? charge.kind : 'other'}`)}</strong>
                {charge.forStyle && <span>· {t('lines.charges.forStyle', { style: charge.forStyle })}</span>}
                <span>· {t('lines.charges.once')}</span>
              </span>
              {reader.prices && <span className="fw-lt-head-total">{money(charge.amount, order.currency, locale)}</span>}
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
  return (
    <Card padded className="fw-lt-card" aria-label={t('lines.charges.title')}>
      <div className="fw-lt-card-head">
        <Receipt size={16} aria-hidden />
        <h2 className="fw-lt-style">{t('lines.charges.title')}</h2>
      </div>
      {charges.map((charge) => (
        <div key={charge.id} className="fw-lt-charge">
          <span className="fw-lt-head-facts">
            <strong>{t(`lines.charges.kind.${charge.kind && KINDS.has(charge.kind) ? charge.kind : 'other'}`)}</strong>
            {charge.forStyle && <span>· {t('lines.charges.forStyle', { style: charge.forStyle })}</span>}
            <span>· {t('lines.charges.once')}</span>
          </span>
          {reader.prices && <span className="fw-lt-head-total">{money(charge.amount, order.currency, locale)}</span>}
        </div>
      ))}
      <p className="fw-lt-quiet">
        <Info size={13} aria-hidden /> {t('lines.charges.fromQuote')}
      </p>
    </Card>
  )
}

export function TotalsBlock({ order, rows, basis, bare = false }: { order: Order; rows: readonly TotalRow[]; basis: TaxBasis; /** owb-of-lm4: the sums only (the design's Totals card draws the head) */ bare?: boolean }) {
  const t = useT('orders')
  const locale = useLocale()
  const label = (row: TotalRow) => {
    switch (row.key) {
      case 'subtotal':
        return t('lines.sum.subtotal')
      case 'vat':
        return t('lines.sum.vat', { rate: rateText(basis.kind === 'vat' ? basis.rate : null, locale) ?? '0' })
      case 'vatNone': {
        const nature = basis.kind === 'vatNone' ? basis.nature : ''
        return (
          <>
            {t(`lines.sum.vatNone.${natureKindOf(nature)}`)} <InfoTip tip={t('lines.sum.code', { code: nature })} />
          </>
        )
      }
      case 'vatLater':
        return t('summary.vat')
      case 'ofWhichVat': {
        const rate = rateText(basis.kind === 'gross' ? basis.rate : null, locale)
        return rate ? t('lines.sum.ofWhichVat', { rate }) : t('lines.sum.ofWhichVatNoRate')
      }
      default:
        return t(basis.kind === 'vatLater' ? 'summary.totalNoVat' : 'lines.sum.total')
    }
  }
  const amountOf = (row: TotalRow) => (row.key === 'vatLater' ? t('summary.vatLater') : money(row.amount, order.currency, locale))
  const sums = (
    <dl className="fw-lt-sums">
      {rows.map((row) => (
        <Fragment key={row.key}>
          <dt className={row.grand ? 'is-grand' : undefined}>{label(row)}</dt>
          <dd className={row.grand ? 'is-grand' : undefined}>
            {amountOf(row)}
            {row.was !== null && <span className="fw-lt-sub">{t('lines.cell.was', { value: money(row.was, order.currency, locale) })}</span>}
          </dd>
        </Fragment>
      ))}
    </dl>
  )
  if (bare) return sums
  return (
    <Card padded className="fw-lt-card" aria-label={t('lines.totals')}>
      <dl className="fw-lt-sums">
        {rows.map((row) => (
          <Fragment key={row.key}>
            <dt className={row.grand ? 'is-grand' : undefined}>{label(row)}</dt>
            <dd className={row.grand ? 'is-grand' : undefined}>
              {amountOf(row)}
              {row.was !== null && <span className="fw-lt-sub">{t('lines.cell.was', { value: money(row.was, order.currency, locale) })}</span>}
            </dd>
          </Fragment>
        ))}
      </dl>
    </Card>
  )
}

/**
 * owr-s2-16 (look round 2 S2-13; prototype rec.js:381-382, v2.css:883 .kv): the Totals card's body as the design — Pieces · Lines · Charges ·
 * Total in two columns with capital labels (the total before VAT; the VAT is on Money). Price readers only (the card says the pieces else).
 */
export function DesignTotals({ order, rows, pieces }: { order: Order; rows: readonly TotalRow[]; pieces: number }) {
  const t = useT('orders')
  const locale = useLocale()
  const sums = designTotalsOf(order, rows)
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
      </div>
    </dl>
  )
}
