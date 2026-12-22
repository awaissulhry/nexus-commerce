'use client'

import { Tabs } from '@nexus/ui/components'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'

/**
 * The tabs of Problems: To decide · On hold · Rework & scrap · Done · From the floor. Each is a link; a tab stands only where the person may
 * read it. "Rework & scrap" is the page that has always kept that work.
 */
export const PROBLEM_TABS = ['decide', 'hold', 'work', 'done', 'floor'] as const
export type ProblemTabId = (typeof PROBLEM_TABS)[number]

export const PROBLEMS_PAGE = '/quality/ncr/decide'
const HREF: Readonly<Record<ProblemTabId, string>> = {
  decide: PROBLEMS_PAGE,
  hold: `${PROBLEMS_PAGE}?tab=hold`,
  work: '/production/scrap',
  done: `${PROBLEMS_PAGE}?tab=done`,
  floor: `${PROBLEMS_PAGE}?tab=floor`,
}
const RIGHT: Readonly<Record<ProblemTabId, readonly string[]>> = {
  decide: ['quality.ncr.view'],
  hold: ['quality.holds.view', 'workorders.view'],
  work: ['production.scrap.view'],
  done: ['quality.ncr.view'],
  floor: ['production.calls.view'],
}

export const problemTabsFor = (permissions: readonly string[]): ProblemTabId[] => {
  const held = new Set(permissions)
  return PROBLEM_TABS.filter((tab) => RIGHT[tab].some((permission) => held.has(permission)))
}

export function ProblemTabs({ on, prefix, tabs, counts = {} }: { readonly on: ProblemTabId | null; readonly prefix: string; readonly tabs: readonly ProblemTabId[]; readonly counts?: Partial<Record<ProblemTabId, number | null>> }) {
  const t = useT('quality-problems')
  if (tabs.length < 2) return null
  return <Tabs ariaLabel={t('title')} overflow="scroll" active={on ?? ''} tabs={tabs.map((id) => ({ id, label: t(`tab.${id}`), count: counts[id] ?? null, href: `${prefix}${HREF[id]}` }))} />
}

/** The tabs over a page that has its own content. */
export function ProblemTabsOver({ on }: { readonly on: ProblemTabId | null }) {
  const session = useOfficeSession()
  return (
    <WithMessages namespaces={['quality-problems']}>
      <ProblemTabs on={on} prefix={companyPrefix(session.company?.code ?? '')} tabs={problemTabsFor(session.permissions)} />
    </WithMessages>
  )
}
