import { Suspense } from 'react'
import { BuyersInNumbers } from './BuyersInNumbers'

export const metadata = { title: 'Buyers in numbers · Insights · Nexus' }

export default function InsightsCustomersPage() {
  return <Suspense><BuyersInNumbers /></Suspense>
}
