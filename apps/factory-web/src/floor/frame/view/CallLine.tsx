'use client'

import { Ambulance, BellRing, ChevronDown, ChevronUp } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import type { CallForMe } from '../../calls/api'
import { placeKey, placeName, toneOf } from '../../calls/model'
import '../../calls/calls.css'
import '../calls-over.css'

/** An open call as ONE line: who, where, who comes, and "Open" (../call-size.ts). The whole line is the press. View only. */
export function CallLine({ call, onOpen }: { readonly call: CallForMe; readonly onOpen: () => void }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const Icon = call.hurt ? Ambulance : BellRing
  const comer = call.comers[0]
  const who = call.hurt ? (call.by ? t('hurtBy', { name: call.by }) : t('hurt')) : call.by ? t('needs', { name: call.by }) : t('somebody')
  return (
    <button type="button" className="fw-call-line" data-tone={toneOf(call)} aria-expanded={false} onClick={onOpen}>
      <Icon className="fw-call-icon" aria-hidden />
      <span className="fw-call-line-text">
        <b>{who}</b>
        <span>{comer ? (comer.name ? t('heard.comes', { name: comer.name }) : t('heard.comesSomeone')) : t(placeKey(call), { name: placeName(call) })}</span>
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
