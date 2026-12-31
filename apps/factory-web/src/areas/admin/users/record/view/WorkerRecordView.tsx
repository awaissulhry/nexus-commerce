'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Banner, Card, Field, KeyValue, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, CheckboxCard, Input, Pill, Select, Skeleton, Tag } from '@nexus/ui/primitives'
import { useStateOf } from '../../../../../lib/use-state-of'
import { EditModeBar, Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { useTypedForm } from '../../../../../lib/typed-cell/use-typed-form'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { adminHref, STATUS_TONE } from '../../../shared/model'
import { OneTimeReveal } from '../../../shared/view/OneTimeReveal'
import { AdminMessages, GrainChips, NoticeBanner, RecordProblem, StepUp, useRoleWords } from '../../../shared/view/parts'
import { FLOOR_LOCALES } from '../../model'
import { WorkerLanguageLine } from '../../view/WorkerLanguageLine'
// ---- B-TH-269: the worker on RecordFrame (the band in the shell's row, the thread docked CLOSED — R-10, art. 4 —, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-6a: the band's chips in the design's flag look (owr-b-16)
import { isMe, ownWorker, workerDraft, workerProfileProblems, type WorkerDialog, type WorkerProfileDraft, type WorkerRecordModel, type WorkerTab } from '../model'

export type { WorkerRecordModel } from '../model'

export interface WorkerRecordActions {
  onDialog?: (dialog: WorkerDialog | null) => void
  onSaveProfile?: (draft: WorkerProfileDraft) => Promise<boolean>
  onIssueBadge?: () => Promise<boolean>
  /** The badge is lost: it stops with its PIN, and what the person works on with is made in the same press (`none`: later). */
  onLost?: (then: 'badge' | 'pin' | 'none') => Promise<boolean>
  onResetPin?: () => Promise<boolean>
  onSaveRoles?: (roleIds: string[]) => Promise<boolean>
  onStatus?: (action: 'deactivate' | 'reactivate', reason: string) => Promise<boolean>
  /** The worker and the office login they were joined to are two again. */
  onApart?: () => Promise<boolean> | void
  onRevealClose?: () => void
  onStepUp?: (code: string) => void
  onStepUpClose?: () => void
  onRetry?: () => void
  onDismissNotice?: () => void
}

/**
 * SCR-011 — a floor worker's record (design 02 admin.users "Record: User", floor), on RecordFrame (B-TH-269; the rule of picture 38,
 * the tabs of 08-tabs O-ADM-WRK): the band in the shell's band row (‹ Users, the worker's name, ONE status pill, the site, employee
 * number and a lock; Issue / Reissue badge, held with why; ⋯ Reset PIN held with why, its Keyboard line), the thread docked CLOSED
 * beside both tabs (R-10, GDPR art. 4: notes about a worker, read with workers.view beside threads.read; notes only — W03; Activity's
 * tools in its "⋯", R-ACT; the band's Thread button or ⌘J shows it) and the tabs 3 → 2: Profile (the least data the work needs,
 * GDPR art. 5(1)(c)) and Badge & PIN (the badge's last 4, issue a new one, mark it lost; the PIN's state and reset; floor roles). A
 * badge code and a reset PIN are shown ONCE (the API keeps hashes). Badge, PIN and roles ask for a fresh code; nobody manages their
 * own. Fetches nothing (WorkerRecord.tsx reads the API).
 */
// B-TH-269: `thread` the docked thread (the office's OfficeRecordThread, or a design case's).
export function WorkerRecordView({ model, actions, thread }: { model: WorkerRecordModel; actions?: WorkerRecordActions; thread?: ReactNode }) {
  return (
    <AdminMessages>
      <WorkerRecord model={model} actions={actions} thread={thread} />
    </AdminMessages>
  )
}

function WorkerRecord({ model, actions, thread }: { model: WorkerRecordModel; actions?: WorkerRecordActions; thread?: ReactNode }) {
  const t = useT('admin')
  const href = (path: string) => adminHref(model.prefix, path)
  const back = { href: `${href('/users')}?audience=floor`, label: t('nav.users') }
  const [dialog, setDialog] = useState<WorkerDialog | null>(model.dialog ?? null)
  useEffect(() => setDialog(model.dialog ?? null), [model.dialog])
  const open = (next: WorkerDialog | null) => {
    setDialog(next)
    actions?.onDialog?.(next)
  }
  const worker = model.worker
  // B-TH-269 (R-10): the worker's thread docks CLOSED (the band's Thread button, ⌘J or an old ?tab=activity shows it).
  const frame = { recordType: 'Worker', personId: model.personId ?? null, threadLabel: t('record.dockLabel'), closed: true }
  if (!worker) {
    // Loading, not found, no right, a failed read: the band and its state, no thread yet.
    return (
      // owr-b-6a (D12): the states before the read draw the same design band (no jump once the worker is read); the admin's "More" words.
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
            <Skeleton height={220} />
          </div>
        )}
      </RecordFrame>
    )
  }
  const own = ownWorker(worker, model.me, model.alone)
  const credentialsHeld = !model.can.credentials ? t('held.needs', { right: t('right.workers_credentials') }) : own ? t('worker.held.own') : worker.status !== 'ACTIVE' ? t('worker.held.inactive') : null
  const base = href(`/users/floor/${worker.id}`)
  const tabs: TabItem[] = (
    [
      { id: 'profile', label: t('worker.tab.profile') },
      { id: 'badge', label: t('worker.tab.badge') },
    ] satisfies Array<{ id: WorkerTab; label: string }>
  ).map((tab) => ({ ...tab, href: `${base}?tab=${tab.id}` }))
  const identity = [model.siteName, worker.employeeCode ? t('users.employeeNo', { code: worker.employeeCode }) : null].filter(Boolean).join(' · ')
  // Reset PIN sits in ⋯ beside the badge (the band's one primary), held with the same reason in words.
  const more: MenuItemDef[] = [{ id: 'pin', label: t('worker.pin.reset'), disabled: credentialsHeld !== null, ...(credentialsHeld ? { description: credentialsHeld } : {}), onSelect: () => open('pin') }]
  return (
    <>
      <RecordFrame
        {...frame}
        thread={thread ?? null}
        record={thread ? { type: 'Worker', id: worker.id } : undefined /* owr-b-6a (D12, R8): the page names its record — its conversation lives in the office chat panel, so the band draws no Chat */}
        band={{
          back: <Link href={back.href}>{back.label}</Link>,
          // owr-b-6a (plan § 3 D12; the band rule ui.js:164-168): ‹ Users · the name · "site · employee no." in plain words · ONE pill · the
          // lock chip, outlined in its tone · Issue │ Reissue badge · ⋯ (Reset PIN, the shell's Print INSIDE it, Keyboard; R10: "More
          // actions for <name>").
          title: worker.displayName,
          ...(identity ? { ref: identity } : {}),
          status: <Pill tone={STATUS_TONE[worker.status] ?? 'neutral'} className={chipClassOf(STATUS_TONE[worker.status] ?? 'neutral')}>{t(`users.workerStatus.${worker.status}`)}</Pill>,
          ...(worker.locked
            ? {
                meta: <Tag tone="warning" className={chipClassOf('warning')}>{t('users.locked')}</Tag>,
              }
            : {}),
          primary: (
            <Button size="sm" variant="primary" onClick={() => open('badge')} heldReason={credentialsHeld}>
              {t(worker.badge ? 'worker.badge.reissue' : 'worker.badge.issue')}
            </Button>
          ),
          more,
          moreLabel: t('common.moreFor', { name: worker.displayName }),
          design: true,
        }}
      >
        <div className="fw-adm-stack">
          <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" />
          {/* B-TH-269: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
          <RecordNotices>
            <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />
            {model.language && <WorkerLanguageLine language={model.language.saved} letterHref={model.language.letterHref} />}
            {worker.status === 'ACTIVE' && worker.roles.length === 0 && (
              <Banner
                tone="warning"
                title={t('worker.noRole.title', { name: worker.displayName })}
                action={
                  <Button size="sm" heldReason={!model.can.roles ? t('held.needs', { right: t('right.workers_roles') }) : own ? t('worker.held.own') : null} onClick={() => open('roles')}>
                    {t('worker.noRole.give')}
                  </Button>
                }
              />
            )}
            {isMe(worker, model.me) && <Banner tone="info" title={t(own ? 'worker.ownBanner' : 'worker.aloneBanner')} />}
          </RecordNotices>
          {model.tab === 'profile' && <ProfileTab model={model} actions={actions} open={open} />}
          {model.tab === 'badge' && <BadgeTab model={model} open={open} credentialsHeld={credentialsHeld} />}
        </div>
      </RecordFrame>
      <Confirm model={model} dialog={dialog} onClose={() => open(null)} actions={actions} />
      <RolesModal model={model} open={dialog === 'roles'} onClose={() => open(null)} actions={actions} />
      <OneTimeReveal
        model={model.reveal ?? null}
        onClose={actions?.onRevealClose}
        extra={model.reveal?.kind === 'badge' ? <p className="fw-adm-hint">{t('reveal.badge.printHint')}</p> : undefined}
      />
      <StepUp model={model.stepUp} onSubmit={actions?.onStepUp} onClose={actions?.onStepUpClose} />
    </>
  )
}

function ProfileTab({ model, actions, open }: { model: WorkerRecordModel; actions?: WorkerRecordActions; open: (dialog: WorkerDialog) => void }) {
  const t = useT('admin')
  const worker = model.worker!
  const read = useMemo(() => workerDraft(worker), [worker])
  const form = useTypedForm<WorkerProfileDraft>({
    read,
    seed: model.draft,
    of: worker.id,
    named: (field, says) => [t({ displayName: 'users.worker.name', locale: 'users.worker.language', employeeCode: 'users.worker.employeeNo' }[field]), field === 'locale' ? t(`common.language.${says.locale}`) : says[field]],
    onSave: (typed) => actions?.onSaveProfile?.(typed),
  })
  const { setDraft } = form
  const draft = form.draft ?? read
  const editable = model.can.manage && worker.status === 'ACTIVE'
  const problems = workerProfileProblems(draft)
  const dirty = draft.displayName !== read.displayName || draft.locale !== read.locale || draft.employeeCode !== read.employeeCode
  return (
    <div className="fw-adm-stack">
      <Banner tone="info" title={t('users.worker.minimal')} />
      <Card header={t('user.who')} headingLevel={2} padded>
        {editable ? (
          <div className="fw-adm-form">
            <Field label={t('users.worker.name')} required error={problems.displayName ? t(problems.displayName) : undefined}>
              <Input value={draft.displayName} onChange={(event) => setDraft({ ...draft, displayName: event.target.value })} />
            </Field>
            <Field label={t('users.worker.language')}>
              <Select value={draft.locale} onChange={(event) => setDraft({ ...draft, locale: event.target.value })}>
                {[...new Set([draft.locale, ...FLOOR_LOCALES])].map((code) => (
                  <option key={code} value={code}>
                    {t(`common.language.${code}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('users.worker.employeeNo')} hint={t('users.worker.employeeHint')} error={problems.employeeCode ? t(problems.employeeCode) : undefined}>
              <Input value={draft.employeeCode} onChange={(event) => setDraft({ ...draft, employeeCode: event.target.value })} />
            </Field>
            <Field label={t('users.worker.site')} hint={t('worker.siteHint')}>
              <Input value={model.siteName ?? '—'} readOnly />
            </Field>
          </div>
        ) : (
          <KeyValue
            columns={2}
            labelCase="sentence"
            items={[
              { label: t('users.worker.name'), value: worker.displayName },
              { label: t('users.worker.language'), value: t(`common.language.${worker.locale}`) },
              { label: t('users.worker.employeeNo'), value: worker.employeeCode ?? '—' },
              { label: t('users.worker.site'), value: model.siteName ?? '—' },
            ]}
          />
        )}
      </Card>
      {model.can.manage && (
        <Card header={t('record.dangerZone')} headingLevel={2} padded>
          <div className="fw-adm-danger">
            <div className="fw-adm-danger-row">
              <div>
                <strong>{t(worker.status === 'ACTIVE' ? 'worker.deactivate.title' : 'worker.reactivate.title')}</strong>
                <span className="fw-adm-hint">{t(worker.status === 'ACTIVE' ? 'worker.deactivate.body' : 'worker.reactivate.body')}</span>
              </div>
              <Button size="sm" variant={worker.status === 'ACTIVE' ? 'danger-outline' : 'secondary'} onClick={() => open(worker.status === 'ACTIVE' ? 'deactivate' : 'reactivate')}>
                {t(worker.status === 'ACTIVE' ? 'worker.deactivate.action' : 'worker.reactivate.action')}
              </Button>
            </div>
            {worker.userId !== null && (
              <div className="fw-adm-danger-row">
                <div>
                  <strong>{t('worker.apart.title')}</strong>
                  <span className="fw-adm-hint">{t('worker.apart.body')}</span>
                </div>
                <Button size="sm" variant="danger-outline" heldReason={isMe(worker, model.me) ? t('worker.apart.own') : null} onClick={() => open('apart')}>
                  {t('worker.apart.action')}
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}
      {editable && dirty && (
        <EditModeBar
          count={1}
          message={t('form.unsaved', { count: 1 })}
          applyLabel={t('common.save')}
          busy={model.busy}
          saveShortcut
          applyHeldReason={Object.keys(problems).length > 0 ? t('form.fixFirst', { count: Object.keys(problems).length }) : null}
          onDiscard={form.discard}
          onApply={form.save}
        />
      )}
    </div>
  )
}

function BadgeTab({ model, open, credentialsHeld }: { model: WorkerRecordModel; open: (dialog: WorkerDialog) => void; credentialsHeld: string | null }) {
  const t = useT('admin')
  const locale = useLocale()
  const worker = model.worker!
  const own = ownWorker(worker, model.me, model.alone)
  const words = useRoleWords()
  const rolesHeld = !model.can.roles ? t('held.needs', { right: t('right.workers_roles') }) : own ? t('worker.held.own') : worker.status !== 'ACTIVE' ? t('worker.held.inactive') : null
  return (
    <div className="fw-adm-stack">
      <Card
        header={t('worker.badge.title')}
        description={t('worker.badge.hint')}
        headingLevel={2}
        padded
        headerAction={
          worker.badge ? (
            <Button size="sm" variant="danger-outline" heldReason={credentialsHeld} onClick={() => open('lost')}>
              {t('worker.badge.lost')}
            </Button>
          ) : undefined
        }
      >
        {worker.badge ? (
          <KeyValue
            columns={2}
            labelCase="sentence"
            items={[
              { label: t('worker.badge.hintLabel'), value: <span className="fw-adm-code">{t('users.badgeHint', { hint: worker.badge.hint })}</span> },
              { label: t('worker.badge.issued'), value: formatDate(worker.badge.issuedAt, { locale }) },
            ]}
          />
        ) : (
          <p className="fw-adm-intro">{t(worker.hasPin ? 'worker.badge.none' : 'worker.badge.noneYet')}</p>
        )}
      </Card>
      <Card header={t('worker.pin.title')} description={t('worker.pin.hint')} headingLevel={2} padded>
        <KeyValue
          labelCase="sentence"
          items={[
            { label: t('worker.pin.state'), value: t(worker.pinMustChange ? 'worker.pin.mustChange' : worker.hasPin ? 'worker.pin.set' : 'worker.pin.none') },
            { label: t('worker.pin.lock'), value: t(worker.locked ? 'worker.pin.locked' : 'worker.pin.notLocked') },
          ]}
        />
        <span className="fw-adm-actions">
          <Button size="sm" heldReason={credentialsHeld} onClick={() => open('pin')}>
            {t(worker.hasPin || worker.pinMustChange ? 'worker.pin.reset' : 'worker.pin.first')}
          </Button>
        </span>
        {worker.locked && <p className="fw-adm-hint">{t('worker.pin.unlockHint')}</p>}
      </Card>
      <Card
        header={t('worker.roles.title')}
        description={t('worker.roles.hint')}
        headingLevel={2}
        padded
        headerAction={
          <Button size="sm" heldReason={rolesHeld} onClick={() => open('roles')}>
            {t('worker.roles.change')}
          </Button>
        }
      >
        {worker.roles.length === 0 ? (
          <p className="fw-adm-intro">{t('users.noFloorRole')}</p>
        ) : (
          <span className="fw-adm-tags">
            {worker.roles.map((role) => (
              <Tag key={role.workerRoleId}>{words.name(role)}</Tag>
            ))}
          </span>
        )}
      </Card>
    </div>
  )
}

function RolesModal({ model, open, onClose, actions }: { model: WorkerRecordModel; open: boolean; onClose: () => void; actions?: WorkerRecordActions }) {
  const t = useT('admin')
  const current = model.worker?.roles.map((role) => role.roleId) ?? []
  const read = { roles: [...current].sort() }
  const form = useTypedForm<typeof read>({
    read,
    of: String(open),
    same: (_, one, other) => [...one.roles].sort().join() === [...other.roles].sort().join(),
    named: (_, says) => [t('users.worker.roles'), says.roles.map((id) => { const role = (model.floorRoles ?? []).find((entry) => entry.id === id); return role ? words.name(role) : id })],
    onSave: (typed) => actions?.onSaveRoles?.(typed.roles),
  })
  const picked = form.draft?.roles ?? read.roles
  const setPicked = (next: string[] | ((now: string[]) => string[])) => form.setDraft((now) => ({ roles: typeof next === 'function' ? next(now.roles) : next }))
  const roles = (model.floorRoles ?? []).filter((role) => role.audience === 'floor')
  const words = useRoleWords()
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('worker.roles.dialog', { name: model.worker?.displayName ?? '' })}
      size="md"
      busy={model.busy}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" heldReason={model.busy ? t('common.saving') : null} onClick={form.save}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="fw-adm-modal-body">
        {model.dialogProblem && <Banner tone="danger" title={t(model.dialogProblem)} />}
        {roles.map((role) => (
          <CheckboxCard
            key={role.id}
            variant="row"
            checked={picked.includes(role.id)}
            selected={picked.includes(role.id)}
            onChange={(event) => setPicked(event.target.checked ? [...picked, role.id] : picked.filter((id) => id !== role.id))}
            title={words.name(role)}
            description={
              <span className="fw-adm-cell">
                <span>{words.description(role) ?? t('roles.noDescription')}</span>
                <GrainChips grains={role.grains} label={t('grains.labelOf', { name: words.name(role) })} />
              </span>
            }
          />
        ))}
        <p className="fw-adm-hint">{t('worker.roles.stepUp')}</p>
      </div>
    </Modal>
  )
}

function Confirm({ model, dialog, onClose, actions }: { model: WorkerRecordModel; dialog: WorkerDialog | null; onClose: () => void; actions?: WorkerRecordActions }) {
  const t = useT('admin')
  const [reason, setReason] = useStateOf([dialog], '')
  if (!dialog || dialog === 'roles') return null
  const name = model.worker?.displayName ?? ''
  const run = () =>
    dialog === 'badge' ? actions?.onIssueBadge?.() : dialog === 'pin' ? actions?.onResetPin?.() : dialog === 'lost' ? undefined : dialog === 'apart' ? actions?.onApart?.() : actions?.onStatus?.(dialog, reason.trim())
  const danger = dialog === 'deactivate' || dialog === 'apart'
  const lost = dialog === 'lost'
  const saving = model.busy ? t('common.saving') : null
  return (
    <Modal
      open
      onClose={onClose}
      title={t(`worker.confirm.${dialog}.title`, { name })}
      size="sm"
      busy={model.busy}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          {lost ? (
            <Button variant="primary" heldReason={saving} onClick={() => void actions?.onLost?.('badge')}>
              {t('worker.confirm.lost.badge')}
            </Button>
          ) : (
            <Button variant={danger ? 'danger' : 'primary'} heldReason={saving} onClick={() => void run()}>
              {t(`worker.confirm.${dialog}.go`)}
            </Button>
          )}
        </>
      }
    >
      <div className="fw-adm-modal-body">
        {model.dialogProblem && <Banner tone="danger" title={t(model.dialogProblem)} />}
        <p className="fw-adm-intro">{t(`worker.confirm.${dialog}.body`)}</p>
        {(dialog === 'deactivate' || dialog === 'reactivate') && (
          <Field label={t('common.reason')} hint={t('common.reasonHint')}>
            <Textarea rows={2} limit={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
        )}
        {lost && (
          <div className="fw-adm-lost">
            <Button heldReason={saving} onClick={() => void actions?.onLost?.('pin')}>
              {t('worker.confirm.lost.pin')}
            </Button>
            <Button variant="link" heldReason={saving} onClick={() => void actions?.onLost?.('none')}>
              {t('worker.confirm.lost.go')}
            </Button>
          </div>
        )}
        {(dialog === 'badge' || dialog === 'pin') && <p className="fw-adm-hint">{t('worker.confirm.stepUp')}</p>}
      </div>
    </Modal>
  )
}
