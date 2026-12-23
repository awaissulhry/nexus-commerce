'use client'

import type { ReactNode } from 'react'
import { MapPin, PackageCheck } from 'lucide-react'
import { Card, EmptyState, KeyValue } from '@nexus/ui/components'
import { Pill, Tag } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { Shipment } from '../../api'
import { boxEventWords, hasLeft, TRACKING_TONE } from '../../model'
import type { ShipmentRecordActions, ShipmentRecordModel } from '../record-model'
import { PartState } from './ShipmentRecordView'
import { ClockNote } from '../../../../../lib/clock-note/ClockNote'

/**
 * Tracking & delivery (design sh-track, sh-pod): the carrier's events mapped to one list (label created, in transit, out
 * for delivery, delivered, exception, returned) per parcel with time and place, newest first, and the latest of each
 * parcel; they come by Sendcloud's webhook and the hourly poll, so nothing here needs a refresh ("Last event 10:42").
 * Proof of delivery: when it was delivered (the carrier's signer and image are W2b). B-W2b-F14: the carrier's expected
 * delivery while the goods are on their way, and each parcel's "Track on the carrier's site" (an https page only).
 */

/** The carrier's page is opened only when it is an https address (the API keeps no other). */
const safePage = (url: string | null | undefined): string | null => (url && /^https:\/\/\S+$/i.test(url) ? url : null)

// B-W2b-170: `trackingLink`, the customer's tracking-page card (the container's), under the tracking whatever the transport.
// B-W2b-410: `depth` — the proof of delivery with signer, time and image (in place of W1's card), the tracking problems, the customer notice.
export function TrackingTab({ shipment, model, actions, trackingLink, depth }: { shipment: Shipment; model: ShipmentRecordModel; actions?: ShipmentRecordActions; trackingLink?: ReactNode; depth?: { delivery?: ReactNode; notice?: ReactNode } }) {
  const t = useT('shipments')
  const locale = useLocale()
  if (!model.tracking) {
    return (
      <div className="fw-sh-cards">
        <Card padded>
          <EmptyState title={t('tracking.none.title')} description={shipment.transportBy === 'CARRIER' ? t('tracking.none.body') : t(`tracking.none.${shipment.transportBy}`)} />
        </Card>
        {depth?.delivery}
        {depth?.notice}
        {trackingLink}
      </div>
    )
  }
  if (!model.tracking.value) return <PartState problem={model.tracking.problem} onRetry={() => actions?.onRetryPart?.('tracking')} label={t('tab.tracking')} />
  const tracking = model.tracking.value
  const last = tracking.events[0]?.occurredAt ?? null
  // owr-gh-s2-test-carrier (glitch hunt C6): TEST labels only (test mode): no carrier tracks them — never "Waiting for the carrier".
  const numbered = tracking.parcels.filter((parcel) => parcel.trackingNumber !== null)
  const onlyTest = numbered.length > 0 && numbered.every((parcel) => parcel.test === true)
  return (
    <div className="fw-sh-cards">
      <Card padded>
        <div className="fw-sh-card-head">
          <h2 className="fw-sh-h2">
            <MapPin size={16} aria-hidden /> {t('tracking.title')}
          </h2>
          <span className="fw-sh-hint">{last ? t('tracking.last', { when: formatDateTime(last, { locale }) }) : t('tracking.noEvent')}</span>
        </div>
        <ClockNote from={shipment.leavesFrom} to={typeof shipment.shipTo.country === 'string' ? shipment.shipTo.country : null} />
        <ul className="fw-sh-files">
          {tracking.parcels.map((parcel) => (
            <li key={parcel.parcelId} className="fw-sh-file">
              <span className="fw-sh-file-name">
                <strong>{t('cartons.name', { seq: parcel.seq, count: tracking.parcels.length })}</strong>
                <span className="fw-sh-cell-sub fw-sh-mono">{parcel.trackingNumber ?? '—'}</span>
                {parcel.test && <Tag tone="warning">{t('carrier.test')}</Tag>}
                {safePage(parcel.trackingUrl) && (
                  <a className="fw-sh-link" href={safePage(parcel.trackingUrl)!} target="_blank" rel="noopener noreferrer" aria-label={t('tracking.trackOnCarrierOf', { seq: parcel.seq })}>
                    {t('tracking.trackOnCarrier')}
                  </a>
                )}
              </span>
              {parcel.received ? <Pill tone="success">{t('tracking.box.chip')}</Pill> : parcel.status ? <Pill tone={TRACKING_TONE[parcel.status] ?? 'neutral'}>{t(`trackingStatus.${parcel.status}`)}</Pill> : <span className="fw-sh-muted">{t(parcel.test ? 'tracking.testWaiting' : 'tracking.waiting')}</span>}
            </li>
          ))}
        </ul>
        {tracking.events.length === 0 ? (
          <p className="fw-sh-hint">{hasLeft(shipment.status) ? t(onlyTest ? 'tracking.testNoEvent' : 'tracking.noEventYet') : t('tracking.notLeft')}</p>
        ) : (
          <ol className="fw-sh-timeline" aria-label={t('tracking.events')}>
            {tracking.events.map((event) => {
              const box = boxEventWords(event)
              return (
              <li key={event.id} className="fw-sh-event" data-tone={box?.tone ?? TRACKING_TONE[event.status] ?? 'neutral'}>
                <span className="fw-sh-event-dot" aria-hidden />
                <span className="fw-sh-event-text">
                  <strong>
                    {box ? t(box.words.key, box.words.params) : t(`trackingStatus.${event.status}`)}
                    {!box && event.seq !== null ? ` · ${t('tracking.parcel', { seq: event.seq })}` : ''}
                  </strong>
                  <span className="fw-sh-cell-sub">
                    {formatDateTime(event.occurredAt, { locale })}
                    {event.location ? ` · ${event.location}` : ''}
                    {` · ${t(`tracking.source.${event.source}`)}`}
                  </span>
                  {!box && event.description && <span className="fw-sh-hint">{event.description}</span>}
                </span>
              </li>
              )
            })}
          </ol>
        )}
      </Card>
      {depth?.delivery ?? (
        <Card padded>
          <h2 className="fw-sh-h2">
            <PackageCheck size={16} aria-hidden /> {t('tracking.pod')}
          </h2>
          <KeyValue
            labelCase="sentence"
            items={[
              { label: t('tracking.shippedAt'), value: shipment.shippedAt ? formatDateTime(shipment.shippedAt, { locale }) : t('tracking.notYet') },
              ...(tracking.shipment.expectedDeliveryAt && !shipment.deliveredAt && !shipment.returnedAt
                ? [{ label: t('tracking.expectedAt'), value: formatDateTime(tracking.shipment.expectedDeliveryAt, { locale }) }]
                : []),
              { label: t('tracking.deliveredAt'), value: shipment.deliveredAt ? formatDateTime(shipment.deliveredAt, { locale }) : t('tracking.notDelivered') },
              ...(shipment.returnedAt ? [{ label: t('tracking.returnedAt'), value: formatDateTime(shipment.returnedAt, { locale }) }] : []),
            ]}
          />
        </Card>
      )}
      {depth?.notice}
      {trackingLink}
    </div>
  )
}
