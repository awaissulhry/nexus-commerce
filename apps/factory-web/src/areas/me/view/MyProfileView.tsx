'use client'

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Banner, Card, Field, KeyValue, useNarrow } from '@nexus/ui/components'
import { CodeInput } from '@nexus/ui/components/CodeInput/index'
import { QrCode } from '@nexus/ui/components/QrCode/index'
import { PageHeader, PHONE_TOUCH_CLASS, PhoneTouchProvider } from '@nexus/ui/patterns'
import { Button, SegmentedControl, Spinner, Tag } from '@nexus/ui/primitives'
import { checkNewPassword, PASSWORD_RULES } from '../../../lib/auth/password-rules'
import { PasswordInput, useDsWords } from '../../../lib/i18n/ds-parts'
import { formatDateTime, formatNumber } from '../../../lib/i18n/format'
import { LOCALES, LOCALE_NAMES, isLocale, type Locale } from '../../../lib/i18n/locales'
import { useT } from '../../../lib/i18n/provider'
import { THEME_MODES, type ThemeMode } from '../../../lib/theme/theme'
import { checkCurrentPassword, checkTotpCode, groupedSecret, RECOVERY_LOW, type MeFieldProblem, type MeProblem, type MyProfileViewModel } from '../me-model'
import '../me.css'

/**
 * SCR-007 — my profile & security (PLT-127, PLT-134, PLT-135, PLT-048, PLT-070; A2 §2.1), reached from the person's
 * menu in the top bar (not a sidebar row). Four cards: language and display (the language is the person's, the theme
 * this device's), password, the authenticator app (set-up with a QR code, the recovery codes shown ONCE, switch-off
 * when the role allows it), and this session; B-W2b-413: Where I'm signed in (every session, End one, Sign out everywhere
 * else) as the `signedIn` slot; B-W2b-414: Download my data in the head (`myData`). Design-system parts only.
 * ds-look-end 3.3 (2026-12-19): the whole page is a DS phone-touch area, as the office sign-in: on a phone (≤ 760 px) its fields
 * type at 16 px and are 44 px tall (iPhone Safari zoomed into the 13 px password fields), the eye, the buttons, the segments and
 * the six code boxes are 44 px targets, and so are the windows it opens; a desktop is unchanged.
 */

export type MeAction =
  | { type: 'locale'; locale: Locale }
  | { type: 'theme'; mode: ThemeMode }
  | { type: 'password-open' }
  | { type: 'password-cancel' }
  | { type: 'password'; current: string; password: string }
  | { type: 'totp-setup' }
  | { type: 'totp-cancel' }
  | { type: 'totp-confirm'; code: string }
  | { type: 'codes-saved' }
  | { type: 'totp-disable-open' }
  | { type: 'totp-disable'; password: string }
  | { type: 'totp-replace' }
  | { type: 'codes-renew' }
  | { type: 'sign-out' }

export interface MyProfileViewProps {
  model: MyProfileViewModel
  /** The page's actions; absent in the design index (forms then only check themselves). */
  onAction?: (action: MeAction) => void
  /** B-W2b-05: the shell's "Where I work" card (shell/scope StartPageCard), after Display. */
  whereIWork?: ReactNode
  /** B-W2b-413: Where I'm signed in (areas/me/sessions), after this session. */
  signedIn?: ReactNode
  /** B-W2b-414: Download my data (areas/me/my-data), in the page head (design shell.profile h.more). */
  myData?: ReactNode
}

type Translate = ReturnType<typeof useT>

