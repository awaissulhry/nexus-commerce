'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { PublicationReview } from './PublicationReview'
import { usePresentationNavigationGuard } from './usePresentationNavigationGuard'
import { Banner, Card, Drawer, OrderedList } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { serverReason } from '../DescriptionStudio/fetchJson'
import styles from './presentation.module.css'

export interface PresentationOrderView {
  productId: string; marketplace: string; accountId: string; aliasKey: string; listingId: string; externalListingId: string | null
  version: number; token: string; axes: Array<{ name: string; key: string; values: string[] }>; warnings: string[]; conflicts: string[]
  explicitAxes: boolean; explicitValues: string[]; source: { id: string; name: string; version: number } | null
  family: Array<{ id: string; sku: string }>; membershipCount: number
}
interface OrderChange { axes?: string[] | null; values?: Record<string, string[] | null>; reset?: boolean }
interface Props {
  open: boolean; embedded?: boolean; productId: string; marketplace: string; accountId?: string; aliasKey?: string
  onClose: () => void; onSaved?: () => void; onPendingChange?: (pending: boolean) => void
}

export function OrderEditor(props: Props) {
  return <ScopedOrderEditor key={JSON.stringify([props.productId, props.marketplace, props.accountId, props.aliasKey])} {...props} />
}
function ScopedOrderEditor({ open, embedded = false, productId, marketplace, accountId, aliasKey = '', onClose, onSaved, onPendingChange }: Props) {
  const [view, setView] = useState<PresentationOrderView | null>(null)
  const [change, setChange] = useState<OrderChange>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const discardResolver = useRef<((ok: boolean) => void) | null>(null)
  const settleDiscard = useCallback((ok: boolean) => {
    const resolve = discardResolver.current
    discardResolver.current = null; setConfirming(false); resolve?.(ok)
  }, [])
  const cancel = useCallback(() => settleDiscard(false), [settleDiscard])
  const confirmDiscard = () => new Promise<boolean>(resolve => {
    discardResolver.current?.(false)
    discardResolver.current = resolve; setConfirming(true)
  })
  useEffect(() => () => { discardResolver.current?.(false) }, [])
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const [reload, setReload] = useState(0)
  const [reviewing, setReviewing] = useState(false)
  const [publicationBusy, setPublicationBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const dirty = Object.keys(change).length > 0
  useEffect(() => { onPendingChange?.(dirty || busy || publicationBusy); return () => onPendingChange?.(false) }, [dirty, busy, publicationBusy, onPendingChange])
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setView(null); setError(null)
    const params = new URLSearchParams({ productId, marketplace, aliasKey, ...(accountId ? { accountId } : {}) })
    void fetch(`${getBackendUrl()}/api/ebay/cockpit/presentation-order?${params}`, { credentials: 'include', signal: controller.signal }).then(async response => {
      const data = await response.json()
      if (!response.ok) throw new Error(serverReason(data, 'The order could not be read.'))
      if (!controller.signal.aborted) { setView(data); setChange({}) }
    }).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [open, productId, marketplace, accountId, aliasKey, reload])
  const mayLeave = async () => !busy && (!dirty || await confirmDiscard())
  usePresentationNavigationGuard(open && (dirty || busy), mayLeave)
  const close = () => { if (confirming) { cancel(); return }; void mayLeave().then(ok => { if (ok && live.current) onClose() }) }
  const save = async () => {
    if (!view || busy) return
    setBusy(true); setError(null)
    try {
      const response = await fetch(`${getBackendUrl()}/api/ebay/cockpit/presentation-order`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: view.productId, marketplace: view.marketplace, accountId: view.accountId, aliasKey: view.aliasKey, expectedVersion: view.version, expectedToken: view.token, change }) })
      const data = await response.json()
      if (!response.ok) throw new Error(serverReason(data, 'The order was not saved.'))
      if (live.current) { setView(data); setChange({}); setSaved(true); onSaved?.() }
    } catch (e) { if (live.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (live.current) setBusy(false) }
  }
  const sequence = change.axes ?? view?.axes.map(a => a.name) ?? []
  const discard = () => void mayLeave().then(ok => { if (ok && live.current) { setChange({}); setSaved(false) } })
  /** Something here is this listing's own; else it already follows the rule and there is nothing to give back. */
  const custom = !!view && (view.explicitAxes || view.explicitValues.length > 0)
  const wait = busy ? 'Saving. Wait a moment.' : confirming ? 'Answer the question first.' : !view ? 'The order is not read yet.' : null
  const actions = <div className={styles.actions}>
    <Button heldReason={wait ?? (dirty ? 'Save your changes first.' : null)} onClick={() => setReviewing(true)}>Review and send to eBay…</Button>
    {embedded ? <Button heldReason={wait ?? (dirty ? null : 'There is nothing to throw away.')} onClick={discard}>Throw away</Button> : <Button heldReason={busy ? wait : null} onClick={close}>Close</Button>}
    <Button variant="primary" aria-busy={busy || undefined} heldReason={wait ?? (dirty ? null : 'There is nothing to save.')} onClick={() => void save()}>{busy ? 'Saving…' : 'Save the order'}</Button>
  </div>
  const content = <div className={styles.editor}>
    {error && <Banner tone="danger" title="That did not work" action={<Button size="sm" heldReason={busy ? wait : null} onClick={() => void mayLeave().then(ok => { if (ok && live.current) { setChange({}); setReload(n => n + 1) } })}>Read the order again</Button>}>{error}</Banner>}
    {!view && !error && <Card padded><div className={styles.stack} role="status" aria-label="Reading the order"><Skeleton height={16} width="40%" /><Skeleton height={34} width="60%" /><Skeleton height={34} width="60%" /></div></Card>}
    {view && <>
      <div className={styles.saveBar}>
        <p role="status">{dirty ? 'Your changes are not saved.' : saved ? 'Saved. Now you can review it and send it to eBay.' : custom ? 'This listing has its own order.' : 'This listing follows the rule or the standard order.'}</p>
        <Button size="sm" heldReason={busy ? wait : change.reset ? 'Save to follow the rule again.' : custom ? null : 'This listing already follows the rule or the standard order.'} onClick={() => setChange({ reset: true })}>Follow the rule again</Button>
      </div>
      {view.source && <p>It comes from the rule {view.source.name}.{' '}
        <Button asChild inline variant="link"><Link href={`/channels/ebay/variation-order-rules?market=${encodeURIComponent(marketplace)}&rule=${encodeURIComponent(view.source.id)}`}>Open the rule</Link></Button>
      </p>}
      {view.conflicts.length > 0 && <Banner tone="warning" title="Two rules say different things">{view.conflicts.join(' · ')} Choose the order here, or change one of the rules.</Banner>}
      {change.reset ? <Banner tone="info">When you save, this listing follows the rule or the standard order again. Press Throw away to keep its own order.</Banner> : <div className={styles.orderLayout}>
        <Card header="What buyers choose first" headingLevel={3}>
          <div className={styles.stack}>
            <OrderedList label="What buyers choose first" items={sequence} disabled={busy} onChange={axes => setChange(c => ({ ...c, axes }))} />
            {view.explicitAxes && <div><Button size="sm" heldReason={busy ? wait : change.axes === null ? 'Save to follow the rule again.' : null} onClick={() => setChange(c => ({ ...c, axes: null }))}>Follow the rule again</Button></div>}
            {change.axes === null && <p>It follows the rule or the standard order after you save.</p>}
          </div>
        </Card>
        <div className={styles.valueLayout}>
          {sequence.map(name => view.axes.find(axis => axis.name === name)).filter((axis): axis is PresentationOrderView['axes'][number] => Boolean(axis)).map(axis => <Card key={axis.key} header={axis.name} headingLevel={3}>
            <div className={styles.stack}>
              <OrderedList label={`Order of ${axis.name}`} items={change.values?.[axis.key] ?? axis.values} disabled={busy} onChange={values => setChange(c => ({ ...c, values: { ...c.values, [axis.key]: values } }))} />
              {view.explicitValues.includes(axis.key) && <div><Button size="sm" heldReason={busy ? wait : change.values?.[axis.key] === null ? 'Save to follow the rule again.' : null} onClick={() => setChange(c => ({ ...c, values: { ...c.values, [axis.key]: null } }))}>Follow the rule again</Button></div>}
              {change.values?.[axis.key] === null && <p>It follows the rule or the standard order after you save.</p>}
            </div>
          </Card>)}
        </div>
      </div>}
      {view.warnings.filter(w => !view.conflicts.includes(w)).map(w => <Banner key={w} tone="neutral">{w}</Banner>)}
      <p className={styles.muted}>Drag a row, or use its arrows. The Matrix and Information show the variants in the order of the main listing. The order of another listing is for that listing only.</p>
    </>}
  </div>
  const review = reviewing && view && <PublicationReview productId={view.productId} marketplace={view.marketplace} accountId={view.accountId} aliasKey={view.aliasKey} operation="order" onPendingChange={setPublicationBusy} onClose={() => { setReviewing(false); setReload(n => n + 1) }} />
  const confirmation = <Drawer open={confirming} onClose={cancel} title="Throw away your changes?" width={440}
    footer={<><Button autoFocus onClick={cancel}>Keep editing</Button><Button variant="danger" onClick={() => settleDiscard(true)}>Throw away</Button></>}>
    <div className={styles.drawerContent}><p>The new order is not saved. The saved order stays as it is.</p></div>
  </Drawer>
  if (embedded) return <>
    {content}
    <div className={styles.saveBar}><p className={styles.muted}>This is the order of the listing chosen above.</p>{actions}</div>
    {confirmation}{review}
  </>
  if (review) return review
  return <><Drawer open={open} onClose={close} title="Variation order" subtitle="The order in which buyers see the options of this eBay listing." width={960} footer={actions}>
    <div className={styles.drawerContent}>{content}</div>
  </Drawer>{confirmation}</>
}
