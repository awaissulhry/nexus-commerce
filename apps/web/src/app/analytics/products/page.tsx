import { Suspense } from 'react'
import { HealthPage } from './HealthPage'

export const metadata = { title: 'Health of the products · Nexus' }

/** Everything is read in the browser: the session cookie lives on the API's address. */
export default function HealthOfProductsPage() {
  return <Suspense><HealthPage /></Suspense>
}
