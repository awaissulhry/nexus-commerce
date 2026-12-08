import type { Metadata } from 'next'
import { Table } from 'lucide-react'
// The part's own file: the components barrel brings hook modules a server page may not import.
import { EmptyState } from '@/design-system/components/EmptyState'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { BulkOperationsFrame } from './_shell/BulkOperationsFrame'
import { BULK_OPERATIONS_NAV } from './_shell/bulk-operations-nav'
import styles from './_shell/bulk-operations-shell.module.css'

export const metadata: Metadata = { title: 'Products · Bulk operations' }

/** The links out of the area (the panel's "Elsewhere" group): where to go until the sheet is here. */
const ELSEWHERE = BULK_OPERATIONS_NAV.flatMap(group => group.items).filter(item => item.elsewhere)

/**
 * Bulk operations › Edit in bulk. The old flat-file host is gone from this address (plan §2; the flat-file pages keep
 * their own addresses). The bulk sheet (lane BO-PAGE, PAGE-1) replaces the placeholder below.
 * An old link's `?channel=…&marketplace=…` is left in the address for PAGE-3, which opens that channel view.
 */
export default function BulkOperationsPage() {
  return (
    <BulkOperationsFrame title="Bulk operations" subtitle="The bulk sheet comes next" kind="sheet">
      {/* ⛔ KEEP until PAGE-1: a labelled placeholder (Owner: placeholders are the roadmap), not an empty page. */}
      <EmptyState
        icon={<Table size={24} aria-hidden />}
        title="The bulk sheet comes next"
        description="Here you will edit many products in one sheet: titles, prices, status, cost and brand, for the shared product or one channel and market. Until then, import a file on Catalog transfer or open a product from the products list."
        action={
          <div className={styles.placeholderActions}>
            {ELSEWHERE.map(item => (
              <Button key={item.href} asChild size="sm">
                <Link href={item.href}>{item.label}</Link>
              </Button>
            ))}
          </div>
        }
      />
    </BulkOperationsFrame>
  )
}
