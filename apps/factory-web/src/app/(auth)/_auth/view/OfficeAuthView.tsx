'use client'

import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import { Link2Off, MailCheck } from 'lucide-react'
import { Banner, Card, Field } from '@nexus/ui/components'
import { CodeInput } from '@nexus/ui/components/CodeInput/index'
import { EndState } from '@nexus/ui/components/EndState/index'
import { PHONE_TOUCH_CLASS, PhoneTouchProvider } from '@nexus/ui/patterns'
import { Button, Input, SegmentedControl, Spinner } from '@nexus/ui/primitives'
import { SubmitButton } from '../../../../lib/forms/SubmitButton'
import { useDsLabels } from '../../../../lib/i18n/ds-labels'
import { PasswordInput } from '../../../../lib/i18n/ds-parts'
import { formatDateTime } from '../../../../lib/i18n/format'
import { LOCALES, LOCALE_NAMES, isLocale } from '../../../../lib/i18n/locales'
import { useLocale, useLocaleSwitch, useT } from '../../../../lib/i18n/provider'
import { checkNewPassword, PASSWORD_RULES } from '../../../../lib/auth/password-rules'
import { checkCode, checkForgot, checkInvitation, checkSignIn, OFFICE_CODE, type AuthProblem, type FieldProblem, type FieldProblems } from '../auth-model'
import '../auth.css'

/**
 * SCR-001 — office sign-in, the authenticator code, a forced new password, a password reset and accepting an
 * invitation (PLT-047, PLT-048, PLT-070, PLT-015). No office chrome: the brand and the language on top, one task in a
 * narrow column, the title above it (Commerce's `/login` and `/accept-invite` are the model), design-system parts only.
 *
 * The view draws ONE screen of the flow from its model and keeps only what the person types (passwords never enter
 * the model). A form checks itself before it asks (`auth-model.ts`): a problem is shown under its field, which gets
 * the focus; what the API refused comes back as `problem` and is shown above the form in the page's own words.
 *
 * ds-controls 2026-12-19 (PR-B), as the portal's sign-in: the code from the app is the DS CodeInput (six boxes, paste fills
 * all, the sixth digit sends it; a wrong code says so under the boxes and clears them; design shell.signin `code`), a
 * recovery code keeps its plain field; a button that waits is HELD with its reason (`heldReason`), never greyed out; the
 * ends of the flow (mail sent, password set, joined, a link that no longer works) are the DS EndState, not a banner in a
 * card; on a phone every control is a 44 px target (the DS phone-touch class).
 * PR-E: every password field is the DS PasswordInput (design "Password (show/hide)": the eye inside the field, named in
 * the page's language); in the phone-touch area it is as tall as the other fields and types at 16 px.
 */

export type AuthScreen =
  | { kind: 'sign-in'; company: string; email: string }
  | { kind: 'code'; email: string; recovery: boolean }
  /** An administrator required a new password; the token is the page's, not the model's. */
  | { kind: 'change'; email: string }
  | { kind: 'forgot'; company: string; email: string }
  | { kind: 'forgot-sent'; email: string }
  /** A new password from a mailed reset link. */
  /** `code`: the link of a new phone asks the code the office told. */
  | { kind: 'reset'; code?: boolean }
  | { kind: 'reset-done' }
  | { kind: 'invite-checking' }
  /** `code`: the invitation asks the code the office told. */
  | { kind: 'invite'; tenant: string; email: string; displayName: string; expiresAt: string; code?: boolean }
  /**
   * The invitation was accepted: the authenticator app is offered (required by some roles). `noCompany`: the person
   * has no role yet, so there is nothing to open (an administrator gives the roles).
   */
  | { kind: 'invite-done'; mfaRequired: boolean; noCompany?: boolean }
  /** Glitch hunt B31: the invitation was accepted, but the read after it failed: the person goes on to sign in. */
  | { kind: 'invite-joined' }
  /** A mailed link that opens nothing: used, expired, replaced or withdrawn (one answer). */
  | { kind: 'link-invalid'; link: 'reset' | 'invite' }
  /** A reset or invitation address without its token. */
  | { kind: 'link-missing' }

