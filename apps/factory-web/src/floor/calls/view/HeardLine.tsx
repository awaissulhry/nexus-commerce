'use client'

import { BellOff, BellRing, Eye, Footprints, Megaphone, Smartphone } from 'lucide-react'
import { COMMON_EMERGENCY_NUMBER } from '@nexus/factory-domain/safety/incidents/emergency'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { heardLineOf, phonesLineOf, saysSentOnly, sentToOf, type HeardCallLine } from '../heard'
import { useWhatNow, WhatNowLine } from './WhatNowLine'

/**
 * What the caller may believe about their call, under it: who has it on a screen and that nobody has seen it yet; who has seen it; or that
 * nobody on the floor has it now, with what to do then. And what its alarm did on the phones that sleep. A person
 * is hurt and nobody answered for half a minute: what to do now stands first. Once somebody comes, that and nothing else. Never a comfort that
 * is not true.
 */
export function HeardLine({ call, hurtSince = null, emergency = COMMON_EMERGENCY_NUMBER, comes, seenSaid = false, nowSaid = false }: { readonly call: HeardCallLine; /** A person is hurt: when they called. */ readonly hurtSince?: string | null; readonly emergency?: string | null; /** Who said that they come, once somebody does (null: no name may be said). Left out: the card says it itself. */ readonly comes?: string | null; /** The page above says already that somebody has seen it. */ readonly seenSaid?: boolean; /** What to do now stands above already (./WhatNowLine.tsx). */ readonly nowSaid?: boolean }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const now = useWhatNow(call, hurtSince)
  const phones = phonesLineOf(call)
  const said = heardLineOf({ ...call, hurt: hurtSince !== null })
  // One line, not two: what the phones did says more than "not seen yet". No phone reached: both, for the call is on their screens still.
  const joined = phones !== null && phones.count > 0 && saysSentOnly(said)
  const line = joined || (seenSaid && (said?.key === 'heard.seen' || said?.key === 'heard.seenBy')) ? null : said
  const to = joined ? sentToOf(call) : null
  // Nobody at work has it, and only phones of people whose shift is over rang: that and what to do are one red line, and it stands first.
  const onlyHome = line?.key === 'heard.nobody' && phones !== null && phones.home > 0
  const nobodyHere = now === 'nobodyHere'
  // The one thing a waiting person wants to read, so it is never below the fold.
  if (call.status === 'ON_THE_WAY' && comes !== undefined) {
    return (
      <TaskLine tone="success" icon={<Footprints />} alert>
        {comes ? t('heard.comes', { name: comes }) : fw('heard.comesSomeone')}
      </TaskLine>
    )
  }
  if (!line && !phones && (nowSaid || now === null)) return null
  const rang = phones && !(onlyHome && phones.office === 0) ? (
    <TaskLine tone={phones.tone} icon={phones.tone === 'danger' ? <BellOff /> : <BellRing />} alert={phones.tone === 'danger'}>
      {to ? `${t(to.key, { names: to.names, ...(to.count === undefined ? {} : { count: to.count }) })} ` : ''}
      {phones.count > 0 ? t(to && phones.key === 'heard.rung' ? 'heard.rungToo' : phones.key, { count: phones.count }) : fw(phones.key)}
      {phones.office > 0 ? ` ${t('heard.inOffice', { count: phones.office })}` : ''}
      {phones.key === 'heard.rang' || phones.office > 0 ? ` ${t('heard.noneYet')}` : ''}
    </TaskLine>
  ) : null
  return (
    <>
      {nowSaid ? null : <WhatNowLine call={call} since={hurtSince} number={emergency} />}
      {line && !nobodyHere ? (
        <TaskLine tone={line.tone} icon={line.tone === 'danger' ? <Megaphone /> : line.key === 'heard.seen' || line.key === 'heard.seenBy' ? <Eye /> : <Smartphone />} alert={line.tone === 'danger'}>
          {line.names ? t(line.key, { names: line.names, ...(line.count === undefined ? {} : { count: line.count }) }) : fw(line.key)}
        </TaskLine>
      ) : null}
      {rang}
      {phones && phones.home > 0 ? (
        <TaskLine tone="info" icon={<Smartphone />}>
          {t('heard.home', { count: phones.home })}
        </TaskLine>
      ) : null}
    </>
  )
}
