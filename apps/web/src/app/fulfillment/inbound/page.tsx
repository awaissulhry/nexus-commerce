import ArrivalsClient from './_arrivals/ArrivalsClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Inbound › Arrivals (ISR v2 IN-2, boards I01–I05, I07). The old Inbound page's saved views become Arrivals views on the
 * first visit (IN-15, `_arrivals/oldViews.ts`).
 */
export default function InboundPage() {
  return <ArrivalsClient />
}
