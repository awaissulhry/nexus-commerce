'use client'

import type { ReactNode } from 'react'
import { PhoneCall } from 'lucide-react'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import type { HeardCallLine } from '../heard'
import { useUnanswered } from '../use-unanswered'
import { whatNowOf, whatNowWords, type WhatNow } from '../what-now'

/** What to do now beside a person hurt who called at `since`; null: another call, or nothing but wait. */
export function useWhatNow(call: HeardCallLine, since: string | null): WhatNow | null {
  const unanswered = useUnanswered(since, call.status)
  return since === null ? null : whatNowOf(call, unanswered)
}

/** It, as the one red line; where there is nothing to do yet, `otherwise`. */
export function WhatNowLine({ call, since, number, otherwise = null }: { readonly call: HeardCallLine; readonly since: string | null; readonly number: string | null; readonly otherwise?: ReactNode }) {
  const t = useT('floor-calls')
  const what = useWhatNow(call, since)
  if (what === null) return <>{otherwise}</>
  return (
    <TaskLine tone="danger" icon={<PhoneCall />} alert>
      {whatNowWords(t, what, number)}
    </TaskLine>
  )
}
