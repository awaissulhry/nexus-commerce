'use client'

import Link from 'next/link'
import { MapPin, Plus, RotateCcw } from 'lucide-react'
import { Button, Select } from '@nexus/ui/primitives'
import { BOOK_KINDS, type CustomerRow } from '../api'
import { customerHref } from '../model'
import { BookInput } from './BookInput'
import type { CustomersContext } from './CustomersGrid'
import { CustomerPicture, OrderChip, TalkButtons } from './parts'

/**
 * owr-s3-2 step 3 — YOUR CUSTOMERS on a phone (design round 36: ONE stacked block per customer; the name of each field stands before it,
 * `data-l`): the new-customer row, then per customer the picture + name + kind, "Open a talk" with the three links, Contact person,
 * Phone (WhatsApp), E-mail, Delivery address, Its orders. The same commits as the grid (the page's context).
 */
export function CustomerBlocks({ customers, context }: { customers: readonly CustomerRow[]; context: CustomersContext }) {
  const { t } = context
  return (
    <div className="fw-bk-blocks">
      {!context.archive && context.mayManage ? (
        <div className="fw-bk-block is-new">
          <span className="fw-bk-rb is-new" aria-hidden>
            <Plus size={12} />
          </span>
          <BookInput size="sm" value="" label={t('grid.newRowLabel')} placeholder={t('grid.newRow')} strong clearOnCommit maxLength={60} cellKey="new" onCommit={(typed) => (typed ? context.onNew(typed) : false)} />
        </div>
      ) : null}
      {customers.length === 0 ? <p className="fw-bk-block is-empty">{t('grid.empty')}</p> : null}
      {customers.map((customer) => (
        <Block key={customer.id} customer={customer} context={context} />
      ))}
    </div>
  )
}

function Block({ customer, context }: { customer: CustomerRow; context: CustomersContext }) {
  const { t } = context
  const contact = customer.contact
  const delivery = customer.delivery
  const { count, first } = customer.orders
  const field = (cell: 'contact' | 'phone' | 'email') => {
    const value = (cell === 'contact' ? contact?.name : cell === 'phone' ? contact?.phone : contact?.email) ?? ''
    return (
      <div className="fw-bk-bl-row" key={cell}>
        <span className="fw-bk-bl-k">{t(`field.${cell}`)}</span>
        {context.mayManage ? (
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
          <span className={value ? 'fw-bk-text' : 'fw-bk-text is-muted'}>{value || '—'}</span>
        )}
      </div>
    )
  }
  return (
    <article className="fw-bk-block" aria-label={customer.name}>
      <div className="fw-bk-bl-head">
        <Link className="fw-bk-avb" href={customerHref(context.prefix, customer.id)} aria-label={t('grid.open', { name: customer.name })}>
          <CustomerPicture customer={customer} px={30} />
        </Link>
        {context.mayManage ? (
          <BookInput size="sm" value={customer.name} label={t('field.name')} strong maxLength={120} cellKey={`${customer.id}|name`} onCommit={(typed) => context.onSet(customer, 'name', typed)} />
        ) : (
          <span className="fw-bk-name">{customer.name}</span>
        )}
        <Select size="sm" aria-label={t('grid.kindLabel')} value={customer.kind} disabled={!context.mayManage} onChange={(event) => context.onKind(customer, event.target.value as CustomerRow['kind'])}>
          {BOOK_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`kind.${kind}`)}
            </option>
          ))}
        </Select>
      </div>
      <div className="fw-bk-bl-row">
        <span className="fw-bk-bl-k">{t('grid.talkLabel')}</span>
        {context.archive ? (
          context.mayManage ? (
            <Button size="sm" onClick={() => context.onBack(customer)}>
              <RotateCcw size={14} aria-hidden />
              {t('grid.bringBack')}
            </Button>
          ) : null
        ) : (
          <TalkButtons customer={customer} person={contact} text="" subject="" />
        )}
      </div>
      {field('contact')}
      {field('phone')}
      {field('email')}
      <div className="fw-bk-bl-row">
        <span className="fw-bk-bl-k">{t('grid.col.address')}</span>
        {delivery ? (
          <span className="fw-bk-addr">
            <MapPin size={14} aria-hidden />
            <span className={delivery.line ? 'fw-bk-ell' : 'fw-bk-ell is-muted'}>{delivery.line || t('grid.addressEmpty')}</span>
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
      <div className="fw-bk-bl-row">
        <span className="fw-bk-bl-k">{t('grid.col.orders')}</span>
        {first ? (
          <span className="fw-bk-orders">
            <OrderChip order={first.order} prefix={context.prefix} pictures={context.pictures} />
            {count > 1 ? <span className="fw-bk-small is-muted">+{count - 1}</span> : null}
          </span>
        ) : (
          <span className="fw-bk-small is-muted">{t('grid.noOrder')}</span>
        )}
      </div>
    </article>
  )
}
