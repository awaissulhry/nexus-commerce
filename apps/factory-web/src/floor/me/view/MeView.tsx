'use client'

import type { ReactNode } from 'react'
import { CheckCheck, CircleCheck, History, Languages, Lightbulb, Lock, Maximize2, Play, TriangleAlert, UserCheck, UserRound, Users, Volume2, VolumeX, WifiOff } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentIconOf } from '../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../lib/department/model'
import { useT } from '../../../lib/i18n/provider'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import { TeamChip } from '../../../lib/people-picture/view/TeamChip'
import { HomeSection } from '../../basket/home/view/HomeSection'
import { FloorState } from '../../frame/view/FloorState'
import { TILE_ICON } from '../../home/view/HomeView'
import type { TileKey } from '../../model'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import type { FloorProfile, MyDayCounts } from '../api'
import { DAY_TILES, dayToneOf, netStripShown, type DayTile } from '../model'
import type { FloorDeviceSettings } from '../settings'
import '../../basket/help/help2.css'
import '../me.css'
import '../my-day.css'

/**
 * owb-fl8 step 4 — Floor › Me (design § 5zf B; P/floor.js floorMe), ONE short page. Nothing here is a person's score. The view fetches
 * nothing: Me.tsx reads and sends.
 * owb-fl-lm1 (look match; P/floor.js floorMe, css v2 `.ftoday`, `.fbtn2`, `.fset`) — in the prototype's order:
 *   me          my letters, my name, Worker / Team leader and this phone's department; my team and its leader; I can work in
 *   the net strip "Saved on this phone · 3 wait" (only while offline or while something waits)
 *   My day      three tiles (Started · Done · Problems) and "Only you see this." — owb-fl-lm8: each with today's number (counts only,
 *               the lead's settle 2026-11-28); ONE tap opens My day, behind the PIN (its money is never on this page)
 *   Settings    half tiles, two a row: Language (the frame's language: one tap) · Large words · Sound and vibration — the
 *               prototype's "Test: no network" is its own test switch, left out
 *   then        Tell the office · Change person; the phone's own jobs Me.tsx hands over (owb-fl-lm6: not Clock in & out — the
 *               prototype's Me has none; owb-fl-safety: Call for help and Report an incident, safety first)
 *   My record   what waits on this phone for the office (one tick here, two at the office) → the queue's page; none yet:
 *               "Nothing yet. Your scans show here."
 */

export type MeAction =
  | { readonly type: 'myday' }
  | { readonly type: 'tell' }
  | { readonly type: 'large' }
  | { readonly type: 'sound' }
  | { readonly type: 'record' }
  | { readonly type: 'person' }
  | { readonly type: 'language' }
  | { readonly type: 'job'; readonly key: TileKey }
  | { readonly type: 'retry' }

export interface MeModel {
  readonly name: string
  readonly role: 'LEADER' | 'WORKER'
  readonly profile: FloorProfile | null
  readonly state: 'loading' | 'ready' | 'failed'
  /** The departments I may work in. */
  readonly departments: readonly Department[]
  /** This phone's department now (the head's); null: none picked. */
  readonly department: Department | null
  /** The language spoken now, in its own words (the Language tile's value). */
  readonly languageName: string
  readonly settings: FloorDeviceSettings
  readonly online: boolean
  /** This person's actions saved on this phone and not yet recorded by the office. */
  readonly waiting: number
  /** This person's actions on this phone's record (the queue's page). */
  readonly recorded: number
  /** The phone's own jobs of today (Call for help, Report an incident, the leader's Line view). */
  readonly jobs: readonly TileKey[]
  /** owb-fl-lm8 (look row 14): My day's numbers (GET /floor/me/day: counts only, no money, no PIN); null: not known (yet, or a site of stations). */
  readonly day?: MyDayCounts | null
}

/** owb-fl-lm8: My day's tiles — the icon and the word of each (P/floor.js floorMe `day`; owb-fl-lm10 row 14: Problems wears the
 *  triangle, P `alert`, as the basket's Problem tile). */
