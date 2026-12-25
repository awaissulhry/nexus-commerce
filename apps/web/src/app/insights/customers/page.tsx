import { Suspense } from 'react'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { BuyersInNumbers } from './BuyersInNumbers'

export const metadata = { title: 'Buyers in numbers · Insights · Nexus' }

export default function InsightsCustomersPage() {
  return <AreaPage kind="sheet" title="Buyers in numbers"><Suspense><BuyersInNumbers /></Suspense></AreaPage>
}
