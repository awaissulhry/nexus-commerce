import { Lock } from 'lucide-react'
import { useT } from '../../../../lib/i18n/provider'
import { TaskLine } from './TaskParts'

/** Restricted orders that a list leaves out, because the team leader did not name this person today: how many and who to ask, never which. View only. */
export function OnlyNamed({ count }: { readonly count: number | undefined }) {
  const t = useT('floor-tasks')
  if (!count) return null
  return (
    <TaskLine tone="info" icon={<Lock />}>
      {t('onlyNamed', { count })}
    </TaskLine>
  )
}