export function MyProfileView({ model, onAction, whereIWork, signedIn, myData }: MyProfileViewProps) {
  const t = useT('me')
  return (
    <PhoneTouchProvider value>
      <div className={`fw-omine ${PHONE_TOUCH_CLASS}`}>
        <PageHeader title={t('title')} subtitle={t('subtitle', { name: model.person.displayName, email: model.person.email, tenant: model.tenant })} actions={myData} />
        <div className="fw-omine-cards">
          {/* B-W2b-F58: first while the person's roles wait for two-factor (the navigation's one row opens it). */}
          {model.authenticatorFirst && <AuthenticatorCardView model={model} onAction={onAction} />}
          <DisplayCard model={model} onAction={onAction} />
          {whereIWork}
          {!model.authenticatorFirst && <AuthenticatorCardView model={model} onAction={onAction} />}
          <PasswordCardView model={model} onAction={onAction} />
          <SessionCard model={model} onAction={onAction} />
          {signedIn}
        </div>
      </div>
    </PhoneTouchProvider>
  )
}

function ProblemBanner({ problem, t }: { problem?: MeProblem | null; t: Translate }) {
  if (!problem) return null
  return <Banner tone={problem === 'rateLimited' || problem === 'locked' ? 'warning' : 'danger'}>{t(`problem.${problem}`)}</Banner>
}

const busyLabel = (busy: boolean | undefined, label: string) => (
  <>
    {busy && <Spinner size={14} />}
    {label}
  </>
)

/* ── language and display ──────────────────────────────────────────────────────────────────────────────────────── */

function DisplayCard({ model, onAction }: MyProfileViewProps) {
  const t = useT('me')
  const place = { locale: model.locale, timeZone: model.timeZone }
  const sample = `${formatNumber(1234.5, model.locale, { minimumFractionDigits: 2 })} · ${formatDateTime(model.session.createdAt, place)}`
  return (
    <Card header={t('display.title')} description={t('display.description')} headingLevel={2}>
      <div className="fw-omine-stack">
        <ProblemBanner problem={model.language?.problem} t={t} />
        <KeyValue
          labelCase="sentence"
          items={[
            {
              label: t('display.language'),
              value: (
                <span className="fw-omine-inline">
                  <SegmentedControl
                    ariaLabel={t('display.language')}
                    size="sm"
                    value={model.locale}
                    disabled={model.language?.busy}
                    onChange={(value) => isLocale(value) && value !== model.locale && onAction?.({ type: 'locale', locale: value })}
                    options={LOCALES.map((option) => ({ value: option, label: <span lang={option}>{LOCALE_NAMES[option]}</span> }))}
                  />
                  {model.language?.busy && <Spinner size={14} />}
                </span>
              ),
            },
            {
              label: t('display.theme'),
              value: (
                <SegmentedControl
                  ariaLabel={t('display.theme')}
                  size="sm"
                  wrap
                  value={model.theme}
                  onChange={(value) => onAction?.({ type: 'theme', mode: value as ThemeMode })}
                  options={THEME_MODES.map((mode) => ({ value: mode, label: t(`display.themes.${mode}`) }))}
                />
              ),
            },
            { label: t('display.formats'), value: sample },
            { label: t('display.timeZone'), value: t('display.timeZoneValue', { zone: model.timeZone }) },
          ]}
        />
      </div>
    </Card>
  )
}

/* ── forms ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** A form's field problems (from its own check, or the fixtures'), shown under each field; the first takes the focus. */
function useFields(initial: Readonly<Record<string, MeFieldProblem>> | undefined, autoFocus: boolean, order: readonly string[]) {
  const t = useT('me')
  const [problems, setProblems] = useState<Partial<Record<string, MeFieldProblem>>>({ ...initial })
  const refs = useRef<Record<string, HTMLInputElement | null>>({})
  const opened = useRef(false)
  // As the form opens: the focus in its first field with a problem, else its first field.
  useEffect(() => {
    if (!autoFocus || opened.current) return
    opened.current = true
    refs.current[order.find((name) => problems[name]) ?? order[0]]?.focus()
  }, [autoFocus, order, problems])
  return {
    bind: (name: string) => (node: HTMLInputElement | null) => {
      refs.current[name] = node
    },
    text: (name: string) => {
      const problem = problems[name]
      return problem ? t(problem.key, problem.params) : undefined
    },
    clear: (name: string) => {
      if (problems[name]) setProblems((current) => ({ ...current, [name]: undefined }))
    },
    accept: (found: Readonly<Record<string, MeFieldProblem>>) => {
      setProblems(found)
      const first = order.find((name) => found[name])
      if (first) refs.current[first]?.focus()
      return first === undefined
    },
  }
}

