'use client'

import type { ReactNode } from 'react'
import { ArrowLeftRight, ArrowUpToLine, Check, ChevronRight, CircleAlert, Clock, CloudOff, Hand, Hourglass, List, Moon, Sun, TriangleAlert, UserX } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, type DepartmentTone } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import type { HandoverRead, LeaderDayRead, TeamRow } from '../../../basket/api'
import { SizeChip } from '../../../basket/check/SizeChip'
import { basketNameOf, deptOf } from '../../../basket/model'
import { BASKET_NS, BasketPic } from '../../../basket/parts'
import { floorDayTime, floorTime, floorTimeZone } from '../../../format'
import { SectionHead } from '../../view/parts'
import { DAY_NS, dayWord, isOfToday, SHOWN, type LateCard, type OfficeAnswer, type SharePerson } from '../model'
import './day.css'

/**
 * The first screen of the team leader, one card on top that changes with the shift, and under it only what this moment asks:
 *   START    who is here · Share out n baskets
 *   MIDDLE   how far today is · what may be late, each with its two acts · whose baskets wait because they are missing, else who has nothing
 *   END      what is done, half done and open · Hand over · what waits for tomorrow
 * What waits for the leader's answer stands above it (the calls by the page; here the answers of the office). Every other basket is one tap
 * away behind "All baskets". View only.
 */
export interface DayModel {
  readonly day: LeaderDayRead
  /** The leader's first name; null: not named. */
  readonly name: string | null
  /** The baskets the button shares out now; 0: none waits, or this person may not give. */
  readonly shares: number
  /** The people who are missing and have baskets, and how many baskets that is; null: nobody. */
  readonly away: { readonly names: readonly string[]; readonly count: number } | null
  /** Share-outs that wait on this phone (their baskets), and the last one the office did not take. */
  readonly keptCount: number
  readonly refused: { readonly id: string; readonly code: string; readonly count: number; readonly names: readonly string[] } | null
  readonly answers: readonly OfficeAnswer[]
  /** Told to the office, not answered. */
  readonly told: readonly { readonly id: string; readonly code: string }[]
  readonly late: readonly LateCard[]
  readonly free: readonly SharePerson[]
  readonly half: readonly TeamRow[]
  readonly tomorrow: readonly TeamRow[]
  readonly problems: number
  /** Every basket of the team (behind the last button). */
  readonly total: number
  readonly canGive: boolean
  readonly canHandover: boolean
  /** The note this leader wrote for the running shift; null: not yet. */
  readonly handedOver: HandoverRead | null
  /** When the next leader read this leader's note of the shift before; null: nobody did, or there is none. */
  readonly read: string | null
  readonly online: boolean
  /** A tap is on its way: its basket. */
  readonly busy: string | null
  readonly said: { readonly words: string; readonly tone: 'success' | 'danger' } | null
  readonly readAt: number
  readonly locale: string
}

export type DayAction =
  | { readonly type: 'share' }
  | { readonly type: 'shareAway' }
  | { readonly type: 'dropRefused'; readonly id: string }
  | { readonly type: 'answerSeen'; readonly answer: OfficeAnswer }
  | { readonly type: 'first'; readonly bundleId: string; readonly on: boolean }
  | { readonly type: 'tellLate'; readonly bundleId: string }
  | { readonly type: 'giveBasket'; readonly bundleId: string }
  | { readonly type: 'givePerson'; readonly key: string }
  | { readonly type: 'openBasket'; readonly code: string }
  | { readonly type: 'dayHandover' }
  | { readonly type: 'allBaskets' }
  /** The number of missing people was tapped: the Team part, at its − and +. */
  | { readonly type: 'missingOpen' }

type Act = (action: DayAction) => void

export function DayPart({ model, onAction, handover, above = false }: { readonly model: DayModel; readonly onAction: Act; /** Something waits for the leader's answer above: one late basket is shown, and who is free is said once that is done. The page stays at eight things to tap. */ readonly above?: boolean; /** The note of the leader before (its own card), under the morning's card. */ readonly handover?: ReactNode }) {
  const { day } = model
  const waits = above || model.answers.length > 0
  return (
    <>
      <OfficeAnswers model={model} onAction={onAction} />
      <Notices model={model} onAction={onAction} />
      <DayCard model={model} onAction={onAction} />
      {handover ?? null}
      <AwayLine model={model} onAction={onAction} />
      {day.moment === 'MIDDLE' ? <LateList model={model} onAction={onAction} shown={waits ? 1 : SHOWN.late} /> : null}
      {day.moment === 'MIDDLE' && !waits && !(model.away && model.canGive) ? <FreeLines model={model} onAction={onAction} /> : null}
      {day.moment === 'END' ? <EndLists model={model} onAction={onAction} /> : null}
      <AllButton model={model} onAction={onAction} />
    </>
  )
}

