'use client'

import { useEffect, useRef, useState } from 'react'
import { Banner, Drawer } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { usePresentationNavigationGuard } from './usePresentationNavigationGuard'
import { MAIN_LISTING_LABEL } from '@/app/products/_publication/dialog/model'
import { outcomesDone, outcomeWords, type Outcome } from './publicationWords'
import { serverReason } from '../DescriptionStudio/fetchJson'
import styles from './presentation.module.css'

interface Review { jobId: string; targets: Array<{ listingId: string; itemId: string; version: number; destination: { channelConnectionId: string; marketplace: string; aliasKey: string }; preview: { before?: string; after?: string; axisOrder?: { from: string[]; to: string[] }; valueChanges?: Array<{ axis: string; from: string[]; to: string[] }> } }>; excluded: Outcome[] }
interface Props { productId: string; marketplace: string; accountId?: string; accountLabel?: string; aliasKey?: string; operation: 'order' | 'description'; onClose: () => void; onPendingChange?: (pending: boolean) => void }
export function PublicationReview(props: Props) { return <ScopedPublicationReview key={JSON.stringify([props.productId, props.marketplace, props.accountId, props.aliasKey, props.operation])} {...props} /> }
function ScopedPublicationReview({ productId, marketplace, accountId, accountLabel, aliasKey = '', operation, onClose, onPendingChange }: Props) {
  const [review, setReview] = useState<Review | null>(null), [outcomes, setOutcomes] = useState<Outcome[] | null>(null)
  const [busy, setBusy] = useState(true), [error, setError] = useState<string | null>(null), [reload, setReload] = useState(0)
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  useEffect(() => { onPendingChange?.(busy); return () => onPendingChange?.(false) }, [busy, onPendingChange])
  usePresentationNavigationGuard(busy, async () => false)
  useEffect(() => {
    const controller = new AbortController(); setBusy(true); setError(null); setReview(null); setOutcomes(null)
    void fetch(`${getBackendUrl()}/api/ebay/presentation-publications/review`, { method: 'POST', credentials: 'include', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, destinations: [{ productId, marketplace, accountId, aliasKey }] }) }).then(async response => {
      const data = await response.json(); if (!response.ok) throw new Error(serverReason(data, 'The review could not be made.'))
      if (!controller.signal.aborted) setReview(data)
    }).catch(e => { if (!controller.signal.aborted) setError(e.message) }).finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [productId, marketplace, accountId, aliasKey, operation, reload])
  const execute = async () => {
    if (!review || busy) return
    setBusy(true); setError(null)
    try {
      const response = await fetch(`${getBackendUrl()}/api/ebay/presentation-publications/${encodeURIComponent(review.jobId)}/execute`, { method: 'POST', credentials: 'include' })
      const data = await response.json(); if (!response.ok) throw new Error(serverReason(data, 'eBay was not reached.'))
      if (live.current) setOutcomes(data.outcomes)
    } catch (e) { if (live.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (live.current) setBusy(false) }
  }
  const done = outcomesDone(outcomes)
  const what = operation === 'order' ? 'variation order' : 'description'
  const target = review?.targets[0]
  const nothing = review && review.targets.length === 0
  return <Drawer open onClose={() => { if (!busy) onClose() }} title={`Send the ${what} to eBay`} width={760}
    subtitle={target ? [`Item ${target.itemId}`, accountLabel, target.destination.marketplace, target.destination.aliasKey ? 'the listing you chose' : MAIN_LISTING_LABEL].filter(Boolean).join(' · ') : undefined}
    footer={<><Button heldReason={busy ? 'Wait for the answer.' : null} onClick={onClose}>{done || nothing ? 'Close' : 'Cancel'}</Button>
      {!done && !nothing && <Button variant="primary" aria-busy={busy || undefined} heldReason={busy ? (review ? 'Nexus is sending to eBay.' : 'Nexus is reading eBay first.') : !review ? 'There is no review yet.' : null} onClick={() => void execute()}>{busy && review ? 'Sending…' : outcomes || (error && review) ? 'Send again' : 'Send to eBay'}</Button>}</>}>
    <div className={styles.drawerContent}><div className={styles.stack}>
      {!outcomes && <p>Only the {what} of this listing changes. The price, the stock and the other details stay. A review is good for 30 minutes.</p>}
      {busy && !review && <div className={styles.stack} role="status" aria-label="Reading what eBay shows now"><Skeleton height={16} width="40%" /><Skeleton height={220} /></div>}
      {error && <Banner tone="danger" title={review ? 'Nexus does not know if eBay took it' : 'The review could not be made'} action={<Button size="sm" heldReason={busy ? 'Wait for the answer.' : null} onClick={() => setReload(n => n + 1)}>Make a new review</Button>}>{error}</Banner>}
      {(outcomes ?? review?.excluded ?? []).map(outcome => { const words = outcomeWords(outcome); return <Banner key={outcome.listingId} tone={words.tone} title={words.title}>{words.text}</Banner> })}
      {!outcomes && review?.targets.map(row => <div key={row.listingId} className={styles.stack}>
        {operation === 'description' ? <>
          <div><h3 className={styles.compareTitle}>On eBay now</h3>{row.preview.before ? <iframe title="On eBay now" sandbox="" srcDoc={row.preview.before} className={styles.compare} /> : <p>eBay has no description for this listing.</p>}</div>
          <div><h3 className={styles.compareTitle}>After you send it</h3><iframe title="After you send it" sandbox="" srcDoc={row.preview.after} className={styles.compare} /></div>
        </> : row.preview.axisOrder ? <>
          <p><strong>What buyers choose first:</strong> {row.preview.axisOrder.from.join(', ')} → {row.preview.axisOrder.to.join(', ')}</p>
          {row.preview.valueChanges?.map(change => <p key={change.axis}><strong>{change.axis}:</strong> {change.from.join(', ')} → {change.to.join(', ')}</p>)}
        </> : <p>eBay already shows this order.</p>}
      </div>)}
    </div></div>
  </Drawer>
}
