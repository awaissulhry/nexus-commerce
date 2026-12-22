'use client'

import { useState, type FocusEvent, type Ref } from 'react'
import { Check } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Checkbox } from '@nexus/ui/primitives'
import { PASSWORD_MIN_LENGTH, passwordFault, type PasswordFault } from '@nexus/factory-domain/auth/password/rules'
import { PasswordInput } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import './password-parts.css'

/** The password parts every step of the portal's sign-in and the Account page share (words: `portal-signin`): a new password with its rule said while typing, and the tick to stay. */

export interface PasswordPerson {
  readonly email: string
  readonly displayName?: string | undefined
  /** Their company's name and the factory's: neither belongs in a password. */
  readonly companies?: readonly string[] | undefined
}

/** What a typed new password lacks: nothing is said while it is only too short yet, until the person left the field or pressed. */
export const shownFault = (password: string, person: PasswordPerson, tried: boolean): PasswordFault | null => {
  const fault = passwordFault(password, person)
  return fault === 'short' && !tried ? null : password === '' && !tried ? null : fault
}

export function NewPasswordField({ value, onChange, person, tried, refused, label, autoFocus, inputRef, touch = true }: { readonly value: string; readonly onChange: (value: string) => void; readonly person: PasswordPerson; readonly tried: boolean; /** What the API refused. */ readonly refused?: PasswordFault | null | undefined; readonly label: string; readonly autoFocus?: boolean | undefined; readonly inputRef?: Ref<HTMLInputElement>; readonly touch?: boolean }) {
  const t = useT('portal-signin')
  const [left, setLeft] = useState(false)
  // Said a moment after the field was left: the line must not push away the tick or the button that is being pressed.
  const leave = (event: FocusEvent<HTMLDivElement>) => {
    if (value !== '' && !event.currentTarget.contains(event.relatedTarget)) setTimeout(() => setLeft(true), 200)
  }
  const fault = shownFault(value, person, tried || (left && value !== '')) ?? refused ?? null
  const good = fault === null && passwordFault(value, person) === null
  return (
    <div className="fw-pwd-new" onBlur={leave}>
      <Field label={label} hint={t('password.newHint', { min: PASSWORD_MIN_LENGTH })} error={fault ? t(`password.${fault}`, { min: PASSWORD_MIN_LENGTH }) : undefined}>
        <PasswordInput ref={inputRef} touch={touch} name="new-password" autoComplete="new-password" spellCheck={false} autoFocus={autoFocus} value={value} onChange={(event) => onChange(event.currentTarget.value)} />
      </Field>
      <p className="fw-pwd-good" role="status">
        {good ? (
          <>
            <Check size={14} aria-hidden /> {t('password.good')}
          </>
        ) : null}
      </p>
    </div>
  )
}

/** "Keep me signed in on this phone": 30 days; off until the person ticks it. */
export function KeepBox({ checked, onChange, hint }: { readonly checked: boolean; readonly onChange: (checked: boolean) => void; readonly hint?: string | undefined }) {
  const t = useT('portal-signin')
  return (
    <div className="fw-pwd-keep">
      <Checkbox
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
        label={
          <>
            <span className="fw-pwd-phone">{t('password.keepPhone')}</span>
            <span className="fw-pwd-desk">{t('password.keepDesk')}</span>
          </>
        }
      />
      {hint && <p className="fw-pwd-hint">{hint}</p>}
    </div>
  )
}
