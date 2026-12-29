'use client'

import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, RadioCard, SegmentedControl, Skeleton } from '@nexus/ui/primitives'
import { ActionConfirm, Modal, StepUpModal } from '../../../../lib/i18n/ds-parts'
import type { Locale } from '../../../../lib/i18n/locales'
import { useT } from '../../../../lib/i18n/provider'
import type { HandoverSummary, InviteDraft } from '../model'
import { ChangePasswordDialog, PasswordStepUp, type PasswordDialogModel } from './PasswordDialogs'
import { Listbox } from '../../../../lib/i18n/ds-parts' // B-W2b-F41: the DS parts in the page's language

/**
 * The account pop-ups every partner kind's admin and person share (lifted from the customer's Account, B-W2b-196, by
 * B-W2b-193; design pop:invite, pop:step-up, and the customer's pop:deactivate and pop:role-raise): Invite a colleague,
 * Change role, Make an admin?, Deactivate with the hand-over of their requests, Sign out the others, and the step-up code
 * the admin's acts ask for first. Esc closes and gives the focus back to the opener, Tab stays inside (the DS Modal).
 * A supplier or workshop never sees a price (C2): `prices` false says nothing about prices. Words: `portal-account`.
 */

/** One partner role as the invite and the role change offer it: what it sees, before anyone is invited. */
export interface RoleChoice {
  key: string
  /** The role's name in the page's language. */
  name: string
  /** "Orders, prices, documents and approvals". */
  sees: string
  seesPrices: boolean
  admin: boolean
}

export type PeopleDialog =
  | { kind: 'invite'; /** Mail can leave the company's address; absent: yes. */ mailGoes?: boolean; draft: InviteDraft; roles: readonly RoleChoice[]; problems: Partial<Record<keyof InviteDraft, string>>; showProblems: boolean; busy: boolean; failed: string | null }
  | { kind: 'role'; person: { id: string; name: string }; current: string | null; choice: string; roles: readonly RoleChoice[]; busy: boolean; failed: string | null }
  | { kind: 'raise'; person: { id: string; name: string }; busy: boolean; failed: string | null }
  | { kind: 'deactivate'; people: readonly { id: string; name: string }[]; state: 'loading' | 'error' | 'ready'; summary: HandoverSummary | null; choice: string; busy: boolean; failed: string | null }
  | { kind: 'endOthers'; count: number; busy: boolean; failed: string | null }
  /** "Confirm it's you": a code by e-mail, or (`by` password) the person's own password. */
  | { kind: 'stepUp'; to: string; busy: boolean; error: string | null; by?: 'code' | 'password' }
  /** The person's own new password. */
  | ({ kind: 'password' } & PasswordDialogModel)
  // ---- F-CP-153 (customer page plan C6, D13): the invitation again or withdrawn, access paused or given back — one or many, those
  // left out said with why before anything is sent; and colleagues added to one of the admin's projects.
  | { kind: 'team'; act: TeamDialogAct; people: readonly { id: string; name: string }[]; skipped: readonly { name: string; why: string }[]; busy: boolean; failed: string | null }
  | { kind: 'project'; people: readonly { id: string; name: string }[]; skipped: readonly { name: string; why: string }[]; projects: readonly { id: string; name: string }[]; choice: string; busy: boolean; failed: string | null }
  // ---- end F-CP-153

/** F-CP-153: the acts asked in one confirm (Change role, Deactivate and Add to a project have their own dialogs). */
export type TeamDialogAct = 'resend' | 'revoke' | 'pause' | 'giveBack'

export const PEOPLE_DIALOGS: ReadonlySet<PeopleDialog['kind']> = new Set(['invite', 'role', 'raise', 'deactivate', 'endOthers', 'stepUp', 'password', 'team' /* F-CP-153 */, 'project' /* F-CP-153 */])
export const isPeopleDialog = (dialog: { kind: string } | null): dialog is PeopleDialog => dialog !== null && PEOPLE_DIALOGS.has(dialog.kind as PeopleDialog['kind'])

