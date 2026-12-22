'use client'

import type { ReactElement } from 'react'
import { Banknote, Check } from 'lucide-react'
import { useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { byCustomer, kindsOf, LEAVING_NS, numbers, type Waiting } from '../model'
import { OpenPoints } from './OpenPoints'

/**
 * The ONE question where goods leave: a payment that is still open, a price that waits for a second yes, pieces without a price. Whose they are,
 * each line with its way to put it right, and one press lets them leave all the same. Asked once for all of a press.
 */
export function OpenWindow({ items, busy, onClose, onGo }: { readonly items: readonly Waiting[]; readonly busy: boolean; readonly onClose: () => void; readonly onGo: () => void }): ReactElement {
  const t = useT(LEAVING_NS)
  const kinds = kindsOf(items)
  const unpaid = items.filter((item) => kindsOf([item]).includes('PAYMENT_DUE_AT_SHIP')).map(({ row }) => row)
  const withoutPrice = items.filter((item) => kindsOf([item]).includes('PRICE_TO_FOLLOW')).map(({ row }) => row.id)
  const only = kinds.length === 1 && unpaid.length > 0
  return (
    <WindowShell
      open
      onClose={onClose}
      icon={Banknote}
      tone="orange"
      title={t(only ? 'unpaid.title' : 'open.title')}
      subtitle={only ? t('unpaid.sub', { count: items.length }) : numbers(items.map(({ row }) => row))}
      act={{ words: t('unpaid.go', { count: items.length }), onAct: onGo, busy, icon: <Check size={14} aria-hidden /> }}
    >
      <div className="fw-leaving">
        {unpaid.length > 0 && !only ? <strong>{t('unpaid.title')}</strong> : null}
        {unpaid.length > 0 ? (
          <ul className="fw-leaving-notes">
            {byCustomer(unpaid).map(({ customer, rows }) => (
              <li key={customer}>{customer ? t('unpaid.of', { customer, numbers: numbers(rows) }) : numbers(rows)}</li>
            ))}
          </ul>
        ) : null}
        <OpenPoints kinds={kinds} shipmentIds={withoutPrice} />
        <p>{t('unpaid.what')}</p>
      </div>
    </WindowShell>
  )
}
