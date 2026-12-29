'use client'

import { Select } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { offered } from '../../../../../lib/no-prices/model'

/** Who gets the mail: the people of the customer, those who see no prices named as that. */
export function WhoSelect({ people, value, size = 'sm', onPick }: { readonly people: ReturnType<typeof offered>; readonly value: string; readonly size?: 'sm' | undefined; readonly onPick?: ((id: string) => void) | undefined }) {
  const t = useT('finance-desk')
  return (
    <Select size={size} aria-label={t('mail.who')} value={value} onChange={(event) => onPick?.(event.target.value)}>
      {people.map(({ reader, held }) => (
        <option key={reader.id} value={reader.id}>
          {reader.name} · {held ? t('mail.noPrices') : reader.email}
        </option>
      ))}
    </Select>
  )
}
