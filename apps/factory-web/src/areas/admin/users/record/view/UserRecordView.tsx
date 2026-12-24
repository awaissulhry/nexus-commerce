'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { CircleStop } from 'lucide-react'
import { Banner, Card, Field, KeyValue, Tabs, type TabItem } from '@nexus/ui/components'
import { Button, Input, Pill, Select, Skeleton, Tag } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import type { Assignment, Role } from '../../../shared/api'
import { namesLine } from '../../../shared/reach'
import { adminHref, EVERYWHERE, grainsOf, scopeWords, selectedAmong, STATUS_TONE } from '../../../shared/model'
import { BulkConfirm } from '../../../shared/view/BulkConfirm'
import { AdminMessages, BulkButton, FrameState, GrainChips, heldText, ListKeysHelp, NoticeBanner, RecordProblem, StepUp, useRoleWords } from '../../../shared/view/parts'
import { ScopePicker } from '../../../shared/view/ScopePicker'
import { givableRoles, giveRoleHeld } from '../../model'
// ---- B-TH-269: the person on RecordFrame (the band in the shell's row, the thread docked CLOSED — R-10 —, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-6a: the band's chips in the design's flag look (owr-b-16)
import { endReach, giveRoleProblems, moneyFurther, type MoneyFurther, lifecycleHeld, raises, type GiveRoleDraft, type UserDialog, type UserRecordModel, type UserTab } from '../model'
import { assignmentColumns } from './columns'
import { CopyLink } from '../../view/CopyLink'

export type { UserRecordModel } from '../model'

export interface UserRecordActions {
  onDialog?: (dialog: UserDialog | null) => void
  /** Each resolves true when done (the dialog then closes). */
  onGiveRole?: (draft: GiveRoleDraft) => Promise<boolean>
  /** "End N": one call per live assignment ticked; resolves true when the run finished (its notice says how). */
  onEndRoles?: (assignments: readonly Assignment[], reason: string) => Promise<boolean>
  onLifecycle?: (action: 'suspend' | 'reactivate' | 'deactivate' | 'password', reason: string) => Promise<boolean>
  /** owr-b-95: "New sign-in link…" (after a fresh code): by mail, or the one-time link into the open window (mail off). */
  onSignInLink?: () => Promise<boolean>
  onStepUp?: (code: string) => void
  onStepUpClose?: () => void
  onRetry?: () => void
  onDismissNotice?: () => void
}

/**
 * SCR-011 — an office person's record (design 02 admin.users "Record: User"), on RecordFrame (B-TH-269; the rule of picture 38, the
 * tabs of 08-tabs O-ADM-USER): the band in the shell's band row (‹ Users, the person's name, ONE status pill, their e-mail and
 * two-factor; Give role, held with why; ⋯ its Keyboard line), the thread docked CLOSED beside every tab (R-10: notes about a person,
 * read with users.view beside threads.read; notes only — W03; Activity's tools in its "⋯", R-ACT; the band's Thread button or ⌘J shows
 * it) and the tabs 5 → 4: Profile (who, status, the danger zone: suspend, reactivate, deactivate, force a new password), Roles & scope
 * (what they can do in plain sentences with what money they see, then role × where × when in the Office list frame; Give role, and
 * End N over the ticked live roles, each after a fresh code), Partner organisation (one address = one brand account, W35) and
 * Sessions & sign-ins. The last administrator is held before the click. Fetches nothing (UserRecord.tsx reads the API).
 */
// B-TH-269: `thread` the docked thread (the office's OfficeRecordThread, or a design case's).
export function UserRecordView({ model, actions, thread, partner, sessions }: { model: UserRecordModel; actions?: UserRecordActions; thread?: ReactNode; partner?: ReactNode; sessions?: ReactNode }) {
  return (
    <AdminMessages>
      <UserRecord model={model} actions={actions} thread={thread} partner={partner} sessions={sessions} />
    </AdminMessages>
  )
}