/* ── password ──────────────────────────────────────────────────────────────────────────────────────────────────── */

const PASSWORD_FIELDS = ['current', 'password', 'confirmation'] as const

function PasswordCardView({ model, onAction }: MyProfileViewProps) {
  const t = useT('me')
  const card = model.password
  return (
    <Card header={t('password.title')} description={t('password.description')} headingLevel={2} id="password">
      {card.state === 'closed' ? (
        <div className="fw-omine-stack">
          {card.done && (
            <Banner tone="success">
              {t('password.done')} {card.done.sessionsEnded > 0 ? t('password.ended', { count: card.done.sessionsEnded }) : ''}
            </Banner>
          )}
          <div className="fw-omine-actions">
            <Button onClick={() => onAction?.({ type: 'password-open' })}>{t('password.change')}</Button>
          </div>
        </div>
      ) : (
        <PasswordForm card={card} model={model} onAction={onAction} />
      )}
    </Card>
  )
}

function PasswordForm({ card, model, onAction }: { card: Extract<MyProfileViewModel['password'], { state: 'open' }> } & MyProfileViewProps) {
  const t = useT('me')
  const [values, setValues] = useState({ current: '', password: '', confirmation: '' })
  const fields = useFields(card.fieldErrors, model.autoFocus ?? false, PASSWORD_FIELDS)
  const change = (name: (typeof PASSWORD_FIELDS)[number], value: string) => {
    setValues((current) => ({ ...current, [name]: value }))
    fields.clear(name)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (card.busy) return
    const found = { ...checkCurrentPassword(values.current), ...checkNewPassword(values, { email: model.person.email, displayName: model.person.displayName }) }
    if (!fields.accept(found)) return
    onAction?.({ type: 'password', current: values.current, password: values.password })
  }
  return (
    <form method="post" className="fw-omine-stack" onSubmit={submit} noValidate aria-busy={card.busy}>
      <ProblemBanner problem={card.problem} t={t} />
      {/* The account's address, for the browser's password manager. */}
      <input type="email" name="email" autoComplete="username" value={model.person.email} readOnly hidden />
      <Field label={t('password.current')} error={fields.text('current')}>
        <PasswordInput ref={fields.bind('current')} name="current-password" autoComplete="current-password" value={values.current} onChange={(event) => change('current', event.target.value)} />
      </Field>
      <Field label={t('password.new')} hint={t('password.newHint', { min: PASSWORD_RULES.min })} error={fields.text('password')}>
        <PasswordInput ref={fields.bind('password')} name="new-password" autoComplete="new-password" value={values.password} onChange={(event) => change('password', event.target.value)} />
      </Field>
      <Field label={t('password.repeat')} error={fields.text('confirmation')}>
        <PasswordInput ref={fields.bind('confirmation')} name="repeat-password" autoComplete="new-password" value={values.confirmation} onChange={(event) => change('confirmation', event.target.value)} />
      </Field>
      <div className="fw-omine-actions">
        <Button type="submit" variant="primary" disabled={card.busy}>
          {busyLabel(card.busy, t('password.submit'))}
        </Button>
        <Button disabled={card.busy} onClick={() => onAction?.({ type: 'password-cancel' })}>
          {t('password.cancel')}
        </Button>
      </div>
    </form>
  )
}

/* ── authenticator app ─────────────────────────────────────────────────────────────────────────────────────────── */

function AuthenticatorCardView({ model, onAction }: MyProfileViewProps) {
  const t = useT('me')
  const card = model.authenticator
  const on = card.state === 'on' || card.state === 'disable' || card.state === 'codes'
  return (
    <Card
      header={t('authenticator.title')}
      description={t('authenticator.description')}
      headingLevel={2}
      id="authenticator"
      headerAction={<Tag tone={on ? 'success' : card.state === 'off' && card.required ? 'warning' : 'neutral'}>{t(on ? 'authenticator.on' : 'authenticator.off')}</Tag>}
    >
      <AuthenticatorBody model={model} onAction={onAction} />
    </Card>
  )
}

