'use client'

/**
 * Outbound v2 (U18) — the old order page's channel cards, kept (lead ruling: only the three U18 removals go) and moved
 * onto DS parts under the board's cards: Review request (`#review`, the Orders grid's "Request a review" lands here),
 * Manage feedback, eBay messages, Shopify promotions, Amazon ship-by impact. Words: orderDetailOutbound.ts.
 */
import { ExternalLink } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { Card, KeyValue, useNarrow } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { whenWords } from '../../../fulfillment/outbound/_lib/whenWords'
import { ebayMessages, feedbackView, reviewCard, shipByImpact, shopifyPromotions, type DetailOrder } from './orderDetailOutbound'
import styles from './orderDetail.module.css'

/** A link to the channel's own page; on a phone a 44 px target (R9: DS touch, so not `inline` there). */
function Out({ href, children }: { href: string; children: string }) {
  const touch = useNarrow()
  return <Button size="sm" variant="link" inline={!touch} touch={touch} asChild><a href={href} target="_blank" rel="noopener noreferrer">{children} <ExternalLink size={12} aria-hidden /></a></Button>
}

export function ReviewRequestCard({ order }: { order: DetailOrder }) {
  const v = reviewCard(order)
  return (
    <Card id="review" header="Review request" description={v.sub} headingLevel={3}>
      {v.status ? (
        <div className={styles.row}><Tag tone="info">{v.status}</Tag>{v.sent && <span className={styles.muted}>{v.sent}</span>}</div>
      ) : <p className={styles.note}>No request yet.</p>}
      {v.reason && <p className={`${styles.note} ${styles.noteGap}`}>{v.reason}</p>}
      <p className={`${styles.note} ${styles.noteGap}`}>{v.note}</p>
    </Card>
  )
}

export function FeedbackCard({ order }: { order: DetailOrder }) {
  const touch = useNarrow()
  const v = feedbackView(order)
  if (!v) return null
  return (
    <Card header="Manage feedback" headingLevel={3}>
      {v.feedback ? (
        <>
          <p className={`${styles.note} ${styles.strong}`}>{v.feedback.kind}{v.feedback.on ? ` · ${v.feedback.on}` : ''}</p>
          <p className={`${styles.note} ${styles.noteGap}`}>“{v.feedback.text}”</p>
          <Button size="sm" variant="link" inline={!touch} touch={touch} asChild><Link href={v.feedback.href} title="Opens Reviews in Nexus">Open it in Reviews</Link></Button>
        </>
      ) : <p className={styles.note}>{v.words}</p>}
      {v.link && <div className={styles.actions}><Out href={v.link.href}>{v.link.words}</Out></div>}
    </Card>
  )
}

export function EbayMessagesCard({ order }: { order: DetailOrder }) {
  const v = ebayMessages(order)
  if (!v) return null
  return (
    <Card header="eBay messages" headingLevel={3} headerAction={<Out href={v.inbox}>Open inbox</Out>}>
      {v.note
        ? <><p className={`${styles.note} ${styles.strong} ${styles.noteBody}`}>{v.note}</p><p className={`${styles.note} ${styles.noteGap}`}>{v.buyer ?? 'The buyer'}, at checkout</p></>
        : <p className={styles.note}>No checkout note from {v.buyer ?? 'the buyer'}. Message threads are read in eBay Messages.</p>}
      <p className={`${styles.note} ${styles.noteGap}`}>Order {order.channelOrderId} · {v.updated}</p>
    </Card>
  )
}

export function ShopifyPromotionsCard({ order }: { order: DetailOrder }) {
  const v = shopifyPromotions(order)
  if (!v) return null
  const items = []
  if (v.codes.length) items.push({ label: 'Discount codes', value: <span className={styles.row}>{v.codes.map((c: { code: string; off: string | null }, i: number) => <Tag key={`${c.code}-${i}`} tone="success">{c.code}{c.off ? ` ${c.off}` : ''}</Tag>)}</span> })
  if (v.automatic.length) items.push({ label: 'Automatic discounts', value: v.automatic.map((a: string, i: number) => <span key={i} className={styles.block}>{a}</span>) })
  if (v.total) items.push({ label: 'Total discount', value: v.total })
  if (v.giftCard) items.push({ label: 'Gift card', value: <Tag tone="warning">Gift card used</Tag> })
  return (
    <Card header="Shopify promotions" headingLevel={3}>
      <KeyValue items={items} />
    </Card>
  )
}

export function ShipByImpactCard({ order, now }: { order: DetailOrder; now: number }) {
  const v = shipByImpact(order, now)
  if (!v) return null
  return (
    <Card header="Amazon ship-by impact" headingLevel={3} headerAction={<Tag tone={v.tone}>{v.word}</Tag>}>
      <p className={styles.note}>{v.reason}</p>
      <KeyValue className={styles.actions} columns={2} phoneColumns={2} items={[
        { label: 'Ship by', value: whenWords(order.shipByDate) },
        { label: 'Shipped', value: whenWords(order.shippedAt) },
        { label: 'Tracking', value: v.tracking ? 'Yes' : 'No' },
        { label: 'Fulfilment', value: 'FBM' },
      ]} />
    </Card>
  )
}
