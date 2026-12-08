import type { ReactNode } from 'react'
import styles from './_shell/bulk-operations-shell.module.css'

/**
 * The Bulk operations area (plan D14): every page renders `BulkOperationsFrame` (_shell/) — the subheader band with its
 * toggle right before the page title, which opens the area's pages, then the page at full width. AppShell gives the
 * area its edge-to-edge frame (`subheaderShell`); this root carries the area's background and base size.
 */
export default function BulkOperationsLayout({ children }: { children: ReactNode }) {
  return <div className={styles.shell}>{children}</div>
}
