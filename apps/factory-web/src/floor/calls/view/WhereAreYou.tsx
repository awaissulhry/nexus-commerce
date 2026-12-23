'use client'

import { Check, CircleAlert, MapPin, WifiOff } from 'lucide-react'
import { FloorButton, FloorTile, FloorTileGrid } from '@nexus/ui/floor'
import { departmentIconOf } from '../../../lib/department/icons'
import type { Department } from '../../../lib/department/model'
import type { Translate } from '../../../lib/i18n/messages'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import '../../tasks/help/help.css'

/**
 * Where are you? The call is out already: one tap on a department adds the place to it. Never in the way of the call.
 * `hurt`: of a person hurt it asks where THAT person is. Who called may stand somewhere else, so nothing is said of where they are.
 */
export function WhereAreYou({ hurt = false, departments, last = null, placing, online, send, t }: { hurt?: boolean; departments: readonly Department[]; /** Where they stood last and have not said today: asked first, never taken for granted. */ last?: string | null; placing: 'busy' | 'failed' | null; online: boolean; send: (action: { readonly type: 'place'; readonly departmentId: string }) => void; t: Translate }) {
  const ask = (key: 'title' | 'lead' | 'failed' | 'inWords') => t(`place.${hurt ? 'hurt.' : ''}${key}`)
  const tiles = departments.filter((department) => department.id && !department.closed)
  if (tiles.length === 0) return <TaskLine tone="warning" icon={<MapPin />}>{ask('inWords')}</TaskLine>
  const still = tiles.find((department) => department.id === last) ?? null
  const held = !online ? t('place.offline') : placing === 'busy' ? t('queued.sending') : null
  return (
    <section className="fw-floor-section fw-hp-where" aria-labelledby="fw-hp-place">
      <h2 id="fw-hp-place" className="fw-floor-subtitle">
        {still && !hurt ? t('place.still', { name: still.name }) : ask('title')}
      </h2>
      {/* Of a person hurt the keys stand right under the question; the words come after them. */}
      {hurt ? null : <p className="fw-floor-muted">{ask('lead')}</p>}
      {still ? (
        <>
          <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={held} onClick={() => send({ type: 'place', departmentId: still.id! })}>
            {t(hurt ? 'place.hurt.last' : 'place.yes', { name: still.shortName })}
          </FloorButton>
          <p className="fw-floor-muted">{t('place.other')}</p>
        </>
      ) : null}
      <FloorTileGrid label={ask('title')} columns={3}>
        {tiles
          .filter((department) => department !== still)
          .map((department) => {
            const Icon = departmentIconOf(department.icon)
            return <FloorTile key={department.id} icon={Icon ? <Icon /> : <MapPin />} label={department.shortName} heldReason={held} onPress={() => send({ type: 'place', departmentId: department.id! })} />
          })}
      </FloorTileGrid>
      {hurt ? <p className="fw-floor-muted">{ask('lead')}</p> : null}
      {!online ? <TaskLine tone="warning" icon={<WifiOff />}>{t('place.offline')}</TaskLine> : null}
      {placing === 'failed' ? <TaskLine tone="danger" icon={<CircleAlert />} alert>{ask('failed')}</TaskLine> : null}
    </section>
  )
}
