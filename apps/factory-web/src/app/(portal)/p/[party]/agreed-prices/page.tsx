'use client'

import { usePortalFrame } from '../../../../../portal/shell/frame'
import { NotInAccessHere } from '../../../../../portal/supplier/orders/parts'
import { PortalAgreedPricesPage } from '../../../../../portal/customer/prices/agreed/AgreedPricesPage'

/**
 * `/p/<party code>/agreed-prices` — Orders › Agreed prices (owr-s4-3, S4 web A; plan.md § 1 group 1; portal/shell/nav/portal-nav.ts row
 * `orders.agreedPrices`, money: only a role that sees prices): one price per product, leather and year, with its quantity steps; Yes,
 * Yes to all, Ask. A customer's page only: a supplier, a workshop or a guest is told it is not part of their access. Lead 68 flips the
 * row's `built` at this PR's land.
 */
export default function PortalAgreedPricesRoute() {
  const { kinds } = usePortalFrame()
  if (kinds.includes('CUSTOMER')) return <PortalAgreedPricesPage />
  return <NotInAccessHere />
}
