'use client'

import { useRef, useState, type FormEvent } from 'react'
import { Lock } from 'lucide-react'
import { Banner, Card, Field } from '@nexus/ui/components'
import { Input, Spinner } from '@nexus/ui/primitives'
import { firstName } from '@nexus/factory-domain/auth/partners/welcome-message'
import { passwordFault } from '@nexus/factory-domain/auth/password/rules'
import { SubmitButton } from '../../../lib/forms/SubmitButton'
import { useT } from '../../../lib/i18n/provider'
import { KeepBox, NewPasswordField } from './PasswordParts'
import type { PortalSignInViewModel, SignInAction, SignInScreen } from './PortalSignInView'

/**
 * A person who was here before and got a link from the factory for a new password: who made the link, the new password, and the one press
 * that uses it. The old password and every other device are over with that press; until then nothing changed.
 */
export type NewPasswordScreen = Extract<SignInScreen, { kind: 'new-password' }>

export function NewPasswordStep({ model, screen, held, problem, onAction }: { readonly model: PortalSignInViewModel; readonly screen: NewPasswordScreen; readonly held: string | null; readonly problem: string | null; readonly onAction?: ((action: SignInAction) => void) | undefined }) {
  const t = useT('portal-signin')
  const [password, setPassword] = useState('')
  const [keep, setKeep] = useState(false)
  const [tried, setTried] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const person = { email: screen.email, displayName: screen.name, companies: [screen.organisation, screen.company] }
  const working = model.busy || model.checking
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (passwordFault(password, person)) return field.current?.focus()
    if (held || screen.problem || working) return
    onAction?.({ type: 'set-password', password, keep })
  }
  return (
    <Card padded className="fw-psi-card">
      <form method="post" className="fw-psi-form" onSubmit={submit} noValidate>
        <div className="fw-psi-title">
          <h1>{t('newPassword.title', { name: firstName(screen.name) })}</h1>
          <p>{screen.madeBy ? t('newPassword.leadBy', { person: screen.madeBy, organisation: screen.organisation, company: screen.company }) : t('newPassword.lead', { organisation: screen.organisation, company: screen.company })}</p>
        </div>
        {problem && <Banner tone="warning">{problem}</Banner>}
        {model.problem === 'signInFailed' && <Banner tone="danger">{t('link.failed')}</Banner>}
        {model.problem === 'checkFailed' && <Banner tone="danger">{t('check.failed')}</Banner>}
        <Field label={t('welcome.with')}>
          <Input touch readOnly type="email" name="email" autoComplete="username" value={screen.email} leadingIcon={<Lock size={16} aria-hidden />} />
        </Field>
        <NewPasswordField inputRef={field} label={t('newPassword.label')} value={password} onChange={setPassword} person={person} tried={tried} refused={model.passwordRefused} autoFocus={model.autoFocus} />
        {screen.mayKeep && <KeepBox checked={keep} onChange={setKeep} />}
        <div className="fw-psi-actions">
          <SubmitButton variant="primary" size="lg" block heldReason={held ?? (screen.problem ? t('welcome.notYet') : working ? t('newPassword.saving') : null)}>
            {working ? <Spinner size={14} /> : null} {working ? t('newPassword.saving') : t('newPassword.submit')}
          </SubmitButton>
          {held && <p className="fw-psi-held">{held}</p>}
        </div>
        <p className="fw-psi-hint">{t('newPassword.note')}</p>
      </form>
    </Card>
  )
}
