'use client'

import type { ReactNode } from 'react'
import { Tabs } from '@nexus/ui/components'
import { TabsHead } from '../../../_shared/tabs-head/TabsHead'
import type { BuyingCounts } from '../api'
import { tabsFor, type BuyingTab } from '../model'
import { useBuyingWords } from '../words'
import '../buying-now.css'

/**
 * The row of tabs over the four pages of Buying: To buy · Ordered · Bad deliveries · Suppliers. Each tab is a real link to the address the
 * page always had, so a copied address, a second window and every old link still open the same thing. View only.
 */
export function BuyingTabs({ on, prefix, permissions, counts, actions, children }: { readonly on: BuyingTab; readonly prefix: string; readonly permissions: readonly string[]; readonly counts: BuyingCounts | null; readonly actions?: ReactNode; readonly children?: ReactNode }) {
  const t = useBuyingWords()
  const held = new Set(permissions)
  const count: Readonly<Record<BuyingTab, number | null>> = { toBuy: counts?.toBuy ?? null, ordered: counts?.ordered ?? null, bad: counts?.bad ?? null, suppliers: null }
  return (
    <div className="fw-bn-top">
      <TabsHead title={t('title')} />
      <Tabs ariaLabel={t('title')} overflow="scroll" active={on} tabs={tabsFor(held).map((tab) => ({ id: tab.id, label: t(`tab.${tab.id}`), count: count[tab.id], href: `${prefix}${tab.path}` }))} />
      {children}
      {actions ? <div className="fw-bn-acts">{actions}</div> : null}
    </div>
  )
}
