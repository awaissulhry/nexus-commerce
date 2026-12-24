'use client'

/**
 * A Messages page that is not built yet: it says so, says what comes, and shows what the server knows today (read only).
 * The builder of the page replaces its `page.tsx`; this goes when the last one is there.
 */
import type { ReactNode } from 'react'
import { Hammer } from 'lucide-react'
import { Banner, Card } from '@/design-system/components'
import { MessagesPage } from './MessagesShell'
import s from './beingBuilt.module.css'

export function BeingBuilt({ title, coming, ready, children }: { title: string; coming: string; /** The heading over what is there today. */ ready: string; children: ReactNode }) {
  return (
    <MessagesPage title={title} kind="page">
      <div className={s.page} data-messages-area="">
        <Banner tone="info" icon={<Hammer size={18} aria-hidden />} title="This page is being built.">{coming}</Banner>
        <Card header={ready} headingLevel={2}>{children}</Card>
      </div>
    </MessagesPage>
  )
}
