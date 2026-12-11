import FbaAutoClient from './FbaAutoClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** FBA automation (Fulfillment › Outbound › Amazon ships, plan U12): what FBA needs today, live; rules come later. */
export default function FbaAutomationPage() {
  return <FbaAutoClient />
}
