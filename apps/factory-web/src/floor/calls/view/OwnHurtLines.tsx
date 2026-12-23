'use client'

import { useEffect, useState } from 'react'
import { Ambulance, ShieldAlert } from 'lucide-react'
import { FloorList, FloorListRow } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import type { OwnClosed, OwnHurt } from '../api'
import { heardLineOf } from '../heard'
import { minutesSince } from '../model'

/**
 * I called for a person hurt: on every page it stands how my call is, until it is closed: who is there, who comes, who has seen it, or that
 * nobody has it. Somebody else closed it: that is said too, never silence, because the person may still be hurt. One tap opens the call, or Help. The page that shows the call itself leaves this out.
 */
export function OwnHurtLines({ own, closed = null, onOpen, onHelp }: { readonly own: readonly OwnHurt[]; readonly closed?: OwnClosed; readonly onOpen: (callId: string) => void; readonly onHelp?: () => void }) {
  const t = useT('floor-calls')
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
        {own.map((call) => {
          const minutes = minutesSince(call.sentAt, now)
          const line = call.comers.length > 0 ? null : heardLineOf(call)
          const comers = call.comers.map((comer) => {
            const name = comer.by?.name ?? t(comer.by?.kind === 'USER' ? 'comer.office' : 'comer.somebody')
            return comer.here ? t('comer.here', { name }) : t('comer.coming', { name, count: minutesSince(comer.at, now) })
          })
          return (
            <FloorListRow
              key={call.id}
              icon={<Ambulance />}
              tone={call.comers.some((comer) => comer.here) ? 'success' : line?.tone === 'danger' ? 'danger' : 'info'}
              title={
                <>
                  {fw('alone.called')} {minutes > 0 ? t('since', { count: minutes }) : null}
                </>
              }
              // The floor's words may be two lines in two languages, not a text: they are drawn, never joined into one.
              meta={
                <>
                  {own.length > 1 && call.place ? `${call.place}: ` : null}
                  {line ? (line.names ? t(line.key, { names: line.names, ...(line.count === undefined ? {} : { count: line.count }) }) : fw(line.key)) : comers.join(' ')}
                </>
              }
              onPress={() => onOpen(call.id)}
            />
          )
        })}
      </FloorList>
    </div>
  )
}
