import ArrivalsClient from './_arrivals/ArrivalsClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Inbound › Arrivals (ISR v2 IN-2, boards I01–I05, I07). The old InboundWorkspace stays on disk until IN-15: its shipment
 * drawer, create dialog and scan receive still serve this page until the window (IN-5), New inbound (IN-4) and the
 * Receive desk (IN-7) replace them.
 */
export default function InboundPage() {
  return <ArrivalsClient />
}
