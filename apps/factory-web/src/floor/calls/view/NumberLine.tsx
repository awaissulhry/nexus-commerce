'use client'

import { PhoneCall } from 'lucide-react'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'

/** The emergency number of the site, on every card of a person hurt: who called and who comes both may need it. */
export function NumberLine({ number }: { readonly number: string }) {
  const t = useT('floor-calls')
  return (
    <TaskLine tone="danger" icon={<PhoneCall />}>
      {t('numberToo', { number })}
    </TaskLine>
  )
}
