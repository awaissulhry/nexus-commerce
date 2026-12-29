import { Suspense } from 'react'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { AmazonReports } from './AmazonReports'

export const metadata = { title: 'Amazon reports · Insights · Nexus' }

export default function AmazonReportsPage() {
  return <AreaPage kind="sheet" title="Amazon reports"><Suspense><AmazonReports /></Suspense></AreaPage>
}
