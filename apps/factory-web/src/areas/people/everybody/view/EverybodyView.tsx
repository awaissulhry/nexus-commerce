'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import { AlertTriangle, Check, IdCard, Lock, Mail, MoreHorizontal, Plus, Printer, RotateCcw, Users } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, useNarrow, type MenuItemDef } from '@nexus/ui/components'
import { Button, FilterChip, Input, Skeleton, Tag } from '@nexus/ui/primitives'
import type { PersonAct } from '@nexus/factory-domain/people/everybody/rules'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { formatDate, formatDateTime, formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { StepUp } from '../../../admin/shared/view/parts'
import type { Person } from '../api'
import { addedGroups, hrefs, KEEPER, nameIn, NS, SAID_BY_CHIPS, SHOWS, STATE_TONE } from '../model'
import { BadgePapers } from './BadgePapers'
import { Dialogs } from './dialogs'
import type { EverybodyModel, OnAction } from './model'
import { PeopleTabs } from './PeopleTabs'
import { PersonSide } from './PersonSide'
import { useRoleOf } from './role'
import '../everybody.css'

/**
 * People › Everybody: one row for one person, office and floor together. The row says how the person signs in, what is missing, and has the
 * button that repairs it; a press on the name opens the side with everything of the day. View only.
 */
export function EverybodyView({ model, onAction }: { readonly model: EverybodyModel; readonly onAction: OnAction }) {
  const t = useT(NS)
  const locale = useLocale()
  const narrow = useNarrow()
  const { all } = model
  const open = model.people.find((person) => person.key === model.openKey) ?? all?.people.find((person) => person.key === model.openKey) ?? null
  const to = hrefs(model.prefix)
  const more: MenuItemDef[] = [
    ...(model.register ? [{ id: 'register', label: t('more.register'), description: t('more.registerSub'), href: to.register }, { id: 'teams', label: t('more.teams'), href: to.teams }] : []),
    ...(all?.mayAdd.records ? [{ id: 'import', label: t('more.import'), href: to.importList }] : []),
    // The way back of "Add people…" for the whole day, not only while its notice stands.
    ...addedGroups(all?.people ?? []).slice(0, 3).map((group) => ({ id: `added-${group.at}`, label: t('more.takeBack', { count: group.people.length, time: formatTime(group.at, { locale, timeZone: model.timeZone }) }), onSelect: () => onAction({ type: 'dialog', dialog: { kind: 'takeBack', at: group.at, people: group.people } }) })),
  ]
  const side = open ? <PersonSide person={open} model={model} onAction={onAction} /> : null
  return (
    <div className="fw-ev">
      <div className="fw-ev-top">
        <PeopleTabs on="everybody" prefix={model.prefix} byCustomer={model.byCustomer} count={all?.counts.all ?? null} />
        <div className="fw-ev-acts">
          {all && (all.mayAdd.floor || all.people.some((person) => person.may.badge)) ? (
            <Button onClick={() => onAction({ type: 'start', start: 'badges' })}>
              <Printer size={14} aria-hidden /> {t('printBadges')}
            </Button>
          ) : null}
          {all && (all.mayAdd.records || all.mayAdd.floor || all.mayAdd.office) ? (
            <Button variant="primary" onClick={() => onAction({ type: 'start', start: 'add' })}>
              <Plus size={14} aria-hidden /> {t('addPeople')}
            </Button>
          ) : null}
          {more.length > 0 ? <Menu items={more} align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('more.label') }} /> : null}
        </div>
      </div>

      {model.problem ? (
        <Banner tone="danger" title={t(model.problem)} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('retry')}</Button>} />
      ) : null}
      {all && !all.complete ? <Banner tone="info" title={t('incomplete')} /> : null}

      <Card>
        <div className="fw-ev-bar">
          <div className="fw-ev-chips" role="group" aria-label={t('show.label')}>
            <span className="fw-ev-hint">{t('show.label')}</span>
            {SHOWS.map((show) => (
              <FilterChip key={show} size="md" pressed={model.show === show && model.query === ''} onClick={() => onAction({ type: 'show', show })}>
                {t(`show.${show}`)} {all ? all.counts[show] : ''}
              </FilterChip>
            ))}
          </div>
          <Input type="search" value={model.query} placeholder={t('search')} aria-label={t('search')} onChange={(event) => onAction({ type: 'query', text: event.target.value })} />
        </div>
        <div className="fw-ev-split" data-open={open !== null && !narrow}>
          <div className="fw-ev-list">
            {all === null ? (
              model.problem ? null : <Skeleton height={320} />
            ) : model.people.length === 0 ? (
              <Nobody model={model} onAction={onAction} />
            ) : (
              <ul className="fw-ev-rows" aria-label={t('list')}>
                <li className="fw-ev-heads" aria-hidden="true">
                  <span>{t('col.name')}</span>
                  <span>{t('col.team')}</span>
                  <span>{t('col.ways')}</span>
                  <span>{t('col.state')}</span>
                  <span />
                </li>
                {model.people.map((person) => (
                  <Row key={person.key} person={person} model={model} onAction={onAction} />
                ))}
              </ul>
            )}
          </div>
          {side && !narrow ? <aside className="fw-ev-side" aria-label={open!.name}>{side}</aside> : null}
        </div>
      </Card>

      {side && narrow ? (
        <Modal open onClose={() => onAction({ type: 'open', key: null })} title={open!.name} size="sm" sheet>
          {side}
        </Modal>
      ) : null}
      <Dialogs model={model} onAction={onAction} />
      {model.papers ? <BadgePapers papers={model.papers.badges} locale={model.papers.locale} signs={model.papers.signs} onClose={() => onAction({ type: 'closePapers' })} /> : null}
      <StepUp model={model.stepUp} onSubmit={(code) => onAction({ type: 'code', code })} onClose={() => onAction({ type: 'cancelCode' })} />
    </div>
  )
}