// ---- the card ------------------------------------------------------------------------------------------------------------------------------

const FACE = { START: Sun, MIDDLE: Clock, END: Moon } as const

function DayCard({ model, onAction }: { readonly model: DayModel; readonly onAction: Act }) {
  const t = useT(DAY_NS)
  const { day } = model
  const Face = FACE[day.moment]
  const clock = (at: string) => (isOfToday(at, day.today, floorTimeZone()) ? floorTime(at, { locale: model.locale }) : floorDayTime(at, { locale: model.locale }))
  const planned = day.plan.done + day.plan.open
  const title = day.moment === 'START' ? (model.name ? t('card.hello', { name: model.name }) : t('card.helloNoName')) : t(day.moment === 'MIDDLE' ? 'card.today' : 'card.end')
  return (
    <section className="fw-dy-card" aria-labelledby="fw-dy-title">
      <div className="fw-dy-head">
        <Face aria-hidden="true" />
        <h2 id="fw-dy-title">{title}</h2>
        <bdi className="fw-dy-time">{floorTime(model.readAt, { locale: model.locale })}</bdi>
      </div>
      {model.keptCount > 0 ? (
        <p role="status" className="fw-dy-kept">
          <CloudOff aria-hidden="true" />
          <span>{t('kept', { count: model.keptCount })}</span>
        </p>
      ) : null}
      {day.moment === 'START' ? (
        <>
          <div className="fw-dy-stats">
            <Stat tone="emerald" n={day.here} words={t('card.here', { count: day.here })} />
            <Stat tone={day.missing > 0 ? 'red' : 'slate'} n={day.missing} words={t('card.missing', { count: day.missing })} onPress={() => onAction({ type: 'missingOpen' })} />
            <Stat tone="blue" n={planned} words={t('card.forToday')} />
          </div>
          <ShareButton model={model} onAction={onAction} primary />
          {model.read ? (
            <p className="fw-dy-handed">
              <Check aria-hidden="true" />
              <span>{t('handover.read', { time: clock(model.read) })}</span>
            </p>
          ) : null}
        </>
      ) : null}
      {day.moment === 'MIDDLE' ? (
        <>
          <span className="fw-dy-bar" aria-hidden="true">
            <span style={{ inlineSize: `${planned === 0 ? 0 : Math.round((day.plan.done / planned) * 100)}%` }} />
          </span>
          <div className="fw-dy-far">
            <span>{planned === 0 ? t('card.noneToday') : t('card.done', { done: day.plan.done, count: planned })}</span>
            {model.late.length > 0 ? (
              <span className={`fw-ld-chip is-small ${departmentToneClass('red')}`}>
                <TriangleAlert aria-hidden="true" />
                {t('late.count', { count: model.late.length })}
              </span>
            ) : null}
          </div>
          {model.free.length === 0 ? <ShareButton model={model} onAction={onAction} /> : null}
        </>
      ) : null}
      {day.moment === 'END' ? (
        <>
          <div className="fw-dy-stats">
            <Stat tone="emerald" n={day.plan.done} words={t('card.doneToday')} />
            <Stat tone={model.half.length > 0 ? 'yellow' : 'slate'} n={model.half.length} words={t('card.half')} />
            <Stat tone={model.problems > 0 ? 'red' : 'slate'} n={model.problems} words={t('card.problems', { count: model.problems })} />
          </div>
          {model.canHandover ? (
            <>
              {model.handedOver ? (
                <p role="status" className="fw-dy-handed">
                  <Check aria-hidden="true" />
                  <span>{model.handedOver.seenAt ? t('handover.read', { time: clock(model.handedOver.seenAt) }) : t('handover.written', { time: clock(model.handedOver.writtenAt) })}</span>
                </p>
              ) : null}
              <FloorButton size={model.handedOver ? 'md' : 'lg'} variant={model.handedOver ? 'secondary' : 'primary'} block icon={<ArrowLeftRight />} onClick={() => onAction({ type: 'dayHandover' })}>
                {t(model.handedOver ? 'handover.change' : 'handover.open')}
              </FloorButton>
            </>
          ) : null}
        </>
      ) : null}
    </section>
  )
}