const DAY_LOOK: Readonly<Record<DayTile, { readonly icon: ReactNode; readonly word: string }>> = {
  started: { icon: <Play aria-hidden />, word: 'me.started' },
  done: { icon: <CircleCheck aria-hidden />, word: 'me.done' },
  problems: { icon: <TriangleAlert aria-hidden />, word: 'me.problems' },
}

/** A settings tile: the icon, the word, its value under it (On / Off, a language). */
function SetTile({ icon, label, value, pressed, onPress, popup }: { icon: ReactNode; label: string; value: string; pressed?: boolean; onPress: () => void; popup?: boolean }) {
  return (
    <FloorButton size="lg" variant="secondary" className="fw-me-tile" icon={icon} aria-pressed={pressed} aria-haspopup={popup ? 'dialog' : undefined} onClick={onPress}>
      <span className="fw-me-tile-word">{label}</span>
      <span className="fw-me-val">{value}</span>
    </FloorButton>
  )
}

/**
 * owb-fl-lm12 row 14 (P/floor.js floorMe `.fstate t-<tone>`): a department as the Me card draws it — its icon and its ONE short name in
 * its tone, no number disc; the long name is the hint. ONE chip for this phone's department (beside Worker) and for "I can work in".
 */
function MeDeptChip({ dept }: { readonly dept: Department }) {
  const Icon = departmentIconOf(dept.icon)
  const long = dept.name.trim() !== '' && dept.name !== dept.shortName
  return (
    <span className={`fw-me-chip ${departmentToneClass(dept.tone)}`} data-dept="true" title={long ? dept.name : undefined}>
      {Icon ? <Icon aria-hidden /> : null}
      {dept.shortName}
    </span>
  )
}