export interface OfficeAuthViewModel {
  screen: AuthScreen
  /** What the API refused, or why it could not be asked (`auth:problem.…`). */
  problem?: AuthProblem | null
  /** A request is on its way: the form waits. */
  busy?: boolean
  /** What the form's own check found (the design fixtures show it; the live page finds it on submit). */
  fieldErrors?: Readonly<Record<string, FieldProblem>>
  /** The site's time zone, for the invitation's expiry. */
  timeZone?: string
  /** Put the focus in the form's first empty field when it appears (the live page; not the design index's frames). */
  autoFocus?: boolean
}

export type AuthAction =
  | { type: 'sign-in'; company: string; email: string; password: string }
  | { type: 'code'; code: string }
  | { type: 'recovery'; on: boolean }
  /** From the code step: start again (another person, or a mistyped email). */
  | { type: 'restart' }
  /** A forced or reset password. */
  | { type: 'new-password'; password: string; code?: string }
  | { type: 'forgot'; company: string; email: string }
  | { type: 'accept'; displayName: string; password: string; code?: string }
  /** Glitch hunt B24: read the invitation again after a read that failed in passing (the page keeps the token). */
  | { type: 'retry' }
  | { type: 'enrol'; now: boolean }

export interface OfficeAuthViewProps {
  model: OfficeAuthViewModel
  /** The page's flow; absent in the design index (the forms then only check themselves). */
  onAction?: (action: AuthAction) => void
}

const TITLE: Record<AuthScreen['kind'], string> = {
  'sign-in': 'signIn.title',
  code: 'code.title',
  change: 'change.title',
  forgot: 'forgot.title',
  'forgot-sent': 'forgotSent.title',
  reset: 'reset.title',
  'reset-done': 'resetDone.title',
  'invite-checking': 'invite.checking',
  invite: 'invite.title',
  'invite-done': 'inviteDone.title',
  'invite-joined': 'inviteJoined.title',
  'link-invalid': 'link.resetInvalid.title',
  'link-missing': 'link.missing.title',
}

export function OfficeAuthView({ model, onAction }: OfficeAuthViewProps) {
  const t = useT('auth')
  const locale = useLocale()
  const switchLocale = useLocaleSwitch()
  const { screen } = model
  const title =
    screen.kind === 'invite'
      ? t('invite.title', { tenant: screen.tenant })
      : screen.kind === 'link-invalid' && screen.link === 'invite'
        ? t('link.inviteInvalid.title')
        : t(TITLE[screen.kind])
  const subtitle = subtitleOf(screen, t, locale, model.timeZone)

  return (
    <PhoneTouchProvider value>
      <div className={`fw-auth ${PHONE_TOUCH_CLASS}`}>
        <header className="fw-auth-head">
          <span className="fw-auth-brand">
            <span className="fw-auth-mark" aria-hidden="true">
              F
            </span>
            {t('brand')}
          </span>
          <SegmentedControl
            ariaLabel={t('language')}
            size="sm"
            value={locale}
            onChange={(value) => isLocale(value) && switchLocale?.(value)}
            options={LOCALES.map((option) => ({ value: option, label: <span lang={option}>{LOCALE_NAMES[option]}</span> }))}
          />
        </header>
        <main id="main-content" tabIndex={-1} className="fw-auth-main">
          <div className="fw-auth-column">
            {isEnd(screen) ? (
              // An end draws its own frame and its headline is the page's h1 (inside a Card it read as a card in a card).
              <EndScreen key={screen.kind} screen={screen} title={title} model={model} onAction={onAction} />
            ) : (
              <>
                <div className="fw-auth-title">
                  <h1>{title}</h1>
                  {subtitle && <p>{subtitle}</p>}
                </div>
                <Card padded>
                  {/* A form is keyed by its screen, so what the person typed stays while the page answers. */}
                  <ScreenBody key={screenKey(screen)} model={model} onAction={onAction} />
                </Card>
              </>
            )}
          </div>
        </main>
        <footer className="fw-auth-foot">{t('footer')}</footer>
      </div>
    </PhoneTouchProvider>
  )
}

