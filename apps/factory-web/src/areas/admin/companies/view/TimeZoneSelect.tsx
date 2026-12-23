'use client'

import { useMemo } from 'react'
import { Select } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { countryName } from '../../../../lib/countries'
import { timeZoneChoices } from '../model'

/**
 * The time zone of a company or a site: the zones of its own country first, then every other one, so no country is without its clock. The
 * zone it has now is always there; none yet: it asks for one. Draws what it is given; fetches nothing.
 */
export function TimeZoneSelect({ value, country, onChange, id }: { readonly value: string; /** Where it stands (two letters); its zones come first. */ readonly country?: string | null | undefined; readonly onChange: (zone: string) => void; readonly id?: string }) {
  const t = useT('admin')
  const locale = useLocale()
  const { near, others } = useMemo(() => timeZoneChoices(value, country), [value, country])
  const option = (zone: string) => (
    <option key={zone} value={zone}>
      {zone.replaceAll('_', ' ')}
    </option>
  )
  return (
    <Select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
      {value === '' && (
        <option value="" disabled>
          {t('org.zones.pick')}
        </option>
      )}
      <optgroup label={country ? countryName(country, locale) : t('org.zones.usual')}>{near.map(option)}</optgroup>
      <optgroup label={t('org.zones.others')}>{others.map(option)}</optgroup>
    </Select>
  )
}
