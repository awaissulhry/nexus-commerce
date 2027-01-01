'use client'

import type { ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { Box, Check, Circle, Clock3, FileText, MapPin, PackageOpen, Pencil, Printer, Shirt, Truck } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture'
import { PartReading } from '../../../../../lib/record-sections/Kit'
import { FirstRead } from '../../../../../lib/stand-still/FirstRead'
import type { Shipment } from '../../api'
import { boxesOf, eventsOf, PAGE_NS, papersLikely, stepsOf, type PageNote } from '../model'
import { ClockNote } from '../../../../../lib/clock-note/ClockNote'
import { sized } from '../../../../../lib/size'
import '../shipment-page.css'

/**
 * One shipment on one page, without tabs: a line of four steps says where it is and what comes next; then what is in the boxes, where it
 * goes, its papers, and what happened. Everything rare stands behind ⋯ (the old parts keep their addresses). Draws its model.
 */
export interface OnePageModel {
  readonly shipment: Shipment
  readonly prefix: string
  /** Papers it can not leave without, now. */
  readonly stops: number
  /** Its delivery notes: the one that stands, and those that were annulled. */
  readonly notes: readonly PageNote[]
  readonly tracking: { readonly number: string; readonly url: string | null } | null
  readonly expectedAt: string | null
  /** Sent on from our warehouse: where it goes now, instead of that warehouse. */
  readonly sentOn?: { readonly to: Readonly<Record<'name' | 'line1' | 'line2' | 'postalCode' | 'city' | 'country', string>>; readonly from: string; readonly at: string } | null
  /** What of it lies in our warehouse and what left it piece by piece (areas/warehouse/send-pieces), mounted by the page. */
  readonly pieces?: ReactNode
  /** The papers' list (areas/warehouse/papers-needed), mounted by the page; null: not read yet. */
  readonly papers: ReactNode | null
  readonly mayPrint: boolean
  readonly mayChange: boolean
  readonly busy: boolean
  readonly pictures?: ReadPictures | null
}
export interface OnePageActions {
  readonly onPrint?: () => void
  readonly onChange?: () => void
}

/** With the 10 px between the grey rows three of them are as high as three papers of the list (155 px). */
const PAPER_HIGH = 45

export function OnePageView({ model, actions = {} }: { readonly model: OnePageModel; readonly actions?: OnePageActions }): ReactElement {
  const t = useT(PAGE_NS)
  const locale = useLocale()
  const { shipment, prefix } = model
  const at = `${prefix}/warehouse/shipments/${encodeURIComponent(shipment.id)}`
  const goesTo: Readonly<Record<string, unknown>> = model.sentOn?.to ?? shipment.shipTo
  const text = (key: string): string => (typeof goesTo[key] === 'string' ? (goesTo[key] as string) : '')
  const place = [text('line1'), text('line2'), [text('postalCode'), text('city')].filter(Boolean).join(' '), text('country')].filter(Boolean).join(', ')
  const carrier = shipment.transportBy === 'CARRIER' ? (shipment.carrierName ?? shipment.carrierCode ?? t('to.noCarrier')) : t(`to.${shipment.transportBy}`)
  return (
    <div className="fw-spg">
      <ol className="fw-spg-steps" aria-label={t('steps.label')}>
        {stepsOf(shipment, model.stops).map((step) => (
          <li key={step.key} className={`is-${step.state}`} aria-current={step.state === 'next' ? 'step' : undefined}>
            {step.state === 'done' ? <Check size={16} aria-hidden /> : step.state === 'next' ? <Clock3 size={16} aria-hidden /> : <Circle size={16} aria-hidden />}
            <span>
              <strong>{t(`steps.${step.key}`)}</strong>
              <small>{step.at ? formatDateTime(step.at, { locale }) : step.stops > 0 ? t('steps.stops', { count: step.stops }) : step.key === 'arrived' && model.expectedAt ? t('steps.expected', { day: formatDate(model.expectedAt, { locale }) }) : step.state === 'next' ? t('steps.now') : ''}</small>
            </span>
          </li>
        ))}
      </ol>

      <ClockNote from={shipment.leavesFrom} to={text('country') || null} />

      {model.pieces}

      <div className="fw-spg-cols">
        <div className="fw-spg-col">
          <Card padded>
            <div className="fw-spg-head">
              <h2>{t('boxes.title')}</h2>
            </div>
            {shipment.lines.length === 0 ? <p className="fw-spg-quiet">{t('boxes.none')}</p> : null}
            {boxesOf(shipment).map((box) => (
              <section key={box.id ?? 'loose'} className="fw-spg-box" aria-label={box.seq === null ? t('boxes.loose') : t('boxes.box', { box: box.seq })}>
                <h3>
                  {box.seq === null ? <PackageOpen size={16} aria-hidden /> : <Box size={16} aria-hidden />}
                  {box.seq === null ? t('boxes.loose') : t('boxes.box', { box: box.seq })}
                  {box.weightKg !== null ? <small>{t('boxes.weight', { kg: new Intl.NumberFormat(locale === 'it' ? 'it-IT' : 'en-GB', { maximumFractionDigits: 2 }).format(Number(box.weightKg)) })}</small> : null}
                </h3>
                <ul>
                  {box.pieces.map((piece) => (
                    <li key={piece.key}>
                      {piece.orderId ? <RecordPicture source="order" recordId={piece.orderId} number={piece.order ?? ''} size="log" read={model.pictures ?? null} /> : <Shirt size={16} aria-hidden />}
                      <span className="fw-spg-words">
                        <Link href={`${prefix}/products/styles/${encodeURIComponent(piece.styleId)}`}>{[piece.name, piece.colour].filter(Boolean).join(' ')}</Link>
                        <small>{[sized(piece.size), t('boxes.pieces', { count: piece.quantity })].filter(Boolean).join(' · ')}</small>
                      </span>
                      {piece.orderId && piece.order ? <Link href={`${prefix}/sales/orders/${encodeURIComponent(piece.orderId)}?tab=shipments`}>{piece.order}</Link> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </Card>

          <Card padded>
            <div className="fw-spg-head">
              <h2>{t('events.title')}</h2>
            </div>
            <ul className="fw-spg-events">
              {eventsOf(shipment, model.notes).map((event) => (
                <li key={`${event.key}-${event.at}-${event.number ?? ''}`}>
                  <span>
                    {t(`events.${event.key}`, { number: event.number ?? '' })}
                    {event.why ? <small> · {event.why}</small> : null}
                  </span>
                  <small>{formatDateTime(event.at, { locale })}</small>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="fw-spg-col">
          <Card padded>
            <div className="fw-spg-head">
              <h2>{t('to.title')}</h2>
              {model.mayChange ? (
                <Button size="sm" variant="quiet" onClick={actions.onChange}>
                  <Pencil size={14} aria-hidden /> {t('to.change')}
                </Button>
              ) : null}
            </div>
            <p className="fw-spg-line">
              <MapPin size={16} aria-hidden />
              <span className="fw-spg-words">
                <Link href={`${prefix}/sales/customers/${encodeURIComponent(shipment.partyId)}`}>{text('name') || shipment.party.legalName}</Link>
                <small>{place || t('to.noAddress')}</small>
                {model.sentOn ? <small>{t('to.sentOn', { from: model.sentOn.from, day: formatDate(model.sentOn.at, { locale }) })}</small> : null}
              </span>
            </p>
            <p className="fw-spg-line">
              <Truck size={16} aria-hidden />
              <span className="fw-spg-words">
                <Link href={`${at}?tab=carrier`}>{carrier}</Link>
                <small>
                  {[model.tracking?.number ?? (shipment.transportBy === 'CARRIER' ? t('to.noNumber') : null), model.expectedAt && !shipment.deliveredAt ? t('steps.expected', { day: formatDate(model.expectedAt, { locale }) }) : null].filter(Boolean).join(' · ')}
                </small>
              </span>
              {model.tracking?.url ? (
                <Button size="sm" asChild>
                  <a href={model.tracking.url} target="_blank" rel="noreferrer">
                    {t('to.track')}
                  </a>
                </Button>
              ) : null}
            </p>
          </Card>

          <Card padded className="fw-stand-still">
            <div className="fw-spg-head">
              <h2>{t('papers.title')}</h2>
              {model.mayPrint ? (
                <Button size="sm" heldReason={model.busy ? t('papers.busy') : null} onClick={actions.onPrint}>
                  <Printer size={14} aria-hidden /> {t('papers.print')}
                </Button>
              ) : null}
            </div>
            {model.papers ?? (
              <>
                <PartReading rows={papersLikely(shipment)} height={PAPER_HIGH} />
                {/* Nobody knows before how many they are: the line under them comes with them. */}
                <FirstRead />
              </>
            )}
            <p className="fw-spg-line is-more">
              <FileText size={16} aria-hidden />
              <Link href={`${at}?tab=documents`}>{t('papers.all')}</Link>
              <Tag>{t('papers.allText')}</Tag>
            </p>
          </Card>
        </div>
      </div>
    </div>
  )
}
