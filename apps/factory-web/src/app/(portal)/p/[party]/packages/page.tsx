'use client'

import { PackagesRoute } from '../../../../../portal/customer/packages/PackagesPage'

/** `/p/<party code>/packages?tab=mine|arrived&order=&change=&again=` — the customer's Packages: ready to send, my packages, arrived. */
export default function PortalPackagesPage() {
  return <PackagesRoute />
}
