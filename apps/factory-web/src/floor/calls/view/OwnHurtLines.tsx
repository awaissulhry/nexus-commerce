'use client'

import { useEffect, useState } from 'react'
import { Ambulance, ShieldAlert } from 'lucide-react'
import { FloorList, FloorListRow } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import type { OwnClosed, OwnHurt } from '../api'
import { heardLineOf } from '../heard'
import { agoOf, comerSaid, minutesSince } from '../model'
import { whatNowWords } from '../what-now'
import { useWhatNow } from './WhatNowLine'

/**
 * I called for a person hurt: on every page it stands how my call is, until it is closed: what to do now while nobody comes, or nobody came (./WhatNowLine.tsx), who is there,
 * who comes, who has seen it, or that nobody has it. Somebody else closed it: that is said too, never silence, because the person may still be hurt. One tap opens the call, or Help. The page that shows the call itself leaves this out.
 */
export function OwnHurtLines({ own, closed = null, number, onOpen, onHelp }: { readonly own: readonly OwnHurt[]; readonly closed?: OwnClosed; /** The emergency number of this device's site; null: none is known. */ readonly number: string | null; readonly onOpen: (callId: string) => void; readonly onHelp?: () => void }) {
  const fw = useFloorWords('floor-calls')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 20_000)
    return () => window.clearInterval(timer)
  }, [own])
  if (own.length === 0 && !closed) return null
  return (
    <div className="fw-calls" role="status">
      <FloorList>
        {closed ? <FloorListRow icon={<ShieldAlert />} tone="danger" title={fw(`closed.${closed.by}`)} meta={fw('closed.again')} onPress={onHelp} /> : null}
        {own.map((call) => (
          <OwnRow key={call.id} call={call} now={now} named={own.length > 1} number={number} onOpen={onOpen} />
        ))}
      </FloorList>
    </div>
  )
}

/** One of my calls. `named`: there are more of them, so it says its place. */
function OwnRow({ call, now, named, number, onOpen }: { readonly call: OwnHurt; readonly now: number; readonly named: boolean; readonly number: string | null; readonly onOpen: (callId: string) => void }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const minutes = minutesSince(call.sentAt, now)
  const ago = agoOf(minutes)
  const waits = call.comers.length === 0
  const heard = { status: call.status, heard: call.heard, seenBy: call.seenBy, hurt: true, comers: call.comers }
  const what = useWhatNow(heard, call.sentAt)
  const line = waits ? heardLineOf(heard) : null
  const comers = call.comers.map((comer) => {
    const name = comer.by?.name ?? t(comer.by?.kind === 'USER' ? 'comer.office' : 'comer.somebody')
    return comerSaid(t, name, { here: comer.here, minutes: minutesSince(comer.at, Date.now()) })
  })
  return (
    <FloorListRow
      icon={<Ambulance />}
      tone={call.comers.some((comer) => comer.here) ? 'success' : what !== null || line?.tone === 'danger' ? 'danger' : 'info'}
      title={
        <>
          {fw('alone.called')} {minutes > 0 ? t(ago.key, { count: ago.count }) : null}
        </>
      }
      // The floor's words may be two lines in two languages, not a text: they are drawn, never joined into one.
      meta={
        <>
          {named && call.place ? `${call.place}: ` : null}
          {what !== null ? <strong>{whatNowWords(t, what, number)} </strong> : null}
          {line ? (line.names ? t(line.key, { names: line.names, ...(line.count === undefined ? {} : { count: line.count }) }) : fw(line.key)) : comers.join(' ')}
        </>
      }
      onPress={() => onOpen(call.id)}
    />
  )
}