function UserRecord({ model, actions, thread, partner, sessions }: { model: UserRecordModel; actions?: UserRecordActions; thread?: ReactNode; partner?: ReactNode; sessions?: ReactNode }) {
  const t = useT('admin')
  const href = (path: string) => adminHref(model.prefix, path)
  const back = { href: href('/users'), label: t('nav.users') }
  const [dialog, setDialog] = useState<UserDialog | null>(model.dialog ?? null)
  useEffect(() => setDialog(model.dialog ?? null), [model.dialog])
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  useEffect(() => setSelected(model.selected ?? []), [model.selected])
  const open = (next: UserDialog | null) => {
    setDialog(next)
    actions?.onDialog?.(next)
  }
  const user = model.user
  // B-TH-269 (R-10): the person's thread docks CLOSED (the band's Thread button, ⌘J or an old ?tab=activity shows it).
  const frame = { recordType: 'User', personId: model.personId ?? null, threadLabel: t('record.dockLabel'), closed: true }
  if (!user) {
    // Loading, not found, no right, a failed read: the band and its state, no thread yet.
    return (
      // owr-b-6a (D12): the states before the read draw the same design band (no jump once the person is read); the admin's "More" words.
      <RecordFrame {...frame} thread={null} band={{ back: <Link href={back.href}>{back.label}</Link>, title: model.problem ? t('nav.users') : <Skeleton width={220} height={22} />, moreLabel: t('common.more'), design: true }}>
        {model.problem ? (
          <RecordProblem
            problem={model.problem}
            onRetry={actions?.onRetry}
            back={
              <Button size="sm" asChild>
                <Link href={back.href}>{t('record.backTo', { name: back.label })}</Link>
              </Button>
            }
          />
        ) : (
          <div className="fw-adm-stack" aria-busy="true">
            <Skeleton height={28} width="60%" />
            <Skeleton height={220} />
          </div>
        )}
      </RecordFrame>
    )
  }
  const held = lifecycleHeld(model)
  const live = (model.assignments.items ?? []).filter((assignment) => assignment.live)
  // B-W2b-180: a person of a partner organisation has Partner organisation in place of Roles & scope (their role is a
  // fixed partner template, changed on the organisation's Portal access tab).
  const isPartner = user.audience === 'PARTNER'
  const base = href(`/users/${user.id}`)
  const entries: Array<{ id: UserTab; label: string; count?: number | null }> = [
    { id: 'profile', label: t('user.tab.profile') },
    ...(isPartner ? (partner ? [{ id: 'partner' as const, label: t('user.tab.partner') }] : []) : [{ id: 'roles' as const, label: t('user.tab.roles'), count: model.assignments.items ? live.length : null }]),
    // B-W2b-413: Sessions & sign-ins, for users.sessions.manage only (absent otherwise, never a locked tab).
    ...(sessions ? [{ id: 'sessions' as const, label: t('user.tab.sessions') }] : []),
  ]
  const tabs: TabItem[] = entries.map((entry) => ({ ...entry, href: `${base}?tab=${entry.id}` }))
  const tab: UserTab = entries.some((entry) => entry.id === model.tab) ? model.tab : 'profile'

  return (
    <>
      <RecordFrame
        {...frame}
        thread={thread ?? null}
        record={thread ? { type: 'User', id: user.id } : undefined /* owr-b-6a (D12, R8): the page names its record — its conversation lives in the office chat panel, so the band draws no Chat */}
        band={{
          back: <Link href={back.href}>{back.label}</Link>,
          // owr-b-6a (plan § 3 D12; the band rule ui.js:164-168): ‹ Users · the name · the e-mail in plain words · ONE pill · the two-factor
          // chip, outlined in its tone · Give role · ⋯ (the shell's Print INSIDE it, Keyboard; R10: "More actions for <name>").
          title: user.displayName,
          ref: user.email,
          status: <Pill tone={STATUS_TONE[user.status] ?? 'neutral'} className={chipClassOf(STATUS_TONE[user.status] ?? 'neutral')}>{t(`users.status.${user.status}`)}</Pill>,
          // B-W2b-180: a partner signs in with an e-mail code: no authenticator to show.
          // owr-b-22b (B2: a flag only while true; the base lead): "Two-factor off" is the flag (what waits on the person); on is the
          // normal state — the Profile facts say "Two-factor: on" (users.col.twoFactor below), so the band says nothing then.
          ...(user.status !== 'INVITED' && !isPartner && !user.mfaEnabled
            ? {
                meta: <Tag tone="warning" className={chipClassOf('warning')}>{t('user.mfaOff')}</Tag>,
              }
            : {}),
          primary: (
            <Button size="sm" variant="primary" onClick={() => open('give-role')} heldReason={isPartner ? t('user.held.partnerRole') : heldText(t, held.assign)}>
              {t('user.giveRole')}
            </Button>
          ),
          moreLabel: t('common.moreFor', { name: user.displayName }),
          design: true,
        }}
      >
        <div className="fw-adm-stack">
          <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={tab} size="sm" overflow="scroll" />
          {/* B-TH-269: ONE notice in the body column. */}
          <RecordNotices>
            <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />
          </RecordNotices>
          {tab === 'profile' && <ProfileTab model={model} open={open} partnerHref={isPartner && partner ? `${base}?tab=partner` : null} />}
          {tab === 'roles' && <RolesTab model={model} open={open} selected={selected} onSelect={setSelected} actions={actions} />}
          {tab === 'partner' && partner}
          {tab === 'sessions' && sessions}
        </div>
      </RecordFrame>
      <GiveRoleModal model={model} open={dialog === 'give-role'} onClose={() => open(null)} actions={actions} />
      <EndRolesConfirm model={model} open={dialog === 'end-roles'} selected={selected} onClose={() => open(null)} onDone={() => setSelected([])} actions={actions} />
      {(dialog === 'suspend' || dialog === 'reactivate' || dialog === 'deactivate' || dialog === 'password') && <LifecycleModal model={model} action={dialog} onClose={() => open(null)} actions={actions} />}
      {dialog === 'sign-in-link' && <SignInLinkModal model={model} onClose={() => open(null)} actions={actions} />}
      <StepUp model={model.stepUp} onSubmit={actions?.onStepUp} onClose={actions?.onStepUpClose} />
    </>
  )
}

