'use client'

import { Users } from 'lucide-react'
import { useT } from '../../i18n/provider'
import { NS } from '../model'
import '../agreed-grid.css'

/**
 * owr-s4-3 step 3.2 — the office price pages' customer chips (prototype sheet.js `brandChips`): "All customers" first, then one chip per
 * customer with its letter; the chosen chip is pressed. The row wraps on a phone. Finance › Agreed prices and Prices by customer
 * (owr-s4-4) draw this one.
 */
export interface CustomerChoice {
  readonly id: string
  readonly name: string
}

export function CustomerChips({ customers, chosen, onChoose }: { customers: readonly CustomerChoice[]; chosen: string | null; onChoose: (id: string | null) => void }) {
  const t = useT(NS)
  return (
    <div className="fw-agr-bchips" role="group" aria-label={t('chips.label')}>
      <button type="button" className="fw-agr-bchip" aria-pressed={chosen === null} onClick={() => onChoose(null)}>
        <Users size={16} aria-hidden />
        <span>{t('chips.all')}</span>
      </button>
      {customers.map((customer) => (
        <button key={customer.id} type="button" className="fw-agr-bchip" aria-pressed={chosen === customer.id} onClick={() => onChoose(customer.id)}>
          <span className="fw-agr-cav" aria-hidden>
            {customer.name.trim().charAt(0).toLocaleUpperCase()}
          </span>
          <span>{customer.name}</span>
        </button>
      ))}
    </div>
  )
}
