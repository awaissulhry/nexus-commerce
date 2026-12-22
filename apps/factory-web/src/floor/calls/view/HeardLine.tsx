'use client'

import { Eye, Megaphone, Smartphone } from 'lucide-react'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { heardLineOf, type HeardCallLine } from '../heard'

/**
 * What the caller may believe about their call, under it: who has it on a screen and that nobody has seen it yet; who has seen it; or that
 * nobody on the floor has it now, with what to do then. Never a comfort that is not true.
 */
export function HeardLine({ call }: { readonly call: HeardCallLine }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  const line = heardLineOf(call)
  if (!line) return null
  return (
    <TaskLine tone={line.tone} icon={line.tone === 'danger' ? <Megaphone /> : line.key === 'heard.seen' || line.key === 'heard.seenBy' ? <Eye /> : <Smartphone />} alert={line.tone === 'danger'}>
      {line.names ? t(line.key, { names: line.names, ...(line.count === undefined ? {} : { count: line.count }) }) : fw(line.key)}
    </TaskLine>
  )
}
