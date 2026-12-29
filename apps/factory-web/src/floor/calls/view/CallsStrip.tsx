'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Ambulance, BellRing, Check, ChevronDown, ChevronUp, Footprints, MapPin, MapPinCheck, Package, Undo2, X, type LucideIcon } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useDataLanguage } from '../../../lib/floor-words/data-words'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { afterLook } from '../../frame/press-look'
import { callWords } from '../../tasks/help/model'
import { Ticks, type TickState } from '../../tasks/shared/view/TaskParts'
import type { CallForMe } from '../api'
import { agoOf, buttonsOf, cardToShow, mineOf, minutesSince, placeKey, placeName, shownCalls, toneOf, type Cards, type CardState, type CardWord, type SentAnswers } from '../model'
import { NotSentYet } from './NotSentYet'
import { NumberLine } from './NumberLine'
import '../calls.css'

/**
 * Somebody calls me: the first thing on every page of the floor. Who, what, where, how long, and one button, "I am coming"; then "Solved"
 * (a person hurt: "I am here" between them; it asks if I am with the person, and "Solved" if the person is helped).
 * A person hurt is red and stands first. More than one: the first one whole, the others behind one press.
 */
export interface CallsStripProps {
  readonly calls: readonly CallForMe[]
  /** Every call of this person, when some of them stand as one line beside these cards: a card still says that there is another person hurt. */
  readonly among?: readonly CallForMe[]
  readonly sent: SentAnswers
  readonly cards: Cards
  readonly onPress: (callId: string, word: CardWord) => void
  /** The buttons of this card were drawn, or say something else now. */
  readonly onDrawn: (callId: string) => void
  /** Null: the basket is not opened from here (a window is open). */
  readonly onBasket: ((code: string) => void) | null
  /** The emergency number of this device's site; a call for a person hurt brings the number of its own site. Null: none is known. */
  readonly number: string | null
  /** The call whose button was pressed too soon after it appeared: said in that very place. */
  readonly onceMore?: string | null
  /** This person's own call for a person hurt that the office has not yet: where it stands. Null: none (or its own page says it). */
  readonly unsent?: TickState | null
}

export function CallsStrip({ calls, among = calls, sent, cards, onPress, onDrawn, onBasket, number, onceMore = null, unsent = null }: CallsStripProps) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const [all, setAll] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const shown = shownCalls(calls, sent, cards)
  const hurt = shownCalls(among, sent, cards).filter((call) => call.hurt && !call.closed)
  const any = shown.length > 0
  // Every person hurt is always on the screen, never behind the press.
  const first = Math.max(1, shown.filter((call) => call.hurt).length)
  const strip = useRef<HTMLElement>(null)
  const last = useRef<{ readonly all: boolean; readonly ids: readonly string[] }>({ all: false, ids: [] })
  // A card that came stands in the box at once, not above or under its edge: a person hurt whatever is open or read there (their card stands first in the
  // list), and the first one of "1 more call" when that was pressed. Every card moved under the finger then: none takes a press for a moment.
  useLayoutEffect(() => {
    const before = last.current
    last.current = { all, ids: shown.map((call) => call.id) }
    const came = cardToShow(before, shown, all, first)
    if (came !== null && showCard(strip.current, came)) shown.forEach((call) => onDrawn(call.id))
  })
  useEffect(() => {
    if (!any) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 20_000)
    return () => window.clearInterval(timer)
  }, [any, calls])
  if (!any && unsent === null) return null
  const open = all ? shown : shown.slice(0, first)
  const more = shown.length - first
  return (
    <section ref={strip} className="fw-calls" aria-label={t('label')} aria-live={shown.some((call) => call.hurt) ? 'assertive' : 'polite'}>
      {unsent === null ? null : <NotSentYet number={number} ticks={unsent} />}
      {open.map((call) => (
        <CallCard key={call.id} call={call} others={call.hurt && !call.closed ? hurt.filter((one) => one.id !== call.id) : NO_OTHERS} now={now} sent={sent[call.id]} card={cards[call.id]} onPress={onPress} onDrawn={onDrawn} onBasket={onBasket} number={number} onceMore={onceMore === call.id} />
      ))}
      {more > 0 ? (
        <FloorButton size="md" variant="secondary" block icon={all ? <ChevronUp /> : <ChevronDown />} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? fw('less') : fw('more', { count: more })}
        </FloorButton>
      ) : null}
    </section>
  )
}

/** The box of the cards scrolls by itself (../../frame/calls-over.css): a card that does not stand whole inside of it is brought to its top. True: it moved. */
function showCard(strip: HTMLElement | null, index: number): boolean {
  const box = strip?.parentElement
  const card = strip?.querySelectorAll('.fw-call')[index]
  if (!box || !card) return false
  const at = card.getBoundingClientRect()
  const edge = box.getBoundingClientRect()
  if (at.top >= edge.top - 1 && at.bottom <= edge.bottom + 1) return false
  const before = box.scrollTop
  box.scrollTop += at.top - edge.top
  return box.scrollTop !== before
}

const NO_OTHERS: readonly CallForMe[] = []
const ICONS: Readonly<Record<CardWord, LucideIcon>> = { coming: Footprints, takeIt: Footprints, here: MapPinCheck, withThem: MapPinCheck, cannot: Undo2, solved: Check, helped: Check, answered: Check, notYet: X, ok: Check }