function Nobody({ model, onAction }: { readonly model: EverybodyModel; readonly onAction: OnAction }) {
  const t = useT(NS)
  if (model.query !== '') return <EmptyState icon={<Users size={24} aria-hidden />} title={t('empty.search', { text: model.query })} />
  if (model.show !== 'all') return <EmptyState icon={<Users size={24} aria-hidden />} title={t(`empty.${model.show}`)} />
  const mayAdd = model.all?.mayAdd
  return (
    <EmptyState
      icon={<Users size={24} aria-hidden />}
      title={t('empty.all')}
      action={mayAdd && (mayAdd.records || mayAdd.floor || mayAdd.office) ? <Button variant="primary" onClick={() => onAction({ type: 'start', start: 'add' })}>{t('addPeople')}</Button> : undefined}
    />
  )
}

function Row({ person, model, onAction }: { readonly person: Person; readonly model: EverybodyModel; readonly onAction: OnAction }) {
  const t = useT(NS)
  const locale = useLocale()
  const roleOf = useRoleOf()
  const to = hrefs(model.prefix)
  const open = () => onAction({ type: 'open', key: person.key })
  const place = { locale, timeZone: model.timeZone }
  const rest = person.needs.filter((need) => !SAID_BY_CHIPS.includes(need))
  return (
    <li className="fw-ev-row" data-on={person.key === model.openKey}>
      <button type="button" className="fw-ev-who" onClick={open} aria-expanded={person.key === model.openKey}>
        <PeoplePicture source={{ name: person.name }} size="sm" nameBeside />
        <span className="fw-ev-two">
          <strong>{person.name}</strong>
          <span className="fw-ev-hint">{roleOf(person)}</span>
        </span>
      </button>
      <span className="fw-ev-two fw-ev-team">
        {person.team ? <Link href={to.team(person.team.id)}>{person.team.name}</Link> : person.departments[0] ? <button type="button" className="fw-ev-plain" onClick={open}>{person.departments.map((row) => nameIn(row, locale)).join(' · ')}</button> : <span className="fw-ev-hint">{person.floor || !person.office ? t('noTeam') : t('role.office')}</span>}
        {rest.map((need) => (
          <button key={need} type="button" className="fw-ev-plain fw-ev-warn" onClick={open}>
            {t(`need.${need}`)}
          </button>
        ))}
      </span>
      <Ways person={person} onOpen={open} />
      <span className="fw-ev-two">
        <button type="button" className="fw-ev-plain" onClick={open}>
          <Tag tone={STATE_TONE[person.state]}>
            {person.state === 'WORKS' ? <Check size={12} aria-hidden /> : null} {t(person.leaving && person.leaving.lastWorkingDay < (model.all?.today ?? '') ? 'state.LEAVES_PAST' : `state.${person.state}`, { day: person.leaving ? formatDate(`${person.leaving.lastWorkingDay}T12:00:00Z`, place) : person.since ? formatDate(`${person.since}T12:00:00Z`, place) : '' })}
          </Tag>
        </button>
        <span className="fw-ev-hint">
          {person.leftOn
            ? t('last.left', { day: formatDate(`${person.leftOn}T12:00:00Z`, place) })
            : person.lastIn.now
              ? t('last.now')
              : person.lastIn.at
                ? t('last.at', { when: formatDateTime(person.lastIn.at, place) })
                : person.floor && !person.floor.everIn
                  ? t('last.never')
                  : person.lastIn.shown && person.office && person.state !== 'CLOSED'
                    ? t('last.never')
                    : ''}
        </span>
      </span>
      <span className="fw-ev-row-acts">
        <RowAct person={person} onAction={onAction} />
        <RowMenu person={person} model={model} onAction={onAction} />
      </span>
    </li>
  )
}

