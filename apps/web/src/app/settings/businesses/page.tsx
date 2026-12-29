import { Suspense } from 'react'
import { BusinessesClient } from './BusinessesClient'

export const metadata = { title: 'Businesses · Settings · Nexus' }

/** All businesses of this person, inside Settings. */
export default function BusinessesPage() {
  return <Suspense><BusinessesClient /></Suspense>
}