function AuthenticatorBody({ model, onAction }: MyProfileViewProps) {
  const t = useT('me')
  const card = model.authenticator
  switch (card.state) {
    case 'off':
      return (
        <div className="fw-omine-stack">
          <ProblemBanner problem={card.problem} t={t} />
          {card.turnedOff && <Banner tone="success">{t('authenticator.turnedOff')}</Banner>}
          {card.required && <Banner tone="warning">{t('authenticator.required')}</Banner>}
          <div className="fw-omine-actions">
            <Button variant="primary" disabled={card.busy} onClick={() => onAction?.({ type: 'totp-setup' })}>
              {busyLabel(card.busy, t('authenticator.setup'))}
            </Button>
          </div>
        </div>
      )
    case 'setup':
      return <SetupForm card={card} model={model} onAction={onAction} />
    case 'codes':
      return <RecoveryCodes codes={card.recoveryCodes} onAction={onAction} />
    case 'on':
      return (
        <div className="fw-omine-stack">
          {card.turnedOn && <Banner tone="success">{t('authenticator.turnedOn')}</Banner>}
          {card.replaced && <Banner tone="success">{t('authenticator.replaced')}</Banner>}
          {card.renewed && <Banner tone="success">{t('authenticator.renewed')}</Banner>}
          <ProblemBanner problem={card.problem} t={t} />
          {card.proved === false && <Banner tone="warning">{t('authenticator.signInAgain')}</Banner>}
          <KeyValue labelCase="sentence" items={[{ label: t('authenticator.recoveryLeft'), value: String(card.recoveryCodesLeft) }]} />
          {/* gh-b-5: New recovery codes is everyone's way to more codes now, the required roles' too */}
          {card.recoveryCodesLeft <= RECOVERY_LOW && <Banner tone="warning">{t('authenticator.recoveryLow')}</Banner>}
          {card.required && <p className="fw-omine-note">{t('authenticator.requiredOn')}</p>}
          {/* gh-b-5 (design shell.profile two-factor): Replace authenticator · New recovery codes, each after a fresh code */}
          <div className="fw-omine-actions">
            <Button disabled={card.busy} onClick={() => onAction?.({ type: 'totp-replace' })}>
              {t('authenticator.replace')}
            </Button>
            <Button disabled={card.busy} onClick={() => onAction?.({ type: 'codes-renew' })}>
              {t('authenticator.renewCodes')}
            </Button>
            {!card.required && (
              <Button variant="danger-outline" disabled={card.busy} onClick={() => onAction?.({ type: 'totp-disable-open' })}>
                {t('authenticator.disable')}
              </Button>
            )}
          </div>
        </div>
      )
    case 'disable':
      return <DisableForm card={card} model={model} onAction={onAction} />
  }
}

/**
 * The first step: the key into the app. A phone cannot scan its own screen: there the link opens its app, and the key can be copied. A tablet
 * shows both, because the app may be on the person's phone; so does the change to a new phone, which may be this one or another.
 */
