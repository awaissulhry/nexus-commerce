'use client'

import { Fragment, useState, type ReactNode } from 'react'
import NextLink from 'next/link'
import { AlertTriangle, Banknote, CheckCheck, ChevronRight, Copy, ExternalLink, Factory, Hourglass, Link2, MapPin, Package, RotateCcw, Truck, Undo2, Upload, Warehouse } from 'lucide-react'
import { SummaryTable } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { BoxList } from '../../../../lib/box-receipt/view/BoxList'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import type { RowPicture } from '../../../../lib/record-picture/model'
import type { OrderRecord, ShipmentClaim, ShipmentRead, ShipmentsRead } from '../api'
import { alsoCarriesOf, orderNameOf, recordHref, typedLinkOf, typedTrackingOf } from '../model'
import { usePageWords } from '../page-words'
import { piecesOfShipment, shipAnswerOf, shipmentPlaceOf, shipmentsShownOf, whereOf, WHERE_SHADE, WHERE_TONE, type Where, type WherePlace } from '../shipments-where'
import { useOrderWords } from '../words'
import type { OrderRecordActions, OrderRecordViewModel } from './OrderRecordView'
import { PageLoading, ReadFailed } from './parts'
import { AnswerLine, rich, Row, RowGroup, Section } from './sections'
import './order-tabs.css'

/**
 * Order › Shipments (owb-po6.3 / owb-po-lm4: LOOK MATCH; prototype ship.js `shipmentsTab('portal', …)`, `shRowPortal`) — in the design's
 * order: ONE answer line ("Not shipped yet. Promised: 18/12/2026.") · **Where every garment is** (one bar that adds up to what was
 * ordered, its parts as filters, a row per line and place with the line's picture and the place's chip) · **Shipments** (a row for each
 * shipment that left: where it goes, the pieces of this order, carrier and days; each parcel with its tracking number — Copy, Track ›;
 * Copy tracking link; at the factory's warehouse: "Send the shipping label") · **Complaints & returns** ("Report a complaint or a
 * return…" once something left) · "Invoices and payments are on Money" (a price holder). Never an office series, a basket or a worker.
 */
export function ShipmentsTab({ model, actions }: { model: OrderRecordViewModel; actions?: OrderRecordActions }) {
  const { t } = useOrderWords()
  const shipments = model.shipments
  const record = model.record
  if (!record || shipments.state === 'loading' || (shipments.state === 'ready' && !shipments.read)) return <PageLoading rows={3} height={96} />
  if (shipments.state === 'error' || !shipments.read) return <ReadFailed title={t('shipments.failed')} onRetry={actions?.onRetryShipments} />
  return <ShipmentsBody model={model} record={record} read={shipments.read} actions={actions} />
}

