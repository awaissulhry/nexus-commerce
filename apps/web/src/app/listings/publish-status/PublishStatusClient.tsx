'use client'

// Publish history (sheet publish parity, step 4; docs/sheet-publish-parity/PLAN.md, item 4) — this page, rebuilt.
// The page is now the business's publish history: every publish from Nexus (the product sheet, the old flat-file
// pages, photo uploads) with what each channel answered. The rollout dashboard it used to be (M.7, below) stays one
// click away in a collapsed section, read only while open.

import { useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { PageHeader } from '@/design-system/patterns'
import { Disclosure } from '@/design-system/components'
import { PublishRuns } from '@/app/products/_publication/history/PublishRuns'
import styles from '@/app/products/_publication/history/publishRuns.module.css'
import { GateHealth } from './GateHealth'

export default function PublishStatusClient() {
  // One stream for the page: a publish that settles refreshes its row by itself (`publication.status_changed`).
  useListingEvents(streamsEnabled())
  const [gateOpen, setGateOpen] = useState(false)
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={<Link href="/listings">Listings</Link>}
        title="Publish history"
        subtitle="Every publish from Nexus to your sales channels, with what each channel answered."
      />
      <Disclosure
        summary="Is publishing on? Switches, stops after many errors, and the last 30 days"
        onToggle={event => setGateOpen(event.currentTarget.open)}
      >
        {gateOpen ? <GateHealth /> : null}
      </Disclosure>
      <PublishRuns scope="business" />
    </div>
  )
}
