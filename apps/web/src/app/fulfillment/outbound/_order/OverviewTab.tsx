'use client'

/**
 * Outbound v2 (U3, ov2/order-overview) — the order popup's Overview tab, boards O07OrderOverview and O07OrderOverviewPhone.
 *
 *   left   Items (lines with photo, tags, line total, "qty × price", VAT; Items · Order total · Tax) ·
 *          Stock, invoice, returns (links: Stock, Orders, Returns) · Where it is (the order's steps)
 *   right  Buyer and ship-to (Edit address LIVE — held with its reason on Amazon, once a label exists or the order is
 *          closed; "Edited in Nexus" + Use the channel address; Copy address) · Shipping (ship by + source, deliver by,
 *          ordered, ships from, flags, order tags, buyer note)
 * Words: overviewModel.ts. Writes go through the popup's `run` (banner + read again).
 */
import { useState } from 'react'
import { Copy, ExternalLink } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { Card, KeyValue, Thumbnail, Timeline } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { ShipToModal } from '../_shipto/ShipToModal'
import { formFromShipTo, shipToEditHeldReason, shipToLines, type ShipTo } from '../_shipto/shipToModel'
import { itemsCard, lifeSteps, shippingFacts, stockFacts, type OverviewOrder } from './overviewModel'
import { refusalBanner, unknownOutcome } from './refusals'
import { send, stepsWithWhen, type Flash } from './ParcelsTab'
import styles from './orderModal.module.css'
import { crossLinkHref } from '../_lib/outboundLinks'
import { TIMELINE_NOT_YET } from '../_lib/whenWords'

export interface OverviewTabProps {
  order: OverviewOrder & { shipTo?: ShipTo | null; status: string }
  channel: string
  state: { word: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }
  /** The header's ship-by tag (Overdue · Due today …); none once shipped. */
  shipByTag: { tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; label: string } | null
  run: (step: () => Promise<Flash | null>) => Promise<void>
  busy: boolean
  /** After an address save (or an unknown answer): the parcels' rates depend on the address, so they are read again. */
  onAddressChanged?: () => void
}

