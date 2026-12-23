'use client'

import { Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Clock, CloudOff, Ellipsis, Hand, History, Hourglass, Layers, Mic, Minus, Package, Plus, RotateCcw, Route, ShieldCheck, SlidersVertical, TriangleAlert, UserCheck, Users, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentIconOf } from '../../../lib/department/icons'
import { departmentToneClass, departmentToneOf, type DepartmentTone } from '../../../lib/department/model'
import type { Translate } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import type { HandPersonRow } from '../../../lib/team-hand/model'
import { teamPictureOf, type BasketTeam, type ForYouItem } from '../../basket/api'
import { DepartmentButton, DepartmentPickWindow, type DepartmentPickAction, type DepartmentPickModel } from '../../basket/home/view/DepartmentPick'
import { ForYouList, handoverTimeOf, type ForYouPending } from '../../basket/home/view/ForYouList'
import type { FreeBaskets } from '../free-baskets'
import { FreeBasketsLines } from './FreeBasketsLines'
import { DAY_NS } from '../day/model'
import type { CountWaiting } from '../day/counts-wait'
import { CountsWaitLines } from '../day/view/CountsWaitLines'
import { ToNameLines } from '../day/view/ToNameLines'
import { DayPart, type DayAction, type DayModel } from '../day/view/DayPart'
import { BASKET_NS, BasketPic } from '../../basket/parts'
import { floorTime } from '../../format'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import { FloorState } from '../../frame/view/FloorState'
import type { HomeChain } from '../../chains/model'
import { Ticks } from '../../tasks/shared/view/TaskParts'
import type { TeamCardModel } from '../team-card'
import { groupTitleOf, orderDayOf, TEAM_FILTERS, type OrderGroup, type TeamFilter, MISSING_ID } from '../model'
// owr-s5-17 (look row W-82 (4)): a basket's shown name is "B-0001J1" (the paper's), never its card code.
import { basketNameOf } from '../../basket/model'
import { FloorEmpty, LeadRow, PersonChips, SectionHead, ToneChip, type RowLook } from './parts'
// owr-s5-6 (F3; P/fplus.js handCard): the note's topic chips (each its icon and the window's word) and its Voice chip.
import { HAND_ICON, HAND_NS, handTopicsOf, type HandIcon } from '../handover'
import '../handover.css'
import '../leader.css'
import '../../basket/basket.css'
import '../../chains/chain-pictures.css'
import { ChainStepName } from '../../chains/view/ChainStepName' // owr-s5-f2: the chain step in the floor's language

/**
 * owb-fl6 step 3, owb-fl-lm3a (look match: design § 5zg C "The leader's home: two parts: Baskets · Team"; P/fsteps.js leaderHome, lbRow,
 * ordGroups; P/fplus.js leaderToday, whoHas, handCard; P/teams.js leaderTeamCard) — ONE heading, about 1.8 screens:
 *   the parts   a grey track with the open part as a white pill: Baskets (its count) · Team
 *   Baskets     the five numbers of the TEAM in ONE row, each tinted by its meaning (a tap = those baskets; never a number of one
 *               person) · For you · the team's baskets BY ORDER (the order's picture and code on top, "Late" there): a row opens the
 *               basket, its step on the right is a button (→ the Steps window); under each order's head "Change all 3" and "Give the
 *               order…" (S5 N27: on every order with a basket; the number is every basket the act changes)
 *   Team        S5 N25 (owner round 2026-12-17; picture floor-team): the team card (its picture, name, orders · baskets · people) · Who
 *               has what (each person: the baskets they work on, the ones given to them today, Free, Not signed in today — codes, never
 *               a count; a tap opens the person window) · people missing today and Ask the office · Done today · Asks · the chain · the
 *               handover note
 * owb-fl-lm4 (P/teams.js leaderTeamCard): the team card's writes — "People missing today" with − (held at 0) · the number · + (held
 * at 9), square buttons, and ONE purple "Ask the office for help" (→ the window of three asks); while the team has an open ask, a
 * yellow "The office is told" in its place; the ticks of the last tap under it.
 * owb-fl-lm7 (P/fsteps.js leaderHome, P/fplus.js handCard; v2.css .fsegs, .ftoday.c4): "Baskets" on one line; the numbers over their
 * words; the empty Baskets part says only "No basket here now"; a handover note new for this leader stands in For you, purple,
 * with "✓ Seen"; the Team part's note ends with "✓ Seen" (a button, then a chip once seen — on THIS device only, settle 12).
 * No scan box here (the phone's Scan is in the bottom bar) and no old tablet links. View only.
 */

