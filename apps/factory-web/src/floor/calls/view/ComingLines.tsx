'use client'

import { Footprints, MapPinCheck } from 'lucide-react'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { minutesSince } from '../model'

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
export function ComingLines({ comers, now = Date.now() }: { readonly comers: readonly ComerLine[]; readonly now?: number }) {
  const t = useT('floor-calls')
  return comers.map((comer, index) => {
    const name = comer.by?.name ?? t(comer.by?.kind === 'USER' ? 'comer.office' : 'comer.somebody')
    return (
      <TaskLine key={index} tone={comer.here ? 'success' : 'info'} icon={comer.here ? <MapPinCheck /> : <Footprints />}>
        {comer.here ? t('comer.here', { name }) : t('comer.coming', { name, count: minutesSince(comer.at, now) })}
      </TaskLine>
    )
  })
}
