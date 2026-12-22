'use client'

import { useId } from 'react'
import { Select } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { SHEET_NS } from '../sheet/view/SheetParts'

/**
 * owr-s2-7 step 1 (prototype sheet.js bulk `data-bulkcust`, app.js:272): the sheet's bulk band "For your customer…" — link the selected
 * confirmed and sent orders (never a draft) to ONE customer of the brand's book; it says how many went.
 * FR-3 (fix round 2026-12-21, R1 CUS-04): with no sent or confirmed order picked the select stays — greyed, a placeholder kept on purpose
 * (Owner rule: keep placeholders) — and says WHY in small visible text beside it, read with it (aria-describedby). Before, the reason was
 * only a native `title` on a disabled select: no focus, no hover on a phone, not read.
 */
export function BookBulkSelect({ choices, count, busy, said, onPick }: { choices: readonly { readonly id: string; readonly name: string }[]; /** The selected orders it may link (confirmed or sent). */ count: number; busy: boolean; said: { readonly linked: number } | null; onPick: (customerId: string) => void }) {
  const t = useT(SHEET_NS)
  const reasonId = useId()
  const none = count === 0
  return (
    <span className="fw-pos-bookbulk">
      <Select value="" size="sm" aria-label={t('ordersSheet.bulkCustomerAria')} aria-describedby={none ? reasonId : undefined} disabled={busy || none} onChange={(event) => (event.target.value ? onPick(event.target.value) : undefined)}>
        <option value="">{t('ordersSheet.bulkCustomer')}</option>
        {choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.name}
          </option>
        ))}
      </Select>
      {none ? (
        <small id={reasonId}>
          {t('ordersSheet.bulkCustomerNone')}
        </small>
      ) : null}
      {said ? <small role="status">{said.linked > 0 ? t('ordersSheet.bulkLinked', { count: said.linked }) : t('ordersSheet.bulkNoneLinked')}</small> : null}
    </span>
  )
}