function ShipmentsBody({ model, record, read, actions }: { model: OrderRecordViewModel; record: OrderRecord; read: ShipmentsRead; actions?: OrderRecordActions }) {
  const words = useOrderWords()
  const page = usePageWords()
  const where = whereOf(record, read)
  const answer = shipAnswerOf(where, record)
  const left = [
    where.delivered > 0 ? page('ship.left.delivered', { count: where.delivered }) : '',
    where.warehouse > 0 ? page('ship.left.warehouse', { count: where.warehouse }) : '',
    where.shipped > 0 ? page('ship.left.shipped', { count: where.shipped }) : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const count = answer.key === 'delivered' ? where.delivered : where.ready
  const sentence = page(`ship.answer.${answer.key}`, { count, ordered: where.ordered, left: where.left, ready: where.ready, parts: left, date: record.order.promiseDate ? words.day(record.order.promiseDate) : '' })
  return (
    <div className="fw-pord-tab is-lm">
      <AnswerLine icon={<Truck aria-hidden />} tone={answer.tone}>
        {rich(sentence)}
      </AnswerLine>
      {model.packagesHref && where.ready > 0 ? (
        <div>
          <Button asChild variant="primary">
            <NextLink href={model.packagesHref} prefetch={false}>
              <Package size={16} aria-hidden />
              {page('ship.sendPackage')}
            </NextLink>
          </Button>
        </div>
      ) : null}
      <WhereEvery where={where} />
      <Shipments model={model} record={record} read={read} actions={actions} />
      <Claims model={model} read={read} where={where} onClaim={actions?.onClaim} />
      {record.seesPrices ? (
        <NextLink className="fw-pord-linkrow" href={recordHref(model.prefix, record.order.id, 'money')} prefetch={false}>
          <Banknote size={15} aria-hidden />
          <span className="fw-pord-linkrow-t">{rich(page('ship.toMoney'))}</span>
          <ChevronRight size={16} aria-hidden />
        </NextLink>
      ) : null}
    </div>
  )
}

const PLACE_ICON: Readonly<Record<WherePlace, typeof Truck>> = { delivered: CheckCheck, shipped: Truck, warehouse: Warehouse, ready: Package, making: Factory, prepares: Hourglass, waiting: Hourglass }
const PLACE_PILL: Readonly<Record<WherePlace, 'success' | 'neutral' | 'warning'>> = { delivered: 'success', shipped: 'success', warehouse: 'neutral', ready: 'success', making: 'warning', prepares: 'neutral', waiting: 'neutral' }

/** A place as the design's chip: its icon and its word, in its tone (never colour alone). */
function PlaceChip({ place }: { place: WherePlace }) {
  const page = usePageWords()
  const Icon = PLACE_ICON[place]
  return (
    <Pill tone={PLACE_PILL[place]} icon={<Icon size={12} aria-hidden />}>
      {page(`ship.where.place.${place}`)}
    </Pill>
  )
}

/** The line's name as the customer reads it: its product and colourway (never an office code alone). */
function lineLabelOf(line: OrderRecord['lines'][number], fallback: string): string {
  const name = line.style?.name ?? line.description ?? fallback
  return line.colourway ? `${name} · ${line.colourway.name}` : name
}

/** The line's picture as the one picture part reads it (the record's small preview; none: the shirt placeholder). */
const linePictureOf = (line: OrderRecord['lines'][number]): RowPicture | null => (line.picture ? { styleId: '', styleCode: line.style?.code ?? '', styleName: line.style?.name ?? '', fileId: null, small: line.picture.small !== null } : null)

/** Where every garment is: the bar, its parts (filters), a row per line and place. */
export function WhereEvery({ where }: { where: Where }) {
  const page = usePageWords()
  const [only, setOnly] = useState<WherePlace | 'all'>('all')
  const shown = where.parts.some((part) => part.place === only) ? only : 'all'
  const rows = where.rows.filter((row) => shown === 'all' || row.place === shown)
  const barLabel = where.parts.map((part) => `${part.pieces} ${page(`ship.where.place.${part.place}`)}`).join(', ')
  return (
    <Section id="where" title={page('ship.where.title')} icon={<MapPin aria-hidden />} tone="blue" count={where.ordered || null} info={page('ship.where.info')}>
      {where.ordered > 0 ? (
        <>
          <div className="fw-pord-wbar" role="img" aria-label={barLabel}>
            {where.parts.map((part) => (
              <i key={part.place} className={`fw-pord-tone-${WHERE_TONE[part.place]} ${WHERE_SHADE[part.place]}`} style={{ flexGrow: part.pieces }} />
            ))}
          </div>
          <div className="fw-pord-fks" role="group" aria-label={page('ship.where.title')}>
            <button type="button" className="fw-pord-fk" aria-pressed={shown === 'all'} onClick={() => setOnly('all')}>
              {page('ship.where.ordered')}
              <span className="fw-pord-fk-n">{where.ordered}</span>
            </button>
            {where.parts.map((part) => (
              <button key={part.place} type="button" className="fw-pord-fk" aria-pressed={shown === part.place} onClick={() => setOnly(part.place)}>
                <i className={`fw-pord-wdot fw-pord-tone-${WHERE_TONE[part.place]} ${WHERE_SHADE[part.place]}`} aria-hidden="true" />
                {page(`ship.where.place.${part.place}`)}
                <span className="fw-pord-fk-n">{part.pieces}</span>
              </button>
            ))}
          </div>
          <div className="fw-pord-where-table">
            <SummaryTable
              label={page('ship.where.title')}
              stackOnPhone
              columns={['', page('ship.where.piece'), page('ship.where.at')]}
              widths={['52px', undefined, undefined]}
              rows={
                rows.length > 0
                  ? rows.map((row) => {
                      const label = lineLabelOf(row.line, page('ship.where.line', { seq: row.line.seq }))
                      return {
                        id: row.key,
                        cells: [
                          <RecordPicture key="pic" source="order" recordId={row.line.id} number={label} picture={linePictureOf(row.line)} held={row.line.picture?.small ?? null} size="cell" />,
                          <span key="piece">
                            <b>{label}</b> <span className="fw-pord-muted">· {page('ship.where.pieces', { count: row.pieces })}</span>
                          </span>,
                          <PlaceChip key="at" place={row.place} />,
                        ],
                      }
                    })
                  : [{ id: 'none', cells: ['', <span key="none" className="fw-pord-muted">{page('ship.where.none')}</span>, ''] }]
              }
            />
          </div>
        </>
      ) : null}
    </Section>
  )
}

/** Shipments: a row for each shipment that left (or waits at the factory's warehouse), its parcels, the label to send. */
function Shipments({ model, record, read, actions }: { model: OrderRecordViewModel; record: OrderRecord; read: ShipmentsRead; actions?: OrderRecordActions }) {
  const page = usePageWords()
  const shown = shipmentsShownOf(read)
  return (
    <Section id="shipments" title={page('ship.list.title')} icon={<Truck aria-hidden />} tone={shown.length > 0 ? 'cyan' : 'slate'} count={shown.length || null} answer={shown.length > 0 ? undefined : page('ship.list.none')} info={page('ship.list.info')}>
      {shown.length > 0 ? (
        <RowGroup>
          {shown.map((shipment, index) => (
            // owb-po6.3: the customer's own count ("shipment 1"), never the office's SH- series.
            <Fragment key={shipment.id}>
              <ShipmentRow shipment={shipment} seq={index + 1} record={record} model={model} actions={actions} />
              {shipment.boxes ? (
                <div className="fw-pord-boxes" role="group" aria-label={page('ship.list.boxesOf', { seq: index + 1 })}>
                  <BoxList
                    boxes={shipment.boxes}
                    door="portal"
                    busy={model.boxActs?.busy}
                    failure={model.boxActs?.failure?.shipmentId === shipment.id ? model.boxActs.failure.why : null}
                    held={model.boxActs?.held}
                    onAct={(act) => actions?.onBox?.(shipment.id, act)}
                  />
                </div>
              ) : null}
            </Fragment>
          ))}
        </RowGroup>
      ) : null}
      {shown.map((shipment) => (shipment.atWarehouse && !shipment.atWarehouse.sentOn && !shipment.atWarehouse.parts ? <WarehouseNote key={`wh-${shipment.id}`} shipment={shipment} model={model} actions={actions} /> : null))}
      {shown.map((shipment) => (shipment.atWarehouse?.parts ? <PiecesSent key={`parts-${shipment.id}`} leg={shipment.atWarehouse} /> : null))}
    </Section>
  )
}

function ShipmentRow({ shipment, seq, record, model, actions }: { shipment: ShipmentRead; seq: number; record: OrderRecord; model: OrderRecordViewModel; actions?: OrderRecordActions }) {
  const words = useOrderWords()
  const { t, locale, day } = words
  const page = usePageWords()
  const place = shipmentPlaceOf(shipment) ?? 'shipped'
  const Icon = PLACE_ICON[place]
  const leg = shipment.atWarehouse && !shipment.atWarehouse.sentOn ? shipment.atWarehouse : null
  const dest = leg ? page('ship.list.toWarehouse', { place: leg.city ? `${leg.place}, ${leg.city}` : leg.place }) : page('ship.list.toYou')
  const facts = [
    shipment.carrierName ?? '',
    shipment.shippedAt ? page('ship.list.left', { date: day(shipment.shippedAt.slice(0, 10)) }) : '',
    shipment.expectedDeliveryAt && !shipment.deliveredAt ? page('ship.list.expected', { date: day(shipment.expectedDeliveryAt.slice(0, 10)) }) : '',
    shipment.deliveredAt ? page('ship.list.delivered', { date: day(shipment.deliveredAt.slice(0, 10)) }) : '',
    ...alsoCarriesOf(shipment, t), // F-OP-135: your own other orders, by your own numbers only
  ].filter(Boolean)
  const order = orderNameOf(record.order, locale, t)
  const typed = typedTrackingOf(shipment) // F-OP-124: a carrier booked by hand (no live tracking)
  const typedLink = typedLinkOf(shipment) // F-OP-135
  return (
    <Row
      // pp-w2: the orders list's "On the way" lands on `?tab=shipments#shipment-<id>` (OrderPage brings this row into view).
      id={`shipment-${shipment.id}`}
      icon={<Icon aria-hidden />}
      end={
        <>
          <PlaceChip place={place} />
          {/* B-W2b-170: our tracking page, to pass on to whoever receives the goods. */}
          <Button size="sm" variant="quiet" heldReason={model.linkHeld ?? null} onClick={() => actions?.onCopyTrackingLink?.(shipment.id)} aria-label={t('shipments.copyLinkOf', { number: seq })} title={t('shipments.copyLinkHint')}>
            <Link2 size={13} aria-hidden /> {model.copied === `link:${shipment.id}` ? t('shipments.linkCopied') : t('shipments.copyLink')}
          </Button>
        </>
      }
    >
      <b>{dest}</b> · {page('ship.list.pieces', { count: piecesOfShipment(shipment) })}
      {facts.length > 0 ? <small>{facts.join(' · ')}</small> : null}
      {shipment.parcels.map((parcel) => (
        <small key={parcel.seq} className="fw-pord-parcel-line">
          <span>
            {/* Its boxes are listed under it: the same word and number as there, and as on the label. */}
            {shipment.boxes ? page('ship.list.box', { seq: parcel.seq }) : page('ship.list.parcel', { order, seq: parcel.seq })} · {parcel.trackingNumber ? page('ship.list.tracking', { number: parcel.trackingNumber }) : page('ship.list.noTracking')}
          </span>
          {parcel.trackingNumber ? (
            <Button size="sm" variant="quiet" onClick={() => actions?.onCopy?.(parcel.trackingNumber!)} aria-label={t('shipments.copyOf', { number: parcel.trackingNumber })}>
              <Copy size={12} aria-hidden /> {model.copied === parcel.trackingNumber ? t('shipments.copied') : t('shipments.copy')}
            </Button>
          ) : null}
          {parcel.trackingLink ? (
            <Button asChild size="sm" variant="quiet">
              <a href={parcel.trackingLink.url} target="_blank" rel="noopener noreferrer" aria-label={t('shipments.track')}>
                <ExternalLink size={12} aria-hidden /> {t('shipments.typed.track')}
              </a>
            </Button>
          ) : null}
        </small>
      ))}
      {typed ? (
        <small className="fw-pord-parcel-line">
          <span>{page('ship.list.tracking', { number: typed })}</span>
          <Pill tone="neutral">{t('shipments.typed.noLive')}</Pill>
          <Button size="sm" variant="quiet" onClick={() => actions?.onCopy?.(typed)} aria-label={t('shipments.copyOf', { number: typed })}>
            <Copy size={12} aria-hidden /> {model.copied === typed ? t('shipments.copied') : t('shipments.copy')}
          </Button>
          {typedLink ? (
            <Button asChild size="sm" variant="quiet">
              <a href={typedLink} target="_blank" rel="noopener noreferrer" aria-label={t('shipments.typed.trackOf', { number: seq })}>
                <ExternalLink size={12} aria-hidden /> {t('shipments.typed.track')}
              </a>
            </Button>
          ) : null}
        </small>
      ) : null}
    </Row>
  )
}

/**
 * owb-po6.3 (plan § 7 "to our warehouse first"; S3's owb-ss1) — the shipment waits at the factory's warehouse for the customer's label:
 * the design's note with ONE button "Send the shipping label" (a PDF or a picture, uploaded on the shipment, then sent); once it is in:
 * "We have your shipping label. We send the order on.".
 */
function WarehouseNote({ shipment, model, actions }: { shipment: ShipmentRead; model: OrderRecordViewModel; actions?: OrderRecordActions }) {
  const page = usePageWords()
  const leg = shipment.atWarehouse
  if (!leg) return null
  const busy = model.labelBusy === shipment.id
  return (
    <div className={`fw-pord-note ${leg.labelSent ? 'is-info' : 'is-warn'}`} role="group" aria-label={page('warehouse.title')}>
      {leg.labelSent ? <CheckCheck size={15} aria-hidden /> : <Hourglass size={15} aria-hidden />}
      <div className="fw-pord-note-body">
        <b>{leg.labelSent ? page('ship.list.whHave') : page('ship.list.whWaits', { place: leg.city ? `${leg.place}, ${leg.city}` : leg.place })}</b>
        {leg.labelSent ? null : (
          <label className="fw-pord-label-pick">
            <span className="fw-sr">{page('warehouse.hint')}</span>
            <input
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="fw-sr"
              disabled={busy || model.labelHeld != null}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) actions?.onSendLabel?.(shipment.id, file)
              }}
            />
            <Button asChild size="sm" variant="primary" heldReason={busy ? page('warehouse.sending') : (model.labelHeld ?? null)}>
              <span>
                <Upload size={14} aria-hidden /> {page('warehouse.send')}
              </span>
            </Button>
          </label>
        )}
      </div>
    </div>
  )
}