export interface PeopleDialogActions {
  onClose?: () => void
  onInviteField?: (field: keyof InviteDraft, value: string) => void
  onInviteSend?: () => void
  onRoleChoice?: (key: string) => void
  onRoleSave?: () => void
  onRaiseConfirm?: () => void
  onHandoverChoice?: (id: string) => void
  onDeactivateConfirm?: () => void
  onHandoverRetry?: () => void
  onEndOthersConfirm?: () => void
  onStepUpCode?: (code: string) => void
  onStepUpPassword?: (password: string) => void
  /** "Send me a code instead". */
  onStepUpByCode?: () => void
  onPasswordSave?: (input: { current: string | null; password: string }) => void
  // ---- F-CP-153
  onTeamConfirm?: () => void
  onProjectChoice?: (projectId: string) => void
  onProjectConfirm?: () => void
  // ---- end F-CP-153
}

export function PeopleDialogs({ dialog, actions, prices = true }: { dialog: PeopleDialog | null; actions?: PeopleDialogActions | undefined; prices?: boolean }) {
  const t = useT('portal-account')
  const close = () => actions?.onClose?.()
  if (!dialog) return null
  const covers = (role: RoleChoice) => (prices ? `${role.sees} · ${t(role.seesPrices ? 'role.prices.yes' : 'role.prices.no')}` : role.sees)

  if (dialog.kind === 'invite') {
    const problem = (field: keyof InviteDraft) => (dialog.showProblems && dialog.problems[field] ? t(dialog.problems[field]!) : undefined)
    return (
      <Modal
        open
        onClose={close}
        sheet
        size="lg"
        title={t('invite.title')}
        subtitle={t(dialog.mailGoes === false ? 'invite.subtitleNoMail' : 'invite.subtitle')}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={dialog.busy}>
              {t('dialog.cancel')}
            </Button>
            <Button variant="primary" heldReason={dialog.busy ? t('state.sending') : null} onClick={() => actions?.onInviteSend?.()}>
              {t('invite.send')}
            </Button>
          </>
        }
      >
        <form
          className="fw-pacc-dialog"
          onSubmit={(event) => {
            event.preventDefault()
            actions?.onInviteSend?.()
          }}
        >
          <div className="fw-pacc-pair">
            <Field label={t('invite.name')} required error={problem('displayName')}>
              <Input value={dialog.draft.displayName} autoComplete="off" data-autofocus onChange={(event) => actions?.onInviteField?.('displayName', event.target.value)} />
            </Field>
            <Field label={t('invite.email')} required error={problem('email')} hint={t('invite.emailHint')}>
              <Input type="email" value={dialog.draft.email} autoComplete="off" onChange={(event) => actions?.onInviteField?.('email', event.target.value)} />
            </Field>
          </div>
          <fieldset className="fw-pacc-roles">
            <legend className="fw-pacc-strong">{t('invite.role')}</legend>
            {dialog.roles.map((role) => (
              <RadioCard key={role.key} name="fw-pacc-invite-role" value={role.key} checked={dialog.draft.roleKey === role.key} selected={dialog.draft.roleKey === role.key} onChange={() => actions?.onInviteField?.('roleKey', role.key)} title={role.name} description={covers(role)} />
            ))}
            {problem('roleKey') ? <p className="fw-pacc-problem">{problem('roleKey')}</p> : null}
          </fieldset>
          <Field label={t('invite.language')} hint={t('invite.languageHint')}>
            <SegmentedControl
              ariaLabel={t('invite.language')}
              options={[
                { value: 'it', label: 'Italiano' },
                { value: 'en', label: 'English' },
              ]}
              value={dialog.draft.locale}
              onChange={(value) => actions?.onInviteField?.('locale', value as Locale)}
            />
          </Field>
          {dialog.failed ? <Banner tone="danger">{dialog.failed}</Banner> : null}
        </form>
      </Modal>
    )
  }

  if (dialog.kind === 'role') {
    const unchanged = dialog.choice === dialog.current
    return (
      <Modal
        open
        onClose={close}
        sheet
        size="md"
        title={t('roleDialog.title', { name: dialog.person.name })}
        subtitle={t('roleDialog.subtitle')}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={dialog.busy}>
              {t('dialog.cancel')}
            </Button>
            <Button variant="primary" heldReason={dialog.busy ? t('state.saving') : unchanged ? t('held.sameRole') : null} onClick={() => actions?.onRoleSave?.()}>
              {t('roleDialog.save')}
            </Button>
          </>
        }
      >
        <fieldset className="fw-pacc-roles">
          <legend className="fw-pacc-visually-hidden">{t('invite.role')}</legend>
          {dialog.roles.map((role) => (
            <RadioCard key={role.key} name="fw-pacc-change-role" value={role.key} checked={dialog.choice === role.key} selected={dialog.choice === role.key} onChange={() => actions?.onRoleChoice?.(role.key)} title={role.key === dialog.current ? t('roleDialog.current', { role: role.name }) : role.name} description={covers(role)} />
          ))}
        </fieldset>
        {dialog.failed ? <Banner tone="danger">{dialog.failed}</Banner> : null}
      </Modal>
    )
  }

  if (dialog.kind === 'raise') {
    return (
      <ActionConfirm
        impact={{
          level: 'confirm',
          reach: 'local',
          title: t('raise.title', { name: dialog.person.name }),
          confirmLabel: dialog.busy ? t('state.saving') : t('raise.confirm'),
          consequences: prices ? [t('raise.what'), t('raise.prices'), t('raise.stepUp')] : [t('raise.what'), t('raise.stepUp')],
          reversal: { verb: t('raise.back'), fidelity: 'exact' },
          ...(dialog.failed ? { refusal: { reason: dialog.failed } } : {}),
        }}
        onConfirm={() => actions?.onRaiseConfirm?.()}
        onCancel={close}
      />
    )
  }

  if (dialog.kind === 'deactivate') {
    const one = dialog.people.length === 1 ? dialog.people[0]! : null
    const title = one ? t('deactivate.title', { name: one.name }) : t('deactivate.titleN', { count: dialog.people.length })
    const summary = dialog.summary
    return (
      <Modal
        open
        onClose={close}
        size="md"
        title={title}
        footer={
          <>
            <Button variant="secondary" data-autofocus onClick={close} disabled={dialog.busy}>
              {t('dialog.cancel')}
            </Button>
            <Button variant="danger" heldReason={dialog.busy ? t('state.saving') : dialog.state !== 'ready' ? t('held.handoverFirst') : null} onClick={() => actions?.onDeactivateConfirm?.()}>
              {one ? t('deactivate.confirm') : t('deactivate.confirmN', { count: dialog.people.length })}
            </Button>
          </>
        }
      >
        <div className="fw-pacc-dialog">
          <p>{one ? t('deactivate.noSignIn', { name: one.name }) : t('deactivate.noSignInN', { names: dialog.people.map((person) => person.name).join(', ') })}</p>
          {dialog.state === 'loading' ? (
            <div role="status" aria-label={t('state.loading')}>
              <Skeleton height={40} />
            </div>
          ) : dialog.state === 'error' || !summary ? (
            <div className="fw-pacc-failed" role="alert">
              <span>{t('deactivate.handoverFailed')}</span>
              <Button size="sm" onClick={() => actions?.onHandoverRetry?.()}>
                {t('state.retry')}
              </Button>
            </div>
          ) : (
            <>
              {summary.assigned > 0 ? (
                <Field label={t('deactivate.moveTo', { count: summary.assigned })} hint={t('deactivate.moveHint')}>
                  <Listbox
                    ariaLabel={t('deactivate.moveTo', { count: summary.assigned })}
                    options={[{ value: '', label: t('deactivate.everyone') }, ...summary.options.map((option) => ({ value: option.id, label: option.name }))]}
                    value={dialog.choice}
                    onChange={(value) => actions?.onHandoverChoice?.(value)}
                    width="100%"
                  />
                </Field>
              ) : (
                <p className="fw-pacc-muted">{summary.open > 0 ? t('deactivate.stay', { count: summary.open }) : t('deactivate.nothingOpen')}</p>
              )}
              {summary.alone.length > 0 ? (
                <Banner tone="warning" title={t('deactivate.aloneTitle', { count: summary.alone.length })}>
                  <ul className="fw-pacc-alone">
                    {summary.alone.map((task) => (
                      <li key={`${task.label}-${task.words}`}>
                        <span className="fw-pacc-strong">{task.label}</span> — {task.words}
                      </li>
                    ))}
                  </ul>
                  <span>{t('deactivate.aloneHint')}</span>
                </Banner>
              ) : null}
            </>
          )}
          {dialog.failed ? <Banner tone="danger">{dialog.failed}</Banner> : null}
        </div>
      </Modal>
    )
  }

  if (dialog.kind === 'endOthers') {
    return (
      <ActionConfirm
        impact={{
          level: 'confirm',
          reach: 'local',
          title: t('endOthers.title', { count: dialog.count }),
          confirmLabel: dialog.busy ? t('state.saving') : t('endOthers.confirm'),
          consequences: [t('endOthers.what', { count: dialog.count }), t('endOthers.stay')],
          reversal: { verb: t('endOthers.back'), fidelity: 'exact' },
          ...(dialog.failed ? { refusal: { reason: dialog.failed } } : {}),
        }}
        onConfirm={() => actions?.onEndOthersConfirm?.()}
        onCancel={close}
      />
    )
  }

  // ---- F-CP-153: one confirm for the invitation again / withdrawn, a pause, access given back — who it reaches, who is left out.
  if (dialog.kind === 'team') {
    const one = dialog.people.length === 1 ? dialog.people[0]! : null
    const names = dialog.people.map((person) => person.name).join(', ')
    return (
      <ActionConfirm
        impact={{
          level: 'confirm',
          reach: 'local',
          title: one ? t(`team.confirm.${dialog.act}.title`, { name: one.name }) : t(`team.confirm.${dialog.act}.titleN`, { count: dialog.people.length }),
          confirmLabel: dialog.busy ? t('state.saving') : t(`team.act.${dialog.act}`),
          consequences: [t(`team.confirm.${dialog.act}.what`, { names }), ...dialog.skipped.map((entry) => t('team.skipped', { name: entry.name, why: entry.why })), t('raise.stepUp')],
          reversal: { verb: t(`team.confirm.${dialog.act}.back`), fidelity: dialog.act === 'resend' ? 'none' : 'exact' },
          ...(dialog.failed ? { refusal: { reason: dialog.failed } } : {}),
        }}
        onConfirm={() => (dialog.busy || dialog.people.length === 0 ? undefined : actions?.onTeamConfirm?.())}
        onCancel={close}
      />
    )
  }

  // ---- F-CP-153: Add to a project — one of the admin's own projects, its own colleagues only.
  if (dialog.kind === 'project') {
    return (
      <Modal
        open
        onClose={close}
        size="md"
        title={dialog.people.length === 1 ? t('team.project.title', { name: dialog.people[0]!.name }) : t('team.project.titleN', { count: dialog.people.length })}
        subtitle={t('team.project.subtitle')}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={dialog.busy}>
              {t('dialog.cancel')}
            </Button>
            <Button variant="primary" heldReason={dialog.busy ? t('state.saving') : dialog.choice === '' ? t('team.project.choose') : dialog.people.length === 0 ? t('held.noneChosen') : null} onClick={() => actions?.onProjectConfirm?.()}>
              {t('team.act.addToProject')}
            </Button>
          </>
        }
      >
        <div className="fw-pacc-dialog">
          <Field label={t('team.project.which')}>
            <Listbox ariaLabel={t('team.project.which')} options={[{ value: '', label: t('team.project.choose') }, ...dialog.projects.map((project) => ({ value: project.id, label: project.name }))]} value={dialog.choice} onChange={(value) => actions?.onProjectChoice?.(value)} width="100%" />
          </Field>
          <p>{t('team.project.who', { names: dialog.people.map((person) => person.name).join(', ') })}</p>
          {dialog.skipped.length > 0 ? (
            <ul className="fw-pacc-alone">
              {dialog.skipped.map((entry) => (
                <li key={entry.name}>{t('team.skipped', { name: entry.name, why: entry.why })}</li>
              ))}
            </ul>
          ) : null}
          <p className="fw-pacc-muted">{t('team.project.told')}</p>
          {dialog.failed ? <Banner tone="danger">{dialog.failed}</Banner> : null}
        </div>
      </Modal>
    )
  }
  // ---- end F-CP-153

  if (dialog.kind === 'password') return <ChangePasswordDialog model={dialog} onSave={(input) => actions?.onPasswordSave?.(input)} onClose={close} />

  // The step-up: the own password, or a 6-digit code by e-mail; 5 minutes for the admin's acts.
  if (dialog.by === 'password') return <PasswordStepUp busy={dialog.busy} error={dialog.error} onSubmit={(password) => actions?.onStepUpPassword?.(password)} onByCode={() => actions?.onStepUpByCode?.()} onClose={close} />
  return <StepUpModal open title={t('stepUp.title')} sentence={t('stepUp.sentence', { email: dialog.to })} busy={dialog.busy} error={dialog.error} confirmLabel={t('stepUp.confirm')} onSubmit={(code) => actions?.onStepUpCode?.(code)} onClose={close} />
}
