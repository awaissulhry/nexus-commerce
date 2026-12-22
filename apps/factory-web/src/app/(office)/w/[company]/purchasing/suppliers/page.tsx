import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { BuyingPageTabs } from '../../../../../../areas/purchasing/buying/PageTabs'
import { SuppliersPage as SuppliersList } from '../../../../../../areas/purchasing/suppliers/list/SuppliersPage'

export const generateMetadata = officeTitle('shell:nav.purchasing.suppliers')

/**
 * Purchasing › Suppliers (SCR-056; areas/purchasing/nav.ts, parties.view): the same party record as Customers, seen
 * from the buying side. `?view=` names a saved filter, `?new=1` opens New supplier; B-W2b-334: the band's
 * Import; the older `?docs=expiring` reads as the filter bar's "Documents: expiring" (N33).
 */
export default function SuppliersPage() {
  return (
    <Suspense>
      <BuyingPageTabs on="suppliers" />
      <SuppliersList />
    </Suspense>
  )
}
