'use client'

import { useRouter } from 'next/navigation'
import { Tabs } from '@nexus/ui/components'
import { useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { FinancePageHead } from '../../agreed-prices/FinancePageHead'

export type CostsTab = 'order' | 'group' | 'plan'
export const COSTS_PAGES: Readonly<Record<CostsTab, string>> = Object.freeze({ order: '/finance/margins', group: '/finance/margins?by=group', plan: '/finance/costing' })

/** The top of Costs & margins, the same on its three lists. Each tab is a page with its own address, so an old link still opens. */
export function CostsTop({ prefix, tab }: { readonly prefix: string; readonly tab: CostsTab }) {
  return (
    <WithMessages namespaces={['finance-costs']}>
      <Head />
      <TopTabs prefix={prefix} tab={tab} />
    </WithMessages>
  )
}

function Head() {
  return <FinancePageHead title={useT('finance-costs')('page.title')} />
}

function TopTabs({ prefix, tab }: { readonly prefix: string; readonly tab: CostsTab }) {
  const router = useRouter()
  return <CostsTabs tab={tab} onTab={(next) => router.push(`${prefix}${COSTS_PAGES[next]}`)} />
}

export function CostsTabs({ tab, onTab }: { readonly tab: CostsTab; readonly onTab?: (tab: CostsTab) => void }) {
  const t = useT('finance-costs')
  return <Tabs overflow="scroll" ariaLabel={t('page.title')} active={tab} onChange={(id) => id !== tab && onTab?.(id as CostsTab)} tabs={(['order', 'group', 'plan'] as const).map((id) => ({ id, label: t(`tab.${id}`) }))} />
}