/** Pieces that left the factory's warehouse on their own: to whom, with what courier and number; and what is still there. */
function PiecesSent({ leg }: { leg: NonNullable<ShipmentRead['atWarehouse']> }) {
  const { day } = useOrderWords()
  const page = usePageWords()
  return (
    <div className="fw-pord-note is-info" role="group" aria-label={page('ship.list.piecesTitle')}>
      <Truck size={15} aria-hidden />
      <div className="fw-pord-note-body">
        <b>{(leg.left ?? 0) > 0 ? page('ship.list.piecesLeft', { count: leg.left ?? 0, place: leg.city ? `${leg.place}, ${leg.city}` : leg.place }) : page('ship.list.piecesNone')}</b>
        {(leg.parts ?? []).map((part) => (
          <span key={`${part.sentAt}-${part.to}`}>{[page('ship.list.piecesTo', { count: part.pieces, to: part.to }), [part.carrierName, part.trackingNumber].filter(Boolean).join(' '), day(part.sentAt.slice(0, 10))].filter(Boolean).join(' · ')}</span>
        ))}
      </div>
    </div>
  )
}

const CLAIM_ICON = { COMPLAINT: AlertTriangle, RETURN: Undo2 } as const

/**
 * Complaints & returns: "Report a complaint or a return…" once something left the factory; each case with its state. owr-s2-6 (P7;
 * P/ship.js claimModal): the button opens the order's own window (it was a link to the Returns page).
 */
