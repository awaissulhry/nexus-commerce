'use client'

import { Truck } from 'lucide-react'
import { Select } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { OrderBookModel } from '../book-doors'
import { BOOK_NS, mainContact } from '../../book/model'
import { TalkButtons } from '../../book/view/parts' // owr-s2-28 step 6: S3's ONE talk links (design talkBtns), mounted as they are
import { useBookMoney, useTalkText } from '../../book/words'
import { useOrderWords } from '../words'
import '../../book/book.css' // owr-s2-28 step 6: the talk links' own look (S3's `.fw-book-tk`)

/**
 * owr-s2-7 step 1 (prototype crm.js `orderCustFact`; R3 § 1 A) — the order fact "For your customer": linked = the customer's name, a door
 * to its page in the brand's book, and "The factory delivers directly: …" when the order goes straight to it; not linked = a select
 * "Not linked yet…" of the book's customers (who may keep the book), else the words alone. Nothing while the book is shut.
 * owr-s2-28 step 6 (look S2-7; crm.js:178 `<div class="fact"><div class="k">For your customer</div><div class="v">…`): the fact is its
 * own row under the facts' grid, its label in plain words; linked, the name is followed by the design's three talk links of its main
 * contact (WhatsApp · e-mail · phone: S3's TalkButtons, the text of its last order ready — `talkBtns(c, ccMain(c), 'status')`); not
 * linked, the select takes the row's whole width.
 */
export function BookFact({ model, customerHref, onPick, currency }: { model: OrderBookModel; customerHref: (id: string) => string; onPick?: ((customerId: string) => void) | undefined; currency: string }) {
  const { t } = useOrderWords()
  return (
    <div className="fw-plk-fact">
      <div className="fw-plk-fact-k">{t('look.facts.forCustomer')}</div>
      <div className="fw-plk-fact-v">
        <BookFactValue model={model} customerHref={customerHref} onPick={onPick} currency={currency} />
      </div>
    </div>
  )
}

export function BookFactValue({ model, customerHref, onPick, currency = 'EUR' }: { model: OrderBookModel; customerHref: (id: string) => string; onPick?: ((customerId: string) => void) | undefined; currency?: string }) {
  const { t } = useOrderWords()
  if (model.customer) {
    return (
      <span className="fw-pord-bookfact">
        <span className="fw-pord-bookname">
          <a className="fw-pord-booklink" href={customerHref(model.customer.id)}>
            {model.customer.name}
          </a>
          {model.full ? <BookTalk customer={model.full} currency={currency} /> : null}
        </span>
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
    <span className="fw-pord-bookfact is-pick">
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

/** The design's `talkBtns(c, ccMain(c), 'status')`: its main contact's three links, the "your order is now …" text ready; nothing is sent. */
function BookTalk({ customer, currency }: { customer: NonNullable<OrderBookModel['full']>; currency: string }) {
  const book = useT(BOOK_NS)
  const talk = useTalkText(useBookMoney(currency))
  return <TalkButtons customer={customer} person={mainContact(customer)} text={talk(customer, 'status')} subject={book('talk.subjectOrder')} />
}
