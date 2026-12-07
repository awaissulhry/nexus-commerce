import { BookRoute } from '../../../../../portal/customer/book/BookRoute'
import { portalTitle } from '../../../../../portal/shell/page-title'

export const generateMetadata = portalTitle('portal:nav.yourCustomers')

/**
 * `/p/<party code>/customers` — Customers › Your customers (owr- order workflow, the rest — plan.md § 1 group 1, D10, D11 line 5;
 * portal/shell/nav/portal-nav.ts row `customers.list`, permission portal.brandCustomers.view): the brand's own private book of its
 * end customers; the factory reads nothing of it. owr-s3-2 (S3 web A): the grid and the art. 28 acceptance screen
 * (portal/customer/book). The frame (the layout) comes with it.
 */
export default function PortalYourCustomersPage() {
  return <BookRoute page="customers" />
}
