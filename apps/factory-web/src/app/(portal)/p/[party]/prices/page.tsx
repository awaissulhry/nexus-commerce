import { NotBuiltYet } from '../../../../../lib/not-built/NotBuiltYet'

/**
 * `/p/<party code>/prices` — Orders › Prices (owr- order workflow, the rest — plan.md § 1 group 1; portal/shell/nav/portal-nav.ts
 * row `orders.prices`, money: only a role that sees prices): "Your price vs Factory price", line by line. A DECLARED page — its
 * route and its nav row are placed by the base (owr-b-2); the row stays `built: false`, so no menu shows it. owr-s4-4 (S4 web A)
 * replaces this file with the page; lead 68 flips `built` at that land.
 */
export default function PortalPricesPage() {
  return <NotBuiltYet />
}
