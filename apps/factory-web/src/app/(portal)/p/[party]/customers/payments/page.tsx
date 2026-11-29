import { NotBuiltYet } from '../../../../../../lib/not-built/NotBuiltYet'

/**
 * `/p/<party code>/customers/payments` — Customers › Payments (owr- order workflow, the rest — plan.md § 1 group 1, D10, D11 line
 * 5; portal/shell/nav/portal-nav.ts row `customers.payments`, permission portal.brandCustomers.view, money: only a role that sees
 * prices): what the brand's own customers owe it. A DECLARED page — its route and its nav row are placed by the base (owr-b-2);
 * the row stays `built: false`, so no menu shows it. owr-s3-2 (S3 web A) replaces this file with the page; lead 68 flips `built`
 * at that land.
 */
export default function PortalBrandPaymentsPage() {
  return <NotBuiltYet />
}