/** S5 N25: a person of Who has what, as the shared part reads them (lib/team-hand/model handPeopleOf). */
export type LeaderPerson = HandPersonRow

export interface LeaderGroup {
  readonly group: OrderGroup
  readonly late: boolean
  readonly rows: readonly RowLook[]
}

export interface LeaderHomeViewModel {
  readonly frame: FrameModel
  readonly pick: DepartmentPickModel
  readonly part: 'baskets' | 'team'
  readonly state: 'loading' | 'ready' | 'offline' | 'unavailable'
  readonly team: BasketTeam | null
  readonly numbers: Readonly<Record<TeamFilter, number>> | null
  readonly filter: TeamFilter | null
  readonly forYou: readonly ForYouItem[]
  /** Baskets of people who left the team (free-baskets.ts). */
  readonly freeBaskets?: readonly FreeBaskets[]
  /** New counts that wait for a leader's yes (day/counts-wait.ts). */
  readonly countsWait?: readonly CountWaiting[]
  readonly groups: readonly LeaderGroup[]
  readonly total: number
  /** N27: the name of the department the Baskets part shows (the phone's head); null or absent: All departments. */
  readonly department?: string | null
  readonly readAt: number
  readonly people: readonly LeaderPerson[]
  /** The site names no workers: Who has what says so (no give to a person there). */
  readonly noNames?: boolean
  /** The team's orders, baskets and people (the team card). */
  readonly load: { readonly orders: number; readonly baskets: number; readonly people?: number }
  /** S5 N25: no network — the team as this phone read it last, at this time (ms); null or absent: read just now. */
  readonly keptAt?: number | null
  /** S5 N27: the team has more baskets than one read carries: said in words. */
  readonly more?: boolean
  /** The asks that wait for the leader. */
  readonly asks: number
  /** The chain this phone belongs to (its name), or null: no chain part. */
  readonly chain: string | null
  /** owb-fl-lm8 (look row 31; P/floor.js linesCard): the chain's card — its picture, customers' code, this device's step done / all. */
  readonly chainCard?: HomeChain | null
  /** The handover note can be written here (the line view's note). */
  readonly canHandover: boolean
  /** owb-fl-lm7: the team's handover note was marked Seen on this device (the Team part shows the chip, not the button). */
  readonly handoverSeen?: boolean
  readonly locale: string
  /** owb-fl-lm4: the team card's writes (people missing today, ask the office); null: nothing to write (no team). */
  readonly teamCard?: TeamCardModel | null
  /** owr-s5-6 (F3): the short line after the handover window saved (or a voice that did not play); null: none. */
  readonly handoverSaid?: { readonly words: string; readonly tone: 'success' | 'danger' } | null
  /** owr-s5-6 (F3): why the note's Voice cannot play now (no network); null: it can. */
  readonly voiceHeld?: string | null
  /** owr-s5-14 (W-83, W-19): the person answers calls — For you's waiting problems and asks carry their buttons. */
  readonly answers?: boolean
  /** owr-s5-14: the answer saved on this phone (its line's buttons are held, its ticks under them); null: none. */
  readonly pending?: ForYouPending | null
  /** The leader's day (day/view/DayPart): the first screen; null or absent (an older server, no team): every basket at once, as before. */
  readonly dayPart?: DayModel | null
  /** Every basket is open (the day's last button), with the numbers over them. */
  readonly allOpen?: boolean
}