type EndScreenKind = 'forgot-sent' | 'reset-done' | 'invite-done' | 'invite-joined' | 'link-invalid' | 'link-missing'
const END_KINDS: ReadonlySet<AuthScreen['kind']> = new Set<EndScreenKind>(['forgot-sent', 'reset-done', 'invite-done', 'invite-joined', 'link-invalid', 'link-missing'])
const isEnd = (screen: AuthScreen): screen is Extract<AuthScreen, { kind: EndScreenKind }> => END_KINDS.has(screen.kind)

const screenKey = (screen: AuthScreen) => (screen.kind === 'code' ? `code-${screen.recovery ? 'recovery' : 'app'}` : screen.kind)

function subtitleOf(screen: AuthScreen, t: (key: string, params?: Record<string, string | number>) => string, locale: ReturnType<typeof useLocale>, timeZone?: string): string | null {
  switch (screen.kind) {
    case 'sign-in':
      return t('signIn.subtitle')
    case 'code':
      return t('code.subtitle', { email: screen.email })
    case 'change':
      return t('change.subtitle')
    case 'forgot':
      return t('forgot.subtitle')
    case 'reset':
      return t('reset.subtitle')
    case 'invite':
      return t('invite.subtitle', { email: screen.email, expires: formatDateTime(screen.expiresAt, { locale, timeZone }) })
    default:
      return null
  }
}

