'use client'

import { Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { CountrySelect } from '../../../parties/_shared/view/dialogs'
import type { AddressDraft } from '../model'

/** The fields of a site's address: in the window that makes the site, and in the one that writes or changes it later. */
export function AddressFields({
  draft,
  second,
  hint,
  problem,
  focus,
  onChange,
  onCountry,
}: {
  draft: AddressDraft
  /** Show the second line too. */
  second: boolean
  hint?: string
  /** What is wrong with a field, in words. */
  problem: (field: 'line1' | 'postalCode' | 'city') => string | undefined
  focus?: boolean
  onChange: (change: Partial<AddressDraft>) => void
  onCountry: (country: string) => void
}) {
  const t = useT('admin')
  return (
    <>
      <Field label={t('org.field.line1')} hint={hint} error={problem('line1')}>
        <Input autoFocus={focus} value={draft.line1} onChange={(event) => onChange({ line1: event.target.value })} />
      </Field>
      {second && (
        <Field label={t('company.field.line2')}>
          <Input value={draft.line2 ?? ''} onChange={(event) => onChange({ line2: event.target.value })} />
        </Field>
      )}
      <div className="fw-adm-form">
        <Field label={t('org.field.postalCode')} error={problem('postalCode')}>
          <Input value={draft.postalCode} onChange={(event) => onChange({ postalCode: event.target.value })} />
        </Field>
        <Field label={t('org.field.city')} error={problem('city')}>
          <Input value={draft.city} onChange={(event) => onChange({ city: event.target.value })} />
        </Field>
        {draft.country === 'IT' && (
          <Field label={t('org.field.province')}>
            <Input value={draft.province} maxLength={10} onChange={(event) => onChange({ province: event.target.value.toUpperCase() })} />
          </Field>
        )}
        <Field label={t('org.field.country')}>
          <CountrySelect value={draft.country} onChange={onCountry} />
        </Field>
      </div>
    </>
  )
}
