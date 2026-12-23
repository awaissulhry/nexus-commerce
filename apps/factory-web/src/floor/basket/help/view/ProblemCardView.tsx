'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { Building2, Camera, Check, CheckCheck, Eye, Hourglass, MapPin, Mic, TriangleAlert, UserCheck, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useT } from '../../../../lib/i18n/provider'
import { TaskLine, Ticks, type TickState } from '../../../tasks/shared/view/TaskParts'
import type { AnswerStep, CallFlag } from '../api'
import { HeardLine } from '../../../calls/view/HeardLine'
import { canTakeBack, CARD_TONE, cardStateOf, cardWordsKey, isProblemCode, leaderButtons, mediaHeld, spotPlace, spotShown, workerCanSolve, type CardState } from '../model'
import '../help2.css'

/**
 * owb-fl8 step 1 — the red card of a problem on the basket (design § 5zf B; P/fplus.js probCard, fCallCards): what was told, its
 * state **Told → The team leader comes → Solved** with the minutes, "It is at the office now" after its time, "The office prints it
 * again" for a lost or damaged page; the place on the picture (only where the server keeps it), a photo, a voice note (online);
 * **On my way** and **Solved** for the team leader, **Solved** for the worker. The view fetches nothing (ProblemCard.tsx sends).
 * owb-fl-lm2b (look match, P/fplus.js probCard `.fprob2`): ONE red card — the warning mark, what was told in bold, the state chip with
 * the minutes, the place on the picture; Show the place · Photo · Voice as tiles; On my way (blue) and Solved (green) outlined.
 * owr-s5-40 step 2 (P/fplus.js:119 probCard `FL(k)`, `FW(wk)`, `FW(word)`, `FW('onMyWay')`, `FW('solved')`): on an Urdu floor what was told,
 * the state chip, the three tiles and the two buttons are the Urdu word above its small English word; the minutes and the lines that say
 * what just happened stay one.
 */

export type CardAction = { readonly type: 'spot' } | { readonly type: 'photo' } | { readonly type: 'voice' } | { readonly type: 'answer'; readonly step: AnswerStep }

export interface ProblemCardModel {
  readonly flag: CallFlag
  readonly picture: string | null
  readonly online: boolean
  /** The person answers calls (the team leader): On my way, then Solved. */
  readonly answers: boolean
  /** An answer saved on this phone and its ticks; null: none. */
  readonly pending: { readonly step: AnswerStep; readonly ticks: TickState } | null
  /** A photo or voice note just went to the office. */
  readonly sent: 'photo' | 'voice' | 'spot' | null
}

const STATE_ICON: Readonly<Record<CardState, typeof Hourglass>> = { TOLD: Hourglass, SEEN: Eye, COMES: UserCheck, OFFICE: Building2, SOLVED: CheckCheck }

export function ProblemCardView({ model, onAction }: { model: ProblemCardModel; onAction: (action: CardAction) => void }) {
  const t = useT('floor-help2')
  const fw = useFloorWords('floor-help2')
  const { flag } = model
  const state = cardStateOf(flag)
  if (!state) return null
  const tone = CARD_TONE[state]
  const StateIcon = STATE_ICON[state]
  const offline = mediaHeld(model.online) ? t('media.offline') : null
  const open = state !== 'SOLVED'
  const answers = model.answers ? leaderButtons(flag) : []
  const workerSolve = !model.answers && workerCanSolve(flag)
  const spot = spotShown(flag)
  const place = spot && typeof flag.spot === 'number' ? spotPlace(flag.spot) : null

  return (
    <section className="fw-h2-prob" data-state={state} aria-label={t('card.label')}>
      <div className="fw-h2-prob-head">
        {state === 'SOLVED' ? <Check className="fw-h2-prob-icon" aria-hidden /> : <TriangleAlert className="fw-h2-prob-icon" aria-hidden />}
        <div className="fw-h2-card-text">
          <p className="fw-h2-card-title">{isProblemCode(flag.typeCode) ? fw(`problem.code.${flag.typeCode}`) : fw('card.label')}</p>
          <div className="fw-h2-chips">
            <span className="fw-h2-chip" data-tone={tone}>
              <StateIcon aria-hidden />
              {fw(cardWordsKey(state))}
            </span>
            {open ? <span className="fw-h2-minutes">{t('card.minutes', { count: flag.minutes })}</span> : null}
          </div>
        </div>
        {place ? (
          <span className="fw-h2-spotpic" aria-label={t('spot.shown', { no: (flag.spot as number) + 1 })} role="img">
            {model.picture ? <StoreImage src={model.picture} alt="" /> : null}
            <span className="fw-h2-dot" style={{ left: `${place.left}%`, top: `${place.top}%` }} />
          </span>
        ) : null}
      </div>
      {open ? (
        <div className="fw-h2-prob-add" data-count={spot ? 3 : 2} role="group" aria-label={t('card.add')}>
          {spot ? (
            <FloorButton variant="secondary" className="fw-h2-wtile" icon={<MapPin />} heldReason={offline} onClick={() => onAction({ type: 'spot' })}>
              {fw('card.spot')}
            </FloorButton>
          ) : null}
          <FloorButton variant="secondary" className="fw-h2-wtile" icon={<Camera />} heldReason={offline} onClick={() => onAction({ type: 'photo' })}>
            {fw('card.photo')}
          </FloorButton>
          <FloorButton variant="secondary" className="fw-h2-wtile" icon={<Mic />} heldReason={offline} onClick={() => onAction({ type: 'voice' })}>
            {fw('window.voice')}
          </FloorButton>
        </div>
      ) : null}
      {!model.answers && state === 'TOLD' ? <HeardLine call={{ status: flag.state, heard: flag.heard }} /> : null}
      {offline && open ? <p className="fw-floor-muted">{offline}</p> : null}
      {open && (answers.length > 0 || workerSolve || canTakeBack(flag)) ? (
        <div className="fw-h2-prob-answer" role="group" aria-label={t('card.answer')}>
          {canTakeBack(flag) ? (
            <FloorButton variant="secondary" className="fw-h2-inl" icon={<X />} heldReason={model.pending ? t('card.pending') : null} onClick={() => onAction({ type: 'answer', step: 'CANCELLED' })}>
              {fw('card.mistake')}
            </FloorButton>
          ) : null}
          {answers.includes('ON_THE_WAY') ? (
            <FloorButton variant="secondary" className="fw-h2-inl" data-tone="info" icon={<UserCheck />} heldReason={model.pending ? t('card.pending') : null} onClick={() => onAction({ type: 'answer', step: 'ON_THE_WAY' })}>
              {fw('card.onMyWay')}
            </FloorButton>
          ) : null}
          {answers.includes('SOLVED') || workerSolve ? (
            <FloorButton variant="secondary" className="fw-h2-inl" data-tone="success" icon={<Check />} heldReason={model.pending ? t('card.pending') : null} onClick={() => onAction({ type: 'answer', step: 'SOLVED' })}>
              {fw('card.solved')}
            </FloorButton>
          ) : null}
        </div>
      ) : null}
      {model.pending ? (
        <p className="fw-h2-ticks">
          <Ticks state={model.pending.ticks} />
        </p>
      ) : null}
      {model.sent ? (
        <TaskLine tone="success" icon={<Check />}>
          {t(`card.sent.${model.sent}`)}
        </TaskLine>
      ) : null}
      {state === 'OFFICE' ? (
        <TaskLine tone="danger" icon={<TriangleAlert />}>
          {t('card.officeNote')}
        </TaskLine>
      ) : null}
    </section>
  )
}