function PutKeyIntoApp({ uri, secret, replace }: { uri: string; secret: string; replace: boolean }) {
  const t = useT('me')
  const link = (
    <div className="fw-omine-actions">
      <a className="nds-btn primary" href={uri}>
        {t('authenticator.openApp')}
      </a>
    </div>
  )
  return (
    <>
      {!replace && (
        <div className="fw-omine-stack fw-omine-onphone">
          <p className="fw-omine-step">{t('authenticator.open')}</p>
          {link}
        </div>
      )}
      <p className={replace ? 'fw-omine-step' : 'fw-omine-step fw-omine-offphone'}>{t('authenticator.scan')}</p>
      <div className={replace ? 'fw-omine-qr' : 'fw-omine-qr fw-omine-qr-key'}>
        <QrCode
          value={uri}
          code={groupedSecret(secret)}
          label={t('authenticator.qrLabel')}
          size={184}
          labels={{ copy: t('qr.copy'), copied: t('qr.copied'), copyFailed: t('qr.copyFailed'), loading: t('qr.loading'), tooLong: t('qr.tooLong') }}
        />
      </div>
      <div className={replace ? 'fw-omine-stack fw-omine-touch' : 'fw-omine-stack fw-omine-touch fw-omine-offphone'}>
        <p className="fw-omine-step">{t(replace ? 'authenticator.openNew' : 'authenticator.openHere')}</p>
        {link}
      </div>
    </>
  )
}

const CODE_FIELDS = ['code'] as const

function SetupForm({ card, model, onAction }: { card: Extract<MyProfileViewModel['authenticator'], { state: 'setup' }> } & MyProfileViewProps) {
  const t = useT('me')
  const ds = useDsWords()
  const [code, setCode] = useState('')
  // On a phone the first step comes first: the cursor would push it off the screen, but for who comes back with the code.
  const narrow = useNarrow()
  const fields = useFields(card.fieldErrors, (model.autoFocus ?? false) && (!narrow || card.key === null), CODE_FIELDS)
  // ds-controls 2026-12-19 (PR-B): the code from the app is the DS CodeInput, as at the sign-in — the sixth digit sends it, a
  // wrong code is said under the boxes and they clear for the next try (until the person types again).
  const wrongCode = card.problem === 'wrongCode'
  const [wrongShown, setWrongShown] = useState(wrongCode)
  useEffect(() => {
    if (!wrongCode) return
    setCode('')
    setWrongShown(true)
  }, [wrongCode])
  const send = (value: string) => {
    if (card.busy || !fields.accept(checkTotpCode(value))) return
    onAction?.({ type: 'totp-confirm', code: value.trim() })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    send(code)
  }
  const held = card.busy ? t('busy') : null
  return (
    <form method="post" className="fw-omine-stack" onSubmit={submit} noValidate aria-busy={card.busy}>
      <ProblemBanner problem={wrongCode ? null : card.problem} t={t} />
      {card.replace && <Banner tone="info">{t('authenticator.replaceBody')}</Banner>}
      {card.key ? <PutKeyIntoApp uri={card.key.otpauthUri} secret={card.key.secret} replace={card.replace === true} /> : null}
      <p className="fw-omine-step">{t(card.key ? 'authenticator.enter' : 'authenticator.enterBack')}</p>
      {/* The DS CodeInput holds ONE real input under its boxes: the form's focus rules reach it through this wrapper. */}
      <div ref={(node) => fields.bind('code')(node?.querySelector('input') ?? null)}>
        <CodeInput
          value={code}
          onChange={(value) => {
            setCode(value)
            setWrongShown(false)
            fields.clear('code')
          }}
          onComplete={send}
          name="code"
          label={t('authenticator.code')}
          error={fields.text('code') ?? (wrongShown ? t('problem.wrongCode') : null)}
          busy={card.busy}
          labels={ds.codeInput}
        />
      </div>
      <div className="fw-omine-actions">
        <Button type="submit" variant="primary" heldReason={held}>
          {t(card.replace ? 'authenticator.replaceConfirm' : 'authenticator.confirm')}
        </Button>
        {!card.key && (
          <Button heldReason={held} onClick={() => onAction?.({ type: card.replace ? 'totp-replace' : 'totp-setup' })}>
            {t('authenticator.again')}
          </Button>
        )}
        <Button heldReason={held} onClick={() => onAction?.({ type: 'totp-cancel' })}>
          {t('authenticator.cancel')}
        </Button>
      </div>
    </form>
  )
}

