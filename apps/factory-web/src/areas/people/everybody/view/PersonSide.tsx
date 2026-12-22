'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Briefcase, CircleMinus, FileText, IdCard, Languages, Layers, Lock, Users, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { formatDate, formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { languageText } from '../../_shared/parts'
import type { Person } from '../api'
import { hrefs, nameIn, NS } from '../model'
import type { EverybodyModel, OnAction } from './model'
import { useRoleOf } from './role'

/** Everything of the day about one person, each line with its button: badge, PIN, office sign-in, team, language, letter, last day. */
export function PersonSide({ person, model, onAction }: { readonly person: Person; readonly model: EverybodyModel; readonly onAction: OnAction }) {
  const t = useT(NS)
  const words = useT('people')
  const locale = useLocale()
  const roleOf = useRoleOf()
  const place = { locale, timeZone: model.timeZone }
  const day = (value: string) => formatDate(value.length === 10 ? `${value}T12:00:00Z` : value, place)
  const to = hrefs(model.prefix)
  const { floor, office, may } = person
  const ask = (kind: Extract<Parameters<OnAction>[0], { type: 'ask' }>['ask']) => () => onAction({ type: 'ask', ask: kind, person })
  const now = (kind: Extract<Parameters<OnAction>[0], { type: 'now' }>['now']) => () => onAction({ type: 'now', now: kind, person })
  const button = (label: string, press: () => void) => (
    <Button size="sm" onClick={press}>
      {label}
    </Button>
  )
  const pinSaid = !floor ? '' : floor.lockedUntil ? t('side.pinLocked', { time: formatTime(floor.lockedUntil, place) }) : floor.pin === 'CHOSEN' ? (floor.pinChosen ? t(floor.pinChosen.tablet ? 'side.pinOwnAt' : 'side.pinOwnOn', { day: day(floor.pinChosen.at), time: formatTime(floor.pinChosen.at, place), tablet: floor.pinChosen.tablet ?? '' }) : t('side.pinOwn')) : floor.pin === 'OFFICE' ? t('side.pinOffice') : floor.pin === 'TO_CHOOSE' ? t('side.pinToChoose') : t(floor.signs ? 'side.pinToTell' : 'side.pinNone')
  return (
    <div className="fw-ev-person">
      <header className="fw-ev-head">
        <PeoplePicture source={{ name: person.name }} size="lg" nameBeside />
        <span className="fw-ev-two">
          <strong className="fw-ev-name">{person.name}</strong>
          <span className="fw-ev-hint">{[roleOf(person), person.site?.name, person.since ? t('side.since', { day: day(person.since) }) : null].filter(Boolean).join(' · ')}</span>
        </span>
        <Button size="sm" variant="ghost" aria-label={t('close')} onClick={() => onAction({ type: 'open', key: null })}>
          <X size={16} aria-hidden />
        </Button>
      </header>

      {floor ? (
        <>
          <Line icon={<IdCard size={16} aria-hidden />} title={t('side.badge')} sub={!floor.active ? t('side.paused') : floor.badge ? t(person.needs.includes('BADGE_OLD') ? 'side.badgeOld' : 'side.badgeSince', { day: day(floor.badge.issuedAt) }) : t('side.badgeNone')}>
            {may.badge ? button(t('act.NEW_BADGE'), ask('badge')) : person.act === 'OPEN_AGAIN' && !floor.active ? button(t('act.OPEN_AGAIN'), now('openFloor')) : null}
          </Line>
          {floor.active ? (
            <Line icon={<Lock size={16} aria-hidden />} title={t('side.pin')} sub={pinSaid}>
              {may.pin ? button(t('act.NEW_PIN'), ask('pin')) : null}
            </Line>
          ) : null}
        </>
      ) : may.giveFloor ? (
        <Line icon={<IdCard size={16} aria-hidden />} title={t('side.badge')} sub={t('side.none')}>
          {button(t('side.give'), ask('giveFloor'))}
        </Line>
      ) : null}
      {floor?.self ? <p className="fw-ev-hint">{t('side.self')}</p> : null}

      <Line
        icon={<Briefcase size={16} aria-hidden />}
        title={t('side.office')}
        sub={!office ? t('side.none') : [t(`office.${office.status}`), office.email, office.codeApp === false && office.status === 'ACTIVE' ? t('side.noCodeApp') : null].filter(Boolean).join(' · ')}
      >
        {may.giveOffice ? button(t('side.give'), ask('giveOffice')) : null}
        {office && person.act === 'SEND_AGAIN' ? button(t('act.SEND_AGAIN'), now('sendAgain')) : null}
        {office && person.act === 'CLOSE_OFFICE' ? button(t('act.CLOSE_OFFICE'), now('closeOffice')) : null}
        {may.newPhone ? button(t('side.newPhone'), ask('newPhone')) : null}
        {office?.ownerOnly && office.status === 'ACTIVE' ? <span className="fw-ev-hint">{t('side.ownerOnly')}</span> : null}
        {office?.status === 'SUSPENDED' && model.all?.mayAdd.office && !office.self ? button(t('act.OPEN_AGAIN'), now('openOffice')) : null}
        {office?.status === 'DEACTIVATED' && model.all?.mayAdd.office && !office.self ? button(t('act.OPEN_AGAIN'), () => onAction({ type: 'dialog', dialog: { kind: 'openLogin', person } })) : null}
      </Line>

      {person.employeeId ? (
        <>
          <Line icon={<Users size={16} aria-hidden />} title={t('side.team')} sub={person.team ? <><Link href={to.team(person.team.id)}>{person.team.name}</Link>{person.leader ? ` ${t('side.with', { name: person.leader })}` : ''}</> : t('noTeam')}>
            {may.team ? button(t('side.change'), ask('team')) : null}
          </Line>
          <Line icon={<Layers size={16} aria-hidden />} title={t('side.departments')} sub={person.departments.length > 0 ? person.departments.map((row) => nameIn(row, locale)).join(' · ') : t('side.departmentsNone')}>
            {may.departments ? button(t('side.change'), ask('departments')) : null}
          </Line>
        </>
      ) : floor ? (
        <Line icon={<FileText size={16} aria-hidden />} title={t('side.record')} sub={t('side.recordNone')}>
          {person.act === 'MAKE_RECORD' || model.all?.mayAdd.records ? button(t('act.MAKE_RECORD'), ask('record')) : null}
        </Line>
      ) : null}

      {person.state !== 'LEFT' ? (
        <Line icon={<Languages size={16} aria-hidden />} title={t('side.language')} sub={languageText(words, person.locale)}>
          {may.language && (floor || person.employeeId) ? button(t('side.change'), ask('language')) : null}
        </Line>
      ) : null}
      {person.letter ? <Line icon={<FileText size={16} aria-hidden />} title={t('side.letter')} sub={t(`letter.${person.letter}`)} /> : null}

      {person.employeeId ? (
        <Line
          icon={<CircleMinus size={16} aria-hidden />}
          title={t(person.state === 'LEFT' ? 'side.left' : 'side.leavesTitle')}
          sub={person.leftOn ? t('last.left', { day: day(person.leftOn) }) : person.leaving ? t(person.leaving.openSteps > 0 && person.leaving.lastWorkingDay < (model.all?.today ?? '') ? 'side.leavingWaits' : 'side.leavingOn', { day: day(person.leaving.lastWorkingDay), count: person.leaving.openSteps }) : t('side.leavesHint')}
        >
          {may.leaves ? button(t('side.leaves'), ask('leaves')) : null}
          {person.act === 'STAYS' ? button(t('act.STAYS'), now('stays')) : null}
          {may.comeBack ? button(t('act.CAME_BACK'), ask('comeBack')) : null}
          {person.cameBack ? button(t('side.undoComeBack'), now('undoComeBack')) : null}
        </Line>
      ) : null}
      {person.otherSites > 0 ? <p className="fw-ev-hint">{t('side.otherSites', { count: person.otherSites })}</p> : null}

      <nav className="fw-ev-links" aria-label={t('side.more')}>
        {person.employeeId ? <Link href={to.record(person.employeeId)}>{t('side.page')}</Link> : null}
        {person.employeeId ? <Link href={to.history(person.employeeId)}>{t('side.changed')}</Link> : null}
        {floor && may.badge ? <Link href={to.worker(floor.workerId)}>{t('side.floorRights')}</Link> : null}
        {office && office.email !== null ? <Link href={to.login(office.userId)}>{t('side.officeRights')}</Link> : null}
      </nav>
    </div>
  )
}

function Line({ icon, title, sub, children }: { readonly icon: ReactNode; readonly title: string; readonly sub: ReactNode; readonly children?: ReactNode }) {
  return (
    <div className="fw-ev-line">
      <span className="fw-ev-line-icon">{icon}</span>
      <span className="fw-ev-two">
        <strong>{title}</strong>
        <span className="fw-ev-hint">{sub}</span>
      </span>
      <span className="fw-ev-line-acts">{children}</span>
    </div>
  )
}
