'use client'

/**
 * Outbound v2 (U18, ov2/orders-detail) — the cards of the order page, board O35OrderDetail. They draw what
 * orderDetailOutbound.ts returns; the page owns the reads and the writes (callbacks).
 *
 *   left   Items · Parcels (read-only; "Buy and print in Outbound" / "Open in Outbound") · Routing decision (names) ·
 *          Timeline · Seller notes (NotesCard.tsx)
 *   right  Customer (Contact buyer…) · Ship to · Invoice · Fiscal Italia (Issue invoice · Download PDF · Send to SDI) ·
 *          Financials · Returns · Tags (Add tag: Coming later)
 */
import type { ReactNode } from 'react'
import { ArrowRight, Download, ExternalLink, FileText, Mail, Package, Plus, Send } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { Card, KeyValue, Thumbnail, Timeline, useNarrow } from '@/design-system/components'
import { Button, Select, Tag } from '@/design-system/primitives'
import { shipToLines, type ShipTo } from '../../../fulfillment/outbound/_shipto/shipToModel'
import { whenInSentence, TIMELINE_NOT_YET } from '../../../fulfillment/outbound/_lib/whenWords'
import {
  ADD_TAG_HELD, channelMessagesLink, customerFacts, deliveryFacts, VAT_OPTIONS, financialsView, invoiceView, itemsView, PARCELS_READ_ONLY, parcelsView, returnsView,
  ROUTING_EMPTY, ROUTING_LINK, routingView, tagsView, timelineSteps,
  type DetailOrder, type Financials, type RoutingNames, type TimelineEvent,
} from './orderDetailOutbound'
import styles from './orderDetail.module.css'