function ScreenBody({ model, onAction }: OfficeAuthViewProps) {
  const t = useT('auth')
  const { screen, busy = false } = model
  const form = { busy, errors: model.fieldErrors, autoFocus: model.autoFocus ?? false, onAction }
  // A wrong code from the app is said under the six boxes, which clear (design shell.signin `code`); every other refusal above the form.
  const wrongCode = screen.kind === 'code' && !screen.recovery && model.problem === 'wrongCode'
  const problem = model.problem && !wrongCode ? (
    <Banner tone={model.problem === 'rateLimited' || model.problem === 'houseFull' ? 'warning' : 'danger'}>{t(`problem.${model.problem}`)}</Banner>
  ) : null

  switch (screen.kind) {
    case 'sign-in':
      return <SignInForm screen={screen} problem={problem} {...form} />
    case 'code':
      return <CodeForm screen={screen} problem={problem} wrongCode={wrongCode} {...form} />
    case 'change':
    case 'reset':
      return (
        <NewPasswordForm
          asksCode={screen.kind === 'reset' && screen.code === true}
          email={screen.kind === 'change' ? screen.email : null}
          submit={t(screen.kind === 'change' ? 'change.submit' : 'reset.submit')}
          problem={problem}
          {...form}
          after={
            screen.kind === 'change' ? (
              <div className="fw-auth-links">
                <Button variant="link" heldReason={held(busy, t)} onClick={() => onAction?.({ type: 'restart' })}>
                  {t('code.back')}
                </Button>
              </div>
            ) : null
          }
        />
      )
    case 'forgot':
      return <ForgotForm screen={screen} problem={problem} {...form} />
    case 'invite':
      return <InviteForm screen={screen} problem={problem} {...form} />
    case 'invite-checking':
      // The title says what is happening; the spinner only shows it. A read that failed in passing says why, with Try again
      // (glitch hunt B24: the page keeps the link's token; the address no longer has it).
      return problem ? (
        <div className="fw-auth-form">
          {problem}
          <div className="fw-auth-actions">
            <Button variant="primary" block onClick={() => onAction?.({ type: 'retry' })}>
              {t('invite.retry')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="fw-auth-waiting">
          <Spinner size={20} />
        </div>
      )
    default:
      // The ends draw outside the card (EndScreen).
      return null
  }
}

/**
 * The ends of the flow as the DS EndState, as the portal's sign-in draws its ends: the headline is the page's h1 and takes the
 * focus on the live page; what to do next is its button (a link to the sign-in, or the authenticator offer).
 */
function EndScreen({ screen, title, model, onAction }: { screen: Extract<AuthScreen, { kind: EndScreenKind }>; title: string; model: OfficeAuthViewModel; onAction?: (action: AuthAction) => void }) {
  const t = useT('auth')
  const ds = useDsLabels()
  const busy = model.busy ?? false
  const end = { title, headingLevel: 1 as const, focusOnMount: model.autoFocus ?? false, labels: ds.endState }
  switch (screen.kind) {
    case 'forgot-sent':
      return <EndState {...end} tone="info" icon={<MailCheck aria-hidden />} body={t('forgotSent.body', { email: screen.email })} actions={[{ label: t('forgotSent.back'), href: '/sign-in' }]} />
    case 'reset-done':
      return <EndState {...end} tone="success" body={t('resetDone.body')} actions={[{ label: t('resetDone.action'), href: '/sign-in', variant: 'primary' }]} />
    case 'invite-done':
      if (screen.noCompany) {
        return <EndState {...end} tone="info" body={t('problem.noCompany')} actions={[{ label: t('link.inviteInvalid.action'), href: '/sign-in' }]} />
      }
      return (
        <EndState
          {...end}
          tone={screen.mfaRequired ? 'warning' : 'success'}
          body={t(screen.mfaRequired ? 'inviteDone.required' : 'inviteDone.optional')}
          actions={[
            { label: t('inviteDone.setup'), variant: 'primary', busy, onClick: () => onAction?.({ type: 'enrol', now: true }) },
            ...(screen.mfaRequired ? [] : [{ label: t('inviteDone.later'), heldReason: held(busy, t), onClick: () => onAction?.({ type: 'enrol', now: false }) }]),
          ]}
        />
      )
    case 'invite-joined':
      // The session the invitation opened may hold: the bare address opens the office then, else the sign-in.
      return <EndState {...end} tone="success" body={t('inviteJoined.body')} actions={[{ label: t('inviteJoined.action'), href: '/', variant: 'primary' }]} />
    case 'link-invalid':
      return screen.link === 'reset' ? (
        <EndState {...end} tone="warning" icon={<Link2Off aria-hidden />} body={t('link.resetInvalid.body')} actions={[{ label: t('link.resetInvalid.action'), href: '/forgot-password', variant: 'primary' }]} />
      ) : (
        <EndState {...end} tone="warning" icon={<Link2Off aria-hidden />} body={t('link.inviteInvalid.body')} actions={[{ label: t('link.inviteInvalid.action'), href: '/sign-in' }]} />
      )
    case 'link-missing':
      return <EndState {...end} tone="warning" icon={<Link2Off aria-hidden />} body={t('link.missing.body')} actions={[{ label: t('link.missing.action'), href: '/sign-in' }]} />
  }
}

/** A button's reason while a request is on its way: held (focusable, says why), never `disabled`. */
const held = (busy: boolean, t: (key: string) => string): string | null => (busy ? t('busy') : null)

/* ── forms ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

interface FormProps<S> {
  screen: S
  busy: boolean
  problem: ReactNode
  errors?: Readonly<Record<string, FieldProblem>>
  autoFocus: boolean
  onAction?: (action: AuthAction) => void
}

/** A form's field problems: shown under each field; the first one takes the focus. */
function useFieldProblems<F extends string>(initial: Readonly<Record<string, FieldProblem>> | undefined, order: readonly F[]) {
  const t = useT('auth')
  const [problems, setProblems] = useState<FieldProblems<F>>(() => (initial ?? {}) as FieldProblems<F>)
  const refs = useRef<Partial<Record<F, HTMLInputElement | null>>>({})
  const bind = (name: F) => (node: HTMLInputElement | null) => {
    refs.current[name] = node
  }
  const text = (name: F) => {
    const problem = problems[name]
    return problem ? t(problem.key, problem.params) : undefined
  }
  /** True when the values passed; otherwise shows the problems and focuses the first. */
  const accept = (found: FieldProblems<F>): boolean => {
    setProblems(found)
    const first = order.find((name) => found[name])
    if (first) refs.current[first]?.focus()
    return first === undefined
  }
  const clear = (name: F) => {
    if (problems[name]) setProblems((current) => ({ ...current, [name]: undefined }))
  }
  return { bind, text, accept, clear, refs }
}

/**
 * When `on`, focuses the form's first field with a problem, else its first empty one, once, as it appears: the company
 * remembered on this device sends the person straight to the email.
 */
function useFirstFocus(on: boolean, refs: RefObject<Partial<Record<string, HTMLInputElement | null>>>, order: readonly string[]) {
  const first = useRef(true)
  useEffect(() => {
    if (!on || !first.current) return
    first.current = false
    const fields = order.map((name) => refs.current?.[name]).filter((node): node is HTMLInputElement => Boolean(node))
    ;(fields.find((node) => node.getAttribute('aria-invalid') === 'true') ?? fields.find((node) => node.value === '') ?? fields[0])?.focus()
  }, [on, refs, order])
}

const submitting = (busy: boolean, label: string) => (
  <>
    {busy && <Spinner size={14} />}
    {label}
  </>
)

const SIGN_IN_FIELDS = ['company', 'email', 'password'] as const
const CODE_FIELDS = ['code'] as const
const NEW_PASSWORD_FIELDS = ['password', 'confirmation'] as const
const FORGOT_FIELDS = ['company', 'email'] as const
const INVITE_FIELDS = ['displayName', 'password', 'confirmation'] as const
/** The invitation's name is filled in already: the focus starts at the password. */
const INVITE_FOCUS = ['password', 'confirmation', 'displayName'] as const

function SignInForm({ screen, busy, problem, errors, autoFocus, onAction }: FormProps<Extract<AuthScreen, { kind: 'sign-in' }>>) {
  const t = useT('auth')
  const [values, setValues] = useState({ company: screen.company, email: screen.email, password: '' })
  const order = SIGN_IN_FIELDS
  const fields = useFieldProblems(errors, order)
  useFirstFocus(autoFocus, fields.refs, order)
  const change = (name: (typeof order)[number], value: string) => {
    setValues((current) => ({ ...current, [name]: value }))
    fields.clear(name)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy || !fields.accept(checkSignIn(values))) return
    onAction?.({ type: 'sign-in', ...values })
  }
  return (
    <form method="post" className="fw-auth-form" onSubmit={submit} noValidate aria-busy={busy}>
      {problem}
      <Field label={t('signIn.company')} hint={t('signIn.companyHint')} error={fields.text('company')}>
        <Input ref={fields.bind('company')} name="company" autoComplete="organization" autoCapitalize="none" spellCheck={false} value={values.company} onChange={(event) => change('company', event.target.value)} />
      </Field>
      <Field label={t('signIn.email')} error={fields.text('email')}>
        <Input ref={fields.bind('email')} name="email" type="email" autoComplete="username" spellCheck={false} value={values.email} onChange={(event) => change('email', event.target.value)} />
      </Field>
      <Field label={t('signIn.password')} error={fields.text('password')}>
        <PasswordInput ref={fields.bind('password')} name="password" autoComplete="current-password" value={values.password} onChange={(event) => change('password', event.target.value)} />
      </Field>
      <div className="fw-auth-actions">
        <SubmitButton variant="primary" block heldReason={held(busy, t)}>
          {submitting(busy, t('signIn.submit'))}
        </SubmitButton>
      </div>
      <TextLink href="/forgot-password" label={t('signIn.forgot')} />
      {/* Whoever types only the address lands here: a customer or a supplier has a page of their own. */}
      <TextLink href="/p/signin" label={t('signIn.partner')} />
    </form>
  )
}