export type LeaderHomeAction =
  | { readonly type: 'part'; readonly part: 'baskets' | 'team' }
  | { readonly type: 'filter'; readonly filter: TeamFilter | null }
  | { readonly type: 'open'; readonly code: string; readonly item?: ForYouItem }
  | { readonly type: 'step'; readonly code: string }
  | { readonly type: 'changeAll'; readonly key: string }
  // S5 N27: Give the order… (every open basket of it to one person).
  | { readonly type: 'giveOrder'; readonly key: string }
  | { readonly type: 'person'; readonly key: string }
  | { readonly type: 'chain' }
  | { readonly type: 'handover' }
  // owr-s5-6 (F3): the note's Voice chip plays its voice.
  | { readonly type: 'playVoice'; readonly noteId?: string | null }
  // owb-fl-lm7: "✓ Seen" on a handover note (For you's line, or the Team part's note): hidden on this device only.
  | { readonly type: 'seen'; readonly item: ForYouItem }
  | { readonly type: 'handoverSeen' }
  | { readonly type: 'retry' }
  // owb-fl-lm4: − / + on People missing today; Ask the office for help (opens its window).
  | { readonly type: 'missing'; readonly step: -1 | 1 }
  | { readonly type: 'askOpen' }
  // owr-s5-14 (W-83, W-19; P/fplus.js fCallCards, P/fsteps.js fAskCards): On my way · Solved, I take it · Answered on a For you line.
  | { readonly type: 'answer'; readonly item: ForYouItem; readonly step: 'ON_THE_WAY' | 'SOLVED' }
  | DayAction
  /** Who of Quality checks a restricted basket: the give window with those who are here (day/to-name.ts). */
  | { readonly type: 'nameCheck'; readonly bundleId: string }
  | { readonly type: 'myDay' }
  | DepartmentPickAction

/** owr-s5-6 (F3; P/fplus.js HAND_T): each handover topic's icon. */
// owr-s5-26 step 8: the prototype's `shield` IS a shield with a check (P sprite `i-shield`), as the handover window's tile
const HAND_ICONS: Readonly<Record<HandIcon, typeof TriangleAlert>> = { alert: TriangleAlert, hourglass: Hourglass, sliders: SlidersVertical, layers: Layers, shield: ShieldCheck, more: Ellipsis }

/** The tone of a number with something in it (P/fplus.js leaderToday K); a zero is slate. */
const NUMBER_TONE: Readonly<Record<TeamFilter, DepartmentTone>> = { working: 'cyan', given: 'violet', waiting: 'slate', late: 'red', problem: 'red' }

export function LeaderHomeView({ model, onAction, onFrame }: { readonly model: LeaderHomeViewModel; readonly onAction: (action: LeaderHomeAction) => void; readonly onFrame?: (action: FrameAction) => void }) {
  const tb = useT(BASKET_NS)
  const tl = useT('floor-board')
  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame} lead={<DepartmentButton current={model.pick.current} onPress={() => onAction({ type: 'pickOpen' })} />}>
      <div className="fw-bk-stack fw-ld">
        <div className="fw-ld-segs" role="tablist" aria-label={tb('leader.parts')}>
          <FloorButton className="fw-ld-seg" role="tab" aria-selected={model.part === 'baskets'} icon={<Package />} onClick={() => onAction({ type: 'part', part: 'baskets' })}>
            <span className="fw-ld-seg-word">{tl('leader.baskets')}</span>
            <span className="fw-ld-seg-count">{model.total}</span>
          </FloorButton>
          <FloorButton className="fw-ld-seg" role="tab" aria-selected={model.part === 'team'} icon={<Users />} onClick={() => onAction({ type: 'part', part: 'team' })}>
            {tb('leader.team')}
          </FloorButton>
        </div>
        {model.state === 'loading' ? <FloorState tone="info" icon={<Package />} title={tb('homePage.loading')} busy /> : null}
        {model.state === 'offline' ? <FloorState tone="warning" icon={<CloudOff />} title={tb('homePage.offline')} /> : null}
        {model.state === 'unavailable' ? (
          <FloorState tone="danger" icon={<CircleAlert />} title={tb('homePage.unavailable')} alert>
            <FloorButton size="md" variant="secondary" icon={<RotateCcw />} onClick={() => onAction({ type: 'retry' })}>
              {tb('homePage.retry')}
            </FloorButton>
          </FloorState>
        ) : null}
        {model.state === 'ready' && model.team && model.keptAt ? (
          <p role="status" className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CloudOff />
            </span>
            {tb('leader.keptRead', { time: floorTime(model.keptAt, { locale: model.locale }) })}
          </p>
        ) : null}
        {model.state === 'ready' && model.team ? model.part === 'baskets' ? model.dayPart && !model.allOpen ? <DayHome model={model} day={model.dayPart} onAction={onAction} /> : <BasketsPart model={model} onAction={onAction} /> : <TeamPart model={model} team={model.team} onAction={onAction} /> : null}
      </div>
      <DepartmentPickWindow model={model.pick} onAction={onAction} />
    </FloorFrameView>
  )
}

