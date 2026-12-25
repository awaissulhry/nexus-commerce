'use client'

import Link from 'next/link'
import { MapPin, Plus, RotateCcw } from 'lucide-react'
import { Button, Select } from '@nexus/ui/primitives'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { BOOK_KINDS, type BookCustomer } from '../api'
import { addressLine, customerHref, deliveryAddress, mainContact, orderHref } from '../model'
import { HiddenWords } from '../../designers/view/HiddenWords' // N22 (session 6)
import { BookInput } from './BookInput'
import type { CustomersContext } from './CustomersGrid'
import { CustomerPicture, TalkButtons } from './parts'

/**
 * owr-s3-2 step 3 — YOUR CUSTOMERS on a phone (design round 36: ONE stacked block per customer; the name of each field stands before it,
 * `data-l`): the new-customer row, then per customer the picture + name + kind, "Open a talk" with the three links, Contact person,
 * Phone (WhatsApp), E-mail, Delivery address, Its orders. The same commits as the grid (the page's context).
 * owr-s3-8 (look C-19): the new-customer row stands in the archive too (design custPage: the N row always).
 */
export function CustomerBlocks({ customers, context }: { customers: readonly BookCustomer[]; context: CustomersContext }) {
  const { t } = context
  return (
    <div className="fw-book-blocks">
      {context.mayManage ? (
        <div className="fw-book-block is-new">
          <span className="fw-book-rb is-new" aria-hidden>
            <Plus size={12} />
          </span>
          <BookInput size="sm" value="" label={t('grid.newRowLabel')} placeholder={t('grid.newRow')} strong clearOnCommit maxLength={60} cellKey="new" onCommit={(typed) => (typed ? context.onNew(typed) : false)} />
        </div>
      ) : null}
      {customers.length === 0 ? <p className="fw-book-block is-empty">{t('grid.empty')}</p> : null}
      {customers.map((customer) => (
        <Block key={customer.id} customer={customer} context={context} />
      ))}
    </div>
  )
}

function Block({ customer, context }: { customer: BookCustomer; context: CustomersContext }) {
  const { t } = context
  const contact = mainContact(customer)
  const address = deliveryAddress(customer)
  const line = addressLine(address)
  const first = customer.orders[0]
  const field = (cell: 'contact' | 'phone' | 'email') => {
    const value = (cell === 'contact' ? contact?.name : cell === 'phone' ? contact?.phone : contact?.email) ?? ''
    return (
      <div className="fw-book-bl-row" key={cell}>
        <span className="fw-book-bl-k">{t(`field.${cell}`)}</span>
        {customer.detailsHidden && cell !== 'contact' ? (
          <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords>
        ) : context.mayManage && !customer.detailsHidden ? (
          <BookInput
            size="sm"
            value={value}
            label={t(`field.${cell}`)}
            cellKey={`${customer.id}|${cell}`}
            maxLength={cell === 'email' ? 254 : cell === 'phone' ? 40 : 120}
            inputMode={cell === 'phone' ? 'tel' : cell === 'email' ? 'email' : undefined}
            onCommit={(typed) => context.onSet(customer, cell, typed)}
          />
        ) : (
          <span className={value ? 'fw-book-text' : 'fw-book-text is-muted'}>{value || '—'}</span>
        )}
      </div>
    )
  }
  return (
    <article className="fw-book-block" aria-label={customer.name}>
      <div className="fw-book-bl-head">
        <Link className="fw-book-avb" href={customerHref(context.prefix, customer.id)} aria-label={t('grid.open', { name: customer.name })}>
          <CustomerPicture customer={customer} px={30} />
        </Link>
        {context.mayManage ? (
          <BookInput size="sm" value={customer.name} label={t('field.name')} strong maxLength={120} cellKey={`${customer.id}|name`} onCommit={(typed) => context.onSet(customer, 'name', typed)} />
        ) : (
          <span className="fw-book-name">{customer.name}</span>
        )}
        <Select size="sm" aria-label={t('grid.kindLabel')} value={customer.kind} disabled={!context.mayManage} onChange={(event) => context.onKind(customer, event.target.value as BookCustomer['kind'])}>
          {BOOK_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`kind.${kind}`)}
            </option>
          ))}
        </Select>
      </div>
      <div className="fw-book-bl-row">
        <span className="fw-book-bl-k">{t('grid.talkLabel')}</span>
        {context.archive ? (
          context.mayManage ? (
            <Button size="sm" onClick={() => context.onBack(customer)}>
              <RotateCcw size={14} aria-hidden />
              {t('grid.bringBack')}
            </Button>
          ) : null
        ) : customer.detailsHidden ? (
          <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords>
        ) : (
          <TalkButtons customer={customer} person={contact} text="" subject="" />
        )}
      </div>
      {field('contact')}
      {field('phone')}
      {field('email')}
      <div className="fw-book-bl-row">
        <span className="fw-book-bl-k">{t('grid.col.address')}</span>
        {customer.detailsHidden ? (
          <HiddenWords>{t('people.hiddenByAdmin')}</HiddenWords>
        ) : address ? (
          <span className="fw-book-addr">
            <MapPin size={14} aria-hidden />
            <span className={line ? 'fw-book-ell' : 'fw-book-ell is-muted'}>{line || t('grid.addressEmpty')}</span>
          </span>
        ) : (
          <Button asChild size="sm" variant="ghost" className="fw-bk-addbtn">
            <Link href={customerHref(context.prefix, customer.id, 'people')}>
              <Plus size={14} aria-hidden />
              {t('grid.addAddress')}
            </Link>
          </Button>
        )}
      </div>
      <div className="fw-book-bl-row">
        <span className="fw-book-bl-k">{t('grid.col.orders')}</span>
        {first ? (
          <span className="fw-book-orders">
            <Link className="fw-book-ochip" href={orderHref(context.prefix, first.order)} title={first.order.subject ?? undefined}>
              <RecordPicture source={first.order.recordType === 'SalesOrder' ? 'customerOrder' : 'customerRequest'} recordId={first.order.recordId} number={first.order.yourNumber === null ? '#' : `#${first.order.yourNumber}`} size="log" read={context.pictures} />
              <span>{first.order.yourNumber === null ? '#' : `#${first.order.yourNumber}`}</span>
            </Link>
            {customer.orders.length > 1 ? <span className="fw-book-small is-muted">+{customer.orders.length - 1}</span> : null}
          </span>
        ) : (
          <span className="fw-book-small is-muted">{t('grid.noOrder')}</span>
        )}
      </div>
    </article>
  )
}
