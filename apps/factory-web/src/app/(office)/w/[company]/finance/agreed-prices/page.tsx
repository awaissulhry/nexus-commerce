import type { Metadata } from 'next'
import { NotBuiltYet } from '../../../../../../lib/not-built/NotBuiltYet'

export const metadata: Metadata = { title: 'Agreed prices · Nexus Factory' }

/**
 * Finance › Agreed prices (owr- order workflow, the rest — base settle 7; areas/finance/nav.ts, permission pricelists.view AND
 * the price grain, the row's alsoNeeds): a DECLARED page — its route, its nav row and its place in the approved tree are placed
 * by the base (owr-b-2). owr-s4-3 (S4 web A) replaces this file with the page. Its address joins OFFICE_PAGES at that land
 * (shell/nav/office-nav.ts: DECLARED_PAGES → OFFICE_PAGES, one line, lead 68), so until then no row shows it.
 */
export default function FinanceAgreedPricesPage() {
  return <NotBuiltYet />
}