/** The first screen: who waits for the leader's answer before everything, then the day's card and what this moment asks. */
function DayHome({ model, day, onAction }: { readonly model: LeaderHomeViewModel; readonly day: DayModel; readonly onAction: (action: LeaderHomeAction) => void }) {
  const calls = model.forYou.some((item) => item.call !== null && item.call !== undefined)
  const list = model.forYou.length > 0 ? <ForYou model={model} onAction={onAction} /> : null
  return (
    <>
      {calls ? list : null}
      <CountsWaitLines rows={model.countsWait ?? []} onOpen={(code) => onAction({ type: 'openBasket', code })} />
      <ToNameLines rows={day.day.toName} onName={(row) => onAction({ type: 'nameCheck', bundleId: row.bundleId })} />
      {model.handoverSaid ? (
        <p role="status" className="fw-floor-notice" data-tone={model.handoverSaid.tone}>
          {model.handoverSaid.words}
        </p>
      ) : null}
      <DayPart model={day} onAction={onAction} handover={calls ? null : list} above={calls || (model.countsWait ?? []).some((row) => !row.own) || day.day.toName.length > 0} />
      <FreeBasketsLines people={model.freeBaskets ?? []} />
    </>
  )
}

/** For you: the calls and asks that wait, changed designs, the note of the leader before. */
function ForYou({ model, onAction }: { readonly model: LeaderHomeViewModel; readonly onAction: (action: LeaderHomeAction) => void }) {
  return (
    <ForYouList
      items={model.forYou}
      locale={model.locale}
      onOpen={(item) => onAction({ type: 'open', code: item.code!, item })}
      onSeen={(item) => onAction({ type: 'seen', item })}
      // owr-s5-14 (W-83, W-19): the waiting problems and asks as the prototype's cards, answered right here.
      onAnswer={model.answers ? (item, step) => onAction({ type: 'answer', item, step }) : undefined}
      pending={model.pending ?? null}
      // owr-s5-6 (F3; P/fplus.js handCard 'new'): the new note's topic chips and Voice, as on the Team part.
      chipsOf={(item) => {
        if (item.kind !== 'HANDOVER') return null
        const left = model.team?.handovers?.notes.find((one) => one.id === item.noteId) ?? null
        const note = left ?? model.team?.handover
        return note ? <HandChips note={note} team={left?.team ?? null} voiceHeld={model.voiceHeld ?? null} onPlay={() => onAction({ type: 'playVoice', noteId: item.noteId ?? null })} /> : null
      }}
      // owb-fl-lm8 (look rows 1, 17): the line's basket picture (the team read sends it).
      pictureOf={(item) => (item.bundleId && item.picture ? <BasketPic id={item.bundleId} code={item.code ?? ''} picture={item.picture} size="lineLarge" now={model.readAt} /> : null)}
    />
  )
}