function CodeForm({ screen, busy, problem, wrongCode = false, errors, autoFocus, onAction }: FormProps<Extract<AuthScreen, { kind: 'code' }>> & { wrongCode?: boolean }) {
  const t = useT('auth')
  const ds = useDsLabels()
  const [code, setCode] = useState('')
  // The API's "wrong code" stays on screen until the person types again; the boxes clear for the next try.
  const [wrongShown, setWrongShown] = useState(wrongCode)
  const order = CODE_FIELDS
  const fields = useFieldProblems(errors, order)
  useFirstFocus(autoFocus, fields.refs, order)
  useEffect(() => {
    if (!wrongCode) return
    setCode('')
    setWrongShown(true)
  }, [wrongCode])
  const change = (value: string) => {
    setCode(value)
    setWrongShown(false)
    fields.clear('code')
  }
  const send = (value: string) => {
    if (busy || !fields.accept(checkCode(value, screen.recovery))) return
    onAction?.({ type: 'code', code: value.trim() })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    send(code)
  }
  return (
    <form method="post" className="fw-auth-form" onSubmit={submit} noValidate aria-busy={busy}>
      {problem}
      {screen.recovery ? (
        <Field label={t('code.recovery')} hint={t('code.recoveryHint')} error={fields.text('code')}>
          <Input ref={fields.bind('code')} name="recovery-code" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={16} value={code} onChange={(event) => change(event.target.value)} />
        </Field>
      ) : (
        // The DS CodeInput holds ONE real input under its boxes: the form's focus rules reach it through this wrapper.
        <div ref={(node) => fields.bind('code')(node?.querySelector('input') ?? null)}>
          <CodeInput
            value={code}
            onChange={change}
            onComplete={send}
            name="code"
            label={t('code.app')}
            hint={t('code.appHint')}
            error={fields.text('code') ?? (wrongShown ? t('problem.wrongCode') : null)}
            busy={busy}
            labels={ds.codeInput}
          />
        </div>
      )}
      <div className="fw-auth-actions">
        {/* The six boxes say "Checking the code…" themselves; a recovery code's button shows it turning. */}
        <SubmitButton variant="primary" block heldReason={held(busy, t)}>
          {submitting(busy && screen.recovery, t('code.submit'))}
        </SubmitButton>
      </div>
      <div className="fw-auth-links">
        <Button variant="link" heldReason={held(busy, t)} onClick={() => onAction?.({ type: 'recovery', on: !screen.recovery })}>
          {t(screen.recovery ? 'code.useApp' : 'code.useRecovery')}
        </Button>
        <Button variant="link" heldReason={held(busy, t)} onClick={() => onAction?.({ type: 'restart' })}>
          {t('code.back')}
        </Button>
      </div>
    </form>
  )
}

