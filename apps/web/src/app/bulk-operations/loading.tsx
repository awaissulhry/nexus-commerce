import { Skeleton } from '@/design-system/primitives'
import { BulkOperationsFrame } from './_shell/BulkOperationsFrame'
import styles from './_shell/bulk-operations-shell.module.css'

/** While a Bulk operations page loads: its frame (the title is its row's) and the shape of the page (board Kit-BulkNav). */
export default function BulkOperationsLoading() {
  return (
    <BulkOperationsFrame subtitle="Loading…" kind="sheet">
      <div className={styles.loading} aria-busy="true" aria-label="Loading">
        <Skeleton height={36} />
        <Skeleton height={72} radius="var(--nds-radius-lg)" />
        <Skeleton height={320} radius="var(--nds-radius-lg)" />
      </div>
    </BulkOperationsFrame>
  )
}