function BasketsPart({ model, onAction }: { readonly model: LeaderHomeViewModel; readonly onAction: (action: LeaderHomeAction) => void }) {
  const tb = useT(BASKET_NS)
  const tl = useT('floor-board')
  const td = useT(DAY_NS)
  const numbers = model.numbers
  const shown = model.groups.reduce((sum, group) => sum + group.rows.length, 0)
  return (
    <>
      {model.dayPart ? (
        <FloorButton size="md" variant="secondary" className="fw-dy-back" icon={<ChevronLeft className="fw-bk-mirror" />} onClick={() => onAction({ type: 'myDay' })}>
          {td('back')}
        </FloorButton>
      ) : null}
      {numbers ? (
        <div className="fw-ld-nums" role="group" aria-label={tb('leader.today')}>
          {TEAM_FILTERS.map((filter) => (
            <FloorButton
              key={filter}
              className={`fw-ld-num-tile ${departmentToneClass(numbers[filter] > 0 ? NUMBER_TONE[filter] : 'slate')}`}
              aria-pressed={model.filter === filter}
              aria-label={tb(`leader.number.${filter}`, { count: numbers[filter] })}
              onClick={() => onAction({ type: 'filter', filter: model.filter === filter ? null : filter })}
            >
              <span className="fw-ld-num">{numbers[filter]}</span>
              <span className="fw-ld-word">{tb(`leader.filter.${filter}`)}</span>
            </FloorButton>
          ))}
        </div>
      ) : null}
      <FreeBasketsLines people={model.freeBaskets ?? []} />
      {model.dayPart ? null : <ForYou model={model} onAction={onAction} />}
      {model.filter ? (
        <SectionHead title={tb(`leader.filter.${model.filter}`)} count={shown} tone="purple">
          <FloorButton size="md" variant="secondary" icon={<X />} onClick={() => onAction({ type: 'filter', filter: null })}>
            {tb('leader.showAll')}
          </FloorButton>
        </SectionHead>
      ) : null}
      {model.groups.length === 0 ? (
        model.team?.team ? (
          model.department && !model.filter ? (
            // N27: none of the team's baskets is in the department picked — say so, and offer All departments (one tap, no network).
            <FloorEmpty title={tl('leader.emptyDept', { dept: model.department })}>
              <FloorButton size="md" variant="secondary" icon={<Layers />} onClick={() => onAction({ type: 'pickAll' })}>
                {tb('dept.all')}
              </FloorButton>
            </FloorEmpty>
          ) : (
            <FloorEmpty title={tl('leader.empty')} />
          )
        ) : (
          <FloorEmpty icon={<Users />} title={tl('leader.noTeam')} next={tl('leader.noTeamNext')} />
        )
      ) : (
        <div className="fw-ld-groups">
          {model.groups.map(({ group, late, rows }) => (
            <section key={group.key} className="fw-ld-group" aria-label={groupTitleOf(group.order) || group.order.customerCode}>
              <div className="fw-ld-group-head">
                <BasketPic id={group.key} code={group.order.customerCode} picture={group.order.picture} size="line" now={model.readAt} />
                <span className="fw-ld-group-name">
                  <span className="fw-ld-group-l1">
                    <bdi className="fw-ld-group-code">{groupTitleOf(group.order)}</bdi>
                    {late ? (
                      <ToneChip tone="red" icon={<Clock />} className="is-small">
                        {tb('flag.late')}
                      </ToneChip>
                    ) : null}
                    {/* No team has this order: its baskets are given out from here too. */}
                    {group.order.noTeam ? (
                      <ToneChip tone="yellow" icon={<Users />} className="is-small">
                        {tb('leader.noTeamYet')}
                      </ToneChip>
                    ) : null}
                  </span>
                  {/* owb-fl-lm8 (look row 17): the office number · n baskets · the promised day, each only when the order has it. */}
                  <span className="fw-ld-group-l2">
                    {[group.order.number, tb('leader.orderBaskets', { count: group.rows.length }), orderDayOf(group.order.due ?? null, model.locale)]
                      .filter((part): part is string => Boolean(part))
                      .map((part, index) => (
                        <bdi key={index}>{index > 0 ? ` · ${part}` : part}</bdi>
                      ))}
                  </span>
                </span>
                {/* S5 N27 (picture floor-baskets): two equal buttons on every order; the number is every basket Change all changes. */}
                <span className="fw-ld-group-acts">
                  <FloorButton size="md" variant="secondary" className="fw-ld-group-all" icon={<Layers />} onClick={() => onAction({ type: 'changeAll', key: group.key })}>
                    {tb('leader.changeAll', { count: group.order.baskets.length })}
                  </FloorButton>
                  {group.order.salesOrderId ? (
                    <FloorButton size="md" variant="secondary" className="fw-ld-group-all" icon={<Users />} onClick={() => onAction({ type: 'giveOrder', key: group.key })}>
                      {tb('leader.giveOrder')}
                    </FloorButton>
                  ) : null}
                </span>
              </div>
              {rows.map((look) => (
                <LeadRow key={look.key} look={look} now={model.readAt} stepLabel={tb('stepBar.changeLabel', { code: basketNameOf(look.code) })} readyWord={tb('state.READY')} onOpen={() => onAction({ type: 'open', code: look.code })} onStep={() => onAction({ type: 'step', code: look.code })} />
              ))}
            </section>
          ))}
        </div>
      )}
      {model.more ? (
        <p role="status" className="fw-floor-notice" data-tone="warning">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <CircleAlert />
          </span>
          {tb('leader.more')}
        </p>
      ) : null}
    </>
  )
}

