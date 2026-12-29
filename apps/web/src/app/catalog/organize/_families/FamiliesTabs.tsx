'use client'

/** The three pages of Families, in one line under the tabs of Products. */
import type { ReactNode } from 'react'
import { Tabs, useNarrow, type TabLinkComponent } from '@/design-system/components'
import Link from '@/lib/workspaces/Link'
import { FAMILIES, FAMILIES_DONE, FAMILIES_FOUND } from '../../../products/_tabs/places'
import s from './sub.module.css'

export type FamiliesView = 'sort' | 'found' | 'done'
export function FamiliesTabs({ at, found, end }: { at: FamiliesView; found: number | null; end?: ReactNode }) {
  const narrow = useNarrow()
  return (
    <div className={s.sub}>
      <Tabs ariaLabel="Families" size="sm" overflow={narrow ? 'scroll' : undefined} linkAs={Link as unknown as TabLinkComponent} active={at} tabs={[
        { id: 'sort', label: 'Sort the sizes', href: FAMILIES }, { id: 'found', label: 'Found by Nexus', count: found, href: FAMILIES_FOUND }, { id: 'done', label: 'Last changes', href: FAMILIES_DONE },
      ]} />
      {end && <span className={s.end}>{end}</span>}
    </div>
  )
}
