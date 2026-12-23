'use client'

import type { ReactNode } from 'react'
import { Tabs } from '@nexus/ui/components'
import { TabsHead } from '../../../_shared/tabs-head/TabsHead'
import type { StockCounts } from '../deliveries/api'
import { stockTabsFor, type StockTab } from '../model'
import { useStockWords } from '../words'
import '../../../purchasing/buying/buying-now.css'
import '../stock-now.css'

/** The row of tabs over the pages of Stock: Now · Deliveries · Counts · History, each at the address it always had. View only. */
export function StockTabs({ on, prefix, permissions, counts, actions }: { readonly on: StockTab; readonly prefix: string; readonly permissions: readonly string[]; readonly counts: StockCounts | null; readonly actions?: ReactNode }) {
  const t = useStockWords()
  const count: Readonly<Record<StockTab, number | null>> = { now: null, deliveries: counts?.deliveries ?? null, counts: counts?.counts ?? null, history: null }
  return (
    <div className="fw-bn-top">
      <TabsHead title={t('title')} />
      <Tabs ariaLabel={t('title')} overflow="scroll" active={on} tabs={stockTabsFor(new Set(permissions)).map((tab) => ({ id: tab.id, label: t(`tab.${tab.id}`), count: count[tab.id], href: `${prefix}${tab.path}` }))} />
      {actions ? <div className="fw-bn-acts">{actions}</div> : null}
    </div>
  )
}
