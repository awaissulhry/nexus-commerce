'use client'

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, PauseCircle, PlayCircle, Plus, Trash2, UserX, Users } from 'lucide-react'
import { Banner, Field, MetricStrip, SummaryTable } from '@nexus/ui/components'
import { Button, CheckboxCard, Input, SegmentedControl, Select, Tag } from '@nexus/ui/primitives'
import { DateField, Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { signsOnFloor } from '@nexus/factory-domain/auth/floor/first-pin'
import { INTL_LOCALE } from '../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { FLOOR_USER_FILTERS, OFFICE_USER_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { codeChoice, listFilter, rowChoices } from '../../../../list-frame/filters/model'
import { ListFrame } from '../../../../list-frame/ListFrame'
import type { ListKey } from '../../../../list-frame/model'
import type { Role, User, Worker } from '../../shared/api'
import { namesLine, type BulkReach } from '../../shared/reach'
import { adminHref, EVERYWHERE, scopeReady, selectedAmong, shownOf } from '../../shared/model'
import { BulkConfirm } from '../../shared/view/BulkConfirm'
import { AdminMessages, BulkButton, FrameState, GrainChips, heldText, ListKeysHelp, ListSearch, NoticeBanner, PageHead, StepUp, useRoleWords } from '../../shared/view/parts'
import { OneTimeReveal } from '../../shared/view/OneTimeReveal'
import { ScopePicker } from '../../shared/view/ScopePicker'
import { holdsOwner } from '../record/model'
import {
  blankWorkerDraft /* W1-BGF */,
  FLOOR_LOCALES,
  FLOOR_TILES,
  floorReach,
  floorRows,
  givableRoles,
  giveRoleHeld,
  inviteProblems,
  roleInvitedFor,
  inviteByHand,
  invitees,
  inviteWent,
  type InviteResult,
  nameFromEmail,
  OFFICE_TILES,
  officeReach,
  officeRows,
  peopleFromPaste,
  takenEmails,
  tileCounts,
  mayBeMe,
  workerDraftWithSites /* W1-BGF */,
  workerProblems,
  type Audience,
  type FloorAction,
  type FloorTile,
  type InviteDraft,
  type OfficeAction,
  type OfficeTile,
  type UsersBulk,
  type UsersDialog,
  type UsersViewModel,
  type WorkerDraft,
} from '../model'
import { FLOOR_BAR, floorTest, OFFICE_BAR, officeTest } from '../bar'
import { floorColumns, officeColumns } from './columns'
import { CopyLink } from './CopyLink'
import { WorkerLanguageLine } from './WorkerLanguageLine'
import { writeHref } from '../../privacy/model'
import { addDays, dayOf } from '../partners/model'
import { PartnersPeople, partnersCount, type PartnersAudienceActions } from '../partners/view/PartnersPeople'
import { MailNowLine } from '../../../../lib/mail-now/view/MailNowLine'

export type { UsersViewModel } from '../model'

export interface UsersActions {
  onAudience?: (audience: Audience) => void
  onTile?: (tile: OfficeTile | FloorTile | null) => void
  /** N33: the filter bar's new term. */
  onBar?: (term: string) => void
  onQuery?: (query: string) => void
  /** "Show 50 more". */
  onMore?: () => void
  onRetry?: () => void
  /** Enter on a row: open its record. */
  onOpen?: (href: string) => void
  onDialog?: (dialog: UsersDialog | null) => void
  /** Resolve true when every invitation went out. */
  onInvite?: (draft: InviteDraft) => Promise<boolean>
  onAddWorker?: (draft: WorkerDraft) => Promise<boolean>
  /** The badge of the worker just added. */
  onMakeBadge?: () => void
  /** The next code, or true: the last one was shown, the window closes. */
  onRevealClose?: () => boolean
  /** A bulk action over the people it reaches, one call each; resolve true when the run finished (its notice says how). */
  onOfficeBulk?: (action: OfficeAction, users: readonly User[], reason: string) => Promise<boolean>
  onFloorBulk?: (action: FloorAction, workers: readonly Worker[], reason: string) => Promise<boolean>
  /** A bulk confirm closed (its refusal goes away). */
  onBulkClose?: () => void
  onStepUp?: (code: string) => void
  onStepUpClose?: () => void
  onDismissNotice?: () => void
  /** B-W2b-180: the Partners audience's own actions (areas/admin/users/partners). */
  partners?: PartnersAudienceActions
}

/**
 * SCR-010 — Admin › Users (design 02 admin.users; PLT-014, PLT-015, PLT-018): everyone who signs in, by kind — office
 * people and floor workers — in the Office list frame, with the tiles that need a look (each a saved filter), the two
 * creates — Invite people (role cards in plain words, where they apply, language; a fresh code first) and Add floor
 * worker (no e-mail: name, site, floor roles; the badge and the first PIN next) — and the bulk actions over the ticked
 * rows: Suspend, Reactivate, Deactivate office people; Deactivate, Reactivate floor workers (each says its reach, one
 * confirm, one notice). Partners (W2b) and agents (W3) come later. Fetches nothing.
 */
export function UsersView({ model, actions }: { model: UsersViewModel; actions?: UsersActions }) {
  return (
    <AdminMessages>
      <UsersList model={model} actions={actions} />
    </AdminMessages>
  )
}

const OFFICE_ICONS = { suspend: <PauseCircle size={13} aria-hidden />, reactivate: <PlayCircle size={13} aria-hidden />, deactivate: <UserX size={13} aria-hidden /> } as const
const OFFICE_LABEL = { suspend: 'users.bulk.suspend', reactivate: 'users.bulk.reactivate', deactivate: 'users.bulk.deactivate' } as const
const OFFICE_VERB = { suspend: 'user.suspend.action', reactivate: 'user.reactivate.action', deactivate: 'user.deactivate.action' } as const
const OFFICE_TITLE = { suspend: 'users.bulk.confirm.suspend', reactivate: 'users.bulk.confirm.reactivate', deactivate: 'users.bulk.confirm.deactivate' } as const
const OFFICE_CONSEQUENCE = { suspend: 'user.suspend.consequence', reactivate: 'user.reactivate.consequence', deactivate: 'user.deactivate.consequence' } as const
const FLOOR_ICONS = { deactivate: <UserX size={13} aria-hidden />, reactivate: <PlayCircle size={13} aria-hidden /> } as const
const FLOOR_LABEL = { deactivate: 'users.bulk.workerDeactivate', reactivate: 'users.bulk.workerReactivate' } as const
const FLOOR_VERB = { deactivate: 'worker.deactivate.title', reactivate: 'worker.reactivate.title' } as const
const FLOOR_TITLE = { deactivate: 'users.bulk.confirm.workerDeactivate', reactivate: 'users.bulk.confirm.workerReactivate' } as const
const FLOOR_CONSEQUENCE = { deactivate: 'worker.deactivate.body', reactivate: 'worker.reactivate.body' } as const

function UsersList({ model, actions }: { model: UsersViewModel; actions?: UsersActions }) {
  const t = useT('admin')
  const locale = useLocale()
  const words = useRoleWords()
  const href = (path: string) => adminHref(model.prefix, path)
  const [dialog, setDialog] = useState<UsersDialog | null>(model.dialog ?? null)
  useEffect(() => setDialog(model.dialog ?? null), [model.dialog])
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  useEffect(() => setSelected(model.selected ?? []), [model.selected])
  const [bulk, setBulk] = useState<UsersBulk | null>(model.bulk ?? null)
  useEffect(() => setBulk(model.bulk ?? null), [model.bulk])
  const [help, setHelp] = useState(false)
  const open = (next: UsersDialog | null) => {
    setDialog(next)
    actions?.onDialog?.(next)
  }
  const closeBulk = () => {
    setBulk(null)
    actions?.onBulkClose?.()
  }
  const counts = tileCounts(model)
  const office = model.audience === 'office'
  const tiles = office ? OFFICE_TILES : FLOOR_TILES
  const loaded = office ? model.users : model.workers
  const items = loaded.items

  // c: invite people (office) or add a worker (floor), when no field has the focus (00 §3.17).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.key !== 'c' || event.metaKey || event.ctrlKey || event.altKey || dialog || bulk || model.audience === 'partners') return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') || target.isContentEditable)) return
      if (office ? !model.can.invite : !model.can.manageWorkers) return
      event.preventDefault()
      open(office ? 'invite' : 'add-worker')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const context = { t, locale, prefix: model.prefix, roleName: words.name, roles: model.roles, companies: model.companies, sites: model.sites }
  const officeCols = useMemo(() => officeColumns(context), [t, locale, model.prefix, words, model.roles, model.companies, model.sites])
  const floorCols = useMemo(() => floorColumns(context), [t, locale, model.prefix, words, model.roles, model.companies, model.sites])

  // N33: the bar works on the rows the page read whole; its choices are what they say.
  const address = { tile: model.tile ?? 'all', f: model.f ?? '' }
  const officeAll = officeRows(model.users.items ?? [], model.tile as OfficeTile | null, model.query, officeTest(address, model.companies.map((company) => company.id)))
  const floorAll = floorRows(model.workers.items ?? [], model.tile as FloorTile | null, model.query, model.sites, floorTest(address))
  const bar = office
    ? listFilter(OFFICE_USER_FILTERS, {
        term: OFFICE_BAR.term(address),
        onTerm: (term) => actions?.onBar?.(term),
        words: { status: (value) => t(`users.status.${value}`), twoFactor: (value) => t(value === 'ON' ? 'users.mfa.on' : 'users.mfa.off') },
        labels: { status: t('users.col.status'), twoFactor: t('users.col.twoFactor'), company: t('users.col.where'), lastSignIn: t('users.col.lastSignIn') },
        own: {
          role: rowChoices(model.users.items, (user) => (user.roles.length > 0 ? user.roles.map((role) => ({ value: role.roleId, label: words.name({ key: role.roleKey, name: role.roleName }) })) : { value: 'NONE', label: t('users.noRole') })),
          company: model.companies.map((company) => ({ value: company.id, label: company.name })),
        },
        hide: model.companies.length > 1 ? [] : ['company'],
      })
    : listFilter(FLOOR_USER_FILTERS, {
        term: FLOOR_BAR.term(address),
        onTerm: (term) => actions?.onBar?.(term),
        words: { status: (value) => t(`users.workerStatus.${value}`), pin: (value) => t(`users.pin.${value === 'SET' ? 'set' : value === 'NONE' ? 'none' : 'mustChange'}`) },
        labels: { status: t('users.col.status'), pin: t('users.col.pin') },
        own: {
          role: rowChoices(model.workers.items, (worker) => (worker.roles.length > 0 ? worker.roles.map((role) => ({ value: role.roleId, label: words.name(role) })) : { value: 'NONE', label: t('users.noRole') })),
          site: rowChoices(model.workers.items, (worker) => {
            const site = model.sites.find((entry) => entry.id === worker.siteId)
            return site ? { value: site.id, label: site.name } : null
          }),
          language: rowChoices(model.workers.items, (worker) => codeChoice('language', worker.locale)),
        },
        hide: model.sites.length > 1 ? [] : ['site'],
      })
  const officeShown = shownOf(officeAll, model.pages)
  const floorShown = shownOf(floorAll, model.pages)
  const pickedUsers = selectedAmong(officeShown.rows, selected)
  const pickedWorkers = selectedAmong(floorShown.rows, selected)
  const officeReachOf = (action: OfficeAction) => officeReach(action, pickedUsers, { me: model.me, can: model.can, users: model.users.items ?? [], roles: model.roles })
  const floorReachOf = (action: FloorAction) => floorReach(action, pickedWorkers, model.can)
  const total = office ? officeAll.length : floorAll.length
  const shown = office ? officeShown : floorShown

  const clearFilters = () => {
    actions?.onQuery?.('')
    actions?.onTile?.(null)
  }
  const state = loaded.problem ? (
    <FrameState problem={loaded.problem} onRetry={actions?.onRetry} />
  ) : items && items.length === 0 ? (
    <FrameState
      empty={{
        icon: <Users size={24} aria-hidden />,
        title: t(office ? 'users.empty.office' : 'users.empty.floor'),
        body: t(office ? 'users.empty.officeBody' : 'users.empty.floorBody'),
        action:
          office && model.can.invite ? (
            <Button variant="primary" onClick={() => open('invite')}>
              {t('users.invite.action')}
            </Button>
          ) : !office && model.can.manageWorkers ? (
            <Button variant="primary" onClick={() => open('add-worker')}>
              {t('users.addWorker')}
            </Button>
          ) : undefined,
      }}
    />
  ) : items && total === 0 && bar.term === '' /* N33: else the frame says it, with the bar's own Clear */ ? (
    <FrameState noMatch={{ onClear: clearFilters }} />
  ) : undefined

  const own: ListKey[] = office ? (model.can.invite ? [{ keys: ['c'], does: t('users.invite.action') }] : []) : model.can.manageWorkers ? [{ keys: ['c'], does: t('users.addWorker') }] : []
  const audiences = [
    ...(model.can.viewUsers ? [{ value: 'office', label: model.users.items ? t('users.audience.officeCount', { count: model.users.items.filter((user) => user.status !== 'DEACTIVATED').length }) : t('users.audience.office') }] : []),
    ...(model.can.viewWorkers ? [{ value: 'floor', label: model.workers.items ? t('users.audience.floorCount', { count: model.workers.items.filter((worker) => worker.status === 'ACTIVE').length }) : t('users.audience.floor') }] : []),
    // B-W2b-180: "Partners (n)" — the people of the partner organisations (GET /partners counts).
    ...(model.partners ? [{ value: 'partners', label: partnersCount(model.partners) === null ? t('users.audience.partners') : t('users.audience.partnersCount', { count: partnersCount(model.partners)! }) }] : []),
  ]
  const tools = (
    <>
      {/* gh-b-33 (V01-P21): a person who may see none of the three lists gets no switch (it drew an empty grey pill). */}
      {audiences.length > 0 && (
        <SegmentedControl
          ariaLabel={t('users.audience.label')}
          size="sm"
          value={model.audience}
          onChange={(value) => {
            setSelected([])
            actions?.onAudience?.(value as Audience)
          }}
          options={audiences}
        />
      )}
      {model.tile && (
        <span className="fw-adm-tags">
          <Tag tone="info">{t('users.filtered', { tile: t(`users.tile.${model.tile}`) })}</Tag>
          <Button size="sm" variant="quiet" onClick={() => actions?.onTile?.(null)}>
            {t('list.clearFilter')}
          </Button>
        </span>
      )}
    </>
  )
  const frame = {
    count: items ? t('list.count', { shown: shown.rows.length, total }) : '—',
    search: <ListSearch label={t('users.search')} value={model.query} onChange={actions?.onQuery} />,
    tools,
    more: shown.more > 0 ? { label: t('list.more', { count: shown.more }), onMore: () => actions?.onMore?.() } : null,
    keys: own,
    onHelp: () => setHelp(true),
    state,
    filter: bar,
  }
  const button = (reach: BulkReach<unknown>, icon: ReactNode, label: string, verb: string, onClick: () => void, tone?: 'danger-outline') => (
    <BulkButton icon={icon} label={reach.held ? t(verb) : t(label, { count: reach.items.length })} held={heldText(t, reach.held)} tone={tone} onClick={onClick} />
  )

  // The open confirm: its reach, its words.
  const confirm = (() => {
    if (!bulk) return null
    const reach = bulk.audience === 'office' ? officeReachOf(bulk.action) : floorReachOf(bulk.action)
    const names = (reach.items as ReadonlyArray<User | Worker>).map((item) => item.displayName)
    const count = reach.items.length
    const lines = [
      t(bulk.audience === 'office' ? OFFICE_CONSEQUENCE[bulk.action] : FLOOR_CONSEQUENCE[bulk.action]),
      ...(bulk.audience === 'office' && bulk.action === 'deactivate' ? [t('user.deactivate.handover')] : []),
      namesLine(names, (more) => t('common.bulk.andMore', { count: more })),
      ...(reach.skipped > 0 ? [t('common.bulk.skipped', { count: reach.skipped })] : []),
    ]
    return {
      title: t(bulk.audience === 'office' ? OFFICE_TITLE[bulk.action] : FLOOR_TITLE[bulk.action], { count }),
      lines,
      confirmLabel: t(bulk.audience === 'office' ? OFFICE_LABEL[bulk.action] : FLOOR_LABEL[bulk.action], { count }),
      tone: bulk.action === 'reactivate' ? ('primary' as const) : ('danger' as const),
      run: (reason: string) => {
        const done = bulk.audience === 'office' ? actions?.onOfficeBulk?.(bulk.action, reach.items as User[], reason) : actions?.onFloorBulk?.(bulk.action, reach.items as Worker[], reason)
        void done?.then((finished) => {
          if (!finished) return
          setBulk(null)
          setSelected([])
        })
      },
      empty: count === 0,
    }
  })()

  return (
    <div className="fw-adm">
      <PageHead
        intro={t('users.intro')}
        asOf={model.asOf}
        actions={
          <>
            {model.can.viewWorkers && (
              <Button size="sm" onClick={() => open('add-worker')} heldReason={model.can.manageWorkers ? (model.sites.length === 0 ? t('users.held.noSite') : null) : t('held.needs', { right: t('right.workers_manage') })}>
                {t('users.addWorker')}
              </Button>
            )}
            {model.can.viewUsers && (
              <Button size="sm" variant="primary" onClick={() => open('invite')} heldReason={model.can.invite ? null : t('held.needs', { right: t('right.users_invite') })}>
                {t('users.invite.action')}
              </Button>
            )}
          </>
        }
      />
      <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />
      {model.audience === 'partners' && model.partners ? (
        <PartnersPeople model={model.partners} actions={{ ...actions?.partners, onOpen: actions?.onOpen }} tools={tools} search={<ListSearch label={t('users.search')} value={model.query} onChange={actions?.onQuery} />} />
      ) : (
        <>
          <MetricStrip
            metrics={tiles.map((tile) => ({
              label: t(`users.tile.${tile}`),
              value: counts[tile] === null ? '—' : String(counts[tile]),
              hint: t(`users.tileHint.${tile}`),
              active: model.tile === tile,
              onClick: () => actions?.onTile?.(model.tile === tile ? null : tile),
            }))}
          />
          {/* vid-8: each audience its own grid (gridKey) — one grid kept drew the floor workers with the office columns and broke the page. */}
          {office ? (
            <ListFrame<User>
              {...frame}
              gridKey="office"
              label={t('users.tableOffice')}
              rows={items === null ? null : officeShown.rows}
              rowId={(user) => user.id}
              columns={officeCols}
              onOpen={(user) => actions?.onOpen?.(href(`/users/${user.id}`))}
              selection={{
                selected: pickedUsers.map((user) => user.id),
                onChange: setSelected,
                actions: (
                  <>
                    {(['suspend', 'reactivate', 'deactivate'] as const).map((action) => (
                      <Fragment key={action}>{button(officeReachOf(action), OFFICE_ICONS[action], OFFICE_LABEL[action], OFFICE_VERB[action], () => setBulk({ audience: 'office', action }), action === 'reactivate' ? undefined : 'danger-outline')}</Fragment>
                    ))}
                  </>
                ),
              }}
            />
          ) : (
            <ListFrame<Worker>
              {...frame}
              gridKey="floor"
              label={t('users.tableFloor')}
              rows={items === null ? null : floorShown.rows}
              rowId={(worker) => worker.id}
              columns={floorCols}
              onOpen={(worker) => actions?.onOpen?.(href(`/users/floor/${worker.id}`))}
              selection={{
                selected: pickedWorkers.map((worker) => worker.id),
                onChange: setSelected,
                actions: (
                  <>
                    {(['deactivate', 'reactivate'] as const).map((action) => (
                      <Fragment key={action}>{button(floorReachOf(action), FLOOR_ICONS[action], FLOOR_LABEL[action], FLOOR_VERB[action], () => setBulk({ audience: 'floor', action }), action === 'deactivate' ? 'danger-outline' : undefined)}</Fragment>
                    ))}
                  </>
                ),
              }}
            />
          )}
        </>
      )}
      {/* B-W2b-55 (design admin.users conn "People › Employees (W2b) for HR data"): this page keeps the sign-in identity. */}
      <p className="fw-adm-hint">
        {t('users.hrData')} <Link href={`${model.prefix}/people/employees`}>{t('users.hrDataLink')}</Link>
      </p>

      <InviteModal model={model} open={dialog === 'invite'} onClose={() => open(null)} actions={actions} />
      <AddWorkerModal model={model} open={dialog === 'add-worker'} onClose={() => open(null)} actions={actions} />
      <BulkConfirm
        open={!!confirm && !confirm.empty}
        title={confirm?.title ?? ''}
        lines={confirm?.lines ?? []}
        confirmLabel={confirm?.confirmLabel ?? ''}
        tone={confirm?.tone}
        reason
        busy={model.busy}
        problem={model.dialogProblem}
        onConfirm={(reason) => confirm?.run(reason)}
        onClose={closeBulk}
      />
      <ListKeysHelp open={help} onClose={() => setHelp(false)} keys={own} selection />
      {/* With the last code the window of the new worker closes, never back to the filled-in form. */}
      <OneTimeReveal
        model={model.reveal ?? null}
        onClose={() => {
          if (actions?.onRevealClose?.()) open(null)
        }}
        extra={model.reveal?.kind === 'badge' ? <p className="fw-adm-hint">{t('reveal.badge.printHint')}</p> : undefined}
      />
      <StepUp model={model.stepUp} onSubmit={actions?.onStepUp} onClose={actions?.onStepUpClose} />
    </div>
  )
}

const BLANK_INVITE: InviteDraft = { people: [{ name: '', email: '' }], roleIds: [], scope: EVERYWHERE, locale: 'it', until: '' }

/** One role card: its name and what it does in a plain line, with what money it sees. */
function RoleCard({ role, checked, held, onChange }: { role: Role; checked: boolean; held?: string | null; onChange: (checked: boolean) => void }) {
  const t = useT('admin')
  const words = useRoleWords()
  return (
    <CheckboxCard
      variant="row"
      disabled={!!held && !checked}
      checked={checked}
      selected={checked}
      onChange={(event) => onChange(event.target.checked)}
      title={
        <span className="fw-adm-cell-row">
          {words.name(role)}
          {role.requireMfa && <Tag tone="info">{t('roles.twoFactor')}</Tag>}
        </span>
      }
      description={
        <span className="fw-adm-cell">
          <span>{words.description(role) ?? t('roles.noDescription')}</span>
          <GrainChips grains={role.grains} label={t('grains.labelOf', { name: words.name(role) })} />
          {held && <span className="fw-adm-hint">{t(held)}</span>}
        </span>
      }
    />
  )
}

/** What the press did, person by person: sent, not sent, or what is given by hand once: a link, or the code that goes with a mailed one. */
export function InviteOutcome({ results }: { readonly results: readonly InviteResult[] }) {
  const t = useT('admin')
  return (
    <Banner
      tone={!results.every(inviteWent) ? 'warning' : results.some((result) => inviteByHand(result) || result.code || result.codeGone) ? 'info' : 'success'}
      title={results.some(inviteByHand) ? t(results.filter(inviteByHand).every((result) => result.blocked) ? 'users.invite.byHand.titleBlocked' : 'users.invite.byHand.title') : t('users.invite.results', { sent: results.filter(inviteWent).length, total: results.length })}
    >
      <ul className="fw-adm-guards">
        {results.map((result) => (
          <li key={result.email}>
            {result.email} — {t(result.blocked ? 'users.invite.outcome.link_blocked' : result.code ? 'users.invite.outcome.code' : result.codeGone ? 'users.invite.outcome.codeGone' : `users.invite.outcome.${result.outcome}`)}
            {result.problem ? ` (${t(result.problem)})` : ''}
            {result.code && (
              <>
                : <strong dir="ltr">{result.code}</strong>
              </>
            )}
            {result.link && <CopyLink link={result.link} label={t('users.invite.linkFor', { email: result.email })} />}
          </li>
        ))}
      </ul>
      {results.some((result) => result.outcome === 'not_sent') && <p>{t('users.invite.notSent')}</p>}
      {results.some((result) => result.code) && <p>{t('users.invite.codes')}</p>}
      {results.some(inviteByHand) && <p>{t('users.invite.byHand.body')}</p>}
    </Banner>
  )
}

function InviteModal({ model, open, onClose, actions }: { model: UsersViewModel; open: boolean; onClose: () => void; actions?: UsersActions }) {
  const t = useT('admin')
  const words = useRoleWords()
  const locale = useLocale()
  const [draft, setDraft] = useState<InviteDraft>(BLANK_INVITE)
  const [paste, setPaste] = useState('')
  const [tried, setTried] = useState(false)
  useEffect(() => {
    if (open) {
      setDraft(BLANK_INVITE)
      setPaste('')
      setTried(false)
    }
  }, [open])
  // gh-b-3 (B20): an archived role is offered to nobody; a role that sees prices is held for a giver who is not an Owner.
  const givable = givableRoles(model.roles)
  // Who came for a second person with one right finds the role that has it first, and ticked.
  const wanted = roleInvitedFor(givable, model.inviteFor)
  const wantedId = wanted?.id ?? null
  const officeRoles = wanted ? [wanted, ...givable.filter((role) => role.id !== wanted.id)] : givable
  useEffect(() => {
    if (open && wantedId) setDraft((current) => (current.roleIds.length === 0 ? { ...current, roleIds: [wantedId] } : current))
  }, [open, wantedId])
  const giverIsOwner = !!model.users.items && !!model.roles && holdsOwner(model.me, model.users.items, model.roles)
  // gh-b-3 (B5): only an active or suspended person's address is taken (an invited or deactivated one is invited again).
  const problems = inviteProblems(draft, takenEmails(model.users.items ?? []))
  const ready = Object.keys(problems).length === 0 && scopeReady(draft.scope)
  const count = invitees(draft).length
  const results = model.inviteResults ?? null
  // What was done, and the links to give by hand, stand above the form: they come into view after the press.
  const said = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (results) said.current?.scrollIntoView({ block: 'nearest' })
  }, [results])
  const setPerson = (index: number, field: 'name' | 'email', value: string) =>
    setDraft((current) => ({
      ...current,
      people: current.people.map((person, at) => (at !== index ? person : field === 'email' && person.name === nameFromEmail(person.email) ? { email: value, name: nameFromEmail(value) } : { ...person, [field]: value })),
    }))
  const submit = () => {
    setTried(true)
    if (ready && !model.busy) void actions?.onInvite?.(draft)
  }
  const shown = (key: string) => (tried && problems[key] ? t(problems[key]!) : undefined)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('users.invite.title')}
      subtitle={t('users.invite.hint')}
      size="lg"
      busy={model.busy}
      footer={
        <>
          <span className="fw-adm-hint">{t('users.invite.valid')}</span>
          <Button onClick={onClose}>{t(results ? 'common.close' : 'common.cancel')}</Button>
          {(!results || results.some((result) => result.outcome === 'refused' || result.outcome === 'not_sent' || result.codeGone)) && (
            <Button variant="primary" onClick={submit} heldReason={tried && !ready ? t('form.fixFirst', { count: Object.keys(problems).length || 1 }) : model.busy ? t('common.saving') : null}>
              {t('users.invite.go', { count: Math.max(count, 1) })}
            </Button>
          )}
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
        {model.partners?.mayMake && !results && (
          <p className="fw-adm-hint">
            {t('users.invite.customers')} <Link href={`${model.prefix}/sales/customers?new=1`}>{t('users.invite.customersAction')}</Link>
          </p>
        )}
        {model.dialogProblem && <Banner tone="danger" title={t(model.dialogProblem)} />}
        {!results && <MailNowLine />}
        {results && (
          <div ref={said} role="status">
            <InviteOutcome results={results} />
          </div>
        )}
        <fieldset className="fw-adm-people">
          <legend className="fw-adm-name">{t('users.invite.who')}</legend>
          {shown('people') && <Banner tone="warning" title={shown('people')} />}
          {draft.people.map((person, index) => (
            <div key={index} className="fw-adm-person-row">
              <Field label={t('users.invite.name')} error={shown(`people.${index}.name`)}>
                <Input value={person.name} onChange={(event) => setPerson(index, 'name', event.target.value)} />
              </Field>
              <Field label={t('users.invite.email')} error={shown(`people.${index}.email`)}>
                <Input type="email" autoFocus={index === 0} value={person.email} placeholder="nome.cognome@example.com" onChange={(event) => setPerson(index, 'email', event.target.value)} />
              </Field>
              {draft.people.length > 1 && (
                <Button size="sm" variant="quiet" aria-label={t('users.invite.remove', { n: index + 1 })} onClick={() => setDraft({ ...draft, people: draft.people.filter((_, at) => at !== index) })}>
                  <Trash2 size={14} aria-hidden />
                </Button>
              )}
            </div>
          ))}
          <span className="fw-adm-actions">
            <Button size="sm" onClick={() => setDraft({ ...draft, people: [...draft.people, { name: '', email: '' }] })}>
              <Plus size={14} aria-hidden /> {t('users.invite.another')}
            </Button>
          </span>
          <Field label={t('users.invite.paste')} hint={t('users.invite.pasteHint')}>
            <Textarea
              rows={2}
              value={paste}
              onChange={(event) => setPaste(event.target.value)}
              onBlur={() => {
                const pasted = peopleFromPaste(paste)
                if (pasted.length === 0) return
                setDraft((current) => ({ ...current, people: [...current.people.filter((person) => person.email.trim() !== ''), ...pasted] }))
                setPaste('')
              }}
            />
          </Field>
        </fieldset>
        <fieldset className="fw-adm-pick">
          <legend className="fw-adm-name">{t('users.invite.what')}</legend>
          {model.can.assign && wanted ? <p className="fw-adm-hint">{t('users.invite.wanted', { role: words.name(wanted) })}</p> : null}
          {!model.can.assign ? (
            <p className="fw-adm-hint">{t('users.invite.noAssign')}</p>
          ) : officeRoles.length === 0 ? (
            <p className="fw-adm-hint">{t('users.invite.noRoles')}</p>
          ) : (
            officeRoles.map((role) => (
              <RoleCard
                key={role.id}
                role={role}
                held={giveRoleHeld(role, giverIsOwner)}
                checked={draft.roleIds.includes(role.id)}
                onChange={(on) => setDraft({ ...draft, roleIds: on ? [...draft.roleIds, role.id] : draft.roleIds.filter((id) => id !== role.id) })}
              />
            ))
          )}
        </fieldset>
        {model.can.assign && draft.roleIds.length > 0 && (
          <fieldset className="fw-adm-pick">
            <legend className="fw-adm-name">{t('users.invite.where')}</legend>
            {shown('scope') && <Banner tone="warning" title={shown('scope')} />}
            <ScopePicker name="invite-scope" value={draft.scope} companies={model.companies} onChange={(scope) => setDraft({ ...draft, scope })} />
          </fieldset>
        )}
        <div className="fw-adm-person-row">
          <Field label={t('users.invite.language')}>
            <Select value={draft.locale} onChange={(event) => setDraft({ ...draft, locale: event.target.value })}>
              {['it', 'en'].map((code) => (
                <option key={code} value={code}>
                  {t(`common.language.${code}`)}
                </option>
              ))}
            </Select>
          </Field>
          {/* B-W2b-180 (design pop:invite "until (optional, W2b)"): the roles of the invite end that day. */}
          <Field label={t('users.invite.until')} hint={draft.roleIds.length === 0 ? t('users.invite.untilNoRole') : t('users.invite.untilHint')}>
            <DateField
              value={draft.until ?? ''}
              onChange={(value) => setDraft({ ...draft, until: value })}
              locale={INTL_LOCALE[locale]}
              min={addDays(dayOf(new Date()), 1)}
              clearable
              clearLabel={t('users.invite.untilClear')}
              ariaLabel={t('users.invite.until')}
              disabled={draft.roleIds.length === 0}
            />
          </Field>
        </div>
        <p className="fw-adm-hint">{t('users.invite.stepUp')}</p>
      </form>
    </Modal>
  )
}

