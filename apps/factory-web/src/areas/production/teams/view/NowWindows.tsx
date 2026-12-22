'use client'

import { useState } from 'react'
import { ArrowRightLeft, Hand, Users } from 'lucide-react'
import { Banner, EmptyState } from '@nexus/ui/components'
import { Button, Select, Tag } from '@nexus/ui/primitives'
import { formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { Translate } from '../../../../lib/i18n/messages'
import type { Department } from '../../../../lib/department/model'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { basketNameOf } from '../../../../lib/production/basket-name'
import { lateKeyOf } from '../../../../lib/production/late'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { TeamFace } from '../api'
import type { PersonNow, TeamsNow, Waiting } from '../now-api'
import { choicesOf, givesOf, TEAMS_NOW_NS, waitingFor, type ShareRow } from '../now-model'

/**
 * The Teams page's three small windows: a basket for one person (one press on a basket is the act), "Share out…" (every person with nothing in
 * hand, with a basket proposed; one press gives them all), and a team for one order (one press on a team is the act). Layout only.
 */

const day = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`

/** "Race jacket · SO-0101 · waits since 08:40 · of team Two" */
function basketLine(basket: Waiting, person: Pick<PersonNow, 'teamIds'> | null, now: string, t: Translate, locale: 'en' | 'it'): string {
  const since = basket.since === null ? null : basket.since.slice(0, 10) === now.slice(0, 10) ? t('give.since', { time: formatTime(basket.since, { locale }) }) : t('give.sinceDay', { day: day(basket.since) })
  const other = basket.teams.length > 0 && !basket.teams.some((team) => person?.teamIds.includes(team.id)) ? t('give.ofTeam', { name: basket.teams[0]!.name }) : null
  return [basket.label, basket.number, since, other].filter(Boolean).join(' · ')
}

function DayTag({ basket }: { readonly basket: Waiting }) {
  const t = useT(TEAMS_NOW_NS)
  if (basket.first) return <Tag tone="info">{t('give.first')}</Tag>
  if (basket.late) return <Tag tone={basket.late.why === 'DAY_OVER' ? 'danger' : 'warning'}>{t(lateKeyOf('late', basket.late), { count: basket.late.days })}</Tag>
  return basket.due ? <Tag tone="neutral">{day(basket.due)}</Tag> : null
}

export function GivePersonWindow({ person, now, departments, busy, problem, onGive, onClose }: { readonly person: PersonNow; readonly now: TeamsNow; readonly departments: ReadonlyMap<string, Department>; readonly busy: boolean; readonly problem: string | null; readonly onGive: (basket: Waiting) => void; readonly onClose: () => void }) {
  const t = useT(TEAMS_NOW_NS)
  const locale = useLocale()
  const [all, setAll] = useState(false)
  const { here, rest } = waitingFor(now, person)
  const shown = all || here.length === 0 ? [...here, ...rest] : here
  const places = person.departmentIds.flatMap((id) => (departments.get(id) ? [departments.get(id)!.shortName] : []))
  return (
    <WindowShell open onClose={onClose} icon={Hand} tone="violet" width={520} title={t('give.title', { name: person.name })} subtitle={here.length > 0 && places.length > 0 ? t('give.line', { places: places.join(', ') }) : t('give.lineAll')} closeHeld={busy ? t('busy') : null}>
      {problem ? <Banner tone="danger" title={problem} /> : null}
      {shown.length === 0 ? <EmptyState title={t('give.none')} description={t('give.noneLine')} /> : null}
      <ul className="fw-tm-choices">
        {shown.map((basket) => (
          <li key={basket.bundleId}>
            <button type="button" className="fw-tm-choice" disabled={busy} onClick={() => onGive(basket)}>
              <span className="fw-tm-col-t">
                <b>
                  <bdi>{basketNameOf(basket.code)}</bdi>
                  {basket.size ? ` · ${t('give.size', { size: basket.size })}` : null}
                </b>
                <span className="fw-tm-col-sub">{basketLine(basket, person, now.asOf, t, locale)}</span>
              </span>
              <DayTag basket={basket} />
            </button>
          </li>
        ))}
      </ul>
      {!all && here.length > 0 && rest.length > 0 ? (
        <Button variant="link" size="sm" onClick={() => setAll(true)}>
          {t('give.showAll', { count: rest.length })}
        </Button>
      ) : null}
    </WindowShell>
  )
}

export function ShareOutWindow({ rows, now, busy, problem, onRow, onShare, onClose }: { readonly rows: readonly ShareRow[]; readonly now: TeamsNow; readonly busy: boolean; readonly problem: string | null; readonly onRow: (workerId: string, bundleId: string | null) => void; readonly onShare: () => void; readonly onClose: () => void }) {
  const t = useT(TEAMS_NOW_NS)
  const locale = useLocale()
  const count = givesOf(rows).length
  return (
    <WindowShell
      open
      onClose={onClose}
      icon={ArrowRightLeft}
      tone="violet"
      width={640}
      title={t('share.title')}
      subtitle={t('share.line')}
      closeHeld={busy ? t('busy') : null}
      act={{ words: t('share.act', { count }), onAct: onShare, busy, held: count === 0 ? t('share.pickOne') : null }}
    >
      {problem ? <Banner tone="danger" title={problem} /> : null}
      <ul className="fw-tm-choices">
        {rows.map((row) => {
          const basket = now.waiting.find((one) => one.bundleId === row.bundleId) ?? null
          const id = `fw-tm-share-${row.person.workerId}`
          return (
            <li key={row.person.workerId} className="fw-tm-share" data-stopped={row.stopped ? true : undefined}>
              <PeoplePicture source={{ name: row.person.name, who: 'person' }} size="sm" nameBeside />
              <label htmlFor={id} className="fw-tm-col-t">
                <b>
                  <bdi>{row.person.name}</bdi>
                </b>
                <span className="fw-tm-col-sub">{row.stopped ? row.stopped.words[locale === 'it' ? 'it' : 'en'] : basket ? basketLine(basket, row.person, now.asOf, t, locale) : t('share.nothing')}</span>
              </label>
              <Select id={id} size="sm" value={row.bundleId ?? ''} disabled={busy} onChange={(event) => onRow(row.person.workerId, event.target.value || null)}>
                <option value="">{t('share.none')}</option>
                {choicesOf(now, row).map((one) => (
                  <option key={one.bundleId} value={one.bundleId}>
                    {[basketNameOf(one.code), one.size, one.label].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </Select>
            </li>
          )
        })}
      </ul>
    </WindowShell>
  )
}

export interface TeamChoice {
  readonly team: TeamFace
  /** "3 of 8 baskets"; null: a small team shows no number. */
  readonly load: string | null
  readonly takesNewOrders: boolean
  readonly has: boolean
}

export function PickTeamWindow({ title, teams, busy, problem, onPick, onShare, onClose }: { readonly title: string; readonly teams: readonly TeamChoice[]; readonly busy: boolean; readonly problem: string | null; readonly onPick: (team: TeamFace) => void; /** Two teams or more on one order: the whole window. */ readonly onShare: () => void; readonly onClose: () => void }) {
  const t = useT(TEAMS_NOW_NS)
  return (
    <WindowShell
      open
      onClose={onClose}
      icon={Users}
      tone="violet"
      width={520}
      title={t('team.title', { order: title })}
      subtitle={t('team.line')}
      closeHeld={busy ? t('busy') : null}
      doors={
        <Button variant="link" size="sm" onClick={onShare}>
          {t('team.share')}
        </Button>
      }
    >
      {problem ? <Banner tone="danger" title={problem} /> : null}
      <ul className="fw-tm-choices">
        {teams.map((choice) => (
          <li key={choice.team.id}>
            <button type="button" className="fw-tm-choice" disabled={busy || choice.has} onClick={() => onPick(choice.team)}>
              <PeoplePicture source={sourceOfPicture(choice.team.name, choice.team.picture, 'team')} size="sm" nameBeside />
              <span className="fw-tm-col-t">
                <b>
                  <bdi>{choice.team.name}</bdi>
                </b>
                <span className="fw-tm-col-sub">{choice.team.leader ? t('team.leader', { name: choice.team.leader.name }) : t('team.noLeader')}</span>
              </span>
              {choice.has ? <Tag tone="success">{t('team.has')}</Tag> : !choice.takesNewOrders ? <Tag tone="warning">{t('team.noNew')}</Tag> : choice.load ? <Tag tone="neutral">{choice.load}</Tag> : null}
            </button>
          </li>
        ))}
      </ul>
    </WindowShell>
  )
}
