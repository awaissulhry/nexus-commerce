/**
 * /reconciliation — what the channels hold beside what Nexus knows (docs in ReconciliationClient.tsx).
 *
 * Everything is read in the browser: the session cookie lives on the API's address, so a read on this server is always refused.
 * The address keeps the view: `?channel=EBAY&marketplace=DE&state=CONFLICT&view=pull` (reconModel.ts).
 */
import { Suspense } from 'react'
import ReconciliationClient from './ReconciliationClient'

export const dynamic = 'force-dynamic'

export default function ReconciliationPage() {
  return <Suspense><ReconciliationClient /></Suspense>
}