/** A number of the day. With `onPress` it is a button that leads to where the number is set: how many are missing, never who (baskets/team.ts). */
const Stat = ({ tone, n, words, onPress }: { readonly tone: DepartmentTone; readonly n: number; readonly words: string; readonly onPress?: () => void }) => {
  const look = `fw-dy-stat ${departmentToneClass(tone)}`
  const inside = (
    <>
      <b>{n}</b>
      <span>{words}</span>
    </>
  )
  if (!onPress) return <span className={look}>{inside}</span>
  return (
    <button type="button" className={look} onClick={onPress}>
      {inside}
      <ChevronRight aria-hidden="true" className="fw-dy-stat-go" />
    </button>
  )
}

function ShareButton({ model, onAction, primary = false }: { readonly model: DayModel; readonly onAction: Act; readonly primary?: boolean }) {
  const t = useT(DAY_NS)
  if (!model.canGive) return null
  // A site that names nobody has no proposal: that baskets wait is said all the same.
  if (model.shares === 0) return primary && model.keptCount === 0 && !model.away ? <p className="fw-dy-quiet">{model.day.waits > 0 ? t('share.waits', { count: model.day.waits }) : t('share.none')}</p> : null
  return (
    <FloorButton size={primary ? 'lg' : 'md'} variant={primary ? 'primary' : 'secondary'} block icon={<Hand />} onClick={() => onAction({ type: 'share' })}>
      {t('share.open', { count: model.shares })}
    </FloorButton>
  )
}

// ---- what waits for the leader ---------------------------------------------------------------------------------------------------------------