/** No mail reaches this person: they cannot know it, so it stands at their name, with what to do. */
function NoMail({ user, blockedHref }: { user: NonNullable<UserRecordModel['user']>; blockedHref: string | null }) {
  const t = useT('admin')
  const locale = useLocale()
  if (!user.noMail && !user.newsMissed) return null
  const day = (at: string) => formatDateTime(at, { locale })
  return (
    <Banner
      tone="warning"
      title={user.noMail ? t(`users.noMail.${user.noMail.why}`, { name: user.displayName, email: user.email, day: day(user.noMail.since) }) : t('users.noMail.news', { name: user.displayName, company: user.newsMissed!.company, day: day(user.newsMissed!.since) })}
      action={
        user.noMail?.why === 'BLOCKED' && blockedHref ? (
          <Button size="sm" asChild>
            <Link href={blockedHref}>{t('users.noMail.open')}</Link>
          </Button>
        ) : undefined
      }
    >
      {user.noMail && user.newsMissed && <p>{t('users.noMail.news', { name: user.displayName, company: user.newsMissed.company, day: day(user.newsMissed.since) })}</p>}
      <p>{t(user.newsMissed ? 'users.noMail.tell' : 'users.noMail.fix')}</p>
    </Banner>
  )
}

function ProfileTab({ model, open, partnerHref }: { model: UserRecordModel; open: (dialog: UserDialog) => void; partnerHref?: string | null }) {
  const t = useT('admin')
  const locale = useLocale()
  const user = model.user!
  const held = lifecycleHeld(model)
  // B-W2b-GF1 (G011): a partner person signs in to their organisation's portal with an e-mail code: no password, no authenticator,
  // and their access is changed only through the organisation (the office Suspend / Deactivate / Password rows are not theirs).
  const isPartner = user.audience === 'PARTNER'
  const row = (action: 'suspend' | 'reactivate' | 'deactivate' | 'password' | 'signInLink', tone: 'danger-outline' | 'secondary') => (
    <div className="fw-adm-danger-row">
      <div>
        <strong>{t(`user.${action}.title`)}</strong>
        <span className="fw-adm-hint">{t(`user.${action}.body`)}</span>
      </div>
      <Button size="sm" variant={tone} heldReason={heldText(t, held[action])} onClick={() => open(action === 'signInLink' ? 'sign-in-link' : action)}>
        {t(`user.${action}.action`)}
      </Button>
    </div>
  )
  return (
    <div className="fw-adm-stack">
      <NoMail user={user} blockedHref={model.blockedHref ?? null} />
      <Card header={t('user.who')} headingLevel={2} padded>
        <KeyValue
          columns={2}
          labelCase="sentence"
          items={[
            { label: t('users.invite.name'), value: user.displayName },
            { label: t('users.invite.email'), value: user.email },
            { label: t('users.col.language'), value: t(`common.language.${user.locale}`) },
            { label: t('users.col.status'), value: t(`users.status.${user.status}`) },
            { label: t('users.col.twoFactor'), value: isPartner ? t('user.partnerAccess.signIn') : user.status === 'INVITED' ? '—' : t(user.mfaEnabled ? 'users.mfa.on' : 'users.mfa.off') },
            { label: t('users.col.lastSignIn'), value: user.lastSignInAt ? formatDateTime(user.lastSignInAt, { locale }) : '—' },
            ...(user.invitationExpiresAt ? [{ label: t('user.invitedUntil'), value: formatDateTime(user.invitationExpiresAt, { locale }) }] : []),
          ]}
        />
        <p className="fw-adm-hint">{t('user.editLater')}</p>
      </Card>
      {model.lastAdmin && !isPartner && <Banner tone="info" title={t('user.lastAdmin')} />}
      {isPartner ? (
        <Card header={t('user.partnerAccess.title')} headingLevel={2} padded>
          <p className="fw-adm-hint">{t('user.partnerAccess.body')}</p>
          {partnerHref && (
            <Button size="sm" asChild>
              <Link href={partnerHref}>{t('user.partnerAccess.open')}</Link>
            </Button>
          )}
        </Card>
      ) : (
        <Card header={t('record.dangerZone')} headingLevel={2} padded>
          <div className="fw-adm-danger">
            {row('password', 'secondary')}
            {row('signInLink', 'secondary')}
            {user.status === 'SUSPENDED' ? row('reactivate', 'secondary') : row('suspend', 'danger-outline')}
            {row('deactivate', 'danger-outline')}
          </div>
        </Card>
      )}
    </div>
  )
}

