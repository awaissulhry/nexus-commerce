/**
 * The page the approver opens from the mail "An order waits for your yes". No sign-in and no app frame: the link is the key
 * (GET /api/po/approve/:token). It is another key than the supplier's, so a supplier's link can never approve.
 */
import type { Metadata } from 'next'
import PoApproveClient from './PoApproveClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'
export const metadata: Metadata = { title: 'An order waits for your yes', robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default async function PoApprovePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <PoApproveClient token={token} />
}