function OfficeAnswers({ model, onAction }: { readonly model: DayModel; readonly onAction: Act }) {
  const t = useT(DAY_NS)
  if (model.answers.length === 0) return null
  return (
    <ul className="fw-dy-cards" aria-label={t('answer.label')}>
      {model.answers.map((answer) => {
        const day = dayWord(answer.day, model.day.today)
        return (
          <li key={answer.id} className={`fw-dy-item ${departmentToneClass(answer.moved ? 'emerald' : 'orange')}`}>
            <ItemHead row={answer.basket} readAt={model.readAt} title={day ? t(answer.moved ? 'answer.moved' : 'answer.stays', { day: day.words }) : t(answer.moved ? 'answer.movedNoDay' : 'answer.staysNoDay')} sub={<Office at={answer.at} model={model} code={answer.basket.code} />} />
            <span className="fw-dy-acts">
              {answer.moved ? null : <FirstButton row={answer.basket} model={model} onAction={onAction} />}
              <FloorButton size="md" variant="secondary" icon={<Check />} onClick={() => onAction({ type: 'answerSeen', answer })}>
                {t('seen')}
              </FloorButton>
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function Office({ at, code, model }: { readonly at: string; readonly code: string; readonly model: DayModel }) {
  const t = useT(DAY_NS)
  const when = isOfToday(at, model.day.today, floorTimeZone()) ? floorTime(at, { locale: model.locale }) : floorDayTime(at, { locale: model.locale })
  return (
    <>
      <bdi>{basketNameOf(code)}</bdi> · {t('answer.office')} · <bdi>{when}</bdi>
    </>
  )
}

function Notices({ model, onAction }: { readonly model: DayModel; readonly onAction: Act }) {
  const t = useT(DAY_NS)
  const { refused } = model
  const told = model.told[0]
  return (
    <>
      {refused ? (
        <div role="alert" className="fw-floor-notice fw-dy-notice" data-tone="danger">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <CircleAlert />
          </span>
          <span>{refused.code === 'SHARE_STOPPED' && refused.names.length > 0 ? t('refused.STOPPED_BY', { count: refused.count, names: refused.names.join(', ') }) : t(`refused.${['SHARE_STOPPED', 'SHARE_ASKS', 'GIVE_OF_ANOTHER_DAY'].includes(refused.code) ? refused.code : 'other'}`, { count: refused.count })}</span>
          <FloorButton size="md" variant="secondary" icon={<Check />} onClick={() => onAction({ type: 'dropRefused', id: refused.id })}>
            {t('seen')}
          </FloorButton>
        </div>
      ) : null}
      {model.said ? (
        <p role={model.said.tone === 'danger' ? 'alert' : 'status'} className="fw-floor-notice" data-tone={model.said.tone}>
          <span className="fw-floor-inline-icon" aria-hidden="true">
            {model.said.tone === 'danger' ? <CircleAlert /> : <Check />}
          </span>
          {model.said.words}
        </p>
      ) : null}
      {told && model.day.moment === 'MIDDLE' ? (
        <div className="fw-floor-notice fw-dy-notice" data-tone="info">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <Hourglass />
          </span>
          <span>{model.told.length > 1 ? t('told.many', { count: model.told.length }) : t('told.one', { code: basketNameOf(told.code) })}</span>
        </div>
      ) : null}
    </>
  )
}

function AwayLine({ model, onAction }: { readonly model: DayModel; readonly onAction: Act }) {
  const t = useT(DAY_NS)
  if (!model.away || !model.canGive) return null
  return (
    <div className={`fw-dy-item is-line ${departmentToneClass('red')}`}>
      <span className="fw-dy-item-icon" aria-hidden="true">
        <UserX />
      </span>
      <span className="fw-dy-item-text">
        <b dir="auto">{t('away.who', { count: model.away.names.length, names: model.away.names.join(', ') })}</b>
        <span>{t('away.baskets', { count: model.away.count })}</span>
      </span>
      <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'shareAway' })}>
        {t('away.open')}
      </FloorButton>
    </div>
  )
}

// ---- midday --------------------------------------------------------------------------------------------------------------------------------

function LateList({ model, onAction, shown }: { readonly model: DayModel; readonly onAction: Act; readonly shown: number }) {
  const t = useT(DAY_NS)
  if (model.late.length === 0) return null
  return (
    <section className="fw-dy-sec" aria-label={t('late.title')}>
      <SectionHead title={t('late.title')} count={model.late.length} tone="red" />
      <ul className="fw-dy-cards">
        {model.late.slice(0, shown).map((card) => {
          const { basket } = card
          const day = dayWord(basket.due, model.day.today)
          return (
            <li key={basket.bundleId} className={`fw-dy-item ${departmentToneClass(card.why === 'DAY_OVER' ? 'red' : 'orange')}`}>
              <ItemHead
                row={basket}
                readAt={model.readAt}
                size
                title={
                  <>
                    <bdi>{basketNameOf(basket.code)}</bdi>
                    {day ? <> · {day.today ? t('today') : <bdi>{day.words}</bdi>}</> : null}
                  </>
                }
                sub={<Standing card={card} model={model} />}
                onOpen={() => onAction({ type: 'openBasket', code: basket.code })}
              />
              <span className="fw-dy-acts">
                {card.free && model.canGive ? (
                  <FloorButton size="md" variant="secondary" icon={<Hand />} onClick={() => onAction({ type: 'giveBasket', bundleId: basket.bundleId })}>
                    {t('give')}
                  </FloorButton>
                ) : (
                  <FirstButton row={basket} model={model} onAction={onAction} />
                )}
                <FloorButton size="md" variant="secondary" icon={<Clock />} onClick={() => onAction({ type: 'tellLate', bundleId: basket.bundleId })}>
                  {t('late.tell')}
                </FloorButton>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Where the basket stands and since when, and what still follows: "Stitching since 09:10. Then Quality, Packing". */
function Standing({ card, model }: { readonly card: LateCard; readonly model: DayModel }) {
  const t = useT(DAY_NS)
  const { basket } = card
  const dept = deptOf(basket.step.department, model.locale)?.shortName ?? t('noDept')
  const time = basket.since ? (isOfToday(basket.since, model.day.today, floorTimeZone()) ? floorTime(basket.since, { locale: model.locale }) : floorDayTime(basket.since, { locale: model.locale })) : null
  const waits = basket.state === 'WAITING'
  const then = card.then.map((look) => deptOf(look, model.locale)?.shortName).filter((name): name is string => Boolean(name))
  return (
    <>
      {time ? t(waits ? 'late.waitsSince' : 'late.atSince', { dept, time }) : t(waits ? 'late.waitsAt' : 'late.at', { dept })}
      {then.length > 0 ? ` ${t('late.then', { depts: then.join(', ') })}` : null}
    </>
  )
}

function FirstButton({ row, model, onAction }: { readonly row: TeamRow; readonly model: DayModel; readonly onAction: Act }) {
  const t = useT(DAY_NS)
  const tb = useT(BASKET_NS)
  return (
    <FloorButton size="md" variant="secondary" className={row.flags.first ? `fw-dy-on ${departmentToneClass('violet')}` : ''} data-on={row.flags.first ? 'true' : undefined} aria-pressed={row.flags.first} icon={<ArrowUpToLine />} heldReason={model.busy === row.bundleId ? tb('homePage.loading') : null} onClick={() => onAction({ type: 'first', bundleId: row.bundleId, on: !row.flags.first })}>
      {t(row.flags.first ? 'firstOn' : 'first')}
    </FloorButton>
  )
}

function FreeLines({ model, onAction }: { readonly model: DayModel; readonly onAction: Act }) {
  const t = useT(DAY_NS)
  if (!model.canGive || model.free.length === 0) return null
  const [person] = model.free
  return (
    <div className={`fw-dy-item is-line ${departmentToneClass('cyan')}`}>
      <PeoplePicture source={{ name: person!.name }} size="md" nameBeside />
      <span className="fw-dy-item-text">
        <b dir="auto">{model.free.length > 1 ? t('free.many', { name: person!.label, count: model.free.length - 1 }) : t('free.one', { name: person!.label })}</b>
        <span>{t('free.wait', { count: model.day.waits })}</span>
      </span>
      {/* One person: their baskets to choose from. Several: the proposal gives each of them one. */}
      <FloorButton size="md" variant="secondary" onClick={() => onAction(model.free.length > 1 && model.shares > 0 ? { type: 'share' } : { type: 'givePerson', key: person!.key })}>
        {t('give')}
      </FloorButton>
    </div>
  )
}

// ---- the evening ---------------------------------------------------------------------------------------------------------------------------

function EndLists({ model, onAction }: { readonly model: DayModel; readonly onAction: Act }) {
  const t = useT(DAY_NS)
  const lists = [
    { key: 'half', title: t('half.title'), rows: model.half, shown: SHOWN.half, tone: 'yellow' as const },
    { key: 'tomorrow', title: t('tomorrow.title'), rows: model.tomorrow, shown: SHOWN.tomorrow, tone: 'blue' as const },
  ]
  return (
    <>
      {lists.map(({ key, title, rows, shown, tone }) =>
        rows.length === 0 ? null : (
          <section key={key} className="fw-dy-sec" aria-label={title}>
            <SectionHead title={title} count={rows.length} tone={tone} />
            <ul className="fw-dy-list">
              {rows.slice(0, shown).map((row) => {
                const day = dayWord(row.due, model.day.today)
                const dept = deptOf(row.step.department, model.locale)?.shortName ?? t('noDept')
                const second = key === 'half' ? (row.worker?.name ?? null) : day ? (day.today ? t('today') : day.words) : null
                return (
                  <li key={row.bundleId}>
                    <ItemHead row={row} readAt={model.readAt} size title={<bdi>{basketNameOf(row.code)}</bdi>} sub={<>{dept}{second ? <> · <bdi>{second}</bdi></> : null}</>} onOpen={() => onAction({ type: 'openBasket', code: row.code })} />
                  </li>
                )
              })}
            </ul>
          </section>
        ),
      )}
    </>
  )
}

// ---- parts ---------------------------------------------------------------------------------------------------------------------------------

function ItemHead({ row, title, sub, readAt, size = false, onOpen }: { readonly row: TeamRow; readonly title: ReactNode; readonly sub: ReactNode; readonly readAt: number; readonly size?: boolean; readonly onOpen?: () => void }) {
  const body = (
    <>
      <BasketPic id={row.bundleId} code={row.code} label={row.label ?? null} picture={row.picture} size="line" now={readAt} />
      <span className="fw-dy-item-text">
        <b>{title}</b>
        <span>{sub}</span>
      </span>
      {size && row.size && (row.toMeasure || !/\s/.test(row.size)) ? <SizeChip size={row.size} toMeasure={Boolean(row.toMeasure)} stacked /> : null}
    </>
  )
  return onOpen ? (
    <button type="button" className="fw-dy-item-head" onClick={onOpen}>
      {body}
    </button>
  ) : (
    <span className="fw-dy-item-head">{body}</span>
  )
}

function AllButton({ model, onAction }: { readonly model: DayModel; readonly onAction: Act }) {
  const t = useT(DAY_NS)
  if (model.total === 0) return null
  return (
    <FloorButton size="md" variant="quiet" block icon={<List />} onClick={() => onAction({ type: 'allBaskets' })}>
      {t('all', { count: model.total })}
    </FloorButton>
  )
}
