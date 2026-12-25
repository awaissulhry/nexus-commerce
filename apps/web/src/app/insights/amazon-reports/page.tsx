import { Suspense } from 'react'
import { AmazonReports } from './AmazonReports'

export const metadata = { title: 'Amazon reports · Insights · Nexus' }

export default function AmazonReportsPage() {
  return <Suspense><AmazonReports /></Suspense>
}
