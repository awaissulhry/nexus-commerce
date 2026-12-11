/**
 * Outbound › FBA automation — the ONE "Today:" banner of every page in this section (boards F01–F07, Today half: a
 * NEUTRAL grey banner). Every page draws it through here so the section has one look; the words stay each page's own.
 */
import type { ReactNode } from 'react'

import { Banner } from '@/design-system/components'

/** The Today banner's tone on every FBA automation page (the boards' grey mode banner). */
export const TODAY_TONE = 'neutral' as const

export function AutoTodayBanner({ title, children }: { title: string; children?: ReactNode }) {
  return <Banner tone={TODAY_TONE} title={title}>{children}</Banner>
}