/** "Signs in with": each way as a chip that says when it does not work. */
function Ways({ person, onOpen }: { readonly person: Person; readonly onOpen: () => void }) {
  const t = useT(NS)
  const { floor, office } = person
  const chips: { readonly id: string; readonly icon: typeof IdCard; readonly text: string; readonly bad: boolean }[] = []
  if (floor?.active) {
    chips.push(floor.badge ? { id: 'badge', icon: IdCard, text: t(person.needs.includes('BADGE_OLD') ? 'way.badgeOld' : 'way.badge'), bad: person.needs.includes('BADGE_OLD') } : { id: 'badge', icon: AlertTriangle, text: t('way.noBadge'), bad: true })
    if (floor.lockedUntil) chips.push({ id: 'pin', icon: Lock, text: t('way.pinLocked'), bad: true })
    else if (floor.pin === 'CHOSEN') chips.push({ id: 'pin', icon: Lock, text: t('way.pin'), bad: false })
    else if (floor.pin === 'OFFICE') chips.push({ id: 'pin', icon: Lock, text: t('way.pinOffice'), bad: false })
    else if (person.needs.includes('PIN')) chips.push({ id: 'pin', icon: AlertTriangle, text: t('way.noPin'), bad: true })
  }
  if (office && office.status !== 'DEACTIVATED') chips.push({ id: 'office', icon: Mail, text: t(office.status === 'SUSPENDED' ? 'way.officePaused' : 'way.office'), bad: false })
  return (
    <span className="fw-ev-ways">
      {chips.length === 0 ? <span className="fw-ev-hint">{t(floor || office ? 'way.closed' : 'way.none')}</span> : null}
      {chips.map((chip) => (
        <button key={chip.id} type="button" className="fw-ev-plain" onClick={onOpen}>
          <Tag tone={chip.bad ? 'warning' : 'neutral'}>
            <chip.icon size={12} aria-hidden /> {chip.text}
          </Tag>
        </button>
      ))}
    </span>
  )
}

const ASK: Partial<Record<PersonAct, 'badge' | 'pin' | 'giveFloor' | 'record' | 'departments' | 'comeBack'>> = {
  NEW_PIN: 'pin',
  NEW_BADGE: 'badge',
  PRINT_AGAIN: 'badge',
  GIVE_SIGN_IN: 'giveFloor',
  MAKE_RECORD: 'record',
  SET_SKILL: 'departments',
  CAME_BACK: 'comeBack',
}