function AddWorkerModal({ model, open, onClose, actions }: { model: UsersViewModel; open: boolean; onClose: () => void; actions?: UsersActions }) {
  const t = useT('admin')
  const href = (path: string) => adminHref(model.prefix, path)
  const [draft, setDraft] = useState<WorkerDraft>(() => blankWorkerDraft(model.sites))
  const [tried, setTried] = useState(false)
  // W1-BGF: an empty form when the dialog opens; the site list arriving later fills the site only (it used to empty the
  // whole form, so a name, a language or roles picked before it came were lost).
  const sites = useRef(model.sites)
  sites.current = model.sites
  useEffect(() => {
    if (open) {
      setDraft(blankWorkerDraft(sites.current))
      setTried(false)
    }
  }, [open])
  useEffect(() => {
    if (open) setDraft((current) => workerDraftWithSites(current, model.sites))
  }, [open, model.sites])
  const floorRoles = (model.roles ?? []).filter((role) => role.audience === 'floor')
  // The plain role is picked at first, as People › Everybody does: a name and one press make somebody who can work.
  const plain = model.can.workerRoles ? (floorRoles.find((role) => role.key === 'operator')?.id ?? null) : null
  useEffect(() => {
    if (open && plain) setDraft((current) => (current.roleIds.length === 0 ? { ...current, roleIds: [plain] } : current))
  }, [open, plain])
  const problems = workerProblems(draft, model.can.workerRoles === true && floorRoles.length > 0)
  const ready = Object.keys(problems).length === 0
  const made = model.workerMade ?? null
  // Who may give codes makes the badge here. Who signs with the PIN hears one with it; the others choose theirs at the tablet.
  const makes = !made || made.badge || !model.can.credentials ? null : signsOnFloor(floorRoles.filter((role) => made.roles.some((held) => held.roleId === role.id))) ? ('signer' as const) : ('worker' as const)
  const submit = () => {
    setTried(true)
    if (ready && !model.busy) void actions?.onAddWorker?.(draft)
  }
  const shown = (key: string) => (tried && problems[key] ? t(problems[key]!) : undefined)

  if (made) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        title={t('users.worker.made', { name: made.displayName })}
        size="sm"
        busy={model.busy}
        closeHeld={model.busy ? t('common.saving') : null}
        footer={
          <>
            <Button heldReason={model.busy ? t('common.saving') : null} onClick={onClose}>
              {t('common.close')}
            </Button>
            {makes ? (
              <Button variant="primary" heldReason={model.busy ? t('common.saving') : null} onClick={() => actions?.onMakeBadge?.()}>
                {t(`users.worker.makes.${makes}`)}
              </Button>
            ) : (
              <Button variant="primary" asChild>
                <Link href={`${href(`/users/floor/${made.id}`)}?tab=badge`}>{t('users.worker.next')}</Link>
              </Button>
            )}
          </>
        }
      >
        <div className="fw-adm-modal-body">
          <WorkerLanguageLine language={made.language} letterHref={model.can.writeLetter ? writeHref(model.prefix, model.sites.find((site) => site.id === made.siteId)?.companyId ?? null, 'WORKER_FLOOR') : null} />
          {made.sameName ? (
            <Banner
              tone="warning"
              title={t('users.worker.sameName', { name: made.sameName.name })}
              action={
                <Button size="sm" asChild>
                  <Link href={`${model.prefix}/people/employees?who=${encodeURIComponent(made.id)}`}>{t('users.worker.join')}</Link>
                </Button>
              }
            >
              {t('users.worker.sameNameBody')}
            </Banner>
          ) : null}
          {model.dialogProblem && <Banner tone="danger" title={t(model.dialogProblem)} />}
          {makes ? (
            <p className="fw-adm-intro">{t(`users.worker.makesBody.${makes}`, { name: made.displayName })}</p>
          ) : (
            <>
              <p className="fw-adm-intro">{t('users.worker.madeBody')}</p>
              {/* fix round 21 Dec (FR-4, R3 #9): the table's name is the sentence people see above it (it said "Next steps" to a screen
                  reader only). */}
              <SummaryTable
                label={t('users.worker.madeBody')}
                columns={[t('users.worker.step'), t('users.worker.how')]}
                rows={[
                  { id: 'badge', cells: [t('users.worker.badgeStep'), t('users.worker.badgeHow')] },
                  { id: 'pin', cells: [t('users.worker.pinStep'), t('users.worker.pinHow')] },
                ]}
              />
            </>
          )}
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('users.addWorker')}
      subtitle={t('users.worker.hint')}
      size="md"
      busy={model.busy}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit} heldReason={tried && !ready ? t('form.fixFirst', { count: Object.keys(problems).length }) : model.busy ? t('common.saving') : null}>
            {t(model.can.credentials ? 'users.worker.goBadge' : 'users.worker.go')}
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
        <Banner tone="info" title={t('users.worker.minimal')} />
        <Field label={t('users.worker.name')} required error={shown('displayName')}>
          <Input autoFocus value={draft.displayName} onChange={(event) => setDraft({ ...draft, displayName: event.target.value, self: false })} />
        </Field>
        {/* The person of the office who also works on the floor: their own name, one press. */}
        {/* It keeps its place while a name is typed: nothing below it jumps. Pressed again, the name is empty again. */}
        {mayBeMe(model) ? (
          <span>
            <Button size="sm" aria-pressed={draft.self === true} onClick={() => setDraft({ ...draft, displayName: draft.self ? '' : model.meName!, self: !draft.self })}>
              {draft.self ? <Check size={14} aria-hidden /> : null} {t('users.worker.me', { name: model.meName! })}
            </Button>
          </span>
        ) : null}
        <div className="fw-adm-form">
          <Field label={t('users.worker.site')} required error={shown('siteId')}>
            <Select value={draft.siteId} onChange={(event) => setDraft({ ...draft, siteId: event.target.value })}>
              {model.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('users.worker.language')}>
            <Select value={draft.locale} onChange={(event) => setDraft({ ...draft, locale: event.target.value })}>
              {FLOOR_LOCALES.map((code) => (
                <option key={code} value={code}>
                  {t(`common.language.${code}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('users.worker.employeeNo')} hint={t('users.worker.employeeHint')} error={shown('employeeCode')}>
            <Input value={draft.employeeCode} onChange={(event) => setDraft({ ...draft, employeeCode: event.target.value })} />
          </Field>
        </div>
        <fieldset className="fw-adm-pick">
          <legend className="fw-adm-name">{t('users.worker.roles')}</legend>
          {!model.can.workerRoles ? (
            <p className="fw-adm-hint">{t('users.worker.noRolesRight')}</p>
          ) : (
            floorRoles.map((role) => <RoleCard key={role.id} role={role} checked={draft.roleIds.includes(role.id)} onChange={(on) => setDraft({ ...draft, roleIds: on ? [...draft.roleIds, role.id] : draft.roleIds.filter((id) => id !== role.id) })} />)
          )}
          {shown('roles') ? <p role="alert" className="fw-adm-hint">{shown('roles')}</p> : null}
          {draft.roleIds.length > 0 && <p className="fw-adm-hint">{t('users.worker.rolesStepUp')}</p>}
        </fieldset>
      </form>
    </Modal>
  )
}
