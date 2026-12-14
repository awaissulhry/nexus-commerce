'use client'

/**
 * Outbound v2 — the order window's Overview tab (visual pass §9, boards O07OrderOverview and O07OrderOverviewPhone).
 *
 *   top    Where it is: the six steps (DS MilestoneTracker: across, down on a phone) with their times, "in this step",
 *          late and "Your turn", and the time bar ordered → now → ship-by → deliver-by (DS StageBar meter)
 *   left   Items: photo, title, SKU · variant; have / need per line (DS CountMeter cells) while it waits for a parcel, the
 *          parcel's state after; line total and "qty × price"
 *   right  Buyer and ship-to (Copy address · Edit address LIVE — held with its reason on Amazon, once a label exists or
 *          the order is closed; "Edited in Nexus" + Use the channel address; buyer note) · Money (Items · Shipping ·
 *          Labels · Tax · Invoice · Returns)
 * The order's state is said once, in the hero above the tabs: no state tag here. Words: windowModel.ts, overviewModel.ts.
 */
import { useEffect, useState } from 'react'
import { Copy } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { Card, KeyValue, Thumbnail } from '@/design-system/components'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { StageBar } from '@/design-system/charts/stage-bar'
import { CountMeter } from '@/design-system/charts/count-meter'
import { Button, Tag } from '@/design-system/primitives'
import { ShipToModal } from '../_shipto/ShipToModal'
import { formFromShipTo, shipToEditHeldReason, shipToLines, type ShipTo } from '../_shipto/shipToModel'
import { itemsCard, shippingFacts, type OverviewOrder } from './overviewModel'
import { refusalBanner, unknownOutcome } from './refusals'
import { send, type Flash } from './ParcelsTab'
import { liveParcels } from './orderModalModel'
import { lineStock, moneyFacts, timeBar, whereSteps, type HeroAction, type WindowOrder } from './windowModel'
import { whenInSentence } from '../../_lib/whenWords'
import styles from './orderModal.module.css'

export interface OverviewTabProps {
  order: OverviewOrder & { shipTo?: ShipTo | null; status: string }
  /** The same read with the window's facts (steps, stock, uploads). */
  window: WindowOrder
  channel: string
  /** The hero's action: a step that waits on a person here says "Your turn". */
  heroAction: HeroAction | null
  run: (step: () => Promise<Flash | null>) => Promise<void>
  busy: boolean
  /** After an address save (or an unknown answer): the parcels' rates depend on the address, so they are read again. */
  onAddressChanged?: () => void
  /** Bumped by the hero's "Edit address": opens the address editor. */
  editAddress?: number
}

