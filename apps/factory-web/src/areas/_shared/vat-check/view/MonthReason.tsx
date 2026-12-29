'use client'

import { Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import './month-reason.css'

/** The month of today is closed, and an invoice has the day it is made: why it goes there all the same, kept with the month. View only. */
export function MonthReason({ value, busy, onChange, onEnter }: { readonly value: string; readonly busy: boolean; readonly onChange?: ((reason: string) => void) | undefined; readonly onEnter?: (() => void) | undefined }) {
  const t = useT('vat-check')
  return (
    <div className="fw-month-why">
      <Field label={t('reason.label')} hint={t('reason.hint')}>
        <Input
          value={value}
          maxLength={500}
          autoComplete="off"
          autoFocus
          disabled={busy}
          onChange={(event) => onChange?.(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && value.trim().length >= 3) onEnter?.()
          }}
        />
      </Field>
    </div>
  )
}
