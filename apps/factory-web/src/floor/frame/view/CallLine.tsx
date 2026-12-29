'use client'

import { Ambulance, BellRing, ChevronDown, ChevronUp } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { useDataLanguage } from '../../../lib/floor-words/data-words'
import type { CallForMe } from '../../calls/api'
import { placeKey, placeName, toneOf, type SentAnswer } from '../../calls/model'
import { callWords } from '../../tasks/help/model'
import { comerOf } from '../call-size'
import '../../calls/calls.css'
import '../calls-over.css'

/** An open call as ONE line: who, where, and "Open" (../call-size.ts); of a call that is no person hurt also what is wrong. It says the truth about who comes: "is coming, since 4 min. Not there yet." The whole line is the press. View only. */
export function CallLine({ call, sent, more = 0, onOpen }: { readonly call: CallForMe; readonly sent?: SentAnswer | undefined; /** The line stands for so many other calls too (a window that asks for a PIN). */ readonly more?: number; readonly onOpen: () => void }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const lang = useDataLanguage()
  const Icon = call.hurt ? Ambulance : BellRing
  const comer = comerOf(call)
  const waits = sent !== undefined && sent.ticks !== 'recorded' && sent.ticks !== 'refused' && (sent.step === 'ON_THE_WAY' || sent.step === 'HERE')
  const who = call.hurt ? (call.by ? t('hurtBy', { name: call.by }) : t('hurt')) : call.by ? t('needs', { name: call.by }) : t('somebody')
  return (
    <button type="button" className="fw-call-line" data-tone={toneOf(call)} data-hurt={call.hurt ? 'true' : undefined} aria-expanded={false} onClick={onOpen}>
      <Icon className="fw-call-icon" aria-hidden />
      <span className="fw-call-line-text">
        <b>{who}</b>
        {/* On a phone's page the line of a person hurt says what and where, and who called when it is opened (../calls-over.css). */}
        {call.hurt ? (
          <span className="fw-call-line-hurt" aria-hidden>
            {t('hurt')}
          </span>
        ) : null}
        {call.hurt ? null : <span className="fw-call-line-what">{callWords(call.type, lang)}</span>}
        <span>{t(placeKey(call), { name: placeName(call) })}</span>
        {comer ? <span>{t(comer.here ? 'comer.here' : 'comer.coming', { name: comer.name ?? t(comer.office ? 'comer.office' : 'comer.somebody'), count: comer.minutes })}</span> : null}
        {waits ? <span>{fw('notKnownYet')}</span> : null}
        {more > 0 ? <span>{t('more', { count: more })}</span> : null}
      </span>
      <span className="fw-call-line-open">
        {fw('open')}
        <ChevronDown aria-hidden />
      </span>
    </button>
  )
}

/** "Make it small": the card becomes a line; it says nothing to anybody. */
export function MakeSmall({ onPress }: { readonly onPress: () => void }) {
  const fw = useFloorWords('floor-calls')
  return (
    <FloorButton size="md" variant="quiet" className="fw-calls-small" icon={<ChevronUp />} onClick={onPress}>
      {fw('small')}
    </FloorButton>
  )
}
