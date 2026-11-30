'use client'

import { Select } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { SHEET_NS } from '../sheet/view/SheetParts'

/**
 * owr-s2-7 step 1 (prototype sheet.js bulk `data-bulkcust`, app.js:272): the sheet's bulk band "For your customer…" — link the selected
 * confirmed and sent orders (never a draft) to ONE customer of the brand's book; it says how many went.
 */
export function BookBulkSelect({ choices, count, busy, said, onPick }: { choices: readonly { readonly id: string; readonly name: string }[]; /** The selected orders it may link (confirmed or sent). */ count: number; busy: boolean; said: { readonly linked: number } | null; onPick: (customerId: string) => void }) {
  const t = useT(SHEET_NS)
  return (
    <span className="fw-pos-bookbulk">
      <Select value="" size="sm" aria-label={t('ordersSheet.bulkCustomerAria')} disabled={busy || count === 0} title={count === 0 ? t('ordersSheet.bulkCustomerNone') : undefined} onChange={(event) => (event.target.value ? onPick(event.target.value) : undefined)}>
        <option value="">{t('ordersSheet.bulkCustomer')}</option>
        {choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.name}
          </option>
        ))}
      </Select>
      {said ? <small role="status">{said.linked > 0 ? t('ordersSheet.bulkLinked', { count: said.linked }) : t('ordersSheet.bulkNoneLinked')}</small> : null}
    </span>
  )
}
