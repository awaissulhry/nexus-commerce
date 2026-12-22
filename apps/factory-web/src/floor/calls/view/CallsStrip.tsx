'use client'

import { useEffect, useState } from 'react'
import { Ambulance, BellRing, Check, ChevronDown, ChevronUp, Footprints, MapPin, Package } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { EmergencyLine } from '../../frame/view/EmergencyLine'
import { useDataLanguage } from '../../../lib/floor-words/data-words'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import type { AnswerStep } from '../../basket/help/api'
import { callWords } from '../../tasks/help/model'
import { Ticks } from '../../tasks/shared/view/TaskParts'
import type { CallForMe } from '../api'
import { agoOf, buttonsOf, minutesSince, placeKey, placeName, shownCalls, toneOf, type SentAnswers } from '../model'
import '../calls.css'

/**
 * Somebody calls me: the first thing on every page of the floor. Who, what, where, how long, and one button, "I am coming"; then "Solved".
 * A person hurt is red and stands first. More than one: the first one whole, the others behind one press.
 */
export interface CallsStripProps {
  readonly calls: readonly CallForMe[]
  readonly sent: SentAnswers
  readonly onAnswer: (callId: string, step: AnswerStep) => void
  readonly onBasket: (code: string) => void
}

export function CallsStrip({ calls, sent, onAnswer, onBasket }: CallsStripProps) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const [all, setAll] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const shown = shownCalls(calls, sent)
  const any = shown.length > 0
  useEffect(() => {
    if (!any) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 20_000)
    return () => window.clearInterval(timer)
  }, [any, calls])
  if (!any) return null
  // Every person hurt is always on the screen, never behind the press.
  const first = Math.max(1, shown.filter((call) => call.hurt).length)
  const open = all ? shown : shown.slice(0, first)
  const more = shown.length - first
  return (
    <section className="fw-calls" aria-label={t('label')} aria-live={shown.some((call) => call.hurt) ? 'assertive' : 'polite'}>
      {open.map((call) => (
        <CallCard key={call.id} call={call} now={now} sent={sent[call.id]} onAnswer={onAnswer} onBasket={onBasket} />
      ))}
      {more > 0 ? (
        <FloorButton size="md" variant="secondary" block icon={all ? <ChevronUp /> : <ChevronDown />} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? fw('less') : fw('more', { count: more })}
        </FloorButton>
      ) : null}
    </section>
  )
}

function CallCard({ call, now, sent, onAnswer, onBasket }: { call: CallForMe; now: number; sent: SentAnswers[string] | undefined; onAnswer: CallsStripProps['onAnswer']; onBasket: CallsStripProps['onBasket'] }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const lang = useDataLanguage()
  const comes = call.mine || (sent?.step === 'ON_THE_WAY' && sent.ticks !== 'refused')
  const tone = toneOf(call, comes)
  const minutes = minutesSince(call.sentAt, now)
  const ago = agoOf(minutes)
  const place = placeName(call)
  const Icon = call.hurt ? Ambulance : BellRing
  const waits = sent !== undefined && sent.ticks !== 'refused' && sent.ticks !== 'recorded'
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
          <span className="fw-call-since">{minutes === 0 ? fw('now') : t(ago.key, { count: ago.count })}</span>
        </p>
        {call.note ? <p className="fw-call-note">{call.note}</p> : null}
        {comes ? <p className="fw-call-state">{fw(call.group === 'ASK' ? 'youTook' : 'youCome')}</p> : call.escalated ? <p className="fw-call-state">{fw('nobodyCame')}</p> : null}
        {sent?.ticks === 'refused' ? (
          <p className="fw-call-state" role="alert">
            {fw('failed')}
          </p>
        ) : waits ? (
          <p className="fw-call-state">
            <Ticks state={sent.ticks} />
          </p>
        ) : null}
      </div>
      <div className="fw-call-acts">
        {buttonsOf(call, sent?.ticks === 'refused' ? undefined : sent).map((button) => (
          <FloorButton key={button.word} size="lg" variant={button.word === 'coming' ? (call.hurt ? 'danger' : 'primary') : 'secondary'} block icon={button.step === 'SOLVED' ? <Check /> : <Footprints />} onClick={() => onAnswer(call.id, button.step)}>
            {fw(`act.${button.word}`)}
          </FloorButton>
        ))}
        {call.hurt ? <EmergencyLine /> : null}
        {call.basket ? (
          <FloorButton size="lg" variant="secondary" block icon={<Package />} onClick={() => onBasket(call.basket!.code)}>
            {call.basket.name}
          </FloorButton>
        ) : null}
      </div>
    </article>
  )
}
