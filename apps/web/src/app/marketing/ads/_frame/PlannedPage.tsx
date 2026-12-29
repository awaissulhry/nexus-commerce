'use client'

/** A page that has its place in the menu and is not built yet. It says so, and leads to where the work is done today. */
import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { Card } from '@/design-system/components/Card'
import { Banner } from '@/design-system/components/Banner'
import { AdsLink } from './AdsLink'
import { AdsPage } from './AdsPage'
import { isCommerceHref } from './menu'
import styles from './frame.module.css'

export interface TodayLink { href: string; label: string; what: string }

export function PlannedPage({ title, subtitle, today, children }: { title: string; subtitle: string; today: readonly TodayLink[]; children?: ReactNode }) {
  return (
    <AdsPage title={title} subtitle={subtitle}>
      <Banner tone="info" title="Planned: this page is not built yet">{children ?? 'Nothing is missing until then: you find it here.'}</Banner>
      <Card header="Where you find it today">
        <ul className={styles.today}>
          {today.map((t) => (
            <li key={t.href}>
              <AdsLink href={t.href}><b>{t.label}</b><ArrowRight size={14} aria-hidden /></AdsLink>
              <span>{t.what}{isCommerceHref(t.href) ? ' Opens Nexus Commerce in a new tab.' : ''}</span>
            </li>
          ))}
        </ul>
      </Card>
    </AdsPage>
  )
}
