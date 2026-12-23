'use client'

import type { ReactNode } from 'react'
import { CalendarDays, Clock, Hourglass, Package, Pause, Pin, Play, RotateCcw, TriangleAlert, UserX } from 'lucide-react'
import { businessDate } from '@nexus/factory-domain/core/time'
import { departmentToneClass, departmentToneOf, type DepartmentTone } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import type { BoardCard } from '../api'
import { BASKETS_NAMESPACE, cardPictureOf, cardStateOf, cardWhatOf, cardWhatWithSize, cardWhoOf, hasProblem, isLate, nearDayOf, type CardState } from '../model'
import { basketNameOf } from '../../../../lib/production/basket-name'
import { lateKeyOf } from '../../../../lib/production/late'
import { basketTeamsOf } from '../../../../lib/production/basket-teams'

/**
 * owb-fl9 step 1, owb-fl-lm3b (look match: P/ui.js basketCard, the office door; P/css/q-office.css `.office .board .bb .bcard`) — one
 * basket on the office's Baskets board: the department's colour on its edge, its picture on top, its B-number on ONE line, the
 * customer's NAME (only for people allowed that customer; else its code), its team's picture, its state, a problem, late, the person
 * who has it (only where the site names workers). A button: it opens the basket window. Never a price.
 * owb-fl-lm8 (look G6; P/ui.js basketCard `.bt`): under the number what the basket is ("Race suit No. 19 · 20 pieces"), bold.
 * owb-fl-lm11 (look row 28; P/ui.js basketCard `.bs`): then the customer and what the basket is made of ("Seed Racing · Black").
 */

const STATE_LOOK: Readonly<Record<CardState, { readonly tone: DepartmentTone; readonly icon: ReactNode }>> = {
  WAITING: { tone: 'slate', icon: <Hourglass /> },
  WORKING: { tone: 'cyan', icon: <Play /> },
  PAUSED: { tone: 'yellow', icon: <Pause /> },
  READY: { tone: 'emerald', icon: <Package /> },
}

/** A small flag in one of the ten tones: an icon and a word (never colour alone). */
export function BoardFlag({ tone, icon, children }: { readonly tone: DepartmentTone; readonly icon: ReactNode; readonly children: ReactNode }) {
  return (
    <span className={`fw-bb-flag ${departmentToneClass(tone)}`}>
      <span aria-hidden>{icon}</span>
      {children}
    </span>
  )
}

export function BasketCard({ card, ready, onOpen }: { card: BoardCard; ready: boolean; onOpen: (card: BoardCard) => void }) {
  const t = useT(BASKETS_NAMESPACE)
  const state = cardStateOf(card, ready)
  const look = STATE_LOOK[state]
  const tone: DepartmentTone = ready ? 'emerald' : departmentToneOf(card.step?.department?.tone)
  const picture = cardPictureOf(card.code, card.bundleId, card.picture)
  const what = cardWhatWithSize(cardWhatOf(card, (count) => t('card.pieces', { count })), card.size, (size) => t('card.size', { size }))
  const near = nearDayOf(card, businessDate(new Date()))
  return (
    <button type="button" className={`fw-bb-card ${departmentToneClass(tone)}`} data-problem={hasProblem(card) || undefined} onClick={() => onOpen(card)} aria-label={t('card.open', { code: basketNameOf(card.code) })}>
      <RecordPicture source="basket" recordId={card.bundleId} number={card.code} picture={picture?.picture ?? null} held={picture?.held ?? null} size="line" />
      {/* owr-s5-f3 (look18 N4; P office.js:174 "B-0405"): the basket's name, as the floor and the printed card */}
      <bdi className="fw-bb-code">{basketNameOf(card.code)}</bdi>
      {what ? <bdi className="fw-bb-what">{what}</bdi> : null}
      <span className="fw-bb-who">{cardWhoOf(card, t('card.leatherNone'))}</span>
      <span className="fw-bb-chips">
        {/* owr-s5-f4 (look18 N11; P ui.js:105 basketTeamBadges): every team the basket is with — two teams together draw both marks */}
        {basketTeamsOf(card).map((team) => (
          <PeoplePicture key={team.id} source={{ name: team.name, who: 'team', kind: team.pictureKind ?? null, icon: team.pictureIcon ?? null, colour: team.pictureColour ?? null }} size="sm" />
        ))}
        {card.flags?.first ? (
          <BoardFlag tone="violet" icon={<Pin />}>
            {t('card.first')}
          </BoardFlag>
        ) : null}
        {ready ? null : (
          <BoardFlag tone={look.tone} icon={look.icon}>
            {t(`state.${state}`)}
          </BoardFlag>
        )}
        {card.sentBack ? (
          <BoardFlag tone="yellow" icon={<RotateCcw />}>
            {t('card.cameBack')}
          </BoardFlag>
        ) : null}
        {hasProblem(card) ? (
          <BoardFlag tone="red" icon={<TriangleAlert />}>
            {t('card.problem')}
          </BoardFlag>
        ) : null}
        {/* The day is over (red) and "the floor says it will be late" (yellow) are two things, in two colours and two words. */}
        {card.nobody ? (
          <BoardFlag tone="yellow" icon={<UserX />}>
            {t('card.nobody')}
          </BoardFlag>
        ) : null}
        {near ? (
          <BoardFlag tone="yellow" icon={<CalendarDays />}>
            {t(`card.${near}`)}
          </BoardFlag>
        ) : null}
        {isLate(card) ? (
          <BoardFlag tone={card.lateBy?.why === 'FLOOR_SAYS' ? 'yellow' : 'red'} icon={<Clock />}>
            {card.lateBy ? t(lateKeyOf('card', card.lateBy), { count: card.lateBy.days }) : t('card.late')}
          </BoardFlag>
        ) : null}
        {card.worker?.name ? (
          <span className="fw-bb-worker">
            <PeoplePicture source={{ name: card.worker.name }} size="sm" nameBeside />
            <bdi>{card.worker.name.split(' ')[0]}</bdi>
          </span>
        ) : null}
      </span>
    </button>
  )
}