function TeamPart({ model, team, onAction }: { readonly model: LeaderHomeViewModel; readonly team: BasketTeam; readonly onAction: (action: LeaderHomeAction) => void }) {
  const tb = useT(BASKET_NS)
  const tl = useT('floor-board')
  return (
    <>
      {team.team ? (
        <div className="fw-ld-card-box fw-ld-team">
          <div className="fw-ld-team-head">
            {/* owr-s5-28 step 1 (look W-76 (t); P teams.js:123 `tBadge(t, true)` = uPic 34): the 32 px size, made 34 in leader.css */}
            <PeoplePicture source={{ name: team.team.name, who: 'team', ...teamPictureOf(team.team) }} size="md" nameBeside />
            <span className="fw-ld-team-name">
              <span className="fw-ld-team-title">{team.team.name}</span>
              <span className="fw-ld-team-load">
                {[tb('leader.teamOrders', { count: model.load.orders }), tb('leader.orderBaskets', { count: model.load.baskets }), ...(model.load.people ? [tb('leader.teamPeople', { count: model.load.people })] : [])].join(' · ')}
              </span>
            </span>
          </div>
        </div>
      ) : (
        <FloorEmpty icon={<Users />} title={tl('leader.noTeam')} next={tl('leader.noTeamNext')} />
      )}
      {model.people.length > 0 ? (
        <>
          <h2 className="fw-ld-sect">{tb('leader.whoHas')}</h2>
          <div className="fw-ld-card-box fw-ld-who">
            {model.people.map((person) => (
              <FloorButton key={person.key} className="fw-ld-who-row is-team" aria-label={personSaid(person, tb)} onClick={() => onAction({ type: 'person', key: person.key })}>
                <PeoplePicture source={{ name: person.name }} size="md" nameBeside />
                <bdi className="fw-ld-who-name">{person.mine ? tb('leader.you') : person.label}</bdi>
                <span className="fw-ld-who-holds">
                  <PersonChips person={person} />
                </span>
                <ChevronRight aria-hidden="true" className="fw-ld-who-go" />
              </FloorButton>
            ))}
          </div>
          <p className="fw-ld-who-hint">{tb('leader.tapPerson')}</p>
        </>
      ) : team.team ? (
        <>
          <h2 className="fw-ld-sect">{tb('leader.whoHas')}</h2>
          <FloorEmpty icon={<Users />} title={model.noNames ? tb('give.noNames') : tb('give.nobody')} next={model.noNames ? null : tl('leader.nobodyNext')} />
        </>
      ) : null}
      {team.team ? (
        <div className="fw-ld-card-box fw-ld-team">
          {model.teamCard ? (
            <TeamCardWrites card={model.teamCard} onAction={onAction} />
          ) : (
            <div className="fw-ld-missing">
              <span className="fw-ld-missing-word">{tl('leader.missingToday')}</span>
              <b className="fw-ld-missing-n" aria-live="polite">
                {team.missing}
              </b>
            </div>
          )}
        </div>
      ) : null}
      <div className="fw-ld-line">
        <ToneChip tone="emerald" icon={<CircleCheck />}>
          {tl('leader.doneToday')} <b>{team.doneToday}</b>
        </ToneChip>
        <ToneChip tone={model.asks > 0 ? 'purple' : 'slate'} icon={<UserCheck />} className={model.asks > 0 ? undefined : 'is-quiet'}>
          {tl('leader.asks')} <b>{model.asks}</b>
        </ToneChip>
      </div>
      {model.chain ? (
        <>
          <span className="fw-ld-cap">
            <Route aria-hidden="true" />
            {tl('leader.chains')}
          </span>
          <FloorButton className={`fw-ld-card fw-ld-chain ${departmentToneClass('cyan')}`} onClick={() => onAction({ type: 'chain' })}>
            {model.chainCard?.picture ? (
              <span className="fw-hchain-pic">
                <BasketPic id={model.chainCard.picture.fileId} code={model.chain} picture={model.chainCard.picture} size="lineLarge" now={model.readAt} />
                {model.chainCard.more ? <span className="fw-hchain-more">{`+${model.chainCard.more}`}</span> : null}
              </span>
            ) : (
              <span className="fw-ld-chain-icon" aria-hidden="true">
                <Route />
              </span>
            )}
            <span className="fw-ld-row-text">
              <bdi className="fw-ld-chain-name">{model.chainCard?.customer ? `${model.chainCard.customer} · ${model.chain}` : model.chain}</bdi>
              {model.chainCard ? <ChainChips chain={model.chainCard} /> : null}
            </span>
            <span className="fw-ld-go" aria-hidden="true">
              <ChevronRight />
            </span>
          </FloorButton>
        </>
      ) : null}
      {team.handover ? (
        <div className={`fw-ld-note ${departmentToneClass('purple')}`}>
          <History aria-hidden="true" className="fw-ld-note-icon" />
          <div className="fw-ld-note-text">
            <span className="fw-ld-note-title">
              {tb('leader.handover')}
              {team.handover.writtenAt ? <> · <bdi>{handoverTimeOf(team.handover.writtenAt, model.locale)}</bdi></> : null}
            </span>
            {/* owr-s5-6 (F3; P/fplus.js handCard `fp-st`): each topic its icon and the window's word; the Voice chip plays the voice. */}
            <HandChips note={team.handover} voiceHeld={model.voiceHeld ?? null} onPlay={() => onAction({ type: 'playVoice' })} />
            {team.handover.text ? <bdi className="fw-ld-note-words">{team.handover.text}</bdi> : null}
          </div>
          {team.handover.writtenAt ? (
            <span className="fw-fy-acts">
              {model.handoverSeen ? (
                <ToneChip tone="emerald" icon={<Check />}>
                  {tb('leader.seen')}
                </ToneChip>
              ) : (
                <FloorButton size="md" variant="secondary" className={`fw-fy-seen ${departmentToneClass('emerald')}`} icon={<Check />} onClick={() => onAction({ type: 'handoverSeen' })}>
                  {tb('leader.seen')}
                </FloorButton>
              )}
            </span>
          ) : null}
        </div>
      ) : null}
      {model.handoverSaid ? (
        <p role="status" className="fw-floor-notice" data-tone={model.handoverSaid.tone}>
          {model.handoverSaid.words}
        </p>
      ) : null}
      {model.canHandover ? (
        <FloorButton size="md" variant="secondary" block icon={<History />} onClick={() => onAction({ type: 'handover' })}>
          {tb('leader.handover')}
        </FloorButton>
      ) : null}
    </>
  )
}

