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

/** The words of the box say it (`named.*`): one sentence everywhere on the floor. */
const NAMED_NS = 'floor-box'

/** On something looked up whose order is only for named people, for who is not named (`onlyNamed`): what it is and whose is left out, and who opens it. */
export function OnlyNamedHere({ on }: { readonly on: boolean | undefined }) {
  const t = useT(NAMED_NS)
  return on ? (
    <TaskLine tone="info" icon={<Lock />}>
      {t('named.ask')}
    </TaskLine>
  ) : null
}

/** What stands where a name would: "Restricted". */
export function useNamedShort(): (name: string | null | undefined) => string {
  const t = useT(NAMED_NS)
  return (name) => name || t('named.short')
}
