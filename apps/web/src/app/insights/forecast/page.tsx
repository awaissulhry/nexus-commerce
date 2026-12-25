import { Suspense } from 'react'
import { Forecast } from './Forecast'

export const metadata = { title: 'Forecast · Insights · Nexus' }

export default function InsightsForecastPage() {
  return <Suspense><Forecast /></Suspense>
}
