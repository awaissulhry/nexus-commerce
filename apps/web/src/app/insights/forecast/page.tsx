import { Suspense } from 'react'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { Forecast } from './Forecast'

export const metadata = { title: 'Forecast · Insights · Nexus' }

export default function InsightsForecastPage() {
  return <AreaPage kind="sheet" title="Forecast"><Suspense><Forecast /></Suspense></AreaPage>
}
