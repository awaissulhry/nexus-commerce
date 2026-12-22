'use client'

import { Check, CheckCheck, Hourglass, MessageSquareText, Play, Send, UserCheck, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { ReadAloudButton } from '@nexus/ui/floor/ReadAloud/index'
import { StoreImage } from '../../../../lib/store-address/StoreImage' // never an expired file address
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useDsWords } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { floorDateTime } from '../../../format'
import { useFloorFormatLocale } from '../../../use-floor-locale'
import { Ticks, type TickState } from '../../../tasks/shared/view/TaskParts'
import type { AnswerStep, CallFlag } from '../api'
import { askIcon, askToIcon } from '../icons'
import { HeardLine } from '../../../calls/view/HeardLine'
import { askStateKey, askTakesIt, canTakeBack, askTo, isAskCode, leaderButtons } from '../model'
import '../help2.css'

/**
 * owb-fl8 step 2 — the ask on the basket (design § 5zf D; P/floor.js floorBasket's ask card): who answers (Designer · Team leader,
 * fixed by the code), what was asked, Asked → Works on it → Answered; and **An answer for you** with the answer's words (the call's
 * answer, read back) and Listen. The team leader answers an ask that is theirs with On my way / Solved. No chat (pick C).
 * owb-fl-lm2a (look match, P/floor.js `fask`): ONE tinted row in the colour of who answers — their mark, their name in bold over what
 * was asked, and the state chip (Asked, Works on it) at the end.
 * owr-s5-14 (look/S5.md W-19; walk 19 "you see Designer · Logo missing · Answered"; P/floor.js floorBasket `fasksOf` + `fa-ans`, ASK_STATE
 * done): an answered ask stays with a green "✓ Answered" chip (the read sends the newest answered ask while none is open); its answer's
 * words stand in its card as "Answer: …" (no Listen there: the prototype has none — the S5 lead, 2026-11-30). An answer of an older ask
 * keeps its own "An answer for you" card.
 * owr-s5-15: the locked basket's one-tap ask ("Let me work on this basket") shows to the team leader with Answered only; Answered gives
 * the basket to the one who asked.
 * owr-s5-40 step 2 (P/floor.js:67 the ask card `FL(to)`, `FL(k)`, `FW('answerW')`, `FW(wk2)`, `FW('askDone')`): on an Urdu floor its words are
 * the Urdu word above its small English word — who answers, what was asked, "Answer:", the state chip, the buttons, "An answer for you";
 * the office's answer and its time stay one (data).
 */

interface AnswerPicture {
  readonly fileId: string
  readonly src: string
}

/** The pictures that came with an answer, across the card: big enough to work from. */
function AnswerPictures({ pictures }: { pictures?: readonly AnswerPicture[] | undefined }) {
  const t = useT('floor-help2')
  if (!pictures || pictures.length === 0) return null
  return (
    <div className="fw-h2-answer-pics">
      {pictures.map((picture) => (
        <StoreImage key={picture.fileId} src={picture.src} alt={t('answer.picture')} decoding="async" />
      ))}
    </div>
  )
}

export interface AskCardModel {
  readonly ask: CallFlag | null
  /** owr-s5-14: `callId` — the ask it answers (absent: an older server; it then keeps its own card). */
  readonly answer: { readonly callId?: string; readonly words: string; readonly at: string; readonly pictures?: readonly AnswerPicture[] } | null
  /** The person answers calls (the team leader): only a team leader's ask, never the designer's. */
  readonly answers: boolean
  readonly pending: { readonly ticks: TickState } | null
  readonly speech: string
  readonly timeZone?: string
}

