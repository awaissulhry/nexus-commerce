'use client'

/** "Look first": what the channel would get for one product with the rule on the page. Nothing is saved, nothing is sent. */
import { useEffect, useState } from 'react'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { channelLabel } from '../files/model'
import * as api from './api'
import type { VariationRulePreview, VariationRuleWrite } from './contracts'
import { previewCounts } from './variations'
import styles from '../mapping.module.css'

export function VariationPreview({ channel, market, category, productId, rule, dirty, onClose }: { channel: string; market: string; category: string | null; productId: string; rule: { rule?: VariationRuleWrite['rule'] }; dirty: boolean; onClose: () => void }) {
  const [seen, setSeen] = useState<VariationRulePreview | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setSeen(null); setError(null)
    api.previewVariationRule(channel, market, { categoryId: category, productId, ...rule }, controller.signal)
      .then((answer) => { if (!controller.signal.aborted) setSeen(answer) })
      .catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message) })
    return () => controller.abort()
    // The window opens on one product and one rule; both stay while it is open.
  }, [channel, market, category, productId, round]) // eslint-disable-line react-hooks/exhaustive-deps
  const place = `${channelLabel(channel)} · ${market}`
  return (
    <Modal open onClose={onClose} size="lg" title={`What ${place} would get`} subtitle={seen ? [seen.product.sku, seen.product.name].filter(Boolean).join(', ') : 'One moment…'} footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
      <div className={styles.varPreview}>
        <Banner tone="info">{dirty ? 'With your changes on the page, which are not saved.' : 'As it stands on the page now.'} Nothing is sent.</Banner>
        {error && <Banner tone="danger" title="This could not be read" action={<Button size="sm" onClick={() => setRound((n) => n + 1)}>Try again</Button>}>{error}</Banner>}
        {!seen && !error && <Skeleton height={180} />}
        {seen?.listings.map((listing, index) => (
          <section key={`${listing.listingId}:${listing.aliasKey}`} className={styles.varPreview} aria-label={`Listing ${index + 1}`}>
            <div className={styles.varRowMain}>
              <b>{seen.listings.length > 1 ? `Listing ${index + 1}` : place}</b>
              {listing.theme && <Tag>{listing.theme}</Tag>}
              <span className={styles.varSentence}>{previewCounts(listing.counts)}</span>
            </div>
            {listing.keepsOwn && <Banner tone="neutral">This listing has a choice of its own. The rule does not change it.</Banner>}
            {listing.axes.some((axis) => axis.unbound) && <Banner tone="warning" title="The channel has no field for one of them">{listing.axes.filter((axis) => axis.unbound).map((axis) => axis.label).join(', ')}</Banner>}
            {listing.dropped.length > 0 && <span className={styles.varSentence}>Not sent: {listing.dropped.join(', ')}</span>}
            {listing.axes.length === 0 ? <span className={styles.varSentence}>No colours, sizes or other choices would be sent.</span> : (
              <SummaryTable
                label={`Variants for ${place}`} stackOnPhone
                columns={['Variant', ...listing.axes.map((axis) => (axis.channelName === axis.label ? axis.label : `${axis.label} as ${axis.channelName}`)), 'Clash']}
                align={['left', ...listing.axes.map(() => 'left' as const), 'left']}
                rows={listing.variants.map((variant) => ({ id: variant.sku, cells: [variant.sku, ...variant.values.map((value) => value || 'Empty'), variant.clashes ? <Tag key="clash" tone="danger">The same as another</Tag> : '–'] }))}
              />
            )}
            {listing.counts.variants > listing.variants.length && <span className={styles.varSentence}>The first {listing.variants.length} of {listing.counts.variants} stand here.</span>}
          </section>
        ))}
      </div>
    </Modal>
  )
}