export function ItemsCard({ order, onVat }: { order: DetailOrder; onVat?: (itemId: string, rate: number | null) => void }) {
  const v = itemsView(order)
  const touch = useNarrow() // R9: the VAT select is 44 px on a phone (DS Select touch)
  return (
    <Card header="Items" description={v.sub} headingLevel={3} padded={false} headerAction={<Tag tone={v.stock.tone}>{v.stock.word}</Tag>}>
      {v.lines.map((l) => (
        <div key={l.key} className={styles.line}>
          <Thumbnail size="lg" src={l.image} alt={l.title} />
          <div className={styles.grow}>
            <div className="nds-cell-strong">
              {l.productHref ? <Link className="nds-cell-title-link" href={l.productHref} title="Opens Product in Nexus">{l.title}</Link> : l.title}
            </div>
            <div className={styles.muted}><span className="nds-cell-sku">{l.sku}</span></div>
            {l.ids && <div className={`${styles.muted} ${styles.mono}`}>{l.ids}</div>}
            {l.vatWords && <div className={styles.muted}>{l.vatWords}</div>}
          </div>
          {v.italy && onVat && (
            <Select size="sm" touch={touch} aria-label={`Italian VAT rate of ${l.sku}`} value={l.vat}
              onChange={(e) => onVat(l.key, e.target.value === '' ? null : Number(e.target.value))}>
              {VAT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          )}
          <span className={`${styles.right} ${styles.muted}`}>{l.qtyPrice}</span>
          <span className={`${styles.right} ${styles.lineTotal} nds-cell-strong`}>{l.lineTotal}</span>
        </div>
      ))}
      {v.subtotal && (
        <div className={styles.line}>
          <dl className={`${styles.sum} ${styles.grow}`}>
            {v.subtotal.map((r) => [<dt key={`t-${r.label}`}>{r.label}</dt>, <dd key={`d-${r.label}`}>{r.value}</dd>])}
          </dl>
        </div>
      )}
    </Card>
  )
}

export function ParcelsCard({ order }: { order: DetailOrder }) {
  // R9: 44 px controls on a phone (DS touch); a link alone on its line drops `inline` there so it can grow.
  const touch = useNarrow()
  const v = parcelsView(order)
  return (
    <Card header="Parcels" headingLevel={3} padded={false} headerAction={<span className={styles.muted}>{v.count}</span>}>
      {v.rows.length === 0 && <div className={styles.line}><p className={styles.note}>{v.empty}</p></div>}
      {v.rows.map((p) => (
        <div key={p.key} className={styles.line}>
          <Thumbnail size="lg" src={null} alt="" icon={Package} hoverPreview={false} />
          <div className={styles.grow}>
            <div className={styles.row}><b>{p.title}</b><Tag tone={p.tone}>{p.word}</Tag></div>
            <div className={styles.muted}>{p.service} · {p.cost}</div>
            <div className={styles.muted}>{p.items} · {p.size}</div>
          </div>
          <div className={styles.right}>
            {p.track && (p.trackingUrl
              ? <a className={`${styles.mono} nds-cell-title-link`} href={p.trackingUrl} target="_blank" rel="noopener noreferrer" title="Opens the carrier's tracking page">{p.track}</a>
              : <div className={styles.mono}>{p.track}</div>)}
            <div className={styles.muted}>{p.when}</div>
            {p.from && <div className={styles.muted}>{p.from}</div>}
          </div>
        </div>
      ))}
      <div className={styles.line}>
        <p className={`${styles.note} ${styles.grow}`}>{PARCELS_READ_ONLY}</p>
        <Button size="sm" touch={touch} asChild><Link href={v.link.href} title="Opens Outbound in Nexus"><ArrowRight size={13} aria-hidden /> {v.link.words}</Link></Button>
      </div>
    </Card>
  )
}

export function RoutingCard({ order, names }: { order: DetailOrder; names: RoutingNames }) {
  const v = routingView(order, names)
  return (
    <Card header="Routing decision" headingLevel={3}>
      {!v ? <p className={styles.note}>{ROUTING_EMPTY}</p> : (
        <>
          <div className={`${styles.row} ${styles.spread}`}><Tag tone={v.tag.tone}>{v.tag.word}</Tag>{v.more && <span className={styles.muted}>{v.more}</span>}</div>
          <KeyValue columns={2} items={[
            { label: 'Warehouse', value: v.warehouse },
            { label: 'Rule', value: v.ruleLinked ? <Link className="nds-cell-title-link" href={ROUTING_LINK} title="Opens Warehouse routing in Nexus">{v.rule}</Link> : v.rule },
            { label: 'Decided', value: v.decided },
            { label: 'Scores', value: v.scores },
          ]} />
          {v.breakdown.length > 0 && (
            <details className={styles.actions}>
              <summary className={styles.muted}>Score breakdown</summary>
              <KeyValue items={v.breakdown} />
            </details>
          )}
        </>
      )}
    </Card>
  )
}

export function TimelineCard({ events, read }: { events: readonly TimelineEvent[]; read: boolean }) {
  const steps = timelineSteps(events)
  return (
    <Card header="Timeline" headingLevel={3}>
      {!read ? <p className={styles.note}>The timeline could not be read. Reload the page to try again.</p>
        : steps.length ? <Timeline labels={TIMELINE_NOT_YET} label="What happened to this order" steps={steps} />
          : <p className={styles.note}>No events yet.</p>}
    </Card>
  )
}

export interface CustomerCardProps { order: DetailOrder; onContact: () => void; contactHeld: string | null; onProfile?: () => void }

export function CustomerCard({ order, onContact, contactHeld, onProfile }: CustomerCardProps) {
  // R9: 44 px controls on a phone (DS touch); a link alone on its line drops `inline` there so it can grow.
  const touch = useNarrow()
  const messages = channelMessagesLink(order)
  return (
    <Card header="Buyer" headingLevel={3}>
      <KeyValue items={customerFacts(order)} />
      <div className={`${styles.row} ${styles.actions}`}>
        <Button size="sm" touch={touch} heldReason={contactHeld} onClick={onContact}><Mail size={13} aria-hidden /> Contact buyer…</Button>
        {onProfile && order.customerEmail && <Button size="sm" variant="link" inline={!touch} touch={touch} onClick={onProfile}>Buyer profile · cross-channel orders</Button>}
        {messages && <Button size="sm" variant="link" inline={!touch} touch={touch} asChild><a href={messages.href} target="_blank" rel="noopener noreferrer">{messages.words} <ExternalLink size={12} aria-hidden /></a></Button>}
      </div>
    </Card>
  )
}

export function ShipToCard({ shipTo, order }: { shipTo: ShipTo | null | undefined; order?: DetailOrder }) {
  const lines = shipToLines(shipTo)
  return (
    <Card header="Ship to" headingLevel={3}>
      <p className={`${styles.note} ${styles.strong}`}>
        {lines.length ? lines.map((l, i) => <span key={i} className={styles.block}>{l}</span>) : 'No address on this order'}
      </p>
      {shipTo?.edited && <p className={`${styles.note} ${styles.noteGap}`}><Tag tone="info">Edited in Nexus</Tag> Labels use this address, not the channel&apos;s.</p>}
      {order && <KeyValue className={styles.actions} columns={2} phoneColumns={2} items={deliveryFacts(order)} />}
    </Card>
  )
}

export interface InvoiceCardProps {
  order: DetailOrder
  /** invoice.html: the fiscal invoice once issued, else a pro forma / draft. */
  invoiceHref: string
  /** FatturaPA XML download (B2B), for a manual SDI upload. */
  xmlHref?: string
  busy: boolean
  /** Opens the confirm (Italy only): issuing takes the next invoice number. */
  onIssue: () => void
  onSendSdi: () => void
}

export function InvoiceCard({ order, invoiceHref, xmlHref, busy, onIssue, onSendSdi }: InvoiceCardProps) {
  // R9: 44 px controls on a phone (DS touch); a link alone on its line drops `inline` there so it can grow.
  const touch = useNarrow()
  const v = invoiceView(order)
  const working = busy ? 'Working…' : null
  const fi = order.fiscalInvoice
  const items: Array<{ label: string; value: ReactNode; hint?: ReactNode }> = [{ label: 'Status', value: <Tag tone={v.tag.tone}>{v.tag.word}</Tag>, hint: fi ? `Issued ${whenInSentence(fi.issuedAt)}` : undefined }]
  if (v.italy) items.push({ label: 'Buyer tax ids', value: v.taxIds, hint: v.taxHint ?? undefined }, { label: 'Format', value: v.format })
  return (
    <Card header={v.title} headingLevel={3}>
      <KeyValue items={items} />
      <div className={`${styles.row} ${styles.actions}`}>
        {v.italy && !v.issued && <Button variant="primary" size="sm" touch={touch} heldReason={working} onClick={onIssue}><FileText size={13} aria-hidden /> Issue invoice…</Button>}
        <Button size="sm" touch={touch} asChild><a href={invoiceHref} target="_blank" rel="noopener noreferrer" title="Opens it in a new tab, ready to print or save as PDF"><Download size={13} aria-hidden /> {v.open}</a></Button>
        {v.italy && v.issued && <Button size="sm" touch={touch} heldReason={v.sdiHeld ?? working} onClick={onSendSdi}><Send size={13} aria-hidden /> Send to SDI</Button>}
        {v.italy && order.fiscalKind === 'B2B' && xmlHref && (
          <Button size="sm" variant="link" inline={!touch} touch={touch} asChild><a href={xmlHref} download title="FatturaPA XML, for a manual SDI upload">FatturaPA XML</a></Button>
        )}
      </div>
    </Card>
  )
}

export function FinancialsCard({ order, financials }: { order: DetailOrder; financials: Financials | null }) {
  const v = financialsView(order, financials)
  return (
    <Card header="Financials" headingLevel={3}>
      <dl className={styles.sum}>
        {v.rows.map((r) => [
          <dt key={`t-${r.label}`} className={r.total ? styles.tot : undefined}>{r.label}</dt>,
          <dd key={`d-${r.label}`} className={r.total ? styles.tot : undefined}>{r.value}</dd>,
        ])}
      </dl>
      {v.transactions.length > 0 && (
        <div className={styles.actions}>
          <p className={styles.muted}>Transactions</p>
          {v.transactions.map((t) => (
            <div key={t.key} className={styles.tx}>
              <span>{t.refund ? <Tag tone="danger">{t.type}</Tag> : t.type} <span className={styles.muted}>{t.on}</span></span>
              <span className={styles.mono}>{t.amount}</span>
            </div>
          ))}
        </div>
      )}
      <p className={`${styles.note} ${styles.noteGap}`}>{v.note}</p>
    </Card>
  )
}

export function ReturnsCard({ order }: { order: DetailOrder }) {
  const v = returnsView(order)
  return (
    <Card id="returns" header="Returns" headingLevel={3}>
      {v.rows.length === 0 ? <p className={styles.note}>{v.empty}</p> : v.rows.map((r) => (
        <div key={r.key} className={styles.row}>
          <Link className="nds-cell-title-link" href={r.href} title="Opens Returns in Nexus">{r.rma}</Link>
          <Tag tone="warning">{r.status}</Tag>
        </div>
      ))}
    </Card>
  )
}

export function TagsCard({ order }: { order: DetailOrder }) {
  // R9: 44 px controls on a phone (DS touch); a link alone on its line drops `inline` there so it can grow.
  const touch = useNarrow()
  const tags = tagsView(order)
  return (
    <Card header="Tags" headingLevel={3}>
      <div className={styles.row}>
        {tags.map((t) => <Tag key={t.key} tone="neutral">{t.color && <span className={styles.swatch} style={{ background: t.color }} aria-hidden />}{t.word}</Tag>)}
        {tags.length === 0 && <span className={styles.muted}>No tags</span>}
        <Button size="sm" touch={touch} heldReason={ADD_TAG_HELD}><Plus size={13} aria-hidden /> Add tag <Tag tone="neutral">Coming later</Tag></Button>
      </div>
    </Card>
  )
}
