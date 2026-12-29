'use client'

import { Checkbox, Input } from '@nexus/ui/primitives'
import { counted } from '@nexus/factory-domain/product/units/words'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { quantity } from '../../../../_shared/buying/model'
import { useBuyingWords } from '../../../../purchasing/buying/words'
import { dayInstant } from '../../../_shared/model'
import { PAYABLES_NAMESPACE, type GoodsPicked } from '../../model'
import { thingName, type Delivery } from '../typed'
import '../typed.css'

/** "Is it for these goods?": what came from this supplier without an invoice, one tick each, and what the invoice asks for each thing. View only. */
export function TypedGoods({ deliveries, picked, currency, disabled, onTick, onAmount }: { readonly deliveries: readonly Delivery[]; readonly picked: GoodsPicked; readonly currency: string; readonly disabled: boolean; readonly onTick: (receiptId: string) => void; readonly onAmount: (lineId: string, text: string) => void }) {
  const t = useT(PAYABLES_NAMESPACE)
  const unit = useBuyingWords()
  const locale = useLocale()
  const symbol = currency === 'EUR' ? '€' : currency
  return (
    <fieldset className="fw-fpg">
      <legend>{t('foreign.goods.title')}</legend>
      <ul className="fw-fpg-list">
        {deliveries.map((one) => {
          const on = picked.on.includes(one.receipt.id)
          const words = [one.receipt.number, t('foreign.goods.came', { day: formatDate(dayInstant(one.cameOn), { locale }) }), one.order ? t('foreign.goods.order', { number: one.order.number }) : null].filter(Boolean).join(' · ')
          return (
            <li key={one.receipt.id} className={on ? 'fw-fpg-one is-on' : 'fw-fpg-one'}>
              <label className="fw-fpg-pick">
                <Checkbox checked={on} disabled={disabled} onChange={() => onTick(one.receipt.id)} />
                <span>
                  <b>{words}</b>
                  {!on && <span className="fw-fpg-things">{one.lines.map((line) => `${thingName(line)}, ${counted(quantity(line.quantity, locale), unit(`uom.${line.uom}`))}`).join(' · ')}</span>}
                </span>
              </label>
              {on && (
                <ul className="fw-fpg-lines">
                  {one.lines.map((line) => (
                    <li key={line.id}>
                      <span>
                        {thingName(line)} <span className="fw-fpg-things">{counted(quantity(line.quantity, locale), unit(`uom.${line.uom}`))}</span>
                      </span>
                      <Input size="sm" inputMode="decimal" suffix={symbol} disabled={disabled} aria-label={t('foreign.goods.amountOf', { thing: thingName(line) })} placeholder={t('foreign.goods.amount')} value={picked.amounts[line.id] ?? ''} onChange={(event) => onAmount(line.id, event.target.value)} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
      <p className="fw-fpg-things">{t('foreign.goods.hint')}</p>
    </fieldset>
  )
}