/** S5 N25: what a person's row says to a screen reader: the name, then the codes with the word the icon stands for. */
function personSaid(person: LeaderPerson, tb: Translate): string {
  const codes = (list: readonly string[]): string => list.map(basketNameOf).join(', ')
  const running = person.working.filter((one) => !one.paused).map((one) => one.code)
  const paused = person.working.filter((one) => one.paused).map((one) => one.code)
  return [
    person.mine ? tb('leader.you') : person.label,
    ...(running.length > 0 ? [tb('leader.hasWorking', { codes: codes(running) })] : []),
    ...(paused.length > 0 ? [tb('leader.hasPaused', { codes: codes(paused) })] : []),
    ...(person.given.length > 0 ? [tb('leader.hasGiven', { codes: codes(person.given) })] : []),
    ...(person.elsewhere ? [tb('give.elsewhere')] : []),
    ...(person.away ? [tb('leader.away')] : person.free ? [tb('give.free')] : []),
  ].join(' · ')
}

/**
 * owr-s5-6 (F3; P/fplus.js handCard `fp-st`): the handover note's chips — each topic in purple with its own icon and the window's word,
 * then the Voice chip (slate, the mic): it plays the note's voice, so it is a 48 px button in the chip's look. Nothing when the note has
 * neither.
 */
