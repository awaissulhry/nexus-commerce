import { Suspense } from 'react'
import { ActivityClient } from '../_activity/ActivityClient'

export const metadata = { title: 'Activity · Channels · Nexus' }

export default function ActivityPage() {
  return <Suspense><ActivityClient /></Suspense>
}
