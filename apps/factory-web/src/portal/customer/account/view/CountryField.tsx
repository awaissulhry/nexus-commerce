'use client'

import { useMemo, type ReactElement } from 'react'
import { Field } from '@nexus/ui/components'
import { Select } from '@nexus/ui/primitives'
import { countryOptions } from '../../../../lib/countries'
import { useLocale, useT } from '../../../../lib/i18n/provider'

/** The country of a delivery address, by its name in the reader's language: nobody types a code. */
export function CountryField({ value, error, onChange }: { readonly value: string; readonly error: string | undefined; readonly onChange: (country: string) => void }): ReactElement {
  const t = useT('portal-account')
  const locale = useLocale()
  const countries = useMemo(() => countryOptions(locale), [locale])
  return (
    <Field label={t('address.country')} required error={error}>
      <Select value={value.toUpperCase()} autoComplete="country" onChange={(event) => onChange(event.target.value)}>
        {countries.map((country) => (
          <option key={country.value} value={country.value}>
            {country.label}
          </option>
        ))}
      </Select>
    </Field>
  )
}
