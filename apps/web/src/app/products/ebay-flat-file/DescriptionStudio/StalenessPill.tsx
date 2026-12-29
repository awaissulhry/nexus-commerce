'use client'

/**
 * Is the description on eBay the one Nexus would send now? eBay keeps the HTML it was given, so this is the only sign
 * that the text there is older than the photos or the theme here. It never sends anything by itself.
 *
 * A check that failed says so: "not known" must not look like "up to date". A family that was never sent says that,
 * and not that something changed.
 */
import { Disclosure } from '@/design-system/components/Disclosure'
import { Pill } from '@/design-system/primitives/Pill'

import { sayReason } from './words'
import type { StalenessEntry } from './types'
import styles from './description-studio.module.css'

/** Nothing was ever sent: no date of a delivery, and every reason says so. */
export const neverSent = (entry: StalenessEntry): boolean =>
  !entry.stampedAt && entry.reasons.every((r) => /never (been )?pushed|No reviewed delivery/i.test(r))

export function StalenessPill({ entries, skuById, checkError }: {
  entries: StalenessEntry[]
  skuById: Record<string, string>
  /** The check itself failed. */
  checkError?: string | null
}) {
  if (checkError) return <span title={checkError} data-testid="description-staleness-unknown"><Pill tone="neutral">Not known if eBay has the newest description</Pill></span>
  if (entries.length === 0) return null
  const old = entries.filter((e) => e.stale)
  if (old.length === 0) {
    const at = entries.map((e) => e.stampedAt).filter(Boolean)[0]
    return <span title={at ? `Sent on ${new Date(at).toLocaleString('en-GB')}` : undefined} data-testid="description-staleness-fresh"><Pill tone="success">eBay has the newest description</Pill></span>
  }
  const head = old.every(neverSent) ? 'Not sent to eBay yet' : 'eBay has an older description'
  return (
    <div className={styles.stale} data-testid="description-staleness-stale">
      <Pill tone="warning">{entries.length > 1 ? `${head}: ${old.length} of ${entries.length} products` : head}</Pill>
      {old.length === 1
        ? <p className={styles.muted}>{old[0].reasons.map(sayReason).join(' ')}</p>
        : <Disclosure summary="Why"><ul className={styles.plainList}>{old.map((e) => <li key={e.productId}><strong>{skuById[e.productId] ?? e.productId}</strong> {e.reasons.map(sayReason).join(' ')}</li>)}</ul></Disclosure>}
    </div>
  )
}
