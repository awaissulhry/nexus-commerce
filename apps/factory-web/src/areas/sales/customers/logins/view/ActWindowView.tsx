'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { Ban, CalendarClock, Info, KeyRound, Lock, LockOpen, Pause, Play, RefreshCw, SlidersHorizontal, User, UserMinus, UserPlus, type LucideIcon } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { CodeInput } from '@nexus/ui/components/CodeInput/index'
import { Button, Checkbox, Input, SegmentedControl, Select } from '@nexus/ui/primitives'
import { firstName } from '@nexus/factory-domain/auth/partners/welcome-message'
import { DateField, useDsWords } from '../../../../../lib/i18n/ds-parts'
import { INTL_LOCALE } from '../../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { WindowTone } from '../../../../../lib/window-shell/model'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { addDays } from '../../../../admin/users/partners/model'
import { NS as NEW_BRAND_NS, type RulesMissing } from '../../new-brand/model'
import { Fact, Missing } from '../../new-brand/view/NewBrandView'
import { RulesBanner } from '../../new-brand/view/RulesBanner'
import { asksOrders, capabilitiesOf, comeBack, needsEnd, NS, ownAdmin, quickEnds, rolesFor, type DraftProblems, type LoginWindow, type PersonDraft, type WindowKind } from '../model'
import '../../new-brand/new-brand.css'
import '../logins.css'

/**
 * The one window of a login's acts: what happens in plain sentences, what is asked (a role, a last day, who to invite), and the code of the
 * authenticator app only when the last one no longer holds. One press does it. Fetches nothing.
 */
export interface ActWindowModel {
  readonly window: LoginWindow
  readonly draft: PersonDraft
  readonly problems: DraftProblems
  /** Why the server said no, in words. */
  readonly refused: string | null
  /** This address has an open invitation: who it is, what they may do with it, and whether the same link can be sent again from here. */
  readonly already?: { readonly name: string; readonly role: string | null; readonly again: boolean } | null
  readonly asksCode: boolean
  readonly code: string
  readonly codeProblem: string | null
  readonly busy: boolean
  readonly today: string
  readonly mailReady: boolean
  /** The portal rules this invitation waits for: said first, with the button that solves it; null: they are there. */
  readonly rules: RulesMissing | null
}

export interface ActWindowActions {
  readonly onAskRules?: () => void
  readonly onDraft?: (draft: PersonDraft) => void
  readonly onCode?: (code: string) => void
  readonly onSubmit?: () => void
  /** The invitation that is open, once more: same person, same role. */
  readonly onSendAgain?: () => void
  readonly onClose?: () => void
}

const LOOK: Readonly<Record<WindowKind, { readonly icon: LucideIcon; readonly tone: WindowTone; readonly danger?: true }>> = {
  newLink: { icon: RefreshCw, tone: 'blue' },
  stopLink: { icon: Ban, tone: 'orange' },
  pause: { icon: Pause, tone: 'orange' },
  letIn: { icon: Play, tone: 'emerald' },
  longer: { icon: CalendarClock, tone: 'blue' },
  change: { icon: SlidersHorizontal, tone: 'blue' },
  takeAway: { icon: UserMinus, tone: 'red', danger: true },
  invite: { icon: UserPlus, tone: 'blue' },
  closeDoor: { icon: Lock, tone: 'red' },
  openDoor: { icon: LockOpen, tone: 'emerald' },
}