function NewPasswordForm({
  email,
  submit: submitLabel,
  busy,
  problem,
  errors,
  autoFocus,
  onAction,
  after,
  asksCode = false,
}: Omit<FormProps<null>, 'screen'> & { email: string | null; submit: string; after?: ReactNode; asksCode?: boolean }) {
  const t = useT('auth')
  const told = useToldCode(asksCode, autoFocus)
  const [values, setValues] = useState({ password: '', confirmation: '' })
  const order = NEW_PASSWORD_FIELDS
  const fields = useFieldProblems(errors, order)
  useFirstFocus(autoFocus && !asksCode, fields.refs, order)
  const change = (name: (typeof order)[number], value: string) => {
    setValues((current) => ({ ...current, [name]: value }))
    fields.clear(name)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const fine = fields.accept(checkNewPassword(values, { email }))
    if (!told.accept() || !fine) return
    onAction?.({ type: 'new-password', password: values.password, ...told.sent })
  }
  return (
    <form method="post" className="fw-auth-form" onSubmit={submit} noValidate aria-busy={busy}>
      {problem}
      {told.field}
      <NewPasswordFields values={values} change={change} text={fields.text} bind={fields.bind} />
      <div className="fw-auth-actions">
        <SubmitButton variant="primary" block heldReason={held(busy, t)}>
          {submitting(busy, submitLabel)}
        </SubmitButton>
      </div>
      {after}
    </form>
  )
}

type PasswordField = (typeof NEW_PASSWORD_FIELDS)[number]

function NewPasswordFields({
  values,
  change,
  text,
  bind,
}: {
  values: { password: string; confirmation: string }
  change: (name: PasswordField, value: string) => void
  text: (name: PasswordField) => string | undefined
  bind: (name: PasswordField) => (node: HTMLInputElement | null) => void
}) {
  const t = useT('auth')
  return (
    <>
      <Field label={t('newPassword.password')} hint={t('newPassword.hint', { min: PASSWORD_RULES.min })} error={text('password')}>
        <PasswordInput ref={bind('password')} name="new-password" autoComplete="new-password" value={values.password} onChange={(event) => change('password', event.target.value)} />
      </Field>
      <Field label={t('newPassword.repeat')} error={text('confirmation')}>
        <PasswordInput ref={bind('confirmation')} name="repeat-password" autoComplete="new-password" value={values.confirmation} onChange={(event) => change('confirmation', event.target.value)} />
      </Field>
    </>
  )
}

