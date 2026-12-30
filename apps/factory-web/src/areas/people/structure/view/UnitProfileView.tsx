'use client'

import type { ReactElement } from 'react'
import Link from 'next/link'
import { ArrowRightLeft, ChevronRight, Clock, Factory, Flag, History, Layers, List, Lock, Pencil, Plus, Route, ShieldCheck, ShoppingBag, UserCheck, Users } from 'lucide-react'
import { ORDER_LIFE, type OrderLife } from '@nexus/factory-domain/sales/order-life'
import { Banner, KeyValue, Tabs } from '@nexus/ui/components'
import { Button, Skeleton, Tag } from '@nexus/ui/primitives'
import type { Department } from '../../../../lib/department/model'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import { formatDate, formatDateTime } from '../../../../lib/i18n/format'
import { Note } from '../../../../lib/note/Note'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { lifeChipOf } from '../../../../lib/order-cells/model'
import { StateChip } from '../../../../lib/order-cells/view/StateChip'
import { useCellWords } from '../../../../lib/order-cells/words'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { Quiet, Section } from '../../../../lib/record-sections/Kit'
import { chipClassOf, flagClassOf } from '../../../_shared/record-frame/band-chip' // owr-s3-14: the ONE band chip way (D12)
import type { HistoryRow, UnitRecord, UnitRow } from '../api'
import { openOrdersOf, STRUCTURE_NS, roleShown, structureHref, unitNamedIn, unitTabsOf, type UnitNode, type UnitTab, type Words } from '../model'
import { RecordBackLink } from '../../../../lib/record-frame/BackLink'
import { PageBand } from '../parts/PageBand'
import '../structure.css'

/**
 * owb-ss8 (8.2; design § 5zb "the profile of a unit, four tabs": Overview · People · Work · History) — a unit's (a team's) profile, in the
 * record section kit. Overview: who leads it and the line up to the top, at a glance (kind, under, people, works for, the stand-in, new
 * orders, baskets at most, about, your own facts), its people, the units under it. People: one row a person (role, leader; Make leader,
 * Move…). Work: its orders now and before. History: every change, who and when (the API's words through the base's ONE allow-list).
 * No figure about one person's work. The band's acts: Edit the profile… · Move… · Merge… · Close… (with the right). Fetches nothing.
 * owb-ss-lm3a/b (look match; prototype unitBand / unitBody): the band in the shell's band row (back to the unit above, the picture, the
 * name, the kind, "takes orders", the acts); Overview = Who leads it and At a glance side by side, then People, Work now and Units under
 * it across the page; the line up as link rows ("this unit" / ›); People = the answer line, "In this unit", "In the units under it".
 */

export interface UnitProfileModel {
  readonly path: string
  readonly prefix: string
  readonly tab: UnitTab
  readonly state: 'reading' | 'failed' | 'ready'
  readonly problem: string | null
  /** The unit in the tree (its people, the units under it); null while the structure is read. */
  readonly node: UnitNode | null
  readonly record: UnitRecord | null
  /** The units above, nearest first. */
  readonly chain: readonly UnitRow[]
  readonly history: { readonly rows: readonly HistoryRow[] | null; readonly problem: string | null }
  /** Change the structure (people.structure.manage). */
  readonly manage: boolean
  /** Move a person, make a leader (today's people.teams.manage). */
  readonly people: boolean
  /** Add a person (today's employee create + move). */
  readonly addPerson: boolean
  readonly notice: Words | null
  /** owb-ss-lm3d: the History tab (the histories are read with people.view); false hides it. Absent: shown. */
  readonly historyTab?: boolean
  /** owb-ss-lm3h (prototype People tab table): each member's departments (owr-s3-fin1, org.js:143: the departments of the skills held now,
   * people.skills.view; never a level) and today's loan (people.view); null: not read or no right (the cell says "—"). */
  readonly canWorkIn?: ReadonlyMap<string, readonly Department[]> | null
  readonly loans?: ReadonlyMap<string, { readonly to: string; readonly until: string }> | null
  /** owr-s3-fin3 (org.js:150 `orderPic(o, 40)`): reads the order pictures of the Work tab; absent: placeholders. */
  readonly readPictures?: ReadPictures | null
}