function CallCard({ call, others, now, sent, card, onPress, onDrawn, onBasket, number, onceMore }: { call: CallForMe; /** The other open calls for a person hurt: perhaps the same person. */ others: readonly CallForMe[]; now: number; number: string | null; onceMore: boolean; sent: SentAnswers[string] | undefined; card: CardState | undefined; onPress: CallsStripProps['onPress']; onDrawn: CallsStripProps['onDrawn']; onBasket: CallsStripProps['onBasket'] }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const lang = useDataLanguage()
  const { comes, here } = mineOf(call, sent)
  const tone = toneOf(call, comes)
  const minutes = minutesSince(call.sentAt, now)
  const ago = agoOf(minutes)
  const place = placeName(call)
  const since = <span className="fw-call-since">{minutes === 0 ? fw('now') : t(ago.key, { count: ago.count })}</span>
  const Icon = call.hurt ? Ambulance : BellRing
  const waits = sent !== undefined && sent.ticks !== 'refused' && sent.ticks !== 'recorded'
  const buttons = buttonsOf(call, sent, card?.stage ?? null)
  const asks = buttons.some(({ word }) => word === 'helped') ? 'askHelped' : buttons.some(({ word }) => word === 'withThem') ? 'askHere' : null
  const offered = buttons.map(({ word }) => word).join(' ')
  const tellDrawn = useRef(onDrawn)
  tellDrawn.current = onDrawn
  useEffect(() => {
    tellDrawn.current(call.id)
  }, [call.id, offered])
  return (
    <article className="fw-call" data-tone={tone} data-hurt={call.hurt ? 'true' : undefined}>
      <Icon className="fw-call-icon" aria-hidden />
      <div className="fw-call-text">
        <h2 className="fw-call-who">
          {call.hurt ? (call.by ? t('hurtBy', { name: call.by }) : fw('hurt')) : call.by ? t('needs', { name: call.by }) : fw('somebody')}
        </h2>
        <p className="fw-call-what">
          {call.hurt ? null : <strong>{callWords(call.type, lang)}</strong>}
          <span className="fw-call-where">
            <MapPin aria-hidden />
            {t(placeKey(call), { name: place })}
          </span>
          {call.hurt ? null : since}
        </p>
        {/* A person hurt: what brings somebody to them stands first, and whether there is a second one; the button at the foot of the box may lie on what follows. */}
        {call.place.maybe ? <p className="fw-call-state">{call.place.maybe}</p> : null}
        {others.map((one) => {
          const rang = agoOf(minutesSince(one.sentAt, now))
          return (
            <p key={one.id} className="fw-call-state">
              {t('otherCall', { place: placeName(one) || t('place.UNKNOWN'), ago: rang.count === 0 ? t('now') : t(rang.key, { count: rang.count }) })}
            </p>
          )
        })}
        {call.hurt ? <p>{since}</p> : null}
        {call.device ? <p className="fw-call-state">{t('from', { name: call.device })}</p> : null}
        {call.hurt ? <NumberLine number={call.emergency ?? number} /> : null}
        {call.note ? <p className="fw-call-note">{call.note}</p> : null}
        {call.before ? <p className="fw-call-state">{t('moved', { name: call.before })}</p> : null}
        {asks ? (
          <p className="fw-call-state" role="alert">
            {fw(asks)}
          </p>
        ) : call.closed ? (
          <p className="fw-call-state" role="alert">
            {fw(`closed.${call.closed}`)} {fw('closed.look')}
          </p>
        ) : comes ? (
          <p className="fw-call-state">{fw(waits && (sent.step === 'ON_THE_WAY' || sent.step === 'HERE') ? 'notKnownYet' : call.group === 'ASK' ? 'youTook' : here ? 'youHere' : call.again ? 'again' : 'youCome')}</p>
        ) : call.escalated && call.comers.length === 0 ? (
          <p className="fw-call-state">{fw('nobodyCame')}</p>
        ) : null}
        {call.hurt && !call.closed && call.comers.length > 0 ? (
          <ul className="fw-call-comers">
            {call.comers.map((comer, index) => (
              <li key={index}>{t(comer.here ? 'comer.here' : 'comer.coming', { name: comer.name ?? t(comer.office ? 'comer.office' : 'comer.somebody'), count: comer.minutes })}</li>
            ))}
          </ul>
        ) : null}
        {sent?.ticks === 'refused' ? (
          <p className="fw-call-state" role="alert">
            {fw(sent.calledAgain ? 'calledAgain' : 'failed')}
          </p>
        ) : waits ? (
          <p className="fw-call-state">
            <Ticks state={sent.ticks} />
          </p>
        ) : null}
      </div>
      <div className="fw-call-acts">
        {onceMore ? (
          <p className="fw-call-again" role="alert">
            {fw('onceMore')}
          </p>
        ) : null}
        {buttons.map(({ word }) => {
          const ButtonIcon = ICONS[word]
          return (
            <FloorButton key={word} size="lg" variant={word === 'coming' || word === 'here' ? (call.hurt ? 'danger' : 'primary') : 'secondary'} block icon={<ButtonIcon />} onClick={() => afterLook(`${call.id}.${word}`, () => onPress(call.id, word))}>
              {fw(`act.${word}`)}
            </FloorButton>
          )
        })}
        {call.basket && onBasket ? (
          <FloorButton size="lg" variant="secondary" block className="fw-call-basket" icon={<Package />} onClick={() => onBasket(call.basket!.code)}>
            {call.basket.name}
          </FloorButton>
        ) : null}
      </div>
    </article>
  )
}
