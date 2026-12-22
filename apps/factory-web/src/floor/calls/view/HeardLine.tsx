'use client'

import { BellOff, BellRing, Eye, Megaphone, PhoneCall, Smartphone } from 'lucide-react'
import { EMERGENCY_NUMBER } from '@nexus/factory-domain/safety/incidents/rules'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { heardLineOf, phonesLineOf, saysSentOnly, sentToOf, type HeardCallLine } from '../heard'
import { useUnanswered } from '../use-unanswered'

/**
 * What the caller may believe about their call, under it: who has it on a screen and that nobody has seen it yet; who has seen it; or that
 * nobody on the floor has it now, with what to do then. And what its alarm did on the phones that sleep. A person
 * is hurt and nobody answered for half a minute: what to do now stands first. Never a comfort that is not true.
 */
export function HeardLine({ call, hurtSince = null, emergency = EMERGENCY_NUMBER }: { readonly call: HeardCallLine; /** A person is hurt: when they called. */ readonly hurtSince?: string | null; readonly emergency?: string }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const unanswered = useUnanswered(hurtSince, call.status)
  const phones = phonesLineOf(call)
  const said = heardLineOf(call)
  // One line, not two: what the phones did says more than "not seen yet". No phone reached: both, for the call is on their screens still.
  const joined = phones !== null && phones.count > 0 && saysSentOnly(said)
  const line = joined ? null : said
  const to = joined ? sentToOf(call) : null
  if (!line && !phones && !unanswered) return null
  const rang = phones ? (
    <TaskLine tone={phones.tone} icon={phones.tone === 'danger' ? <BellOff /> : <BellRing />} alert={phones.tone === 'danger'}>
      {to ? `${t(to.key, { names: to.names, ...(to.count === undefined ? {} : { count: to.count }) })} ` : ''}
      {phones.count > 0 ? t(to && phones.key === 'heard.rung' ? 'heard.rungToo' : phones.key, { count: phones.count }) : fw(phones.key)}
    </TaskLine>
  ) : null
  return (
    <>
      {unanswered ? (
        <TaskLine tone="danger" icon={<PhoneCall />} alert>
          {t('heard.unanswered', { number: emergency })}
        </TaskLine>
      ) : null}
      {line ? (
        <TaskLine tone={line.tone} icon={line.tone === 'danger' ? <Megaphone /> : line.key === 'heard.seen' || line.key === 'heard.seenBy' ? <Eye /> : <Smartphone />} alert={line.tone === 'danger'}>
          {line.names ? t(line.key, { names: line.names, ...(line.count === undefined ? {} : { count: line.count }) }) : fw(line.key)}
        </TaskLine>
      ) : null}
      {rang}
    </>
  )
}
