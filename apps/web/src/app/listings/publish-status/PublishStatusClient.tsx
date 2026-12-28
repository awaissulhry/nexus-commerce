'use client'

// Publish history (sheet publish parity, step 4; docs/sheet-publish-parity/PLAN.md, item 4) — this page, rebuilt.
// The page is now the business's publish history: every publish from Nexus (the product sheet, the old flat-file
// pages, photo uploads) with what each channel answered. The rollout dashboard it used to be (M.7, below) stays one
// click away in a collapsed section, read only while open.

import { useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { Disclosure, Tabs, type TabLinkComponent } from '@/design-system/components'
import { PublishRuns } from '@/app/products/_publication/history/PublishRuns'
import { TabsBand } from '@/app/products/_tabs/TabsBand'
import { TabsPage } from '@/app/products/_tabs/TabsPage'
import { GateHealth } from './GateHealth'
import g from './gate.module.css'

const TABS = <Tabs ariaLabel="Listings" linkAs={Link as unknown as TabLinkComponent} active="history" tabs={[{ id: 'listings', label: 'Listings', href: '/listings' }, { id: 'history', label: 'Publish history', href: '/listings/publish-status' }]} />

export default function PublishStatusClient() {
  // One stream for the page: a publish that settles refreshes its row by itself (`publication.status_changed`).
  useListingEvents(streamsEnabled())
  const [gateOpen, setGateOpen] = useState(false)
  return (
    <TabsPage band={<TabsBand title="Publish history" tabs={TABS} />}>
    <div className={g.page}>
      <p className={g.quiet}>Every publish from Nexus to your sales channels, with what each channel answered.</p>
      <Disclosure
        summary="Is publishing on? Switches, stops after many errors, and the last 30 days"
        onToggle={event => setGateOpen(event.currentTarget.open)}
      >
        {gateOpen ? <GateHealth /> : null}
      </Disclosure>
      <PublishRuns scope="business" />
    </div>
    </TabsPage>
  )
}
