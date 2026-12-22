'use client'

import { CircleAlert, MapPin, WifiOff } from 'lucide-react'
import { FloorTile, FloorTileGrid } from '@nexus/ui/floor'
import { departmentIconOf } from '../../../lib/department/icons'
import type { Department } from '../../../lib/department/model'
import type { Translate } from '../../../lib/i18n/messages'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import '../../tasks/help/help.css'

/** Where are you? The call is out already: one tap on a department adds the place to it. Never in the way of the call. */
export function WhereAreYou({ departments, placing, online, send, t }: { departments: readonly Department[]; placing: 'busy' | 'failed' | null; online: boolean; send: (action: { readonly type: 'place'; readonly departmentId: string }) => void; t: Translate }) {
  const tiles = departments.filter((department) => department.id && !department.closed)
  if (tiles.length === 0) return <TaskLine tone="warning" icon={<MapPin />}>{t('place.inWords')}</TaskLine>
  return (
    <section className="fw-floor-section fw-hp-where" aria-labelledby="fw-hp-place">
      <h2 id="fw-hp-place" className="fw-floor-subtitle">
        {t('place.title')}
      </h2>
      <p className="fw-floor-muted">{t('place.lead')}</p>
      <FloorTileGrid label={t('place.title')} columns={3}>
        {tiles.map((department) => {
          const Icon = departmentIconOf(department.icon)
          return <FloorTile key={department.id} icon={Icon ? <Icon /> : <MapPin />} label={department.shortName} heldReason={!online ? t('place.offline') : placing === 'busy' ? t('queued.sending') : null} onPress={() => send({ type: 'place', departmentId: department.id! })} />
        })}
      </FloorTileGrid>
      {!online ? <TaskLine tone="warning" icon={<WifiOff />}>{t('place.offline')}</TaskLine> : null}
      {placing === 'failed' ? <TaskLine tone="danger" icon={<CircleAlert />} alert>{t('place.failed')}</TaskLine> : null}
    </section>
  )
}
