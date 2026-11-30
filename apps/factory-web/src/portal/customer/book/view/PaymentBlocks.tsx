'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { BarChart3, ChevronDown, ChevronRight, Plus, Truck } from 'lucide-react'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { StateChip } from '../../../../lib/order-cells/view/StateChip'
import type { PayRow } from '../api'
import { chipStatusOf, customerHref, minorToTyped, orderHref, pictureOf } from '../model'
import { BookInput } from './BookInput'
import { CustomerPicture, PayBar, PayFlag } from './parts'
import { LinkSelect, PayActions, orderWords } from './pay-parts'
import type { PaymentsContext } from './PaymentsGrid'

/**
 * owr-s3-2 step 3 — PAYMENTS on a phone (design payPage stacked, `data-l` before each value): per customer a block — chevron, letters,
 * the name (its Money tab) — then Orders · Sold · Received · Remaining · Paid? · Last payment and its buttons; each linked order a
 * block of its own (C, picture, "Your order n", subject + chip, "You sell it for"), the "Link an order…" row, and the Totals block.
 */
export function PaymentBlocks({ customers, context }: { customers: readonly PayRow[]; context: PaymentsContext }) {
  const { t, money, totals } = context
  const row = (label: string, value: ReactNode, cls?: string) => (
    <div className="fw-bk-bl-row">
      <span className="fw-bk-bl-k">{label}</span>
      <span className={cls}>{value}</span>
    </div>
  )
  const dash = <span className="fw-bk-muted">—</span>
  return (
    <div className="fw-bk-blocks">
      {customers.length === 0 ? <p className="fw-bk-block is-empty">{t('grid.empty')}</p> : null}
      {customers.map((customer) => {
        const shut = context.shut.has(customer.id)
        const m = customer.money
        const last = customer.lastPayment ?? null
        const remaining = !m || (m.sold === 0 && m.received === 0) ? dash : m.over > 0 ? <span className="fw-bk-over">{t('pay.tooMuch', { amount: money(m.over) })}</span> : <span className={m.open > 0 ? 'fw-bk-owe' : undefined}>{money(Math.max(0, m.open))}</span>
        return (
          <section key={customer.id} className="fw-bk-block" aria-label={customer.name}>
            <div className="fw-bk-bl-head">
              <button type="button" className="fw-bk-chev" onClick={() => context.onToggle(customer.id)} aria-label={shut ? t('pay.show') : t('pay.hide')} aria-expanded={!shut}>
                {shut ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
              </button>
              <CustomerPicture customer={customer} px={28} />
              <Link className="fw-bk-door is-strong" href={customerHref(context.prefix, customer.id, 'money')}>
                {customer.name}
              </Link>
            </div>
            {row(t('pay.col.order'), t('grid.orders', { count: customer.orders.length }))}
            {row(t('pay.col.sold'), m && m.sold > 0 ? money(m.sold) : dash, 'fw-bk-num-v is-strong')}
            {row(t('pay.col.received'), m && m.received > 0 ? money(m.received) : dash, 'fw-bk-num-v')}
            {row(t('pay.col.remaining'), remaining, 'fw-bk-num-v is-strong')}
            {row(
              t('pay.col.paid'),
              <span className="fw-bk-paid">
                <PayFlag money={m} />
                <PayBar money={m} />
              </span>,
            )}
            {row(t('pay.col.last'), last ? `${context.day(last.paidOn, true)} · ${money(last.amount)}` : dash)}
            <div className="fw-bk-bl-acts">
              <PayActions customer={customer} context={context} />
            </div>
            {shut
              ? null
              : customer.orders.map((link) => {
                  const order = link.order
                  const picture = order ? pictureOf(order) : null
                  const status = order ? chipStatusOf(order) : null
                  return (
                    <div key={link.linkId} className="fw-bk-bl-child">
                      <div className="fw-bk-bl-head">
                        <span className="fw-bk-rb is-c" aria-hidden>
                          C
                        </span>
                        {picture ? <RecordPicture source={picture.source} recordId={picture.id} number={orderWords(t, order)} size="log" read={context.pictures} /> : null}
                        {order ? (
                          <Link className="fw-bk-door" href={orderHref(context.prefix, order)}>
                            {orderWords(t, order)}
                          </Link>
                        ) : (
                          <span>{orderWords(t, order)}</span>
                        )}
                      </div>
                      <div className="fw-bk-paysub">
                        {order?.subject ? <span>{order.subject}</span> : null}
                        {status ? <StateChip status={status} /> : null}
                      </div>
                      <div className="fw-bk-bl-row">
                        <span className="fw-bk-bl-k">{t('pay.sellFor')}</span>
                        {context.mayManage ? (
                          <BookInput
                            size="sm"
                            value={minorToTyped(link.saleAmount)}
                            label={t('pay.sellForLabel', { order: orderWords(t, order) })}
                            placeholder={t('pay.sellForPh')}
                            prefix="€"
                            inputMode="decimal"
                            maxLength={24}
                            className="fw-bk-num"
                            cellKey={`${link.linkId}|sale`}
                            onCommit={(typed) => context.onSale(customer, link, typed)}
                          />
                        ) : (
                          <span>{link.saleAmount == null ? dash : money(link.saleAmount)}</span>
                        )}
                      </div>
                      {link.deliverDirectly.on ? (
                        <p className="fw-bk-small is-muted fw-bk-icoline">
                          <Truck size={13} aria-hidden />
                          {t('pay.direct', { name: customer.name })}
                        </p>
                      ) : null}
                    </div>
                  )
                })}
            {!shut && context.mayManage && context.free.length > 0 ? (
              <div className="fw-bk-bl-child is-link">
                <span className="fw-bk-rb is-new" aria-hidden>
                  <Plus size={12} />
                </span>
                <LinkSelect customer={customer} context={context} />
              </div>
            ) : null}
          </section>
        )
      })}
      <section className="fw-bk-block is-total" aria-label={t('pay.totals')}>
        <div className="fw-bk-bl-head">
          <BarChart3 size={14} aria-hidden />
          <b>{t('pay.totals')}</b>
        </div>
        {row(t('pay.col.sold'), money(totals.sold), 'fw-bk-num-v is-strong')}
        {row(t('pay.col.received'), money(totals.received), 'fw-bk-num-v is-strong')}
        {row(t('pay.col.remaining'), <span className="fw-bk-owe">{money(totals.owed)}</span>, 'fw-bk-num-v is-strong')}
        {totals.over > 0 ? <p className="fw-bk-small fw-bk-over">{t('pay.overTotal', { amount: money(totals.over) })}</p> : null}
      </section>
    </div>
  )
}
