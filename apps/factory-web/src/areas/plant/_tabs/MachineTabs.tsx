'use client'

import { Tabs } from '@nexus/ui/components'
import { useT } from '../../../lib/i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'

/**
 * The tabs of Machines & safety: Repairs · Checks due · Machines · Accidents · Safety papers. Each is a link to the address its page always
 * had, and only the tabs of the person's own work are there. The company doctor and the safety officer have the papers.
 */
export const MACHINE_TABS = ['repairs', 'checks', 'machines', 'accidents', 'papers'] as const
export type MachineTab = (typeof MACHINE_TABS)[number]

const HREF: Readonly<Record<MachineTab, string>> = { repairs: '/plant/requests', checks: '/plant/preventive/due', machines: '/plant/machines', accidents: '/plant/incidents', papers: '/plant/calendar/papers' }
const RIGHTS: Readonly<Record<MachineTab, readonly string[]>> = {
  repairs: ['plant.view'],
  checks: ['plant.view'],
  machines: ['plant.view'],
  accidents: ['safety.incidents.view'],
  papers: ['safety.view', 'safety.health.view'],
}

export const tabsFor = (permissions: readonly string[]): MachineTab[] => {
  const held = new Set(permissions)
  return MACHINE_TABS.filter((tab) => RIGHTS[tab].some((right) => held.has(right)))
}

export function MachineTabs({ on, prefix, tabs, counts = {} }: { readonly on: MachineTab | null; readonly prefix: string; readonly tabs: readonly MachineTab[]; readonly counts?: Partial<Record<MachineTab, number | null>> }) {
  const t = useT('plant-repairs')
  // One tab only: the page is that work, tabs would say nothing.
  if (tabs.length < 2) return null
  return <Tabs ariaLabel={t('title')} overflow="scroll" active={on ?? ''} tabs={tabs.map((id) => ({ id, label: t(`tab.${id}`), count: counts[id] ?? null, href: `${prefix}${HREF[id]}` }))} />
}

/** The tabs over a page that has its own content. */
export function MachineTabsOver({ on }: { readonly on: MachineTab | null }) {
  const session = useOfficeSession()
  return (
    <WithMessages namespaces={['plant-repairs']}>
      <MachineTabs on={on} prefix={companyPrefix(session.company?.code ?? '')} tabs={tabsFor(session.permissions)} />
    </WithMessages>
  )
}
