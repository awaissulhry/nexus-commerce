'use client'

import { Megaphone } from 'lucide-react'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { Ticks, type TickState } from '../../tasks/shared/view/TaskParts'
import '../calls.css'

/**
 * The call for a person hurt is kept on this device and the office has it not yet: nobody knows of it. It says so in the same words on every
 * page (one the device could not even keep: press again), with what helps at once: the number of the site, and calling out loud. "Help is called" is never said before the office has the call.
 */
export function NotSentYet({ number, ticks, count = 1 }: { readonly number: string | null; readonly ticks: TickState; /** How many wait: one for each person hurt. */ readonly count?: number }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  return (
    <div className="fw-call-unsent" role="alert">
      <Megaphone aria-hidden />
      <div>
        <p className="fw-call-who">{fw('notSent.title')}</p>
        <p>{number === null ? t('notSent.doAmbulance') : t('notSent.do', { number })}</p>
        {count > 1 ? <p>{t('notSent.many', { count })}</p> : null}
        <p className="fw-call-unsent-goes">
          {fw(ticks === 'refused' ? 'failed' : 'notSent.goes')} <Ticks state={ticks} />
        </p>
      </div>
    </div>
  )
}