function HandChips({ note, team = null, voiceHeld, onPlay }: { readonly note: Pick<NonNullable<BasketTeam['handover']>, 'topics' | 'voice'>; /** Another team wrote it: its name. */ readonly team?: string | null; readonly voiceHeld: string | null; readonly onPlay: () => void }) {
  const th = useT(HAND_NS)
  const topics = handTopicsOf(note.topics)
  if (topics.length === 0 && !note.voice && !team) return null
  return (
    <span className="fw-ld-chips">
      {team ? (
        <ToneChip tone="slate" icon={<Users />}>
          <bdi>{team}</bdi>
        </ToneChip>
      ) : null}
      {topics.map((topic) => {
        const Icon = HAND_ICONS[HAND_ICON[topic]]
        return (
          <ToneChip key={topic} tone="purple" icon={<Icon />}>
            {th(`topic.${topic}`)}
          </ToneChip>
        )
      })}
      {note.voice ? (
        <FloorButton size="md" variant="secondary" className={`fw-hand-play ${departmentToneClass('slate')}`} icon={<Mic />} aria-label={th('play')} heldReason={voiceHeld} onClick={onPlay}>
          {th('voice')}
        </FloorButton>
      ) : null}
    </span>
  )
}

/**
 * owb-fl-lm4 (P/teams.js leaderTeamCard `.tshort` + the ask): People missing today − · n · + (square, held at 0 and 9; a number of the
 * team, never a name), then ONE purple "Ask the office for help", or the yellow "The office is told" while the team's ask is open;
 * the ticks of the last tap and a refusal in words under them.
 */
function TeamCardWrites({ card, onAction }: { readonly card: TeamCardModel; readonly onAction: (action: LeaderHomeAction) => void }) {
  const tl = useT('floor-board')
  const tb = useT(BASKET_NS)
  const busy = card.busy ? tb('homePage.loading') : null
  return (
    <>
      <div id={MISSING_ID} tabIndex={-1} className="fw-ld-missing">
        <span className="fw-ld-missing-word">{tl('leader.missingToday')}</span>
        <FloorButton
          size="md"
          variant="secondary"
          className="fw-ld-sq"
          icon={<Minus />}
          aria-label={tl('leader.oneLess')}
          heldReason={card.canLess ? busy : tl('leader.noneMissing')}
          onClick={() => onAction({ type: 'missing', step: -1 })}
        />
        <b className="fw-ld-missing-n" aria-live="polite">
          {card.missing}
        </b>
        <FloorButton
          size="md"
          variant="secondary"
          className="fw-ld-sq"
          icon={<Plus />}
          aria-label={tl('leader.oneMore')}
          heldReason={card.canMore ? busy : tl('leader.mostMissing')}
          onClick={() => onAction({ type: 'missing', step: 1 })}
        />
      </div>
      {card.told ? (
        <p className={`fw-ld-told ${departmentToneClass('yellow')}`} role="status">
          <Hourglass aria-hidden="true" />
          {tl('leader.officeTold')}
        </p>
      ) : (
        <FloorButton size="md" variant="secondary" block className={`fw-ld-ask ${departmentToneClass('purple')}`} icon={<Hand />} heldReason={busy} onClick={() => onAction({ type: 'askOpen' })}>
          {tl('leader.askOffice')}
        </FloorButton>
      )}
      {card.ticks ? (
        <p className="fw-ld-ticks">
          <Ticks state={card.ticks} />
        </p>
      ) : null}
      {card.said ? (
        <p role="alert" className="fw-floor-notice" data-tone="danger">
          {card.said}
        </p>
      ) : null}
    </>
  )
}

/** owb-fl-lm8 (look row 31; P/floor.js linesCard): this device's step of the chain and its done / all, else the steps done of all. */
function ChainChips({ chain }: { readonly chain: HomeChain }) {
  const step = chain.step
  if (!step) return chain.steps > 0 ? <span className="fw-ld-chips"><ToneChip tone="cyan" icon={<Route />}>{`${chain.stepsDone}/${chain.steps}`}</ToneChip></span> : null
  const tone = departmentToneOf(step.department?.tone)
  const StepIcon = departmentIconOf(step.department?.icon) ?? Route
  return (
    <span className="fw-ld-chips is-one">
      <ToneChip tone={tone} icon={<StepIcon />} className="is-cut">
        <bdi className="fw-ld-chip-cut">
          <ChainStepName step={step} oneLine />
        </bdi>
      </ToneChip>
      <ToneChip tone={tone}>{`${step.done}/${step.total}`}</ToneChip>
    </span>
  )
}