function RecoveryCodes({ codes, onAction }: { codes: readonly string[]; onAction?: MyProfileViewProps['onAction'] }) {
  const t = useT('me')
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copyAll = () => {
    const text = codes.join('\n')
    const done = (state: 'copied' | 'failed') => setCopy(state)
    if (!navigator.clipboard) return done('failed')
    navigator.clipboard.writeText(text).then(
      () => done('copied'),
      () => done('failed'),
    )
  }
  return (
    <div className="fw-omine-stack">
      <Banner tone="warning" title={t('authenticator.codesTitle')}>
        {t('authenticator.codesBody')}
      </Banner>
      <ol className="fw-omine-codes" aria-label={t('authenticator.codesTitle')}>
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ol>
      <div className="fw-omine-actions">
        <Button onClick={copyAll}>{t(copy === 'copied' ? 'authenticator.copied' : 'authenticator.copy')}</Button>
        <Button variant="primary" onClick={() => onAction?.({ type: 'codes-saved' })}>
          {t('authenticator.codesDone')}
        </Button>
      </div>
      <span className="nds-vh" role="status" aria-live="polite">
        {copy === 'copied' ? t('authenticator.copied') : copy === 'failed' ? t('authenticator.copyFailed') : ''}
      </span>
    </div>
  )
}

const DISABLE_FIELDS = ['password'] as const

function DisableForm({ card, model, onAction }: { card: Extract<MyProfileViewModel['authenticator'], { state: 'disable' }> } & MyProfileViewProps) {
  const t = useT('me')
  const [password, setPassword] = useState('')
  const fields = useFields(card.fieldErrors, model.autoFocus ?? false, DISABLE_FIELDS)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (card.busy || !fields.accept(password === '' ? { password: { key: 'field.passwordRequired' } } : {})) return
    onAction?.({ type: 'totp-disable', password })
  }
  return (
    <form method="post" className="fw-omine-stack" onSubmit={submit} noValidate aria-busy={card.busy}>
      <ProblemBanner problem={card.problem} t={t} />
      <p className="fw-omine-note">{t('authenticator.disableBody')}</p>
      <input type="email" name="email" autoComplete="username" value={model.person.email} readOnly hidden />
      <Field label={t('password.title')} error={fields.text('password')}>
        <PasswordInput
          ref={fields.bind('password')}
          name="current-password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value)
            fields.clear('password')
          }}
        />
      </Field>
      <div className="fw-omine-actions">
        <Button type="submit" variant="danger" disabled={card.busy}>
          {busyLabel(card.busy, t('authenticator.disableSubmit'))}
        </Button>
        <Button disabled={card.busy} onClick={() => onAction?.({ type: 'totp-cancel' })}>
          {t('authenticator.cancel')}
        </Button>
      </div>
    </form>
  )
}

/* ── this session ──────────────────────────────────────────────────────────────────────────────────────────────── */

function SessionCard({ model, onAction }: MyProfileViewProps) {
  const t = useT('me')
  const place = { locale: model.locale, timeZone: model.timeZone }
  const when = (value: string): ReactNode => formatDateTime(value, place)
  return (
    <Card header={t('sessions.title')} description={t('sessions.description')} headingLevel={2} id="sessions" headerAction={<Tag tone="info">{t('sessions.thisDevice')}</Tag>}>
      <div className="fw-omine-stack">
        <ProblemBanner problem={model.signOut?.problem} t={t} />
        <KeyValue
          labelCase="sentence"
          items={[
            { label: t('sessions.started'), value: when(model.session.createdAt) },
            { label: t('sessions.idle'), value: when(model.session.idleExpiresAt), hint: t('sessions.idleHint') },
            { label: t('sessions.absolute'), value: when(model.session.absoluteExpiresAt) },
          ]}
        />
        <p className="fw-omine-note">{t('sessions.others')}</p>
        <div className="fw-omine-actions">
          <Button disabled={model.signOut?.busy} onClick={() => onAction?.({ type: 'sign-out' })}>
            {busyLabel(model.signOut?.busy, t('sessions.signOut'))}
          </Button>
        </div>
      </div>
    </Card>
  )
}