export function OverviewTab({ order, channel, state, shipByTag, run, busy, onAddressChanged }: OverviewTabProps) {
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const items = itemsCard(order)
  const facts = stockFacts(order)
  const life = lifeSteps(order, state.word)
  const ship = shippingFacts(order)
  const shipTo = order.shipTo ?? null
  const lines = shipToLines(shipTo)
  const shipments = order.shipments.map((s) => ({ status: s.status, labelUrl: s.labelUrl, carrierShipmentId: s.carrierShipmentId }))
  const editHeld = shipToEditHeldReason({ channel: order.channel, status: order.status, shipments })
  const revertHeld = shipToEditHeldReason({ channel: order.channel, status: order.status, shipments }, true)
  const ordersHref = crossLinkHref('order', order.id)

  const copy = async () => {
    try { await navigator.clipboard.writeText(lines.join('\n')); setCopied('yes') } catch { setCopied('no') }
  }
  const revert = () => void run(async () => {
    const r = await send('DELETE', `/orders/${encodeURIComponent(order.id)}/ship-to`)
    // The ship-to changed (or may have): the rates priced for the old address are dropped (lead follow-up).
    if (r.ok) { onAddressChanged?.(); return { tone: 'success', title: 'Labels use the channel address again' } }
    if (unknownOutcome(r.status, r.body)) onAddressChanged?.()
    if (unknownOutcome(r.status, r.body)) return { tone: 'warning', title: 'Not sure if the address was restored', desc: 'Reload the order to see which address the labels use.', reload: true }
    return refusalBanner(r.status ?? 0, r.body, { channel })
  })

  return (
    <div className={styles.grid}>
      <div className={styles.col}>
        <Card header="Items" description={items.sub} headingLevel={3} padded={false}
          headerAction={<Tag tone={facts.stock.tone}>{facts.stock.word}</Tag>}>
          {items.lines.map((l) => (
            <div key={l.key} className={styles.line}>
              {l.productHref
                ? <Link className="nds-thumb-btn" href={l.productHref} title={`Opens Product in Nexus: ${l.title}`} aria-label={`Opens Product in Nexus: ${l.title}`}><Thumbnail size="lg" src={l.image} alt={l.title} /></Link>
                : <Thumbnail size="lg" src={l.image} alt={l.title} />}
              <div className={`${styles.grow} nds-cell-identity-meta`}>
                <div className="nds-cell-title-row">
                  {l.productHref ? <Link className="nds-cell-title-link" href={l.productHref} title="Opens Product in Nexus">{l.title}</Link> : l.title}
                </div>
                <div className="nds-cell-sub"><span className="nds-cell-sku">{l.sku}</span>{l.variant && <span>{l.variant}</span>}</div>
                <div className={`${styles.row} ${styles.tagRow}`}>{l.tags.map((t) => <Tag key={t.word} tone={t.tone}>{t.word}</Tag>)}</div>
              </div>
              <div className={styles.right}>
                <div className="nds-cell-strong">{l.lineTotal}</div>
                <div className="nds-cell-sub">{l.qtyPrice}</div>
                <div className="nds-cell-sub">{l.vat}</div>
              </div>
            </div>
          ))}
          <div className={styles.line}>
            <KeyValue className={styles.grow} labelCase="sentence" dense columns={3} phoneColumns={2} items={[
              { label: 'Items', value: <span className={styles.mono}>{items.itemsTotal}</span> },
              { label: 'Order total', value: <span className={styles.mono}>{items.total}</span>, hint: items.totalHint },
              { label: 'Tax', value: items.taxWord, hint: items.taxHint },
            ]} />
          </div>
        </Card>

        <Card header="Stock, invoice, returns" headingLevel={3}>
          <KeyValue labelCase="sentence" columns={3} items={[
            // The board's links: `nds-btn link xs` flush with the text above (no side padding), all three alike.
            { label: 'Stock', value: facts.stock.sub, hint: <Button className={styles.kvLink} variant="link" size="xs" asChild><Link href={crossLinkHref('stockHolds')} title="Opens Stock holds in Nexus">See the holds in Stock <ExternalLink size={12} aria-hidden /></Link></Button> },
            { label: 'Invoice', value: facts.invoice, hint: <><span className={styles.block}>{facts.fiscal}</span><Button className={styles.kvLink} variant="link" size="xs" asChild><Link href={ordersHref} title="Opens Orders in Nexus">Opens Orders in Nexus</Link></Button></> },
            { label: 'Returns', value: facts.returns, hint: <Button className={styles.kvLink} variant="link" size="xs" asChild><Link href={crossLinkHref('returns')} title="Opens Returns in Nexus">Opens Returns in Nexus</Link></Button> },
          ]} />
        </Card>

        <Card header="Where it is" headingLevel={3} headerAction={<Tag tone={state.tone}>{life.word}</Tag>}>
          <Timeline labels={TIMELINE_NOT_YET} label="Where the order is" steps={stepsWithWhen(life.steps)} />
        </Card>
      </div>

      <div className={styles.col}>
        <Card header="Buyer and ship-to" headingLevel={3}
          headerAction={<Button size="sm" heldReason={editHeld ?? (busy ? 'Working…' : null)} onClick={() => setEditing(true)}>Edit address</Button>}>
          <KeyValue labelCase="sentence" items={[
            { label: 'Buyer', value: order.customerName || 'No buyer name', hint: order.customerEmail || 'No e-mail' },
            {
              label: 'Ship to',
              value: lines.length ? lines.map((line, i) => <span key={i} className={styles.block}>{line}</span>) : 'No address on this order',
              hint: (
                <>
                  {shipTo?.phone ? null : <span className={styles.block}>{order.channel === 'AMAZON' ? 'Phone not sent by Amazon' : 'No phone'}</span>}
                  {editHeld && <span className={styles.block}>{editHeld}</span>}
                  {shipTo?.edited && (
                    <span className={styles.block}><Tag tone="info">Edited in Nexus</Tag> Labels use this address, not the channel&apos;s.{' '}
                      <Button variant="link" size="xs" inline heldReason={revertHeld ?? (busy ? 'Working…' : null)} onClick={revert}>Use the channel address</Button></span>
                  )}
                  <span className={`${styles.row} ${styles.tagRow}`}>
                    <Button size="xs" heldReason={lines.length ? null : 'No address to copy'} onClick={() => void copy()}><Copy size={12} aria-hidden /> {copied === 'yes' ? 'Copied' : 'Copy address'}</Button>
                    {copied === 'no' && <span role="status">The browser did not allow copying</span>}
                  </span>
                </>
              ),
            },
          ]} />
        </Card>

        <Card header="Shipping" headingLevel={3} headerAction={shipByTag ? <Tag tone={shipByTag.tone}>{shipByTag.label}</Tag> : undefined}>
          <KeyValue labelCase="sentence" columns={2} phoneColumns={2} items={[
            { label: 'Ship by', value: ship.shipBy, hint: ship.shipBySource },
            { label: 'Deliver by', value: ship.deliverBy },
            { label: 'Ordered', value: ship.ordered },
            { label: 'Ships from', value: ship.from, hint: ship.fromHint },
            { label: 'Flags', value: <span className={styles.row}>{ship.flags.map((t) => <Tag key={t.word} tone={t.tone}>{t.word}</Tag>)}</span> },
            { label: 'Order tags', value: <span className={styles.row}>{ship.tags.map((t) => <Tag key={t.word} tone={t.tone}>{t.word}</Tag>)}</span> },
          ]} />
          <KeyValue className={styles.actions} labelCase="sentence" items={[{ label: 'Buyer note', value: ship.note.text, hint: ship.note.hint }]} />
        </Card>
      </div>

      {editing && (
        <ShipToModal orderId={order.id} initial={formFromShipTo(shipTo)} onClose={() => setEditing(false)}
          onSaved={(warnings) => {
            setEditing(false)
            onAddressChanged?.()
            void run(async () => ({ tone: 'success', title: 'Address saved', desc: `${warnings.length ? `Check: ${warnings[0]} ` : ''}Labels use it from now on; the rates are read again. Nothing was sent to the channel.` }))
          }}
          onUnsure={() => {
            setEditing(false)
            onAddressChanged?.()
            void run(async () => ({ tone: 'warning', title: 'Not sure if the address was saved', reload: true,
              desc: 'The server did not say. Nexus reads the order again: check the address shown before you edit it again.' }))
          }} />
      )}
    </div>
  )
}
