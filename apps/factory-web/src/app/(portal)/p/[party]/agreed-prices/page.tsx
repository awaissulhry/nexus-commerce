import { NotBuiltYet } from '../../../../../lib/not-built/NotBuiltYet'

/**
 * `/p/<party code>/agreed-prices` — Orders › Agreed prices (owr- order workflow, the rest — plan.md § 1 group 1;
 * portal/shell/nav/portal-nav.ts row `orders.agreedPrices`, money: only a role that sees prices): one price per product, leather
 * and year, with its quantity steps; Yes, Yes to all, Ask. A DECLARED page — its route and its nav row are placed by the base
 * (owr-b-2); the row stays `built: false`, so no menu shows it. owr-s4-3 (S4 web A) replaces this file with the page; lead 68
 * flips `built` at that land.
 */
export default function PortalAgreedPricesPage() {
  return <NotBuiltYet />
}
