'use client'

import Link from 'next/link'
import { List, Plus } from 'lucide-react'
import { Button, Select } from '@nexus/ui/primitives'
import type { Translate } from '../../../../lib/i18n/messages'
import type { BookCustomer, OrderRef } from '../api'
import { customerHref, mainContact } from '../model'
import { TalkButtons } from './parts'
import type { PaymentsContext } from './PaymentsGrid'

/** owr-s3-2 — the Payments parts the grid and the phone blocks share: an order's name, "Link an order…" and the row's acts. */

/** "Your order 13" (a draft or sent order: "Your order"). */
export function orderWords(t: Translate, order: Pick<OrderRef, 'yourNumber'>): string {
  return order.yourNumber === null ? t('talk.subjectOrder') : `${t('talk.subjectOrder')} ${order.yourNumber}`
}

export function LinkSelect({ customer, context }: { customer: BookCustomer; context: PaymentsContext }) {
  const { t } = context
  return (
    <Select
      size="xs"
      value=""
      className="fw-book-link"
      aria-label={t('pay.linkLabel', { name: customer.name })}
      onChange={(event) => {
        const order = context.free.find((each) => `${each.recordType}:${each.recordId}` === event.target.value)
        if (order) context.onLink(customer, order)
      }}
    >
      <option value="">{t('pay.link')}</option>
      {context.free.map((order) => (
        <option key={`${order.recordType}:${order.recordId}`} value={`${order.recordType}:${order.recordId}`}>
          {orderWords(t, order)}
          {order.subject ? ` · ${order.subject}` : ''}
        </option>
      ))}
    </Select>
  )
}

/** "Payment received…" + the WhatsApp / e-mail reminder while money is open; else "Open Money" (design payPage's last cell). */
export function PayActions({ customer, context }: { customer: BookCustomer; context: PaymentsContext }) {
  const { t } = context
  const open = (customer.money?.open ?? 0) > 0
  if (!open)
    return (
      <Button asChild size="sm">
        <Link href={customerHref(context.prefix, customer.id, 'money')}>
          <List size={14} aria-hidden />
          {t('pay.openMoney')}
        </Link>
      </Button>
    )
  return (
    <span className="fw-book-payacts">
      {context.mayManage ? (
        <Button size="sm" onClick={() => context.onPay(customer)}>
          <Plus size={14} aria-hidden />
          {t('pay.receivedBtn')}
        </Button>
      ) : null}
      <TalkButtons customer={customer} person={mainContact(customer)} text={context.talk(customer, 'pay')} subject={t('talk.subjectPay')} only="remind" remind />
    </span>
  )
}
