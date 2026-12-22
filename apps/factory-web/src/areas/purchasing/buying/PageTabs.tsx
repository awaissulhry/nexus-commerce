'use client'

import { useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import type { BuyingTab } from './model'
import { useBuyingCounts } from './use-counts'
import { BuyingTabs } from './view/BuyingTabs'

/** The tabs of Buying over a page that has its own list (Bad deliveries, Suppliers, the long lists of To buy and Ordered). */
export function BuyingPageTabs({ on }: { readonly on: BuyingTab }) {
  const session = useOfficeSession()
  const counts = useBuyingCounts()
  return <BuyingTabs on={on} prefix={companyPrefix(session.company?.code ?? '')} permissions={session.permissions} counts={counts} />
}