/** The row's own button, or who has to press it. */
function RowAct({ person, onAction }: { readonly person: Person; readonly onAction: OnAction }) {
  const t = useT(NS)
  const { act } = person
  if (act === null) {
    if (person.waitsFor === null) return null
    const keeper = person.waitsFor === 'OPEN_AGAIN' && !person.floor ? 'logins' : KEEPER[person.waitsFor]
    return <span className="fw-ev-hint fw-ev-waits">{t(`waits.${keeper}`)}</span>
  }
  const ask = ASK[act]
  const press = () => {
    if (ask) return onAction({ type: 'ask', ask, person })
    if (act === 'STAYS') return onAction({ type: 'now', now: 'stays', person })
    if (act === 'SEND_AGAIN') return onAction({ type: 'now', now: 'sendAgain', person })
    if (act === 'CLOSE_OFFICE') return onAction({ type: 'now', now: 'closeOffice', person })
    // The floor sign-in first, when it is the one that is off; else the office login.
    if (person.floor && !person.floor.active) return onAction({ type: 'now', now: 'openFloor', person })
    return onAction(person.office?.status === 'SUSPENDED' ? { type: 'now', now: 'openOffice', person } : { type: 'dialog', dialog: { kind: 'openLogin', person } })
  }
  return (
    <Button size="sm" variant={act === 'CLOSE_OFFICE' || person.needs[0] === 'PIN_LOCKED' ? 'primary' : 'secondary'} onClick={press}>
      {act === 'OPEN_AGAIN' || act === 'CAME_BACK' ? <RotateCcw size={14} aria-hidden /> : null} {t(`act.${act}`)}
    </Button>
  )
}

function RowMenu({ person, model, onAction }: { readonly person: Person; readonly model: EverybodyModel; readonly onAction: OnAction }) {
  const t = useT(NS)
  const to = hrefs(model.prefix)
  const items = useMemo<MenuItemDef[]>(() => {
    const { may, floor, office } = person
    const ask = (kind: Extract<Parameters<OnAction>[0], { type: 'ask' }>['ask']) => () => onAction({ type: 'ask', ask: kind, person })
    const now = (kind: Extract<Parameters<OnAction>[0], { type: 'now' }>['now']) => () => onAction({ type: 'now', now: kind, person })
    return [
      ...(may.badge ? [{ id: 'badge', label: t('act.NEW_BADGE'), onSelect: ask('badge') }] : []),
      ...(may.pin ? [{ id: 'pin', label: t('act.NEW_PIN'), onSelect: ask('pin') }] : []),
      ...(may.team ? [{ id: 'team', label: t('side.teamChange'), onSelect: ask('team') }] : []),
      ...(may.giveFloor ? [{ id: 'floor', label: t('side.giveFloor'), onSelect: ask('giveFloor') }] : []),
      ...(may.giveOffice ? [{ id: 'office', label: t('side.giveOffice'), onSelect: ask('giveOffice') }] : []),
      ...(may.newPhone ? [{ id: 'phone', label: t('side.newPhone'), description: t('side.newPhoneSub'), onSelect: ask('newPhone') }] : []),
      ...(may.pause && floor?.active ? [{ id: 'pause', label: t('side.pauseFloor'), description: t('side.pauseSub'), onSelect: now('pauseFloor') }] : []),
      ...(may.pause && office?.status === 'ACTIVE' ? [{ id: 'pauseOffice', label: t('side.pauseOffice'), description: t('side.pauseSub'), onSelect: now('pauseOffice') }] : []),
      ...(may.leaves ? [{ id: 'leaves', label: t('side.leaves'), description: t('side.leavesSub'), onSelect: ask('leaves') }] : []),
      ...(may.comeBack ? [{ id: 'back', label: t('act.CAME_BACK'), onSelect: ask('comeBack') }] : []),
      ...(person.employeeId ? [{ id: 'page', label: t('side.page'), href: to.record(person.employeeId) }] : floor ? [{ id: 'page', label: t('side.page'), href: to.worker(floor.workerId) }] : office && office.email !== null ? [{ id: 'page', label: t('side.page'), href: to.login(office.userId) }] : []),
    ]
  }, [person, to, t, onAction])
  if (items.length === 0) return null
  return <Menu items={items} align="right" label={<MoreHorizontal size={14} aria-hidden />} triggerProps={{ 'aria-label': t('rowMore', { name: person.name }) }} />
}