export function OverviewTab({ order, window: w, channel, heroAction, run, busy, onAddressChanged, editAddress = 0 }: OverviewTabProps) {
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  useEffect(() => { if (editAddress > 0) setEditing(true) }, [editAddress])
  const now = Date.now()
  const items = itemsCard(order)
  const stock = lineStock(w)
  const steps = whereSteps(w, now, { action: heroAction })
  const bar = timeBar(w, now, channel)
  const money = moneyFacts(w)
  const ship = shippingFacts(order, now)
  const shipTo = order.shipTo ?? null
  const lines = shipToLines(shipTo)
  const shipments = order.shipments.map((s) => ({ status: s.status, labelUrl: s.labelUrl, carrierShipmentId: s.carrierShipmentId }))
  const editHeld = shipToEditHeldReason({ channel: order.channel, status: order.status, shipments })
  const revertHeld = shipToEditHeldReason({ channel: order.channel, status: order.status, shipments }, true)
  const wh = liveParcels(order).map((p) => (p as { warehouse?: { code: string } | null }).warehouse?.code).find(Boolean)
  const created = w.steps?.shipmentCreatedAt
  const lifeNote = wh ? `Ships from ${wh}${created ? ` · routing chose it ${whenInSentence(created, { now })}` : ''}` : 'Routing chooses the warehouse at Create shipment'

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
    <div className={styles.stack}>
      <Card header="Where it is" headingLevel={3} headerAction={<span className={styles.note}>{lifeNote}</span>}>
        <MilestoneTracker label="Where it is" steps={steps.map((s) => ({ id: s.id, label: s.label, state: s.state, date: s.date, note: s.note, since: s.since, late: s.late, yourTurn: s.yourTurn }))} />
        {bar && (
          <StageBar className={styles.timeBar} variant="meter" size="sm" label="Time" segments={bar.segments} max={bar.max} markers={bar.markers}
            words={bar.words} wordsText={bar.aria} />
        )}
      </Card>

      <div className={styles.grid}>
        <div className={styles.col}>
          <Card header="Items" description={items.sub} headingLevel={3} padded={false}>
            {items.lines.map((l, i) => {
              const st = stock[i]
              return (
                <div key={l.key} className={styles.line}>
                  {l.productHref
                    ? <Link className="nds-thumb-btn" href={l.productHref} title={`Opens Product in Nexus: ${l.title}`} aria-label={`Opens Product in Nexus: ${l.title}`}><Thumbnail size="lg" src={l.image} alt={l.title} /></Link>
                    : <Thumbnail size="lg" src={l.image} alt={l.title} />}
                  <div className={`${styles.grow} nds-cell-identity-meta`}>
                    <div className="nds-cell-title-row">
                      {l.productHref ? <Link className="nds-cell-title-link" href={l.productHref} title="Opens Product in Nexus">{l.title}</Link> : l.title}
                    </div>
                    <div className="nds-cell-sub"><span className="nds-cell-sku">{l.sku}</span>{l.variant && <span>{l.variant}</span>}</div>
                    {st?.meter ? (
                      <div className={styles.tagRow}>
                        <CountMeter label={`${l.sku} in stock`} value={st.meter.have} max={st.meter.need} size="sm" tone={st.meter.short ? 'bad' : 'good'}
                          words={st.meter.text} wordsText={st.meter.text} />
                      </div>
                    ) : st?.parcel ? (
                      <div className={`${styles.row} ${styles.tagRow}`}><Tag tone="neutral">{st.parcel}</Tag></div>
                    ) : null}
                  </div>
                  <div className={styles.right}>
                    <div className="nds-cell-strong">{l.lineTotal}</div>
                    <div className="nds-cell-sub">{l.qtyPrice}</div>
                  </div>
                </div>
              )
            })}
          </Card>
        </div>

        <div className={styles.col}>
          <Card header="Buyer and ship-to" headingLevel={3}
            headerAction={
              <span className={styles.row}>
                <Button size="xs" heldReason={lines.length ? null : 'No address to copy'} onClick={() => void copy()}><Copy size={12} aria-hidden /> {copied === 'yes' ? 'Copied' : 'Copy address'}</Button>
                <Button size="xs" heldReason={editHeld ?? (busy ? 'Working…' : null)} onClick={() => setEditing(true)}>Edit address</Button>
              </span>
            }>
            {copied === 'no' && <p className={styles.note} role="status">The browser did not allow copying</p>}
            <KeyValue labelCase="sentence" items={[
              { label: 'Buyer', value: order.customerName || 'No buyer name' },
              {
                label: 'Ship to',
                value: lines.length ? lines.map((line, i) => <span key={i} className={styles.block}>{line}</span>) : 'No address on this order',
                hint: (
                  <>
                    <span className={styles.block}>{[order.customerEmail || 'No e-mail', shipTo?.phone ? shipTo.phone : order.channel === 'AMAZON' ? 'Phone not sent by Amazon' : 'No phone'].join(' · ')}</span>
                    {editHeld && <span className={styles.block}>{editHeld}</span>}
                    {shipTo?.edited && (
                      <span className={styles.block}><Tag tone="info">Edited in Nexus</Tag> Labels use this address, not the channel&apos;s.{' '}
                        <Button variant="link" size="xs" inline heldReason={revertHeld ?? (busy ? 'Working…' : null)} onClick={revert}>Use the channel address</Button></span>
                    )}
                  </>
                ),
              },
              { label: 'Buyer note', value: ship.note.text, hint: ship.note.hint },
            ]} />
          </Card>

          <Card header="Money" headingLevel={3}>
            <KeyValue labelCase="sentence" columns={2} phoneColumns={2} items={money.map((m) => ({ label: m.k, value: m.v, ...(m.hint ? { hint: m.hint } : {}) }))} />
          </Card>
        </div>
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
