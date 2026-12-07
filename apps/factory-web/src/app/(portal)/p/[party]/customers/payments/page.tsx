import { BookRoute } from '../../../../../../portal/customer/book/BookRoute'
import { portalTitle } from '../../../../../../portal/shell/page-title'

export const generateMetadata = portalTitle('portal:nav.payments')

/**
 * `/p/<party code>/customers/payments` — Customers › Payments (owr- order workflow, the rest — plan.md § 1 group 1, D10, D11 line
 * 5; portal/shell/nav/portal-nav.ts row `customers.payments`, permission portal.brandCustomers.view, money: only a role that sees
 * prices): what the brand's own customers owe it. owr-s3-2 (S3 web A): the grid (portal/customer/book).
 */
export default function PortalBrandPaymentsPage() {
  return <BookRoute page="payments" />
}
