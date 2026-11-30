'use client'

import { Truck } from 'lucide-react'
import { Select } from '@nexus/ui/primitives'
import type { OrderBookModel } from '../book-doors'
import { useOrderWords } from '../words'

/**
 * owr-s2-7 step 1 (prototype crm.js `orderCustFact`; R3 § 1 A) — the order fact "For your customer": linked = the customer's name, a door
 * to its page in the brand's book, and "The factory delivers directly: …" when the order goes straight to it; not linked = a select
 * "Not linked yet…" of the book's customers (who may keep the book), else the words alone. Nothing while the book is shut.
 */
export function BookFactValue({ model, customerHref, onPick }: { model: OrderBookModel; customerHref: (id: string) => string; onPick?: ((customerId: string) => void) | undefined }) {
  const { t } = useOrderWords()
  if (model.customer) {
    return (
      <span className="fw-pord-bookfact">
        <a className="fw-pord-booklink" href={customerHref(model.customer.id)}>
          {model.customer.name}
        </a>
        {model.deliver ? (
          <small className="fw-pord-bookdeliver">
            <Truck size={12} aria-hidden /> {t('look.facts.deliverDirectly', { line: model.deliver.line })}
          </small>
        ) : null}
        {model.said ? <small role="status">{t(model.said.key, model.said.params)}</small> : null}
      </span>
    )
  }
  if (!model.manage || !onPick || model.choices === null || model.choices.length === 0) return <span>{t('look.facts.notLinked')}</span>
  return (
    <span className="fw-pord-bookfact">
      <Select value="" aria-label={t('look.facts.forCustomerAria')} disabled={model.busy} onChange={(event) => onPick(event.target.value)}>
        <option value="">{t('look.facts.notLinkedPick')}</option>
        {model.choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.name}
          </option>
        ))}
      </Select>
      {model.said ? (
        <small role={model.said.tone === 'danger' ? 'alert' : 'status'}>{t(model.said.key, model.said.params)}</small>
      ) : null}
    </span>
  )
}
