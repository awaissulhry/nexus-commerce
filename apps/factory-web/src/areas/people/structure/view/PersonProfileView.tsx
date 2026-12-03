'use client'

import type { ReactElement } from 'react'
import { AlertTriangle, ArrowRightLeft, Calendar, FileText, ImageIcon, Layers, Lock, Pencil, Route, ShieldCheck, UserCheck, X } from 'lucide-react'
import { Banner, KeyValue, Tabs } from '@nexus/ui/components'
import { Button, Skeleton, Tag } from '@nexus/ui/primitives'
import type { Department } from '../../../../lib/department/model'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { Section } from '../../../../lib/record-sections/Kit'
import { chipClassOf } from '../../../_shared/record-frame/band-chip' // owr-s3-14: the ONE band chip way (D12)
import type { EmployeeFacts, PersonRow, UnitRow } from '../api'
import { personFlagsOf, personTabsOf, STRUCTURE_NS, structureHref, unitNamedIn, type PersonTab, type Words } from '../model'
import { RecordBackLink } from '../../../../lib/record-frame/BackLink'
import { HistoryList, LineRows, type UnitProfileModel } from './UnitProfileView'
import { PageBand } from '../parts/PageBand'
import '../structure.css'

/**
 * owb-ss8 (8.2; design § 5zb "the profile of a person, two tabs": Overview · History) — where the person works and whom the person
 * answers to (the home unit and the line up to the top), the role, and the facts (phone only for someone with the personal right,
 * reads and speaks, with us since). No figure about the work of one person: no speed, no count, no rank. Fetches nothing.
 * owb-ss-lm3b (look match; prototype personBand / personBody): the band in the shell's band row (back to the home unit, the letters, the
 * name, the role, the acts); Where this person works and Role side by side, then Picture (letters only: no photo, Owner decision K) and
 * Facts. "Lend…" and "Take the person out…" have no read or command here yet (said in look/S3-teams-org.md).
 * owr-s3-fin1 (finish audit row 6; prototype org.js:176-177): "Can work in" names DEPARTMENTS — each a department chip in its tone (the
 * design's `stageChip(i, { short:true })` for a reader); none: "No department is chosen yet." for a person of the floor, "This person does
 * not work on the floor." for anyone else. The office manager's on / off buttons wait for a write path (none exists: said in the PR).
 * owr-s3-5 step 4: Facts carries the person's own facts (Admin › Fields, EMPLOYEE); "Take the person out…" starts the leaver steps.
 */

export interface PersonProfileModel {
  readonly path: string
  readonly tab: PersonTab
  readonly state: 'reading' | 'failed' | 'ready'
  readonly problem: string | null
  readonly row: PersonRow | null
  /** The home unit and the units above it, nearest first. */
  readonly line: readonly UnitRow[]
  readonly boss: { readonly employeeId: string; readonly name: string } | null
  readonly facts: EmployeeFacts | null
  /** The facts' read failed (a key of `factory-structure`). */
  readonly factsProblem: string | null
  /** The phone is shown (and its field offered) only with the personal right. */
  readonly phone: boolean
  readonly history: UnitProfileModel['history']
  /** Edit the person (today's people.employees.manage). */
  readonly edit: boolean
  /** Move the person (today's people.teams.manage). */
  readonly move: boolean
  readonly notice: Words | null
  /** owb-ss-lm3d: the History tab (people.view); false hides it. Absent: shown. */
  readonly historyTab?: boolean
  /**
   * owr-s3-fin1 (prototype org.js:176-177): the departments the person can work in (people.skills.view: the departments of the skills held
   * now; never a level); null while read; absent: no section.
   */
  readonly canWorkIn?: readonly Department[] | null
  /** owb-ss-lm3e: the band's "Lend…" (people.loans.manage, a team member who does not lead it). */
  readonly lend?: boolean
  /** owr-s3-5 step 4 (R6 B7): the band's "Take the person out…" — today's leaver steps (people.leavers.manage only). */
  readonly takeOut?: boolean
  /** owr-s3-5 step 4 (R6 B8; prototype org.js Facts): the person's own facts that are set, after phone, language and "with us since". */
  readonly ownFacts?: readonly { readonly label: string; readonly value: string }[]
}


export interface PersonProfileActions {
  readonly onRetry: () => void
  readonly onEdit: () => void
  readonly onMove: () => void
  /** Make the person the leader of the home unit (today's PUT /people/teams/:id/lead). */
  readonly onMakeLeader?: () => void
  readonly onLend?: () => void
  readonly onTakeOut?: () => void
  readonly onDismissNotice: () => void
}

