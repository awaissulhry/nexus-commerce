'use client'

/**
 * The tab Parcels: Outbound's own parcels (prices, label, tracking, split, void) and, for a country outside the EU, the customs
 * lines. A press on "Print label" makes the parcel by itself, so the prices stand here at once.
 */
import { useEffect, useRef } from 'react'
import { PackageOpen, Printer } from 'lucide-react'
import type { OrderWindowData } from '@nexus/shared/orders'
import { Banner, Card, Disclosure, EmptyState, KeyValue, useNarrow } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { fileUrl } from '@/lib/file-url'
import { EU_CUSTOMS_UNION } from '@nexus/shared/outbound-order-window'
import { CustomsTab } from '../../fulfillment/outbound/_order/CustomsTab'
import { liveParcels } from '../../fulfillment/outbound/_order/orderModalModel'
import { ParcelsTab, type ParcelOrder } from '../../fulfillment/outbound/_order/ParcelsTab'
import { tabFlags } from '../../fulfillment/outbound/_order/windowModel'
import { boughtWords } from '../_lib/words'
import type { Shipping } from './useShipping'
import s from './orderWindow.module.css'

/** What every person who may see orders sees: the parcels and where they are. */
function PlainParcels({ order }: { order: OrderWindowData }) {
  const now = new Date()
  if (!order.parcels.length) return null
  return (
    <>
      {order.parcels.map((parcel, i) => (
        <Card key={parcel.id} header={order.parcels.length > 1 ? `Parcel ${i + 1} of ${order.parcels.length}` : 'The parcel'} headingLevel={3} headerAction={<Tag tone={parcel.tone}>{parcel.words}</Tag>}>
          <KeyValue columns={3} phoneColumns={2} labelCase="sentence" items={[
            { label: 'Carrier', value: parcel.carrier ?? 'Not known' },
            { label: 'Tracking', value: parcel.trackingUrl && parcel.tracking ? <a className="nds-cell-title-link" href={parcel.trackingUrl} target="_blank" rel="noopener noreferrer">{parcel.tracking}</a> : parcel.tracking ?? 'None yet' },
            { label: 'Shipped', value: parcel.shippedAt ? boughtWords(parcel.shippedAt, now) : 'Not yet' }, { label: 'Delivered', value: parcel.deliveredAt ? boughtWords(parcel.deliveredAt, now) : 'Not yet' },
            { label: 'Pieces', value: String(parcel.pieces) }, { label: 'From', value: parcel.warehouse ?? 'Not known' },
          ]} />
          {parcel.heldReason && <p className={`${s.note} ${s.gap}`}>On hold: {parcel.heldReason}.</p>}
        </Card>
      ))}
    </>
  )
}

export function ParcelsPart({ order, shipping, wantsLabel, wantsTracking = false }: { order: OrderWindowData; shipping: Shipping; wantsLabel: boolean; /** "Enter tracking" in a list: the field for the number has the focus. */ wantsTracking?: boolean }) {
  const narrow = useNarrow()
  const { row } = order
  const { data, flash, busy, create } = shipping
  const parcels = data ? liveParcels(data) : []
  // The answer to a press stands at the top; the button may be far below it (a phone, a long parcel). It comes into sight by itself.
  const answer = useRef<HTMLDivElement>(null)
  useEffect(() => { if (flash) answer.current?.scrollIntoView({ block: 'nearest' }) }, [flash])
  const wanted = useRef(wantsLabel)
  useEffect(() => {
    if (!wanted.current || !data) return
    wanted.current = false
    if (!parcels.length && !busy) create()
  }, [data, parcels.length, busy, create])
  const track = useRef(wantsTracking)
  const { hero, step } = shipping
  useEffect(() => {
    if (!track.current || !data) return
    track.current = false
    if (hero?.action?.kind === 'tracking') step(hero.action)
  }, [data, hero, step])

  if (row.ships === 'AMAZON') return <div className={s.col}>{order.parcels.length ? <PlainParcels order={order} /> : <EmptyState icon={<PackageOpen size={22} />} title="Amazon ships this order" description="Amazon shows us only the state. The label and the carrier are theirs." />}</div>
  if (!data) {
    if (shipping.reading) return <div className={s.col} aria-busy="true"><Skeleton height={180} radius={12} /><Skeleton height={64} radius={12} /></div>
    return (
      <div className={s.col}>
        {shipping.error?.status === 403 ? <PlainParcels order={order} /> : <Banner tone="danger" title="The parcels could not be read" action={<Button size="sm" onClick={shipping.again}>Try again</Button>}>{shipping.error?.words}</Banner>}
        {shipping.error?.status === 403 && !order.parcels.length && <EmptyState icon={<PackageOpen size={22} />} title="No parcel yet" description="Ask an owner for the right to ship, to print its label here." />}
      </div>
    )
  }
  const flags = tabFlags(data)
  const country = data.shipTo?.countryCode ?? null
  const customs = <CustomsTab order={data as unknown as ParcelOrder} />
  return (
    <div className={s.col}>
      {flash && <div ref={answer}><Banner tone={flash.tone} title={flash.title} onDismiss={() => shipping.setFlash(null)} action={flash.reload ? <Button size="sm" onClick={() => { shipping.setFlash(null); shipping.again() }}>Load the order again</Button> : undefined}>{flash.desc}</Banner></div>}
      <ParcelsTab order={data as unknown as ParcelOrder} channel={row.channelName} ctl={shipping.parcels} run={shipping.run} busy={busy} onCreate={create} createHeld={order.inTrash ? 'This order is in the trash. Put it back first.' : null} window={data} />
      <div className={s.row}>
        {parcels.length > 0 && <Button size={narrow ? 'md' : 'sm'} touch={narrow} asChild><a href={fileUrl(`/api/fulfillment/shipments/${encodeURIComponent(parcels[0].id)}/pack-slip.html`)} target="_blank" rel="noopener noreferrer"><Printer size={13} aria-hidden />Packing slip</a></Button>}
      </div>
      {parcels.length > 0 && (flags.customs ? customs : country && EU_CUSTOMS_UNION.has(country) ? null : <Disclosure summary={<>Customs{country ? ` · to ${country}` : ''}</>}>{customs}</Disclosure>)}
    </div>
  )
}
