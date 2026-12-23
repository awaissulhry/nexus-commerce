'use client'

import type { ReactNode } from 'react'
import { ArrowRight, BellOff, BellRing, Check, CheckCheck, CircleCheck, Hand, History, Languages, Lightbulb, Lock, LogOut, Maximize2, Play, TriangleAlert, User, UserCheck, Users, Volume2, VolumeX, WifiOff } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Toggle } from '@nexus/ui/primitives'
import { departmentIconOf } from '../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../lib/department/model'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useFloorLanguage } from '../../../lib/floor-words/provider'
import { useT } from '../../../lib/i18n/provider'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import { TeamChip } from '../../../lib/people-picture/view/TeamChip'
import { RecordPicture } from '../../../lib/record-picture/view/RecordPicture'
import { basketNameOf } from '../../basket/model'
import { BASKET_NS } from '../../basket/parts'
import { refusalWordsOf } from '../../basket/refusal'
import { HomeSection } from '../../basket/home/view/HomeSection'
import { floorDayTime } from '../../format'
import { FloorState } from '../../frame/view/FloorState'
import { TILE_ICON } from '../../home/view/HomeView'
import type { TileKey } from '../../model'
import type { FloorProfile, MyDayCounts } from '../api'
import { DAY_TILES, dayToneOf, leaderShownOf, type DayTile } from '../model'
import type { RecordDept, RecordRow } from '../record'
import type { FloorDeviceSettings } from '../settings'
import '../../basket/help/help2.css'
import '../me.css'
import '../my-day.css'

/**
 * owb-fl8 step 4 — Floor › Me (design § 5zf B; P/floor.js floorMe), ONE short page. Nothing here is a person's score. The view fetches
 * nothing: Me.tsx reads and sends.
 * owb-fl-lm1 (look match; P/floor.js floorMe, css v2 `.ftoday`, `.fbtn2`, `.fset`) — in the prototype's order:
 *   me          my letters, my name, Worker / Team leader and this phone's department; my team and its leader; I can work in (owr-s5-16,
 *               look W-84: kept — P/floor.js:99 draws it for a person with departments, `skillsOf`; the prototype's Omar has none)
 *   owr-s5-16 (look W-84, W-91): no no-network line of its own — the prototype's Me has none (P/fplus.js:103 fNet is ONE line in the
 *               foot of every floor page: the frame's offline banner says it); the page is full width on a PC, the settings two a row
 *   My day      three tiles (Started · Done · Problems) and "Only you see this." — owb-fl-lm8: each with today's number (counts only,
 *               the lead's settle 2026-11-28); ONE tap opens My day, behind the PIN (its money is never on this page)
 *   Settings    half tiles, two a row: Language (the frame's language: one tap) · Large words · Sound and vibration — the
 *               prototype's "Test: no network" is its own test switch, left out
 *   then        Tell the office · Change person; the phone's own jobs Me.tsx hands over (owb-fl-lm6: not Clock in & out — the
 *               prototype's Me has none; owb-fl-safety: Call for help and Report an incident, safety first). owr-s5-4: a production
 *               station's tablet draws its station's tiles right under the card instead (`jobsFirst`; the safety pair first)
 *   My record   owr-s5-4 F6 (P/floor.js floorMe + logRow; design plan.md:787): this person's last 12 actions on this phone, newest
 *               first — what (owr-s5-19: the basket's picture part and its name), from → where it went, the time, ONE tick "On this phone" or TWO ticks "At the office"; a
 *               refused one says why under it. A row opens nothing (P's row is no button): the queue's page stays the offline banner's
 *               "Open queue". None yet: the history icon and "Nothing yet. Your scans show here." (me/record.ts reads the queue)
 * owr-s5-40 step 2 (look S5-8 (2); P/floor.js:93 floorMe FW): on an Urdu floor every word of the page is the Urdu word above its small
 *   English word (lib/floor-words, the en catalogue's word): the role chip, "Team leader" before the leader's name, "I can work in", the
 *   headings, My day's tiles and "Only you see this.", the settings' words (their value one word, as P's FWt), Tell the office, Change
 *   person, the phone's jobs, Try again, "No team yet.", "Nothing yet. …". Names, departments (data), numbers and the screen reader's words
 *   stay one; the Italian and English page is as before, byte for byte.
 */

