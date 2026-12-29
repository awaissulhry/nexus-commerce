'use client'

/** Needs attention — what to fix (readiness), and the updates that did not reach the channel. */
import { useCallback } from 'react'

import { TooltipPortalProvider } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'

import { useStudioProduct, useStudioRecord, useStudioScope } from '../contracts'
import { ErrorsSyncConsole } from './ErrorsSyncConsole'
import { ReadinessPanel } from './ReadinessPanel'
import type { SyncQueueRow } from './syncQueue'
import styles from './readiness.module.css'

export function ErrorsSyncTab() {
  const { coordinate, setTab, accountId, listingId, locale } = useStudioScope()
  const product = useStudioProduct()
  const record = useStudioRecord()
  const router = useRouter()

  /**
   * The row an update is about. On its own channel: the sheet of this scope, with the row open (both writes land in one
   * navigation, `contracts.tsx`). From the Shared product: the sheet of that channel, market and account. Without a
   * known listing (an old update) the sheet opens, never a row that was guessed.
   */
  const jump = useCallback((row: SyncQueueRow, rowId: string | null) => {
    if (coordinate) { setTab('sheet'); if (rowId) record.open(rowId); return }
    const query = new URLSearchParams({ scope: row.targetChannel })
    if (row.marketplace) query.set('market', row.marketplace)
    if (row.accountId) query.set('account', row.accountId)
    if (rowId) query.set('rec', rowId)
    router.push(`/products/${encodeURIComponent(product.id)}/edit/studio?${query}`)
  }, [coordinate, setTab, record, router, product.id])

  return (
    <TooltipPortalProvider>
      <div className={styles.page} data-scrolls-with-head="">
        <ReadinessPanel />
        <ErrorsSyncConsole key={JSON.stringify([coordinate, accountId, listingId, locale])} productId={product.id}
          channel={coordinate?.channel ?? null} marketplace={coordinate?.marketplace} accountId={coordinate ? accountId : undefined} listingId={coordinate ? listingId : undefined}
          onJumpToRow={jump} />
      </div>
    </TooltipPortalProvider>
  )
}