function RolesTab({ model, open, selected, onSelect, actions }: { model: UserRecordModel; open: (dialog: UserDialog) => void; selected: readonly string[]; onSelect: (ids: string[]) => void; actions?: UserRecordActions }) {
  const t = useT('admin')
  const locale = useLocale()
  const [help, setHelp] = useState(false)
  const words = useRoleWords()
  const columns = useMemo(() => assignmentColumns({ t, locale, prefix: model.prefix, companies: model.companies, roleName: words.name }), [t, locale, model.prefix, model.companies, words])
  const items = model.assignments.items
  const live = (items ?? []).filter((assignment) => assignment.live)
  const roleOf = (id: string) => model.roles?.find((role) => role.id === id)
  const grains = model.roles ? grainsOf(live.map((assignment) => roleOf(assignment.roleId) ?? { grains: [] })) : null
  const picked = selectedAmong(items ?? [], selected)
  const reach = endReach(picked, model)
  // Given before this was asked, or left so when a third role ended.
  const further = items && model.roles ? moneyFurther(items, model.roles, model.companies, new Date()) : null
  return (
    <div className="fw-adm-stack">
      {further && <MoneyFurtherBanner further={further} title={t('user.further.has', { name: model.user?.displayName ?? '' })} />}
      {items && (
        <Card header={t('user.canDo')} headingLevel={2} padded>
          {live.length === 0 ? (
            <p className="fw-adm-intro">{t('user.noRole')}</p>
          ) : (
            <ul className="fw-adm-guards">
              {live.map((assignment) => (
                <li key={assignment.id}>
                  <strong>{words.name({ key: assignment.roleKey, name: assignment.roleName })}</strong> — {words.description({ key: assignment.roleKey, description: roleOf(assignment.roleId)?.description ?? null }) ?? t('roles.noDescription')} · {scopeWords(assignment, model.companies, t('scope.all'), (count) => t('scope.customers', { count }) /* B-TH-232 */)}
                </li>
              ))}
            </ul>
          )}
          {grains && (
            <p className="fw-adm-cell-row">
              <span className="fw-adm-hint">{t('user.seesMoney')}</span> <GrainChips grains={grains} />
            </p>
          )}
        </Card>
      )}
      <ListFrame<Assignment>
        label={t('user.assignments')}
        rows={items}
        rowId={(assignment) => assignment.id}
        columns={columns}
        count={items ? t('user.assignmentsCount', { count: items.length }) : '—'}
        selection={{
          selected: picked.map((assignment) => assignment.id),
          onChange: onSelect,
          actions: (
            <BulkButton
              icon={<CircleStop size={13} aria-hidden />}
              label={reach.held ? t('user.end') : t('user.bulk.end', { count: reach.items.length })}
              held={heldText(t, reach.held)}
              tone="danger-outline"
              onClick={() => open('end-roles')}
            />
          ),
        }}
        onHelp={() => setHelp(true)}
        state={model.assignments.problem ? <FrameState problem={model.assignments.problem} onRetry={actions?.onRetry} /> : items && items.length === 0 ? <FrameState empty={{ title: t('user.noRole') }} /> : undefined}
      />
      <ListKeysHelp open={help} onClose={() => setHelp(false)} keys={[]} selection />
    </div>
  )
}

