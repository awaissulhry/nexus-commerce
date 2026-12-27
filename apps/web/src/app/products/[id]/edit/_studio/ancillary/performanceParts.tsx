'use client'

/**
 * The parts both Performance pages share (Shared product, and one channel): the frame that keeps its numbers while it
 * reads the next ones, the money words, and the list of a family's variants with the way into each one.
 */
import { useMemo, type ReactNode } from 'react'

import { Banner, Card } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, SegmentedControl, Skeleton, TooltipPortalProvider } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { revenueLines } from './analytics/readAnalytics'
import type { CurrencyAmount, VariantFigures } from './analytics/types'
import styles from './analytics.module.css'

export const WINDOWS = [
  { value: '30', label: '30 days' },
  { value: '60', label: '60 days' },
  { value: '90', label: '90 days' },
]

/** A long table scrolls in its own box, so the page below it stays near. */
export const TABLE_MAX = 420

export function PerformancePage({ title, days, onDays, reading, children }: {
  title: string
  days: string
  onDays: (days: string) => void
  /** Numbers are on screen and newer ones are on their way: said beside the choice, the page does not move. */
  reading: boolean
  children: ReactNode
}) {
  return (
    <TooltipPortalProvider>
      <div className={styles.page} data-scrolls-with-head="" aria-busy={reading || undefined}>
        <header className={styles.head}>
          <h2 className={styles.title}>{title}</h2>
          <span className={styles.spacer} />
          <span className={styles.reading} role="status">{reading ? 'Reading…' : ''}</span>
          <SegmentedControl options={WINDOWS} value={days} onChange={onDays} ariaLabel="How many days back" />
        </header>
        {children}
      </div>
    </TooltipPortalProvider>
  )
}

/** The first read: the shape of the page, so nothing jumps when the numbers arrive. */
export function PerformanceSkeleton() {
  return (
    <div className={styles.stack} role="status" aria-label="Reading the numbers">
      {[180, 110, 220].map((height, i) => (
        <Card key={i} padded>
          <div className={styles.skeleton} style={{ minHeight: height }}><Skeleton width={120} height={14} /><Skeleton height={14} width="80%" /><Skeleton height={14} width="60%" /></div>
        </Card>
      ))}
    </div>
  )
}

/** One part of the page could not be read: what, why, and the way out. The rest of the page stays. */
export function ReadFailed({ what, reason, onRetry }: { what: string; reason: string; onRetry: () => void }) {
  return <Banner tone="danger" title={what} action={<Button size="sm" onClick={onRetry}>Try again</Button>}>{reason}</Banner>
}

/** The words beside a revenue here: Insights shows sales without VAT, so the two numbers differ and neither is wrong. */
export const WITH_VAT = 'Sales with VAT'

/** Revenue as a tile: the largest currency is the number; the others are named beside it, never added to it. */
export function revenueTile(revenue: readonly CurrencyAmount[]): { value: string; hint: string } {
  const [first, ...rest] = revenueLines(revenue)
  return { value: first, hint: rest.length ? `${WITH_VAT}, and ${rest.join(' and ')}` : WITH_VAT }
}

/** A family's variants, the best seller first; each SKU opens that variant's own Performance page. */
export function VariantsCard({ rows, hrefOf, days, showStock }: { rows: readonly VariantFigures[]; hrefOf: (id: string) => string; days: string; showStock: boolean }) {
  const columns = useMemo<Column<VariantFigures>[]>(() => [
    { key: 'sku', label: 'Variant', width: 260, sortable: true, sortValue: (v) => v.sku, render: (v) => <Button asChild variant="link" size="sm" inline><Link href={hrefOf(v.id)}>{v.sku}</Link></Button> },
    { key: 'units', label: 'Units sold', numeric: true, sortable: true, sortValue: (v) => v.units, render: (v) => v.units.toLocaleString('en-GB') },
    { key: 'revenue', label: 'Revenue', numeric: true, sortable: true, sortValue: (v) => v.revenue[0]?.amount ?? 0, render: (v) => revenueLines(v.revenue).join(' + ') },
    ...(showStock ? [{ key: 'available', label: 'Available', numeric: true, sortable: true, sortValue: (v: VariantFigures) => v.available ?? -1, render: (v: VariantFigures) => (v.available == null ? 'Not known' : v.available.toLocaleString('en-GB')) }] : []),
  ], [hrefOf, showStock])
  if (rows.length === 0) return null
  return (
    <Card header="Variants" headingLevel={3} description={`Each variant in the last ${days} days. Open one to see it alone.`}>
      <DataGrid size="sm" ariaLabel="Performance per variant" rows={[...rows]} rowKey={(v) => v.id} columns={columns} maxHeight={TABLE_MAX} />
    </Card>
  )
}