export function PersonProfileView({ model, actions }: { model: PersonProfileModel; actions?: PersonProfileActions }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const locale = useLocale()
  const row = model.row
  const home = model.line[0] ?? null
  const back = home ? structureHref(model.path, { unit: home.id, tab: 'people' }) : model.path
  const tabs = personTabsOf(model.historyTab !== false).map((id) => ({ id, label: t(`tab.${id}`), href: structureHref(model.path, { person: row?.employeeId ?? null, tab: id }) }))
  const facts = model.facts
  const items = facts
    ? [
        ...(model.phone && facts.phone ? [{ label: t('facts.phone'), value: facts.phone }] : []),
        { label: t('facts.speaks'), value: t(`speaks.${facts.locale}`) === `speaks.${facts.locale}` ? facts.locale.toUpperCase() : t(`speaks.${facts.locale}`) },
        { label: t('facts.since'), value: formatDate(facts.startDate, { locale }) },
        ...(model.ownFacts ?? []),
      ]
    : []
  // owr-s3-14 (BASE look B-25; prototype org.js:163-165 personBand): the flags from what the page reads (the person's own read: a loan
  // running now, the leaver steps closed; the home unit from the structure); the band's acts as the design's — Edit the profile… ·
  // Move… · Lend… · Take the person out… — and none once the person left (`run && !gone`). The band says "Move…" always (the design's
  // band; "Put in a unit…" is the Where section's button).
  const flagsOn = personFlagsOf(facts, home !== null)
  const bandActs: ReactElement[] = []
  if (!flagsOn.left) {
    if (model.edit && facts)
      bandActs.push(
        <Button key="edit" size="sm" onClick={() => actions?.onEdit()}>
          <Pencil size={14} aria-hidden />
          {t('profile.edit')}
        </Button>,
      )
    if (model.move)
      bandActs.push(
        <Button key="move" size="sm" onClick={() => actions?.onMove()}>
          <ArrowRightLeft size={14} aria-hidden />
          {t('profile.move')}
        </Button>,
      )
    if (model.lend)
      bandActs.push(
        <Button key="lend" size="sm" onClick={() => actions?.onLend?.()}>
          <Calendar size={14} aria-hidden />
          {t('person.lend')}
        </Button>,
      )
    if (model.takeOut)
      bandActs.push(
        <Button key="take-out" size="sm" onClick={() => actions?.onTakeOut?.()}>
          <X size={14} aria-hidden />
          {t('person.takeOut')}
        </Button>,
      )
  }
  return (
    <div className="fw-fs fw-fs-page">
      {row ? (
        <PageBand
          inPage
          // owr-b-56 (FINISH row 1): Back goes where the person came from (a team, Today, an order…); none before: the home unit.
          back={
            <RecordBackLink
              prefix={model.path.replace(/\/people\/structure\/?$/, '')}
              here={structureHref(model.path, { person: row?.employeeId ?? null })}
              fallback={{ href: back, word: home ? home.name : t('profile.backToStructure') }}
              nameOf={(place) => unitNamedIn(place.href, model.line)}
            />
          }
          picture={<PeoplePicture source={sourceOfPicture(row.name, row.picture, 'person')} nameBeside />}
          title={row.name}
          kind={row.role ?? t('person.noRole')}
          // owr-s3-14 (BASE look B-25; prototype org.js:164 personBand chips, v2.css:78 `.flag`): the flags as outlined band chips in the
          // design's order and tones — on loan blue (calendar), left slate (lock), in no unit yet yellow (alert)
          flags={
            flagsOn.onLoan || flagsOn.left || flagsOn.loose ? (
              <>
                {flagsOn.onLoan ? (
                  <Tag tone="info" className={chipClassOf('info')}>
                    <Calendar size={12} aria-hidden /> {t('person.onLoanTag')}
                  </Tag>
                ) : null}
                {flagsOn.left ? (
                  <Tag tone="neutral" className={chipClassOf('neutral')}>
                    <Lock size={12} aria-hidden /> {t('person.leftTag')}
                  </Tag>
                ) : null}
                {flagsOn.loose ? (
                  <Tag tone="warning" className={chipClassOf('warning')}>
                    <AlertTriangle size={12} aria-hidden /> {t('person.looseTag')}
                  </Tag>
                ) : null}
              </>
            ) : null
          }
          actions={bandActs.length > 0 ? <>{bandActs}</> : null}
        />
      ) : null}

      {model.notice ? (
        <Banner
          tone={model.notice.key.startsWith('error.') ? 'danger' : 'success'}
          title={t(model.notice.key, model.notice.params)}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice()}>
              {t('notice.dismiss')}
            </Button>
          }
        />
      ) : null}

      <Tabs ariaLabel={t('profile.tabs')} tabs={tabs} active={model.tab} />

      {model.state === 'reading' ? (
        <Skeleton height={96} />
      ) : model.state === 'failed' || !row ? (
        <Banner
          tone="danger"
          title={t('profile.failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.problem ?? 'error.read')}
        </Banner>
      ) : model.tab === 'history' ? (
        <HistoryList history={model.history} />
      ) : (
        <>
          <div className="fw-fs-grid2">
            <Section
              id="where"
              title={t('person.where')}
              icon={<Route size={16} aria-hidden />}
              tone={home ? 'violet' : flagsOn.left ? 'slate' : 'yellow'}
              info={t('person.whereInfo') /* owr-s3-10 (org.js person sec info): the design's ⓘ */}
              answer={
                // owr-s3-14: a person who left is in no unit any more — the design's own words for it (org.js:329), not "In no unit yet."
                flagsOn.left ? (
                  <b>{t('person.leftAnswer')}</b>
                ) : home ? (
                  <>
                    <b>{row.role ?? t('person.noRole')}</b> {t('person.in')} <b>{home.name}</b>
                    {row.isLeader ? ` ${t('person.leadsItParen')}` : null}
                    {'. '}
                    {model.boss ? (
                      <>
                        {t('person.answersToWord')} <b>{model.boss.name}</b>
                        {'.'}
                      </>
                    ) : (
                      t('person.answersToNobody')
                    )}
                  </>
                ) : (
                  <b>{t('person.loose')}</b>
                )
              }
              buttons={model.move ? [<Button key="move" size="sm" variant={home ? 'secondary' : 'primary'} onClick={() => actions?.onMove()}><ArrowRightLeft size={14} aria-hidden />{t(home ? 'profile.move' : 'person.putIn')}</Button>] : []}
            >
              {model.line.length ? <LineRows path={model.path} units={model.line} here={null} /> : null}
            </Section>
            <Section
              id="role"
              title={t('person.roleTitle')}
              icon={<UserCheck size={16} aria-hidden />}
              tone="blue"
              info={t('person.roleInfo')}
              answer={<b>{`${row.role ?? t('person.noRole')}.`}</b>}
              buttons={model.edit && facts ? [<Button key="edit" size="sm" onClick={() => actions?.onEdit()}><Pencil size={14} aria-hidden />{t('person.changeRole')}</Button>] : []}
            >
              {model.move && home && !row.isLeader && actions?.onMakeLeader ? (
                <span className="fw-fs-acts">
                  <Button size="sm" onClick={() => actions?.onMakeLeader?.()}>
                    <UserCheck size={14} aria-hidden />
                    {t('person.makeLeaderOf', { unit: home.name })}
                  </Button>
                </span>
              ) : null}
            </Section>
          </div>
          <div className="fw-fs-grid2">
            {model.canWorkIn !== undefined ? (
              // owr-s3-fin1 (org.js:176-177): no count; the answer only when no department is named — the floor's words or the office's
              // (a person of the floor keeps the design's body row, so the answer is not the quiet one: rec.js:12 `quiet` = no body)
              <Section
                id="can-work-in"
                title={t('person.canWorkIn')}
                icon={<Layers size={16} aria-hidden />}
                tone="orange"
                answer={model.canWorkIn && model.canWorkIn.length === 0 && facts ? t(facts.onFloor ? 'person.canWorkInNone' : 'person.notOnFloor') : undefined}
                info={t('person.canWorkInInfo')}
              >
                {model.canWorkIn === null ? (
                  <Skeleton height={28} />
                ) : model.canWorkIn.length > 0 ? (
                  <span className="fw-fs-depts">
                    {model.canWorkIn.map((dept) => (
                      <DeptChip key={dept.id ?? dept.no} dept={dept} />
                    ))}
                  </span>
                ) : facts?.onFloor ? (
                  <></>
                ) : null}
              </Section>
            ) : null}
            <Section id="picture" title={t('person.pictureTitle')} icon={<ImageIcon size={16} aria-hidden />} tone="pink" answer={t('person.pictureLetters')}>
              <span className="fw-fs-bigface">
                <PeoplePicture source={sourceOfPicture(row.name, row.picture, 'person')} size="lg" nameBeside />
              </span>
            </Section>
            {model.canWorkIn !== undefined ? null : (
              <Section id="facts" title={t('person.facts')} icon={<FileText size={16} aria-hidden />} tone="slate" info={t('person.factsInfo')} count={items.length || null} answer={facts && items.length === 0 ? t('person.noFact') : undefined} buttons={model.edit && facts ? [<Button key="edit" size="sm" onClick={() => actions?.onEdit()}><Pencil size={14} aria-hidden />{t('profile.edit')}</Button>] : []}>
                {facts ? <KeyValue dense columns={2} items={items} /> : model.factsProblem ? <p className="fw-fs-quiet">{t(model.factsProblem)}</p> : <Skeleton height={48} />}
              </Section>
            )}
          </div>
          {model.canWorkIn !== undefined ? (
            <Section id="facts" title={t('person.facts')} icon={<FileText size={16} aria-hidden />} tone="slate" info={t('person.factsInfo')} count={items.length || null} answer={facts && items.length === 0 ? t('person.noFact') : undefined} buttons={model.edit && facts ? [<Button key="edit" size="sm" onClick={() => actions?.onEdit()}><Pencil size={14} aria-hidden />{t('profile.edit')}</Button>] : []}>
              {facts ? <KeyValue dense columns={2} items={items} /> : model.factsProblem ? <p className="fw-fs-quiet">{t(model.factsProblem)}</p> : <Skeleton height={48} />}
            </Section>
          ) : null}
        </>
      )}
      <p className="fw-fs-quiet fw-fs-privacy">
        <ShieldCheck size={14} aria-hidden />
        {t('person.privacy')}
      </p>
    </div>
  )
}
