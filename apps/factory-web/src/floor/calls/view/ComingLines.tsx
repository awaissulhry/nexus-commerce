'use client'

import { useEffect, useState } from 'react'
import { Footprints, MapPinCheck } from 'lucide-react'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { minutesSince } from '../model'
import { useNobodyCame } from '../use-unanswered'

/** Somebody who comes to a person hurt, as the caller reads them. */
export interface ComerLine {
  readonly by: { readonly kind: 'USER' | 'WORKER'; readonly name: string | null } | null
  readonly at: string
  readonly here: string | null
}

/**
 * Who comes to me: each person, since when, and that they are not there yet; never "somebody is on the way" for one who said it and did not
 * come. A person of the office has no name on the floor.
 */
export function ComingLines({ comers }: { readonly comers: readonly ComerLine[] }) {
  const t = useT('floor-calls')
  // The minutes go on by themselves, and never say less than the red line that comes after two of them.
  const [, beat] = useState(0)
  const nobodyCame = useNobodyCame(comers)
  const waits = comers.some((comer) => comer.here === null)
  useEffect(() => {
    if (!waits) return
    const timer = window.setInterval(() => beat((count) => count + 1), 10_000)
    return () => window.clearInterval(timer)
  }, [waits])
  const now = Date.now()
  const lines = comers.map((comer, index) => {
    const name = comer.by?.name ?? t(comer.by?.kind === 'USER' ? 'comer.office' : 'comer.somebody')
    return (
      <TaskLine key={index} tone={comer.here ? 'success' : 'info'} icon={comer.here ? <MapPinCheck /> : <Footprints />}>
        {comer.here ? t('comer.here', { name }) : t('comer.coming', { name, count: minutesSince(comer.at, now) })}
      </TaskLine>
    )
  })
  return (
    <>
      {lines}
      {/* Who came may have forgotten to say it: then every phone rings on. */}
      {nobodyCame ? <p className="fw-call-state">{t('comer.press')}</p> : null}
    </>
  )
}
