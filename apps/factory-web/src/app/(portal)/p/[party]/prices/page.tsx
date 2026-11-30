'use client'

import { Suspense } from 'react'
import { usePortalFrame } from '../../../../../portal/shell/frame'
import { NotInAccessHere } from '../../../../../portal/supplier/orders/parts'
import { PortalPricesPage } from '../../../../../portal/customer/prices/sheet/PricesPage'

/**
 * `/p/<party code>/prices?tab=` — Orders › Prices (owr-s4-4, S4 web A; plan.md § 1 group 1; portal/shell/nav/portal-nav.ts row
 * `orders.prices`, money: only a role that sees prices): "Your price vs Factory price", line by line, with the five KPI tiles and the
 * tabs. A customer's page only: a supplier, a workshop or a guest is told it is not part of their access. Its row is `built`, flipped in
 * the same PR (lead 68's nav flip rule).
 */
export default function PortalPricesRoute() {
  const { kinds } = usePortalFrame()
  if (!kinds.includes('CUSTOMER')) return <NotInAccessHere />
  return (
    <Suspense>
      <PortalPricesPage />
    </Suspense>
  )
}