function RoleOption({ role }: { role: Role }) {
  const words = useRoleWords()
  return <option value={role.id}>{words.name(role)}</option>
}

function GiveRoleModal({ model, open, onClose, actions }: { model: UserRecordModel; open: boolean; onClose: () => void; actions?: UserRecordActions }) {
  const t = useT('admin')
  // gh-b-3 (B20): an archived role is given to nobody; a role that sees prices only by an Owner (held with why).
  const officeRoles = givableRoles(model.roles)
  const blank: GiveRoleDraft = { roleId: officeRoles[0]?.id ?? '', scope: EVERYWHERE, validFrom: '', validTo: '' }
  const [draft, setDraft] = useState<GiveRoleDraft>(blank)
  const [tried, setTried] = useState(false)
  useEffect(() => {
    if (open) {
      setDraft({ roleId: officeRoles[0]?.id ?? '', scope: EVERYWHERE, validFrom: '', validTo: '' })
      setTried(false)
    }
    // The roles arrive once; a reopened dialog starts clean.
  }, [open, officeRoles.length])
  const problems = giveRoleProblems(draft)
  const ready = Object.keys(problems).length === 0
  const role = officeRoles.find((item) => item.id === draft.roleId)
  const words = useRoleWords()
  const raising = model.roles ? raises(draft.roleId, model.assignments.items ?? [], model.roles) : true
  const held = role ? giveRoleHeld(role, model.giverIsOwner ?? false) : null
  // Beside the roles they hold, would money show further than it was given? Said while it is picked; the server refuses it the same way.
  const further = !held && ready && model.roles ? moneyFurther(model.assignments.items ?? [], model.roles, model.companies, new Date(), draft) : null
  const submit = () => {
    setTried(true)
    if (ready && !held && !further && !model.busy) void actions?.onGiveRole?.(draft)
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('user.give.title', { name: model.user?.displayName ?? '' })}
      size="md"
      busy={model.busy}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit} heldReason={held ? t(held) : further ? t('user.further.held') : tried && !ready ? t('form.fixFirst', { count: Object.keys(problems).length }) : model.busy ? t('common.saving') : null}>
            {t('user.giveRole')}
          </Button>
        </>
      }
    >
      <form
        className="fw-adm-modal-body"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') submit()
        }}
      >
        {model.dialogProblem && <Banner tone="danger" title={t(model.dialogProblem)} />}
        <Field label={t('user.give.role')} required error={tried && problems.roleId ? t(problems.roleId) : undefined}>
          <Select autoFocus value={draft.roleId} onChange={(event) => setDraft({ ...draft, roleId: event.target.value })}>
            {officeRoles.map((item) => (
              <RoleOption key={item.id} role={item} />
            ))}
          </Select>
        </Field>
        {role && (
          <p className="fw-adm-cell">
            <span className="fw-adm-intro">{words.description(role) ?? t('roles.noDescription')}</span>
            <GrainChips grains={role.grains} label={t('grains.labelOf', { name: words.name(role) })} />
            {held && <span className="fw-adm-hint">{t(held)}</span>}
          </p>
        )}
        <fieldset className="fw-adm-pick">
          <legend className="fw-adm-name">{t('users.invite.where')}</legend>
          {tried && problems.scope && <Banner tone="warning" title={t(problems.scope)} />}
          <ScopePicker name="give-scope" value={draft.scope} companies={model.companies} onChange={(scope) => setDraft({ ...draft, scope })} />
        </fieldset>
        <div className="fw-adm-form">
          <Field label={t('user.col.from')} hint={t('user.give.fromHint')}>
            <Input type="date" value={draft.validFrom} onChange={(event) => setDraft({ ...draft, validFrom: event.target.value })} />
          </Field>
          <Field label={t('user.col.to')} hint={t('user.give.toHint')} error={tried && problems.validTo ? t(problems.validTo) : undefined}>
            <Input type="date" value={draft.validTo} onChange={(event) => setDraft({ ...draft, validTo: event.target.value })} />
          </Field>
        </div>
        {further && <MoneyFurtherBanner further={further} title={t('user.further.title', { name: model.user?.displayName ?? '' })} />}
        {role && !further && (
          <Banner tone={raising ? 'warning' : 'info'} title={t('user.give.summary', { name: model.user?.displayName ?? '', role: words.name(role), where: scopeWords(draft.scope, model.companies, t('scope.all')) || '—' })}>
            {raising ? t('user.give.raises') : t('user.give.noRaise')}
          </Banner>
        )}
      </form>
    </Modal>
  )
}