export function ActWindowView({ model, actions }: { readonly model: ActWindowModel; readonly actions?: ActWindowActions }) {
  const t = useT(NS)
  const roles = useT('portal-access')
  const shared = useT(NEW_BRAND_NS)
  const locale = useLocale()
  const ds = useDsWords()
  const { window: open, draft, problems } = model
  const { brand, person, kind } = open
  const look = LOOK[kind]
  const name = person ? firstName(person.displayName) : ''
  const said = { name, person: person?.displayName ?? '', brand: brand.party.name, count: kind === 'openDoor' ? comeBack(brand) : brand.people.filter((entry) => entry.status === 'ACTIVE').length }
  const set = (patch: Partial<PersonDraft>) => actions?.onDraft?.({ ...draft, ...patch })
  const wrong = (field: keyof DraftProblems) => (problems[field] ? t(problems[field]!) : undefined)
  // A code that was refused, or the only thing asked: the focus is on it.
  const codeBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (model.codeProblem) codeBox.current?.querySelector('input')?.focus()
  }, [model.codeProblem])

  const pickRole = (roleKey: string) => set({ roleKey, capabilities: capabilitiesOf(roleKey).byDefault, ...(kind === 'invite' ? { until: needsEnd(roleKey) ? draft.until || addDays(model.today, 91) : '' } : {}) })
  const roleField = (
    <Field label={t('field.mayDo')} hint={draft.roleKey ? roles(`roleLine.${draft.roleKey}`) : undefined} error={wrong('roleKey')}>
      <Select value={draft.roleKey} onChange={(event) => pickRole(event.currentTarget.value)}>
        {draft.roleKey === '' && <option value="">{t('field.pickRole')}</option>}
        {rolesFor(brand).map((key) => (
          <option key={key} value={key}>
            {roles(`role.${key}`)}
          </option>
        ))}
      </Select>
    </Field>
  )
  const { allowed } = capabilitiesOf(draft.roleKey)
  const endField = (
    <Field label={t('field.until')} error={wrong('until')}>
      <DateField value={draft.until} onChange={(until) => set({ until })} locale={INTL_LOCALE[locale]} min={addDays(model.today, 1)} ariaLabel={t('field.until')} />
    </Field>
  )

  let body: ReactNode = null
  let facts: ReactNode = null
  switch (kind) {
    case 'invite':
      body = (
        <>
          <div className="fw-nb-row">
            <Field label={t('field.name')} error={wrong('name')}>
              <Input autoFocus autoComplete="off" value={draft.name} onChange={(event) => set({ name: event.currentTarget.value })} />
            </Field>
            <Field label={t('field.email')} error={wrong('email')}>
              <Input type="email" autoComplete="off" spellCheck={false} value={draft.email} onChange={(event) => set({ email: event.currentTarget.value })} />
            </Field>
          </div>
          <div className="fw-nb-row">
            {roleField}
            <Field label={t('field.language')}>
              <SegmentedControl ariaLabel={t('field.language')} value={draft.language} onChange={(value) => set({ language: value === 'en' ? 'en' : 'it' })} options={(['it', 'en'] as const).map((value) => ({ value, label: t(`lang.${value}`) }))} />
            </Field>
          </div>
          {needsEnd(draft.roleKey) && endField}
          {asksOrders(open, draft.roleKey) && (
            <Checkbox checked={draft.getsOrders === true} onChange={(event) => set({ getsOrders: event.currentTarget.checked })} label={t('invite.orders')} />
          )}
        </>
      )
      facts = (
        <>
          <Fact icon={<User size={15} />}>{t('invite.sees', said)}</Fact>
          {!brand.portalOn && <Fact icon={<LockOpen size={15} />}>{brand.people.length > 0 && comeBack(brand) > 0 ? t('fact.opensBack', { ...said, count: comeBack(brand) }) : t('fact.opens', said)}</Fact>}
          <Fact icon={<Info size={15} />}>{t(model.mailReady ? 'invite.mail' : 'invite.byHand')}</Fact>
        </>
      )
      break
    case 'change':
      body = (
        <>
          {roleField}
          {allowed.length > 0 && (
            <fieldset className="fw-cll-also">
              <legend>{t('field.also')}</legend>
              {allowed.map((capability) => (
                <Checkbox key={capability} checked={draft.capabilities.includes(capability)} onChange={(event) => set({ capabilities: event.currentTarget.checked ? [...draft.capabilities, capability] : draft.capabilities.filter((entry) => entry !== capability) })} label={roles(`capabilityLine.${capability}`)} />
              ))}
            </fieldset>
          )}
        </>
      )
      facts = <Fact icon={<Info size={15} />}>{t('change.now', said)}</Fact>
      break
    case 'longer':
      body = (
        <div className="fw-cll-ends">
          <div className="fw-cll-quick">
            {quickEnds(model.today)
              .filter((end) => end.day !== '' || !needsEnd(person?.roleKey ?? ''))
              .map((end) => (
                <Button key={end.key} size="sm" active={draft.until === end.day} aria-pressed={draft.until === end.day} onClick={() => set({ until: end.day })}>
                  {t(`longer.${end.key}`)}
                </Button>
              ))}
          </div>
          {endField}
        </div>
      )
      facts = <Fact icon={<Info size={15} />}>{draft.until === '' ? t('longer.stays', said) : t('longer.after', said)}</Fact>
      break
    case 'newLink':
      facts = (
        <>
          <Fact icon={<Ban size={15} />}>{t('newLink.old')}</Fact>
          {person?.way === 'PASSWORD' && <Fact icon={<KeyRound size={15} />}>{t('newLink.password', said)}</Fact>}
          {person?.way === 'SIGN_IN' && <Fact icon={<Info size={15} />}>{t('newLink.signIn', said)}</Fact>}
          {!brand.portalOn && <Fact icon={<LockOpen size={15} />}>{comeBack(brand) > 0 ? t('fact.opensBack', { ...said, count: comeBack(brand) }) : t('fact.opens', said)}</Fact>}
        </>
      )
      break
    case 'pause': {
      const admin = ownAdmin(brand, person?.id ?? '')
      facts = (
        <>
          <Fact icon={<Info size={15} />}>{t('pause.stays', said)}</Fact>
          <Fact icon={<Play size={15} />}>{t('pause.back', said)}</Fact>
          {admin && <Fact icon={<User size={15} />}>{t('pause.admin', { admin })}</Fact>}
        </>
      )
      break
    }
    case 'takeAway':
      facts = (
        <>
          <Fact icon={<Info size={15} />}>{t('pause.stays', said)}</Fact>
          <Fact icon={<UserPlus size={15} />}>{t('takeAway.again')}</Fact>
          <Fact icon={<Pause size={15} />}>{t('takeAway.better')}</Fact>
        </>
      )
      break
    case 'closeDoor':
      facts = (
        <>
          <Fact icon={<Info size={15} />}>{t('closeDoor.orders')}</Fact>
          <Fact icon={<Info size={15} />}>{t('closeDoor.papers')}</Fact>
          <Fact icon={<LockOpen size={15} />}>{t('closeDoor.back')}</Fact>
        </>
      )
      break
    default:
      break
  }

  const held = model.rules ? shared('missing.rules') : model.asksCode && model.code.length < 6 ? t('code.first') : null
  return (
    <WindowShell
      open
      onClose={() => actions?.onClose?.()}
      icon={look.icon}
      tone={look.tone}
      title={t(`${kind}.title`, said)}
      subtitle={t(`${kind}.sub`, said)}
      closeHeld={model.busy ? t('busy') : null}
      before={held ? <Missing>{held}</Missing> : undefined}
      act={{ words: model.already ? t('already.go') : t(`${kind}.go`, said), onAct: () => actions?.onSubmit?.(), busy: model.busy, held, ...(look.danger ? { danger: true } : {}), icon: <look.icon size={15} aria-hidden /> }}
    >
      <div className="fw-nb">
        {model.rules && <RulesBanner rules={model.rules} onAsk={actions?.onAskRules} />}
        {model.refused && <Banner tone="danger" title={model.refused} />}
        {model.already && (
          <Banner tone="warning" title={t('already.title', { name: model.already.name })}>
            <p>{model.already.role ? t('already.bodyRole', { role: roles(`role.${model.already.role}`) }) : t('already.body')}</p>
            {model.already.again && (
              <Button size="sm" variant="secondary" disabled={model.busy} onClick={() => actions?.onSendAgain?.()}>
                <RefreshCw size={14} aria-hidden /> {t('already.again')}
              </Button>
            )}
          </Banner>
        )}
        {body}
        {facts && <ul className="fw-nb-facts">{facts}</ul>}
        {model.asksCode && (
          <div className="fw-nb-code" ref={codeBox}>
            <CodeInput value={model.code} onChange={(code) => actions?.onCode?.(code)} label={t('code.title')} hint={t('code.hint')} error={model.codeProblem} busy={model.busy} autoFocus={kind !== 'invite'} labels={ds.codeInput} />
          </div>
        )}
      </div>
    </WindowShell>
  )
}