export function AskCardView({ model, onAnswer }: { model: AskCardModel; onAnswer: (step: AnswerStep) => void }) {
  const t = useT('floor-help2')
  const fw = useFloorWords('floor-help2')
  const ds = useDsWords()
  // owr-s5-4 step 1: the answer's time in the floor's language (Urdu: ur-PK, Latin digits).
  const locale = useFloorFormatLocale()
  const { ask, answer } = model
  const stateKey = ask ? askStateKey(ask) : null
  const answered = stateKey === 'ask.state.answered'
  // owr-s5-15 (W-19 (2)): who answers is the person the worker picked (the call's `to`), else by the code.
  const to = ask && isAskCode(ask.typeCode) ? askTo(ask.typeCode, ask.to) : null
  const theirs = Boolean(ask) && model.answers && to === 'TEAM_LEADER' && !answered
  // owr-s5-15 (P/fsteps.js:138): the locked basket's ask has Answered only — no On my way / I take it (the answer gives the basket).
  const buttons = theirs && ask ? leaderButtons(ask).filter((step) => step !== 'ON_THE_WAY' || askTakesIt(ask.typeCode)) : []
  // owr-s5-14: the answer of THIS answered ask stands in its card (P `fa-ans`); another ask's answer keeps its own card.
  const inCard = answer && ask && answered && answer.callId !== undefined && answer.callId === ask.callId ? answer : null
  const apart = answer && !inCard ? answer : null
  if (!(ask && stateKey) && !answer) return null
  return (
    <>
      {ask && stateKey ? (
        <section className="fw-h2-ask" data-to={to ?? undefined} data-state={answered ? 'answered' : undefined} aria-label={t('ask.cardLabel')}>
          <div className="fw-h2-ask-row">
            <span className="fw-h2-ask-icon" aria-hidden>
              {to ? askToIcon(to) : askIcon(ask.typeCode)}
            </span>
            <div className="fw-h2-card-text">
              {to ? <p className="fw-h2-card-title">{fw(`ask.to.${to}`)}</p> : null}
              <p className="fw-h2-card-words">{isAskCode(ask.typeCode) ? fw(`ask.code.${ask.typeCode}`) : fw('ask.cardLabel')}</p>
              {inCard ? (
                <p className="fw-h2-ask-answer">
                  <MessageSquareText aria-hidden />
                  <span>
                    <span>{fw('answer.prefix')}</span> {/* The answer as the office wrote it: never translated, never changed. */}
                    <bdi>{inCard.words}</bdi>
                  </span>
                </p>
              ) : null}
              {inCard ? <AnswerPictures pictures={inCard.pictures} /> : null}
            </div>
            {/* owr-s5-f2 (P fplus.js:50 ASK_STATE.cust): "With the customer" — violet, the send icon. */}
            <span className="fw-h2-chip" data-tone={stateKey === 'ask.state.asked' ? 'warning' : answered ? 'success' : stateKey === 'ask.state.customer' ? 'violet' : 'info'}>
              {stateKey === 'ask.state.asked' ? <Hourglass aria-hidden /> : answered ? <Check aria-hidden /> : stateKey === 'ask.state.customer' ? <Send aria-hidden /> : <Play aria-hidden />}
              {fw(stateKey)}
            </span>
          </div>
          {!model.answers && stateKey === 'ask.state.asked' ? <HeardLine call={{ status: ask.state, heard: ask.heard }} /> : null}
          {buttons.length > 0 || canTakeBack(ask) ? (
            <div className="fw-h2-actions" role="group" aria-label={t('card.answer')}>
              {canTakeBack(ask) ? (
                <FloorButton variant="secondary" icon={<X />} heldReason={model.pending ? t('card.pending') : null} onClick={() => onAnswer('CANCELLED')}>
                  {fw('card.mistake')}
                </FloorButton>
              ) : null}
              {buttons.includes('ON_THE_WAY') ? (
                <FloorButton variant="primary" icon={<UserCheck />} heldReason={model.pending ? t('card.pending') : null} onClick={() => onAnswer('ON_THE_WAY')}>
                  {fw('card.onMyWay')}
                </FloorButton>
              ) : null}
              {buttons.includes('SOLVED') ? (
                <FloorButton variant="success" icon={<Check />} heldReason={model.pending ? t('card.pending') : null} onClick={() => onAnswer('SOLVED')}>
                  {fw('ask.answered')}
                </FloorButton>
              ) : null}
            </div>
          ) : null}
          {model.pending ? (
            <p className="fw-h2-ticks">
              <Ticks state={model.pending.ticks} />
            </p>
          ) : null}
        </section>
      ) : null}
      {apart ? (
        <section className="fw-h2-card" data-tone="success" aria-label={t('answer.title')}>
          <div className="fw-h2-card-head">
            <span className="fw-h2-card-icon" data-tone="success" aria-hidden>
              <MessageSquareText />
            </span>
            <div className="fw-h2-card-text">
              <p className="fw-h2-card-title">
                <CheckCheck aria-hidden className="fw-floor-inline-icon" /> {fw('answer.title')}
              </p>
              {/* The answer as the office wrote it: never translated, never changed. */}
              <p className="fw-h2-card-words">{apart.words}</p>
              <p className="fw-floor-muted">{floorDateTime(apart.at, { locale, timeZone: model.timeZone })}</p>
            </div>
          </div>
          <AnswerPictures pictures={apart.pictures} />
          <ReadAloudButton text={apart.words} lang={model.speech} labels={ds.readAloud} />
        </section>
      ) : null}
    </>
  )
}