export function MeView({ model, onAction }: { model: MeModel; onAction: (action: MeAction) => void }) {
  const t = useT('floor-help2')
  const tf = useT('floor')
  const send = (action: MeAction) => onAction(action)
  const { profile } = model
  const team = profile?.team ?? null
  const leaderName = profile?.leader?.name ?? null

  return (
    <div className="fw-floor-stack fw-me">
      <section className="fw-me-card" aria-labelledby="fw-me-name">
        <div className="fw-me-head">
          <span className="fw-me-face">
            <PeoplePicture source={{ name: model.name, who: 'person' }} size="lg" />
          </span>
          <div className="fw-me-who">
            <h2 id="fw-me-name" className="fw-me-name">
              <bdi>{model.name}</bdi>
            </h2>
            <div className="fw-me-chips">
              <span className="fw-me-chip">
                {model.role === 'LEADER' ? <UserCheck aria-hidden /> : <UserRound aria-hidden />}
                {t(model.role === 'LEADER' ? 'me.leaderRole' : 'me.workerRole')}
              </span>
              {model.department ? <MeDeptChip dept={model.department} /> : null}
            </div>
          </div>
        </div>
        {model.state === 'loading' ? <p className="fw-floor-muted">{t('me.loading')}</p> : null}
        {model.state === 'failed' ? (
          <FloorState tone="warning" icon={<WifiOff />} title={t('me.failed')}>
            <FloorButton variant="secondary" onClick={() => send({ type: 'retry' })}>
              {t('me.retry')}
            </FloorButton>
          </FloorState>
        ) : null}
        {model.state === 'ready' && (team || leaderName) ? (
          <div className="fw-me-chips">
            {team ? <TeamChip team={team} /> : null}
            {leaderName ? (
              <span className="fw-me-chip">
                <UserCheck aria-hidden />
                {t('me.leaderIs', { name: leaderName })}
              </span>
            ) : null}
          </div>
        ) : null}
        {model.state === 'ready' && !team ? <p className="fw-floor-muted">{t('me.noTeam')}</p> : null}
        {model.state === 'ready' && model.departments.length > 0 ? (
          <div className="fw-me-can">
            <h3 className="fw-me-can-head">{t('me.canWork')}</h3>
            <div className="fw-me-depts">
              {model.departments.map((dept) => (
                <MeDeptChip key={dept.id ?? dept.no} dept={dept} />
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {netStripShown(model.online, model.waiting) ? (
        <TaskLine tone="warning" icon={model.online ? <CheckCheck /> : <WifiOff />}>
          {model.online ? t('me.waiting', { count: model.waiting }) : t('me.offline', { count: model.waiting })}
        </TaskLine>
      ) : null}

      <HomeSection id="fw-me-day" words={t('me.myDay')} count={null} tone="cyan">
        <button type="button" className="fw-me-day" aria-describedby="fw-me-day-note" onClick={() => send({ type: 'myday' })}>
          <span className="fw-me-days">
            {DAY_TILES.map((tile) => {
              // owb-fl-lm8 (look row 14; P/floor.js floorMe `.ftile`): the number big on top, the icon and the word under it, the tile in
              // its tone when the number is above zero; no number known: the icon over the word, as before.
              const count = model.day ? model.day[tile] : null
              return count === null ? (
                <span key={tile} className="fw-me-daytile">
                  {DAY_LOOK[tile].icon}
                  {t(DAY_LOOK[tile].word)}
                </span>
              ) : (
                <span key={tile} className={`fw-me-daytile ${departmentToneClass(dayToneOf(tile, count))}`} data-count="true">
                  <span className="fw-me-daynum">{count}</span>
                  <span className="fw-me-dayword">
                    {DAY_LOOK[tile].icon}
                    {t(DAY_LOOK[tile].word)}
                  </span>
                </span>
              )
            })}
          </span>
          <span className="fw-me-only" id="fw-me-day-note">
            <Lock aria-hidden />
            {t('me.onlyYou')}
          </span>
        </button>
      </HomeSection>

      <HomeSection id="fw-me-settings" words={t('me.settings')} count={null} tone="slate">
        <div className="fw-me-tiles" role="group" aria-labelledby="fw-me-settings">
          <SetTile icon={<Languages />} label={t('me.language')} value={model.languageName} onPress={() => send({ type: 'language' })} />
          <SetTile icon={<Maximize2 />} label={t('me.large')} value={t(model.settings.large ? 'me.on' : 'me.off')} pressed={model.settings.large} onPress={() => send({ type: 'large' })} />
          <SetTile icon={model.settings.sound ? <Volume2 /> : <VolumeX />} label={t('me.sound')} value={t(model.settings.sound ? 'me.on' : 'me.off')} pressed={model.settings.sound} onPress={() => send({ type: 'sound' })} />
        </div>
      </HomeSection>
      <div className="fw-me-tiles">
        <FloorButton size="lg" variant="secondary" className="fw-me-tile" icon={<Lightbulb />} aria-haspopup="dialog" onClick={() => send({ type: 'tell' })}>
          {t('me.tell')}
        </FloorButton>
        <FloorButton size="lg" variant="secondary" className="fw-me-tile" icon={<Users />} onClick={() => send({ type: 'person' })}>
          {t('me.person')}
        </FloorButton>
      </div>
      {model.jobs.length > 0 ? (
        <div className="fw-me-tiles" role="group" aria-label={t('me.title')}>
          {model.jobs.map((key) => (
            <FloorButton key={key} size="lg" variant="secondary" className="fw-me-tile" icon={TILE_ICON[key]} onClick={() => send({ type: 'job', key })}>
              {tf(`tile.${key}`)}
            </FloorButton>
          ))}
        </div>
      ) : null}

      <HomeSection id="fw-me-record" words={t('me.record')} count={model.recorded} tone="slate">
        <button type="button" className="fw-me-record" onClick={() => send({ type: 'record' })}>
          <History aria-hidden />
          <span>{model.recorded > 0 ? t('me.recordOpen') : t('me.recordNone')}</span>
        </button>
      </HomeSection>
    </div>
  )
}
