import { Suspense } from 'react'
import { ChannelsClient } from './_problems/ChannelsClient'

export const metadata = { title: 'Channels · Nexus' }

export default function ChannelsPage() {
  return <Suspense><ChannelsClient /></Suspense>
}