export type MeAction =
  | { readonly type: 'myday' }
  | { readonly type: 'tell' }
  | { readonly type: 'large' }
  | { readonly type: 'sound' }
  /** This phone rings when somebody needs help: its window. */
  | { readonly type: 'alarm' }
  | { readonly type: 'person' }
  /** The own phone's switch: stay signed in until the shift ends. */
  | { readonly type: 'stay'; readonly on: boolean }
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
  /** A person's own phone and its switch; null: a shared device (it has no such row, and "Change person" stays). */
  readonly stay?: StayModel | null
  /** Does this phone ring when somebody needs help; absent: a shared tablet, a person no call goes to, or not switched on for the factory. */
  readonly alarm?: 'on' | 'off' | 'broken' | null
  /** owr-s5-4 F6: this person's last 12 actions on this phone, newest first (me/record.ts). */
  readonly record: readonly RecordRow[]
  /** The floor's own language (Urdu where offered): the rows' times. */
  readonly locale?: string
  /** The phone's own jobs of today (Call for help, Report an incident, the leader's Line view). */
  readonly jobs: readonly TileKey[]
  /** owb-fl-lm8 (look row 14): My day's numbers (GET /floor/me/day: counts only, no money, no PIN); null: not known (yet, or a site of stations). */
  readonly day?: MyDayCounts | null
  /**
   * owr-s5-4 (B-W2b-137): a production station's tablet — its station's tiles (Call for help and Report an incident first) stand right
   * under the person's card, so the safety tiles are on the first screen; a phone keeps the prototype's order (after Tell the office).
   */
  readonly jobsFirst?: boolean
}

/** The switch "Stay signed in" of a person's own phone. */
export interface StayModel {
  readonly on: boolean
  /** Until when the phone keeps them signed in, by the site's clock. */
  readonly until: string
  /** The site's minutes without a touch (what counts while it is off). */
  readonly minutes: number
  readonly busy: boolean
  readonly failed: boolean
  readonly online: boolean
}

/** owb-fl-lm8: My day's tiles — the icon and the word of each (P/floor.js floorMe `day`; owb-fl-lm10 row 14: Problems wears the
 *  triangle, P `alert`, as the basket's Problem tile). */
const DAY_LOOK: Readonly<Record<DayTile, { readonly icon: ReactNode; readonly word: string }>> = {
  started: { icon: <Play aria-hidden />, word: 'me.started' },
  done: { icon: <CircleCheck aria-hidden />, word: 'me.done' },
  problems: { icon: <TriangleAlert aria-hidden />, word: 'me.problems' },
}