export interface UnitProfileActions {
  readonly onRetry: () => void
  readonly onEdit: () => void
  readonly onMove: () => void
  readonly onMerge: () => void
  readonly onClose: () => void
  readonly onNewUnit: () => void
  readonly onAddPerson: () => void
  readonly onMakeLeader: (employeeId: string) => void
  readonly onMovePerson: (employeeId: string) => void
  readonly onDismissNotice: () => void
}

export function UnitProfileView({ model, actions }: { model: UnitProfileModel; actions?: UnitProfileActions }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const unit = model.record ?? model.node?.unit ?? null
  const up = model.chain[0] ?? null
  const back = up ? structureHref(model.path, { unit: up.id }) : model.path
  const record = model.record
  const tabs = unitTabsOf(model.historyTab !== false).map((id) => ({
    id,
    label: t(`tab.${id}`),
    href: structureHref(model.path, { unit: unit?.id ?? null, tab: id }),
    count: id === 'people' ? (model.node?.total ?? null) : id === 'work' && record ? openOrdersOf(record) || null : null,
  }))
  return (
    <div className="fw-fs fw-fs-page">
      {unit ? (
        <PageBand
          inPage
          // owr-b-56 (FINISH row 1): Back goes where the person came from; none before: the unit above it.
          back={
            <RecordBackLink
              prefix={model.prefix}
              here={structureHref(model.path, { unit: unit?.id ?? null })}
              fallback={{ href: back, word: up ? up.name : t('profile.backToStructure') }}
              nameOf={(place) => unitNamedIn(place.href, model.chain)}
            />
          }
          picture={<PeoplePicture source={sourceOfPicture(unit.name, unit.picture, 'team')} nameBeside />}
          title={unit.name}
          kind={unit.takesOrders ? t('unit.team') : (unit.kindWord ?? t('unit.unit'))}
          // owr-s3-14 (BASE look B-25; prototype org.js:124 unitBand chips, v2.css:78 `.flag`): the flags as outlined band chips in the
          // design's tones — takes orders violet (`flag t-violet`), closed slate (`flag t-slate`)
          flags={
            unit.takesOrders || unit.closed ? (
              <>
                {unit.takesOrders ? (
                  <Tag tone="neutral" className={flagClassOf('violet')}>
                    <Flag size={12} aria-hidden /> {t('unit.takesOrders')}
                  </Tag>
                ) : null}
                {unit.closed ? (
                  <Tag tone="neutral" className={chipClassOf('neutral')}>
                    <Lock size={12} aria-hidden /> {t('unit.closed')}
                  </Tag>
                ) : null}
              </>
            ) : null
          }
          actions={
            model.manage && !unit.closed && record ? (
              <>
                <Button size="sm" onClick={() => actions?.onEdit()}>
                  <Pencil size={14} aria-hidden />
                  {t('profile.edit')}
                </Button>
                {unit.parentId !== null ? (
                  <>
                    <Button size="sm" onClick={() => actions?.onMove()}>
                      <ArrowRightLeft size={14} aria-hidden />
                      {t('profile.move')}
                    </Button>
                    <Button size="sm" onClick={() => actions?.onMerge()}>
                      <Layers size={14} aria-hidden />
                      {t('profile.merge')}
                    </Button>
                    <Button size="sm" onClick={() => actions?.onClose()}>
                      <Lock size={14} aria-hidden />
                      {t('profile.close')}
                    </Button>
                  </>
                ) : null}
              </>
            ) : null
          }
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
      {unit?.closed ? (
        // owr-s3-10 (owr-b-13 13.2; prototype org.js:158 `.note.info.rnote`): the lock, "This unit is closed." in bold, then the rest.
        <Note tone="info" icon={<Lock aria-hidden />} lead={t('profile.closedLead')}>
          {/* owr-s3-fin2 (audit row 13; org.js:158): "It was merged into X." */}
          {record?.mergedInto ? `${t('profile.mergedInto', { name: record.mergedInto.name })} ` : null}
          {t('profile.closedMore')}
        </Note>
      ) : null}

      <Tabs ariaLabel={t('profile.tabs')} tabs={tabs} active={model.tab} />

      {model.state === 'reading' ? (
        <div className="fw-fs-skel" aria-busy="true">
          <Skeleton height={96} />
          <Skeleton height={96} />
        </div>
      ) : model.state === 'failed' || !record || !unit ? (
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
      ) : model.tab === 'overview' ? (
        <Overview model={model} record={record} actions={actions} />
      ) : model.tab === 'people' ? (
        <PeopleTab model={model} record={record} actions={actions} />
      ) : model.tab === 'work' ? (
        <WorkTab model={model} record={record} />
      ) : (
        <HistoryList history={model.history} />
      )}
      <p className="fw-fs-quiet fw-fs-privacy">
        <ShieldCheck size={14} aria-hidden />
        {t('privacy')}
      </p>
    </div>
  )
}

/** The line up, as link rows (prototype .ochain): the picture, the name, "Kind · leader"; the first row "this unit", the others ›. */
function LineRows({ path, units, here }: { path: string; units: readonly UnitRow[]; here: string | null }): ReactElement {
  const t = useT(STRUCTURE_NS)
  return (
    <ul className="fw-fs-chain">
      {units.map((unit) => (
        <li key={unit.id}>
          <Link className="fw-fs-chain-l" href={structureHref(path, { unit: unit.id })} aria-current={unit.id === here ? 'true' : undefined}>
            <PeoplePicture source={sourceOfPicture(unit.name, unit.picture, 'team')} nameBeside />
            <span className="fw-fs-card-t">
              <span className="fw-fs-card-name">{unit.name}</span>
              <span className="fw-fs-card-sub">{[unit.takesOrders ? t('unit.team') : unit.kindWord, unit.leader ? unit.leader.name : t('unit.noLeaderLower')].filter(Boolean).join(' · ')}</span>
            </span>
            {unit.id === here ? <span className="fw-fs-ptag">{t('unit.thisUnit')}</span> : <ChevronRight size={16} aria-hidden />}
          </Link>
        </li>
      ))}
    </ul>
  )
}
export { LineRows }

function Overview({ model, record, actions }: { model: UnitProfileModel; record: UnitRecord; actions?: UnitProfileActions }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const locale = useLocale()
  const node = model.node
  const own = record.members.length
  // owr-s3-fin2 (audit row 10; org.js:132 `cover`, :136): the departments its own people can work in (the leader too), once each, by
  // number; none known: no row
  const cover = [...new Map(record.members.flatMap((row) => model.canWorkIn?.get(row.employeeId) ?? []).map((dept) => [dept.id ?? `no-${dept.no}`, dept] as const)).values()].sort((a, b) => a.no - b.no)
  const items = [
    { label: t('glance.kind'), value: record.takesOrders ? t('unit.team') : (record.kindWord ?? '—') },
    // owr-s3-fin2 (audit row 10; org.js:136): "Nothing: it is the top"
    { label: t('glance.under'), value: model.chain[0]?.name ?? t('glance.topNothing') },
    { label: t('glance.people'), value: node && node.total !== own ? t('glance.peopleUnder', { count: node.total, own, under: node.total - own }) : String(own) },
    ...(node && node.children.length ? [{ label: t('glance.units'), value: String(node.children.length) }] : []),
    ...(record.takesOrders || record.worksFor.length ? [{ label: t('glance.worksFor'), value: record.worksFor.length ? record.worksFor.map((party) => party.name).join(' · ') : t('glance.allCustomers') }] : []),
    ...(cover.length
      ? [
          {
            label: t('person.canWorkIn'),
            value: (
              <span className="fw-fs-depts">
                {cover.map((dept) => (
                  <DeptChip key={dept.id ?? dept.no} dept={dept} />
                ))}
              </span>
            ),
          },
        ]
      : []),
    ...(record.standIn ? [{ label: t('glance.standIn'), value: record.standIn.until ? t('glance.standInUntil', { name: record.standIn.name, date: formatDate(record.standIn.until, { locale }) }) : record.standIn.name }] : []),
    ...(record.takesOrders ? [{ label: t('glance.newOrders'), value: record.takesNewOrders ? t('glance.takesNew') : t('glance.takesNoNew') }] : []),
    ...(record.takesOrders && record.maxBaskets !== null ? [{ label: t('glance.max'), value: t('glance.maxN', { count: record.maxBaskets }) }] : []),
    ...(record.about ? [{ label: t('glance.about'), value: record.about }] : []),
    ...record.ownFacts.map((fact) => ({ label: fact.label || '—', value: fact.value || '—' })),
  ]
  const leader = record.leader ? (record.members.find((row) => row.employeeId === record.leader!.employeeId) ?? null) : null
  const people = [...record.members].sort((a, b) => Number(b.isLeader) - Number(a.isLeader))
  const open = openOrdersOf(record)
  // owr-s3-fin2 (audit row 11): the team's figures as the Teams board counts them; none below the smallest group or for a reader who
  // does not see the board
  const figures = record.load && record.load.inWork !== null ? { inWork: record.load.inWork, late: record.load.late ?? 0 } : null
  return (
    <>
      <div className="fw-fs-grid2">
        <Section
          id="leads"
          title={t('overview.leads')}
          icon={<UserCheck size={16} aria-hidden />}
          tone={record.leader ? 'violet' : 'yellow'}
          answer={
            record.leader ? (
              <>
                <b>{record.leader.name}</b> {leader && roleShown(leader, locale) ? t('overview.leadsItRole', { role: roleShown(leader, locale)! }) : t('overview.leadsIt')}
              </>
            ) : (
              <>
                <b>{t('overview.noLeaderB')}</b> {t('overview.noLeaderRest')}
              </>
            )
          }
          buttons={model.manage ? [<Button key="lead" size="sm" variant={record.leader ? 'secondary' : 'primary'} onClick={() => actions?.onEdit()}><UserCheck size={14} aria-hidden />{t(record.leader ? 'overview.changeLeader' : 'overview.chooseLeader')}</Button>] : []}
        >
          <LineRows path={model.path} units={[record, ...model.chain]} here={record.id} />
        </Section>
        <Section id="glance" title={t('overview.glance')} icon={<List size={16} aria-hidden />} tone="slate">
          <KeyValue dense columns={2} items={items} />
        </Section>
      </div>
      <Section
        id="people"
        title={t('overview.people')}
        icon={<Users size={16} aria-hidden />}
        tone="violet"
        count={node?.total ?? own}
        answer={own ? undefined : t('overview.nobody')}
        buttons={[
          ...(model.addPerson ? [<Button key="add" size="sm" onClick={() => actions?.onAddPerson()}><Plus size={14} aria-hidden />{t('head.addPerson')}</Button>] : []),
          <Button key="all" size="sm" asChild><Link href={structureHref(model.path, { unit: record.id, tab: 'people' })}><Users size={14} aria-hidden />{t('overview.allPeople')}</Link></Button>,
        ]}
      >
        {own ? (
          <ul className="fw-fs-faces">
            {people.map((row) => (
              <li key={row.employeeId}>
                <Link className="fw-fs-person-l is-full" href={structureHref(model.path, { person: row.employeeId })}>
                  <PeoplePicture source={sourceOfPicture(row.name, row.picture, 'person')} size="sm" nameBeside />
                  <span className="fw-fs-person-n">{row.name}</span>
                  {roleShown(row, locale) ? <span className="fw-fs-ptag">{roleShown(row, locale)}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
      {record.takesOrders ? (
        <Section
          id="work-now"
          title={t('work.nowTitle')}
          icon={<Factory size={16} aria-hidden />}
          tone="orange"
          count={open || null}
          answer={
            <>
              {/* owr-s3-fin2 (audit row 11; org.js:140): "N orders · N baskets in work · N late" — the Teams board's own figures, none
                  for a team below the smallest group (worker privacy) */}
              <b>{t('work.ordersN', { count: open })}</b>
              {figures ? (
                <>
                  {` · ${t('work.basketsInWork', { count: figures.inWork })}`}
                  {figures.late ? (
                    <>
                      {' · '}
                      <b>{t('work.lateN', { count: figures.late })}</b>
                    </>
                  ) : null}
                  {'.'}
                </>
              ) : (
                <>
                  {'.'}
                  {(record.load ? record.load.inWork === null : own < 3) ? ` ${t('work.small')}` : null}
                </>
              )}
            </>
          }
          buttons={[
            <Button key="teams" size="sm" asChild><Link href={`${model.prefix}/production/teams`}><Users size={14} aria-hidden />{t('work.openTeams')}</Link></Button>,
            ...(open ? [<Button key="orders" size="sm" asChild><Link href={structureHref(model.path, { unit: record.id, tab: 'work' })}><ShoppingBag size={14} aria-hidden />{t('work.itsOrders')}</Link></Button>] : []),
          ]}
        >
          {null}
        </Section>
      ) : (
        <Section id="under" title={t('overview.under')} icon={<Route size={16} aria-hidden />} tone={node?.children.length ? 'blue' : 'slate'} count={node?.children.length || null} answer={node?.children.length ? undefined : t('overview.noneUnder')} buttons={model.manage ? [<Button key="new" size="sm" onClick={() => actions?.onNewUnit()}><Plus size={14} aria-hidden />{t('head.newUnit')}</Button>] : []}>
          {node?.children.length ? (
            <ul className="fw-fs-chain">
              {node.children.map((kid) => (
                <li key={kid.unit.id}>
                  <Link className="fw-fs-chain-l" href={structureHref(model.path, { unit: kid.unit.id })}>
                    <PeoplePicture source={sourceOfPicture(kid.unit.name, kid.unit.picture, 'team')} nameBeside />
                    <span className="fw-fs-card-t">
                      <span className="fw-fs-card-name">{kid.unit.name}</span>
                      <span className="fw-fs-card-sub">{[kid.unit.takesOrders ? t('unit.team') : kid.unit.kindWord, kid.unit.leader ? kid.unit.leader.name : t('unit.noLeaderLower'), t('head.people', { count: kid.total })].filter(Boolean).join(' · ')}</span>
                    </span>
                    <ChevronRight size={16} aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      )}
    </>
  )
}

function PeopleTab({ model, record, actions }: { model: UnitProfileModel; record: UnitRecord; actions?: UnitProfileActions }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const locale = useLocale()
  const node = model.node
  const own = record.members.length
  const total = node?.total ?? own
  const under = node ? node.children.flatMap(function walk(kid: UnitNode): UnitNode[] { return [kid, ...kid.children.flatMap(walk)] }) : []
  const rows = [...record.members].sort((a, b) => Number(b.isLeader) - Number(a.isLeader))
  return (
    <>
      <div className="fw-fs-ans t-violet">
        <span className="fw-fs-ans-i" aria-hidden>
          <Users size={17} />
        </span>
        <p className="fw-fs-ans-p">
          <b>{t('head.people', { count: total })}</b>
          {under.length ? ` · ${t('people.split', { own, under: total - own })}` : null}
          {'.'}
        </p>
        {model.addPerson ? (
          <span className="fw-fs-ans-c">
            <Button size="sm" onClick={() => actions?.onAddPerson()}>
              <Plus size={14} aria-hidden />
              {t('head.addPerson')}
            </Button>
          </span>
        ) : null}
      </div>
      <Section id="people-tab" title={t('people.inThis')} icon={<Users size={16} aria-hidden />} tone="violet" count={own || null} answer={own ? undefined : t('people.nobodyHere')}>
        {own ? (
          <ul className="fw-fs-ptable">
            <li className="fw-fs-prow is-head" aria-hidden>
              <span>{t('people.person')}</span>
              <span>{t('people.role')}</span>
              <span>{t('person.canWorkIn')}</span>
              <span>{t('people.loan')}</span>
              <span />
            </li>
            {rows.map((row) => (
              <li key={row.employeeId} className="fw-fs-prow">
                <Link className="fw-fs-prow-l" href={structureHref(model.path, { person: row.employeeId })}>
                  <PeoplePicture source={sourceOfPicture(row.name, row.picture, 'person')} nameBeside />
                  <b>{row.name}</b>
                </Link>
                <span className="fw-fs-prow-r">
                  {roleShown(row, locale) ?? '—'}
                  {row.isLeader ? <span className="fw-fs-ptag">{t('unit.leadsThis')}</span> : null}
                </span>
                <span className="fw-fs-prow-r" data-l={t('person.canWorkIn')}>
                  {/* owr-s3-fin1 (org.js:143 `stageChip(i, { short:true })`): a department chip each (the cell's gap between them); none: "—" */}
                  {model.canWorkIn?.get(row.employeeId)?.length ? model.canWorkIn.get(row.employeeId)!.map((dept) => <DeptChip key={dept.id ?? dept.no} dept={dept} />) : <span className="fw-fs-card-sub">—</span>}
                </span>
                <span className="fw-fs-prow-r" data-l={t('people.loan')}>
                  {model.loans?.get(row.employeeId) ? (
                    <Tag tone="info">{t('people.onLoanUntil', { team: model.loans.get(row.employeeId)!.to, date: formatDate(model.loans.get(row.employeeId)!.until, { locale }) })}</Tag>
                  ) : (
                    <span className="fw-fs-card-sub">—</span>
                  )}
                </span>
                {model.people ? (
                  <span className="fw-fs-unit-acts">
                    {row.isLeader ? null : (
                      <Button size="sm" onClick={() => actions?.onMakeLeader(row.employeeId)}>
                        <UserCheck size={14} aria-hidden />
                        {t('person.makeLeader')}
                      </Button>
                    )}
                    <Button size="sm" onClick={() => actions?.onMovePerson(row.employeeId)}>
                      <ArrowRightLeft size={14} aria-hidden />
                      {t('profile.move')}
                    </Button>
                  </span>
                ) : (
                  <span />
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
      {under.length ? (
        <Section id="people-under" title={t('people.inUnder')} icon={<Route size={16} aria-hidden />} tone="blue" count={under.length}>
          <ul className="fw-fs-chain">
            {under.map((kid) => (
              <li key={kid.unit.id} className="fw-fs-underrow">
                <PeoplePicture source={sourceOfPicture(kid.unit.name, kid.unit.picture, 'team')} size="sm" nameBeside />
                <span className="fw-fs-underrow-t">
                  <b>{kid.unit.name}</b> <small>· {kid.unit.takesOrders ? t('unit.team') : (kid.unit.kindWord ?? t('unit.unit'))}</small>
                </span>
                <span className="fw-fs-faces">
                  {kid.here.slice(0, 6).map((row) => (
                    <Link key={row.employeeId} className="fw-fs-person-l" href={structureHref(model.path, { person: row.employeeId })} title={[row.name, roleShown(row, locale)].filter(Boolean).join(' · ')} aria-label={[row.name, roleShown(row, locale)].filter(Boolean).join(' · ')}>
                      <PeoplePicture source={sourceOfPicture(row.name, row.picture, 'person')} size="sm" nameBeside />
                    </Link>
                  ))}
                </span>
                <Button size="sm" asChild>
                  <Link href={structureHref(model.path, { unit: kid.unit.id, tab: 'people' })}>{t('people.open')}</Link>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  )
}

const isLife = (state: string): state is OrderLife => (ORDER_LIFE as readonly string[]).includes(state)

/**
 * owr-s3-fin3 (org.js:150 → teams.js:55 teamWords): one team → its name; several sharing the baskets → "A: N baskets · B: N baskets";
 * several together → "A + B together · A is in charge".
 */
function teamWordsOf(t: (key: string, params?: Record<string, string | number>) => string, teams: readonly { readonly name: string; readonly inCharge: boolean; readonly share: number | null }[]): string | null {
  if (teams.length === 0) return null
  if (teams.length === 1) return teams[0]!.name
  if (teams.some((team) => team.share !== null)) return teams.map((team) => t('work.teamShare', { team: team.name, count: team.share ?? 0 })).join(' · ')
  return t('work.together', { teams: teams.map((team) => team.name).join(' + '), team: (teams.find((team) => team.inCharge) ?? teams[0]!).name })
}

function WorkTab({ model, record }: { model: UnitProfileModel; record: UnitRecord }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const cells = useCellWords()
  const open = record.work.filter((order) => !['SHIPPED', 'DELIVERED', 'WITHDRAWN'].includes(order.state))
  const before = record.work.filter((order) => ['SHIPPED', 'DELIVERED', 'WITHDRAWN'].includes(order.state))
  const list = (orders: UnitRecord['work']) => (
    <ul className="fw-fs-chain">
      {orders.map((order) => {
        // owr-s3-fin3 (finish audit row 12; org.js:150 card): the order's picture, "number · subject", "customer · its life (in production:
        // the department it is in) · its teams", and the red Late flag
        const life = isLife(order.state) ? lifeChipOf({ life: order.state, note: null }).word : null
        const lifeWords = life ? `${cells.life(life.key, life.params)}${order.state === 'IN_PRODUCTION' && order.now ? ` · ${order.now}` : ''}` : null
        const sub = order.customerName !== undefined ? [order.customerName || order.customerCode, lifeWords, teamWordsOf(t, order.teams ?? [])].filter(Boolean).join(' · ') : order.customerCode
        return (
          <li key={order.orderId}>
            <Link className="fw-fs-chain-l" href={`${model.prefix}/sales/orders/${encodeURIComponent(order.orderId)}?tab=production`}>
              <RecordPicture source="order" recordId={order.orderId} number={order.number} size="line" read={model.readPictures ?? null} />
              <span className="fw-fs-card-t">
                <span className="fw-fs-card-name">{[order.number, order.subject].filter(Boolean).join(' · ')}</span>
                <span className="fw-fs-card-sub">{sub}</span>
              </span>
              {order.customerName === undefined && isLife(order.state) ? <StateChip life={order.state} /> : null}
              {order.late ? (
                <Tag tone="danger" className={chipClassOf('danger')}>
                  <Clock size={12} aria-hidden /> {t('work.late')}
                </Tag>
              ) : null}
              <ChevronRight size={16} aria-hidden />
            </Link>
          </li>
        )
      })}
    </ul>
  )
  return (
    <>
      <Section id="work-now" title={t('work.now')} icon={<ShoppingBag size={16} aria-hidden />} tone="orange" count={open.length || null} answer={open.length ? undefined : t(record.takesOrders ? 'work.noneTeam' : 'work.noneUnit')} buttons={[<Button key="teams" size="sm" asChild><Link href={`${model.prefix}/production/teams`}><Users size={14} aria-hidden />{t('work.openTeams')}</Link></Button>]}>
        {open.length ? list(open) : <Quiet>{t(record.takesOrders ? 'work.noneTeam' : 'work.noneUnit')}</Quiet>}
      </Section>
      {before.length ? (
        <Section id="work-before" title={t('work.before')} icon={<History size={16} aria-hidden />} tone="slate" count={before.length}>
          {list(before)}
        </Section>
      ) : null}
    </>
  )
}

export function HistoryList({ history }: { history: UnitProfileModel['history'] }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const locale = useLocale()
  return (
    <Section id="history" title={t('history.title')} icon={<History size={16} aria-hidden />} tone="blue" count={history.rows?.length || null} answer={history.rows && history.rows.length === 0 ? t('history.none') : undefined} info={t('history.info')}>
      {history.problem ? (
        <Quiet>{t(history.problem)}</Quiet>
      ) : !history.rows ? (
        <Skeleton height={48} />
      ) : history.rows.length === 0 ? null : (
        <ul className="fw-fs-hist">
          {history.rows.map((row, index) => (
            <li key={`${row.at}-${index}`} className="fw-fs-hist-row">
              <History size={16} aria-hidden className="fw-fs-hist-i" />
              <span className="fw-fs-hist-w">{(locale === 'it' && row.wordsIt) || row.words}</span>
              <span className="fw-fs-card-sub">{[(locale === 'it' && row.whoIt) || row.who, formatDateTime(row.at, { locale })].join(' · ')}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