/** Two roles of one person that do not go together: which, why, and the two ways out. */
function MoneyFurtherBanner({ further, title }: { further: MoneyFurther; title: string }) {
  const t = useT('admin')
  const words = useRoleWords()
  const roles = { limited: words.name(further.limited), wider: words.name(further.wider) }
  return (
    <Banner tone="danger" title={title}>
      {t('user.further.why', { ...roles, money: further.grains.map((grain) => t(`grains.short.${grain}`)).join(', ') })} {t('user.further.do', roles)}
    </Banner>
  )
}

/** "End N": the ticked live roles end now, one call each after one fresh code; the ended ones stay listed. */
function EndRolesConfirm({ model, open, selected, onClose, onDone, actions }: { model: UserRecordModel; open: boolean; selected: readonly string[]; onClose: () => void; onDone: () => void; actions?: UserRecordActions }) {
  const t = useT('admin')
  const words = useRoleWords()
  const reach = endReach(selectedAmong(model.assignments.items ?? [], selected), model)
  const count = reach.items.length
  return (
    <BulkConfirm
      open={open && count > 0}
      title={t('user.bulk.confirm.end', { count, name: model.user?.displayName ?? '' })}
      lines={[
        t('user.bulk.endBody', { count }),
        namesLine(
          reach.items.map((assignment) => words.name({ key: assignment.roleKey, name: assignment.roleName })),
          (more) => t('common.bulk.andMore', { count: more }),
        ),
        ...(reach.skipped > 0 ? [t('common.bulk.skipped', { count: reach.skipped })] : []),
      ]}
      confirmLabel={t('user.bulk.end', { count })}
      reason
      busy={model.busy}
      problem={model.dialogProblem}
      onConfirm={(reason) =>
        void actions?.onEndRoles?.(reach.items, reason).then((finished) => {
          if (finished) onDone()
        })
      }
      onClose={onClose}
    />
  )
}

