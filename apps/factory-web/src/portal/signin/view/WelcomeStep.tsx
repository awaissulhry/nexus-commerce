'use client'

import { useId, useRef, useState, type FormEvent } from 'react'
import { Check, Lock } from 'lucide-react'
import { Banner, Card, Disclosure, Field } from '@nexus/ui/components'
import { Checkbox, Input, Skeleton, Spinner } from '@nexus/ui/primitives'
import { firstName } from '@nexus/factory-domain/auth/partners/welcome-message'
import { passwordFault } from '@nexus/factory-domain/auth/password/rules'
import { SubmitButton } from '../../../lib/forms/SubmitButton'
import { useT } from '../../../lib/i18n/provider'
import { KeepBox, NewPasswordField } from './PasswordParts'
import type { PortalSignInViewModel, SignInAction, SignInScreen } from './PortalSignInView'

/**
 * The first visit by the invitation's own link: whose login it is, for which organisation, a password of their own (a customer's people:
 * from the next day they sign in with it), the portal rules to read and say yes to, "Keep me signed in on this phone", and
 * Start — the one press that uses the link (reading the page uses nothing). What stops the person now (the portal is not open yet) is said
 * at the top and Start is held: the same link works as soon as the factory put it right.
 */
export type WelcomeScreen = Extract<SignInScreen, { kind: 'welcome' }>

export function WelcomeStep({ model, screen, held, problem, onAction }: { readonly model: PortalSignInViewModel; readonly screen: WelcomeScreen; /** No network, or a wait. */ readonly held: string | null; /** Why the person may not start now, in words. */ readonly problem: string | null; readonly onAction?: ((action: SignInAction) => void) | undefined }) {
  const t = useT('portal-signin')
  /** The version the person said yes to: when the rules change while the page is open, the tick is theirs to give again. */
  const [agreedTo, setAgreedTo] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [keep, setKeep] = useState(false)
  const passwordField = useRef<HTMLInputElement>(null)
  const [tried, setTried] = useState(false)
  const errorId = useId()
  const name = firstName(screen.name)
  const terms = screen.terms
  const agreed = terms !== null && agreedTo === terms.noticeId
  const person = { email: screen.email, displayName: screen.name, companies: [screen.organisation, screen.company] }
  const missing = model.fieldErrors?.terms ?? (tried && !agreed ? 'required' : null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (screen.password && passwordFault(password, person)) return passwordField.current?.focus()
    if (!agreed || held || screen.problem || model.busy || model.checking || !terms) return
    onAction?.({ type: 'start', ...(screen.password ? { password } : {}), keep: screen.mayKeep && keep })
  }
  const working = model.busy || model.checking
  return (
    <Card padded className="fw-psi-card">
      <form method="post" className="fw-psi-form" onSubmit={submit} noValidate>
        <div className="fw-psi-title">
          <h1>{t('welcome.title', { name })}</h1>
          <p>{t('welcome.lead', { organisation: screen.organisation, company: screen.company })}</p>
        </div>
        {problem && <Banner tone="warning">{problem}</Banner>}
        {model.problem === 'termsChanged' && <Banner tone="info">{t('welcome.changed')}</Banner>}
        {(model.problem === 'signInFailed' || model.problem === 'saveFailed') && <Banner tone="danger">{t('link.failed')}</Banner>}
        {model.problem === 'checkFailed' && <Banner tone="danger">{t('check.failed')}</Banner>}
        <Field label={t('welcome.with')}>
          <Input touch readOnly type="email" name="email" autoComplete="username" value={screen.email} leadingIcon={<Lock size={16} aria-hidden />} />
        </Field>
        {screen.password && !screen.problem && <NewPasswordField inputRef={passwordField} label={t('password.choose')} value={password} onChange={setPassword} person={person} tried={tried} refused={model.passwordRefused} />}
        {terms === null ? (
          screen.problem ? null : <Skeleton height={64} />
        ) : (
          <div className="fw-psi-welcome-terms">
            <Checkbox
              checked={agreed}
              onChange={(event) => setAgreedTo(event.target.checked ? terms.noticeId : null)}
              aria-invalid={missing ? true : undefined}
              aria-describedby={missing ? errorId : undefined}
              label={t('welcome.agree', { company: screen.company })}
            />
            {missing && (
              <p id={errorId} className="fw-psi-welcome-error" role="alert">
                {t('welcome.agreeFirst')}
              </p>
            )}
            <Disclosure summary={t('welcome.read', { label: terms.label })}>
              <div className="fw-psi-terms-text" lang={terms.locale} tabIndex={0} role="region" aria-label={terms.label}>
                {terms.body}
              </div>
            </Disclosure>
          </div>
        )}
        {screen.mayKeep && !screen.problem && <KeepBox checked={keep} onChange={setKeep} />}
        <div className="fw-psi-actions">
          <SubmitButton variant="primary" size="lg" block heldReason={held ?? (screen.problem ? t('welcome.notYet') : working ? t('welcome.starting') : null)}>
            {working ? <Spinner size={14} /> : <Check size={16} aria-hidden />} {working ? t('welcome.starting') : t('welcome.start')}
          </SubmitButton>
          {held && <p className="fw-psi-held">{held}</p>}
        </div>
        <p className="fw-psi-hint">{t('welcome.notYou', { name, company: screen.company })}</p>
      </form>
    </Card>
  )
}
