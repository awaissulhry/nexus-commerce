import { NotBuiltYet } from '../../../../../lib/not-built/NotBuiltYet'

/**
 * `/p/<party code>/customers` — Customers › Your customers (owr- order workflow, the rest — plan.md § 1 group 1, D10, D11 line 5;
 * portal/shell/nav/portal-nav.ts row `customers.list`, permission portal.brandCustomers.view): the brand's own private book of its
 * end customers; the factory reads nothing of it. A DECLARED page — its route and its nav row are placed by the base (owr-b-2);
 * the row stays `built: false`, so no menu shows it. owr-s3-2 (S3 web A) replaces this file with the page (and its art. 28
 * acceptance screen); lead 68 flips `built` at that land. The frame (the layout) comes with it.
 */
export default function PortalYourCustomersPage() {
  return <NotBuiltYet />
}
