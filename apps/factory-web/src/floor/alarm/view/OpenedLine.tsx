'use client'

import { Footprints, CircleCheck, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import type { OpenedCall } from '../api'
import '../alarm.css'

/** The one sentence of a call that nobody must run to any more. */
export function OpenedWords({ call }: { call: Pick<OpenedCall, 'status' | 'replaced' | 'comes' | 'place'> }) {
  const t = useT('floor-alarm')
  const fw = useFloorWords('floor-alarm')
  const comes = call.status === 'ON_THE_WAY'
  return (
    <>
      {comes ? (call.comes ? t('opened.comes', { name: call.comes }) : fw('opened.someone')) : fw(call.replaced ? 'opened.replaced' : call.status === 'CANCELLED' ? 'opened.takenBack' : 'opened.over')}
      {comes && call.place.name ? ` ${t('opened.at', { name: call.place.name })}` : ''}
      {comes && call.place.maybe ? ` ${call.place.maybe}.` : ''}
    </>
  )
}

/** A person touched the notice of a call that somebody else has by now: who comes, or that it is over. So they can stop running. */
export function OpenedLine({ call, onClose }: { call: OpenedCall; onClose: () => void }) {
  const t = useT('floor-alarm')
  const comes = call.status === 'ON_THE_WAY'
  return (
    <div className="fw-alarm-opened">
      <TaskLine tone={comes ? 'info' : 'success'} icon={comes ? <Footprints /> : <CircleCheck />}>
        <OpenedWords call={call} />
      </TaskLine>
      <FloorButton size="md" variant="quiet" icon={<X />} aria-label={t('opened.close')} onClick={onClose} />
    </div>
  )
}