function ForgotForm({ screen, busy, problem, errors, autoFocus, onAction }: FormProps<Extract<AuthScreen, { kind: 'forgot' }>>) {
  const t = useT('auth')
  const [values, setValues] = useState({ company: screen.company, email: screen.email })
  const order = FORGOT_FIELDS
  const fields = useFieldProblems(errors, order)
  useFirstFocus(autoFocus, fields.refs, order)
  const change = (name: (typeof order)[number], value: string) => {
    setValues((current) => ({ ...current, [name]: value }))
    fields.clear(name)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy || !fields.accept(checkForgot(values))) return
    onAction?.({ type: 'forgot', ...values })
  }
  return (
    <form method="post" className="fw-auth-form" onSubmit={submit} noValidate aria-busy={busy}>
      {problem}
      <Field label={t('signIn.company')} hint={t('signIn.companyHint')} error={fields.text('company')}>
        <Input ref={fields.bind('company')} name="company" autoComplete="organization" autoCapitalize="none" spellCheck={false} value={values.company} onChange={(event) => change('company', event.target.value)} />
      </Field>
      <Field label={t('signIn.email')} error={fields.text('email')}>
        <Input ref={fields.bind('email')} name="email" type="email" autoComplete="username" spellCheck={false} value={values.email} onChange={(event) => change('email', event.target.value)} />
      </Field>
      <div className="fw-auth-actions">
        <SubmitButton variant="primary" block heldReason={held(busy, t)}>
          {submitting(busy, t('forgot.submit'))}
        </SubmitButton>
      </div>
      <TextLink href="/sign-in" label={t('forgot.back')} />
    </form>
  )
}

/** The six numbers the office told beside a mailed link: the first field, where the cursor starts; `accept` says it when they are missing. */
function useToldCode(asked: boolean, autoFocus: boolean | undefined) {
  const t = useT('auth')
  const box = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState('')
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (asked && autoFocus) box.current?.focus()
  }, [asked, autoFocus])
  return {
    sent: asked ? { code: code.trim() } : {},
    accept: () => {
      const fine = !asked || OFFICE_CODE.test(code.trim())
      setMissing(!fine)
      if (!fine) box.current?.focus()
      return fine
    },
    field: asked ? (
      <Field label={t('newPassword.code')} hint={t('newPassword.codeHint')} error={missing ? t('newPassword.codeMissing') : undefined}>
        <Input
          ref={box}
          name="office-code"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={code}
          onChange={(event) => {
            setCode(event.target.value)
            setMissing(false)
          }}
        />
      </Field>
    ) : null,
  }
}

function InviteForm({ screen, busy, problem, errors, autoFocus, onAction }: FormProps<Extract<AuthScreen, { kind: 'invite' }>>) {
  const t = useT('auth')
  const [values, setValues] = useState({ displayName: screen.displayName, password: '', confirmation: '' })
  const told = useToldCode(screen.code === true, autoFocus)
  const order = INVITE_FIELDS
  const fields = useFieldProblems(errors, order)
  useFirstFocus(autoFocus && screen.code !== true, fields.refs, INVITE_FOCUS)
  const change = (name: (typeof order)[number], value: string) => {
    setValues((current) => ({ ...current, [name]: value }))
    fields.clear(name)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const fine = fields.accept(checkInvitation(values, screen.email))
    if (!told.accept() || !fine) return
    onAction?.({ type: 'accept', displayName: values.displayName, password: values.password, ...told.sent })
  }
  return (
    <form method="post" className="fw-auth-form" onSubmit={submit} noValidate aria-busy={busy}>
      {problem}
      {/* The account's address, for the browser's password manager. */}
      <input type="email" name="email" autoComplete="username" value={screen.email} readOnly hidden />
      {told.field}
      <Field label={t('invite.name')} hint={t('invite.nameHint')} error={fields.text('displayName')}>
        <Input ref={fields.bind('displayName')} name="name" autoComplete="name" value={values.displayName} onChange={(event) => change('displayName', event.target.value)} />
      </Field>
      <NewPasswordFields values={values} change={change} text={fields.text} bind={fields.bind} />
      <div className="fw-auth-actions">
        <SubmitButton variant="primary" block heldReason={held(busy, t)}>
          {submitting(busy, t('invite.submit'))}
        </SubmitButton>
      </div>
    </form>
  )
}

/* ── links ─────────────────────────────────────────────────────────────────────────────────────────── */

function TextLink({ href, label }: { href: string; label: string }) {
  return (
    <div className="fw-auth-links">
      <Button asChild variant="link">
        <Link href={href}>{label}</Link>
      </Button>
    </div>
  )
}