/**
 * owr-b-95 (no-stops S10, the Owner's answer A of 2026-12-05): "New sign-in link for <name>" — after a fresh code the API
 * mails it, or, when no mail can go, answers it once: then it shows here with Copy until the window closes (never kept).
 */
function SignInLinkModal({ model, onClose, actions }: { model: UserRecordModel; onClose: () => void; actions?: UserRecordActions }) {
  const t = useT('admin')
  const locale = useLocale()
  const held = lifecycleHeld(model).signInLink
  const shown = model.signInLink ?? null
  const name = model.user?.displayName ?? ''
  return (
    <Modal
      open
      onClose={onClose}
      title={t('user.signInLink.confirm', { name })}
      size="sm"
      busy={model.busy}
      footer={
        shown ? (
          <Button variant="primary" onClick={onClose}>
            {t('common.done')}
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>{t('common.cancel')}</Button>
            <Button variant="primary" heldReason={heldText(t, held) ?? (model.busy ? t('common.saving') : null)} onClick={() => void actions?.onSignInLink?.()}>
              {t('user.signInLink.go')}
            </Button>
          </>
        )
      }
    >
      <div className="fw-adm-modal-body">
        {model.dialogProblem && <Banner tone="danger" title={t(model.dialogProblem)} />}
        {shown ? (
          <Banner tone="info" title={t(shown.code ? 'user.signInLink.codeTitle' : 'user.signInLink.byHand', { name })}>
            {shown.link ? <CopyLink link={shown.link} label={t('user.signInLink.linkFor', { name })} /> : null}
            {shown.code ? (
              <>
                <p>
                  <strong dir="ltr">{shown.code}</strong>
                </p>
                <p>{t('user.signInLink.codeBody')}</p>
              </>
            ) : null}
            <p>{t('user.signInLink.until', { when: formatDateTime(shown.expiresAt, { locale }) })}</p>
          </Banner>
        ) : (
          <p className="fw-adm-intro">{t('user.signInLink.consequence')}</p>
        )}
      </div>
    </Modal>
  )
}

function LifecycleModal({ model, action, onClose, actions }: { model: UserRecordModel; action: 'suspend' | 'reactivate' | 'deactivate' | 'password'; onClose: () => void; actions?: UserRecordActions }) {
  const t = useT('admin')
  const [reason, setReason] = useState('')
  const held = lifecycleHeld(model)[action]
  return (
    <Modal
      open
      onClose={onClose}
      title={t(`user.${action}.confirm`, { name: model.user?.displayName ?? '' })}
      size="sm"
      busy={model.busy}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant={action === 'reactivate' || action === 'password' ? 'primary' : 'danger'} heldReason={heldText(t, held) ?? (model.busy ? t('common.saving') : null)} onClick={() => void actions?.onLifecycle?.(action, reason.trim())}>
            {t(`user.${action}.action`)}
          </Button>
        </>
      }
    >
      <div className="fw-adm-modal-body">
        {model.dialogProblem && <Banner tone="danger" title={t(model.dialogProblem)} />}
        <p className="fw-adm-intro">{t(`user.${action}.consequence`)}</p>
        {action === 'deactivate' && <p className="fw-adm-hint">{t('user.deactivate.handover')}</p>}
        <Field label={t('common.reason')} hint={t('common.reasonHint')}>
          <Textarea rows={2} limit={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}
