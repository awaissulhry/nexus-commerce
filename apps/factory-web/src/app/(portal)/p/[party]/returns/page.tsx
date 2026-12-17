'use client'

import { CustomerReturnsPage } from '../../../../../portal/customer/returns/ReturnsPage'

/**
 * `/p/<party code>/returns?tab=&q=&start=` — the customer's Returns & claims (B-W2b-197, SCR-187; s4 N28): the returns sheet,
 * the repairs, the Quality role's complaints, "New return or claim". The frame (the layout) comes with it; a person without the
 * page reads "not part of your access".
 */
export default function PortalReturnsPage() {
  return <CustomerReturnsPage />
}