function Claims({ model, read, where, onClaim }: { model: OrderRecordViewModel; read: ShipmentsRead; where: Where; onClaim?: () => void }) {
  const words = useOrderWords()
  const page = usePageWords()
  const claims: readonly ShipmentClaim[] = read.claims ?? []
  const report: ReactNode[] =
    model.claimDoor && where.left > 0
      ? [
          <Button key="report" size="sm" variant="secondary" onClick={() => onClaim?.()}>
            <AlertTriangle size={14} aria-hidden /> {page('shipments.report')}
          </Button>,
        ]
      : []
  return (
    <Section id="claims" title={page('ship.claims.title')} icon={<RotateCcw aria-hidden />} tone={claims.some((claim) => claim.state === 'OPEN') ? 'red' : 'slate'} count={claims.length || null} answer={claims.length > 0 ? undefined : page('ship.claims.none')} buttons={report} info={page('ship.claims.info')}>
      {claims.length > 0 ? (
        <RowGroup>
          {claims.map((claim) => {
            const Icon = CLAIM_ICON[claim.kind]
            return (
              <Row key={claim.id} icon={<Icon aria-hidden />} end={<Pill tone={claim.state === 'OPEN' ? 'warning' : 'success'}>{page(`ship.claims.state.${claim.state}`)}</Pill>}>
                <b>{page(`ship.claims.kind.${claim.kind}`)}</b> · {claim.words}
                <small>
                  {page(`ship.claims.by.${claim.by}`)} · {words.at(claim.at)}
                </small>
              </Row>
            )
          })}
        </RowGroup>
      ) : null}
    </Section>
  )
}