/** A settings tile: the icon, the word, its value under it (On / Off, a language). */
function SetTile({ icon, label, value, pressed, onPress, popup }: { icon: ReactNode; label: ReactNode; value: string; pressed?: boolean; onPress: () => void; popup?: boolean }) {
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
  const phone = useT('floor-phone')
  // owr-s5-40 step 2: the page's words as the floor's two lines in Urdu (one word in Italian and English)
  const fw = useFloorWords('floor-help2')
  const fwf = useFloorWords('floor')
  const ta = useT('floor-alarm')
  const fa = useFloorWords('floor-alarm')
  const urdu = useFloorLanguage() === 'ur'
  const send = (action: MeAction) => onAction(action)
  const { profile } = model
  const team = profile?.team ?? null
  // owr-s5-19 step 5 (look row F7; P/floor.js floorMe `lead = T.lead !== UI.person`): a team leader's own Me has no "Team leader: <herself>".
  const leaderName = leaderShownOf(model)
  // The phone's own jobs (Call for help, Report an incident …); owr-s5-4: on a production station's tablet its station's tiles, right
  // under the card (`jobsFirst`), Call for help and Report an incident first.
  const jobs =
    model.jobs.length > 0 ? (
      <div className="fw-me-tiles" role="group" aria-label={t('me.title')}>
        {model.jobs.map((key) => (
          <FloorButton key={key} size="lg" variant="secondary" className="fw-me-tile" icon={TILE_ICON[key]} onClick={() => send({ type: 'job', key })}>
            {fwf(`tile.${key}`)}
          </FloorButton>
        ))}
      </div>
    ) : null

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
                {/* owr-s5-24 step 8 (look F7 (2); P/floor.js:97 `ic('user')` for both roles): the person mark, never a tick on it */}
                <User aria-hidden />
                {fw(model.role === 'LEADER' ? 'me.leaderRole' : 'me.workerRole')}
              </span>
              {model.department ? <MeDeptChip dept={model.department} /> : null}
            </div>
          </div>
        </div>
        {model.state === 'loading' ? <p className="fw-floor-muted">{t('me.loading')}</p> : null}
        {model.state === 'failed' ? (
          <FloorState tone="warning" icon={<WifiOff />} title={t('me.failed')}>
            <FloorButton variant="secondary" onClick={() => send({ type: 'retry' })}>
              {fw('me.retry')}
            </FloorButton>
          </FloorState>
        ) : null}
        {model.state === 'ready' && (team || leaderName) ? (
          <div className="fw-me-chips">
            {team ? <TeamChip team={team} /> : null}
            {leaderName ? (
              <span className="fw-me-chip">
                <UserCheck aria-hidden />
                {/* owr-s5-40 (P/floor.js:98 `FW('leaderIs')` then the name, no ':' in Urdu): "Team leader" on two lines, the name once */}
                {urdu ? (
                  <>
                    {fw('me.leaderRole')}
                    <bdi>{leaderName}</bdi>
                  </>
                ) : (
                  t('me.leaderIs', { name: leaderName })
                )}
              </span>
            ) : null}
          </div>
        ) : null}
        {model.state === 'ready' && !team ? <p className="fw-floor-muted">{fw('me.noTeam')}</p> : null}
        {model.state === 'ready' && model.departments.length > 0 ? (
          <div className="fw-me-can">
            <h3 className="fw-me-can-head">{fw('me.canWork')}</h3>
            <div className="fw-me-depts">
              {model.departments.map((dept) => (
                <MeDeptChip key={dept.id ?? dept.no} dept={dept} />
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {model.jobsFirst ? jobs : null}

      <HomeSection id="fw-me-day" words={fw('me.myDay')} count={null} tone="cyan">
        <button type="button" className="fw-me-day" aria-describedby="fw-me-day-note" onClick={() => send({ type: 'myday' })}>
          <span className="fw-me-days">
            {DAY_TILES.map((tile) => {
              // owb-fl-lm8 (look row 14; P/floor.js floorMe `.ftile`): the number big on top, the icon and the word under it, the tile in
              // its tone when the number is above zero; no number known: the icon over the word, as before.
              const count = model.day ? model.day[tile] : null
              return count === null ? (
                <span key={tile} className="fw-me-daytile">
                  {DAY_LOOK[tile].icon}
                  {fw(DAY_LOOK[tile].word)}
                </span>
              ) : (
                <span key={tile} className={`fw-me-daytile ${departmentToneClass(dayToneOf(tile, count))}`} data-count="true">
                  <span className="fw-me-daynum">{count}</span>
                  <span className="fw-me-dayword">
                    {DAY_LOOK[tile].icon}
                    {fw(DAY_LOOK[tile].word)}
                  </span>
                </span>
              )
            })}
          </span>
          <span className="fw-me-only" id="fw-me-day-note">
            <Lock aria-hidden />
            {fw('me.onlyYou')}
          </span>
        </button>
      </HomeSection>

      {model.stay ? (
        <label className="fw-me-switch">
          <Lock aria-hidden />
          <span className="fw-me-switch-words">
            <span className="fw-me-switch-title">{phone('stay.title')}</span>
            <span className="fw-me-switch-note" data-tone={model.stay.failed ? 'danger' : undefined} role={model.stay.failed ? 'alert' : undefined}>
              {model.stay.failed ? phone('stay.failed') : !model.stay.online ? phone('stay.offline') : model.stay.on ? phone('stay.on', { time: model.stay.until }) : phone('stay.off', { minutes: model.stay.minutes })}
            </span>
          </span>
          <Toggle size="floor" checked={model.stay.on} aria-label={phone('stay.title')} disabled={model.stay.busy || !model.stay.online} onChange={(on) => send({ type: 'stay', on })} />
        </label>
      ) : null}

      <HomeSection id="fw-me-settings" words={fw('me.settings')} count={null} tone="slate">
        <div className="fw-me-tiles" role="group" aria-labelledby="fw-me-settings">
          <SetTile icon={<Languages />} label={fw('me.language')} value={model.languageName} onPress={() => send({ type: 'language' })} />
          <SetTile icon={<Maximize2 />} label={fw('me.large')} value={t(model.settings.large ? 'me.on' : 'me.off')} pressed={model.settings.large} onPress={() => send({ type: 'large' })} />
          <SetTile icon={model.settings.sound ? <Volume2 /> : <VolumeX />} label={fw('me.sound')} value={t(model.settings.sound ? 'me.on' : 'me.off')} pressed={model.settings.sound} onPress={() => send({ type: 'sound' })} />
          {model.alarm ? <SetTile icon={model.alarm === 'on' ? <BellRing /> : <BellOff />} label={fa('tile.label')} value={ta(`tile.${model.alarm}`)} pressed={model.alarm === 'on'} onPress={() => send({ type: 'alarm' })} /> : null}
        </div>
      </HomeSection>
      <div className="fw-me-tiles">
        <FloorButton size="lg" variant="secondary" className="fw-me-tile" icon={<Lightbulb />} aria-haspopup="dialog" onClick={() => send({ type: 'tell' })}>
          {fw('me.tell')}
        </FloorButton>
        <FloorButton size="lg" variant="secondary" className="fw-me-tile" icon={model.stay ? <LogOut /> : <Users />} onClick={() => send({ type: 'person' })}>
          {model.stay ? phone('me.signOut') : fw('me.person')}
        </FloorButton>
      </div>
      {model.jobsFirst ? null : jobs}

      <HomeSection id="fw-me-record" words={fw('me.record')} count={model.record.length} tone="slate">
        <div className="fw-me-card fw-me-log">
          {model.record.length > 0 ? (
            <ul className="fw-me-loglist" aria-label={t('me.record')}>
              {model.record.map((row) => (
                <RecordLine key={row.id} row={row} locale={model.locale ?? 'en'} />
              ))}
            </ul>
          ) : (
            <p className="fw-me-logempty">
              <History aria-hidden />
              {fw('me.recordNone')}
            </p>
          )}
        </div>
      </HomeSection>
    </div>
  )
}

/**
 * owr-s5-4 F6 — one line of My record (P/floor.js logRow; P/fplus.js tickOf): a face, what it was in two languages in Urdu (the Urdu
 * word above its small English word, as P's FL), the basket, where it went, the office's reason of a refusal, the time and the ticks.
 * owr-s5-19 step 5 (look rows W-84 (3), F6; P logRow `basketPic(lb, 48)` · "Paused B-0405" · "Working → Paused"): a line of a basket
 * wears the basket's picture part at 48 px — the phone's queue keeps no picture, so its shirt mark (the no-picture face); a line of no
 * basket the history mark (a team's ask: a hand) — the basket by its NAME ("B-0001J2"), never its card code, and where it came from →
 * where it went when the kind says both (P: a line from nothing shows only where it went).
 * owr-s5-24 step 7 (look F6 (2)): a Problem sent at once wears its basket's picture part and "Problem B-0001J2" (the code the phone noted
 * when it sent it) and its kind's words where "Told" stood.
 * owr-s5-26 step 2 (look F6 (3); P/core.js:577, :584, P/floor.js:88 logRow `fWord(l.from)` → `fWord(l.to)`): a Done or a step move sent
 * at once says "Basket B-0001J2" and its two departments by their short names, "Cutting → Stitching" (to the last: "Ready to ship").
 * owr-s5-26 step 12 (P/core.js:572 start(), P/floor.js logWhat: the department's name is the line's word): a Start sent at once says the
 * department it was started at, "Cutting B-0001J2 · Waiting → Working"; a Change all move draws one such line per basket (me/record.ts).
 */
function RecordLine({ row, locale }: { readonly row: RecordRow; readonly locale: string }) {
  const fw = useFloorWords('floor-help2')
  const tb = useT(BASKET_NS)
  const name = row.code ? basketNameOf(row.code) : null
  const deptWords = (dept: RecordDept): string => (dept === 'READY' ? tb('state.READY') : dept.name)
  return (
    <li className="fw-me-logi">
      {row.code && name ? (
        <span className="fw-me-logpic" aria-hidden="true">
          <RecordPicture source="basket" recordId={row.code} number={name} picture={null} size="phone" />
        </span>
      ) : (
        <span className="fw-me-logic" aria-hidden="true">
          {row.what === 'teamAsk' ? <Hand /> : <History />}
        </span>
      )}
      <div className="fw-me-logt">
        <div className="fw-me-logw">
          <span className="fw-me-logwhat">{row.atDept ? <bdi>{deptWords(row.atDept)}</bdi> : fw(`me.rec.what.${row.what}`)}</span>
          {name ? <bdi className="fw-me-logcode">{name}</bdi> : null}
        </div>
        {row.problemKind ? (
          // owr-s5-24 step 7 (look F6 (2); P/core.js:588 a problem's line goes from nothing to its kind): "Damaged piece", not "Told"
          <div className="fw-me-logto">
            <span>{fw(`problem.code.${row.problemKind}`)}</span>
          </div>
        ) : row.askKind ? (
          // owr-s5-f2 (FLOOR finish audit row 4; P core.js:656): "Ask to the designer · Logo missing" — from nothing to what was asked
          <div className="fw-me-logto">
            <span>{fw(`ask.code.${row.askKind}`)}</span>
          </div>
        ) : row.givenTo ? (
          // owr-s5-f2 (P fplus.js:229 'Given to'): the person, as the Give window named them
          <div className="fw-me-logto">
            <bdi>{row.givenTo}</bdi>
          </div>
        ) : row.routeTo ? (
          // owr-s5-f2 (P fsteps.js:101 'Route changed', prod.js:259 stepsWord: the steps joined by →): the steps to come before → after
          <div className="fw-me-logto">
            {row.routeFrom && row.routeFrom.length > 0 ? (
              <>
                <span className="fw-me-logfrom">
                  <bdi>{row.routeFrom.map(deptWords).join(' → ')}</bdi>
                </span>
                <ArrowRight aria-hidden="true" />
              </>
            ) : null}
            <span>
              <bdi>{row.routeTo.map(deptWords).join(' → ')}</bdi>
            </span>
          </div>
        ) : row.toDept ? (
          // owr-s5-26 step 2: the departments the phone noted when it sent it — where it was → where it went
          <div className="fw-me-logto">
            {row.fromDept ? (
              <>
                <span className="fw-me-logfrom">
                  <bdi>{deptWords(row.fromDept)}</bdi>
                </span>
                <ArrowRight aria-hidden="true" />
              </>
            ) : null}
            <span>
              <bdi>{deptWords(row.toDept)}</bdi>
            </span>
          </div>
        ) : row.to ? (
          <div className="fw-me-logto">
            {row.from ? (
              <>
                <span className="fw-me-logfrom">{fw(`me.rec.to.${row.from}`)}</span>
                <ArrowRight aria-hidden="true" />
              </>
            ) : null}
            <span>{fw(`me.rec.to.${row.to}`)}</span>
          </div>
        ) : null}
        {row.refusal ? (
          <div className="fw-me-logwarn">
            <TriangleAlert aria-hidden />
            {/* owr-s5-24 step 9 (b): the office's refusal in the floor's own words, never its English */}
            <bdi>{refusalWordsOf(row.refusal, tb)}</bdi>
          </div>
        ) : null}
        <div className="fw-me-logtime">
          <bdi>{floorDayTime(row.at, { locale })}</bdi>
          <span className="fw-me-tick" data-ticks={row.ticks}>
            {row.ticks === 'office' ? <CheckCheck aria-hidden /> : <Check aria-hidden />}
            {fw(row.ticks === 'office' ? 'me.rec.atOffice' : 'me.rec.onPhone')}
          </span>
        </div>
      </div>
    </li>
  )
}
