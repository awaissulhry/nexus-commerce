'use client'

import { usePathname } from 'next/navigation'
import { Tabs } from '@nexus/ui/components'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeOrNull } from '../../teams/use-office'
import { TabLink } from '../../../../lib/tab-link/TabLink'
import { WithMessages } from '../../../../record-panels/i18n'

/**
 * Production's ONE page in four tabs: Now · Board · Teams · Who had what. Each keeps its own address (an old link opens its tab), and each is a
 * link: a tab opens beside another, and a copied address works. "Who had what" stands there only for who may read it. A page tells the number it
 * knows of itself; what another page counts is not asked for here.
 */
export const PRODUCTION_TABS = ['now', 'baskets', 'teams', 'history'] as const
export type ProductionTab = (typeof PRODUCTION_TABS)[number]
/** The right each tab's page asks. */
const RIGHT: Readonly<Record<ProductionTab, string>> = { now: 'workorders.view', baskets: 'workorders.view', teams: 'workorders.view', history: 'production.dispatch.view' }

export const tabsFor = (permissions: readonly string[]): ProductionTab[] => PRODUCTION_TABS.filter((tab) => permissions.includes(RIGHT[tab]))

export function ProductionTabs({ active, count = null }: { readonly active: ProductionTab; readonly count?: number | null }) {
  // A page drawn without the office (a test, a drawn case) has no address to link from.
  const office = useOfficeOrNull()
  if (!office) return null
  return (
    <WithMessages namespaces={['production-now']}>
      <Bar active={active} count={count} permissions={office.session.permissions} />
    </WithMessages>
  )
}

function Bar({ active, count, permissions }: { readonly active: ProductionTab; readonly count: number | null; readonly permissions: readonly string[] }) {
  const t = useT('production-now')
  const base = (usePathname() ?? '').replace(/\/production\/[^/]+\/?$/, '/production')
  return <Tabs ariaLabel={t('tabs.label')} overflow="scroll" active={active} linkAs={TabLink} tabs={tabsFor(permissions).map((tab) => ({ id: tab, label: t(`tabs.${tab}`), href: `${base}/${tab}`, count: tab === active ? count : null }))} />
}
