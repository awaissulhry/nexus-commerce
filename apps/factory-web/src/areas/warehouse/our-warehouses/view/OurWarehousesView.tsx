'use client'

import type { ReactElement } from 'react'
import Link from 'next/link'
import { CheckCircle2, Hourglass, PackageOpen, Truck, Warehouse, Globe2 } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { EmptyStart } from '../../../../lib/empty/EmptyStart'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { PartReading, Section } from '../../../../lib/record-sections/Kit'
import { countryName } from '../../papers-needed/model'
import { rowsOf, type WarehouseRow, type WarehouseSection } from '../model'
import '../../ready-to-ship/ready-to-ship.css'

/**
 * owb-ss3 step 3.4, look-matched in owb-ss-lm1a (office.js `officeWarehouse`; design plan walk 8) — Shipping › Our warehouses, drawn as the
 * prototype: one section per warehouse (its name), then ONE list of wide cards — a shipment there or on its way there: a grey (there) or
 * blue (on the way) edge, the picture of its first order, "**its orders**" (each opens the order's Shipments tab), "customer · pieces", the
 * flags **In the warehouse** / **On the way to the warehouse** and **Label received** / **Waits for the label**, and its act at the right:
 * **Send on to the customer** (there) or **It arrived** (on the way) — pack and send only. An empty warehouse: the warehouse icon in a
 * soft circle and "Nothing here now.". Draws its model; fetches nothing (the pictures: the page's reader).
 */

export type Part<T> = { readonly state: 'reading' } | { readonly state: 'failed'; readonly problem: string } | { readonly state: 'ready'; readonly value: T }

export interface OurWarehousesViewModel {
  readonly prefix: string
  /** Where a warehouse of its own is added, for who keeps the company. */
  readonly addHref?: string | null
  readonly sections: Part<readonly WarehouseSection[]>
  readonly acts: { readonly sendOn: boolean; readonly arrived: boolean }
  /** owb-ss-lm1a: the page's picture reader (the first order's picture); none: the placeholder. */
  readonly pictures?: ReadPictures | null
}

export interface OurWarehousesViewActions {
  readonly onSendOn?: (shipmentId: string) => void
  readonly onArrived?: (shipmentId: string) => void
  /** "Send pieces…": some of it, to one person. */
  readonly onPieces?: (shipmentId: string) => void
  readonly onRetry?: () => void
}

export function OurWarehousesView({ model, actions = {} }: { model: OurWarehousesViewModel; actions?: OurWarehousesViewActions }): ReactElement {
  const t = useT('our-warehouses')
  const s = useT('shipments')
  return (
    <div className="fw-pt fw-ows">
      {model.sections.state === 'reading' ? <PartReading rows={4} height={64} /> : null}
      {model.sections.state === 'failed' ? (
        <Banner
          tone="danger"
          title={t('failed')}
          action={
            actions.onRetry ? (
              <Button size="sm" onClick={actions.onRetry}>
                {t('retry')}
              </Button>
            ) : undefined
          }
        >
          {s(model.sections.problem)}
        </Banner>
      ) : null}
      {model.sections.state === 'ready' && model.sections.value.length === 0 ? <EmptyStart title={t('none')} line={t('noneLine')} press={model.addHref ? { words: t('add'), href: model.addHref } : null} /> : null}
      {model.sections.state === 'ready'
        ? model.sections.value.map((section) => <WarehouseBlock key={section.siteId} section={section} model={model} actions={actions} />)
        : null}
    </div>
  )
}

function WarehouseBlock({ section, model, actions }: { section: WarehouseSection; model: OurWarehousesViewModel; actions: OurWarehousesViewActions }): ReactElement {
  const t = useT('our-warehouses')
  const rows = rowsOf(section)
  return (
    // owb-ss-lm1e (office.js officeWarehouse: the warehouse tile, slate, and how many it holds).
    // owr-s3-20 (look re-shoot 7, R7-2; office.js:56 `cardhead`: the tile, the name, `<span class="s2n">${here.length}</span>`): the
    // head as the design draws it — the tile, the name and the number, nothing at its right. The number stands ALWAYS: an empty
    // warehouse says 0. The shared section draws no number at 0, so the number is the head's tag here, in the kit's own chip
    // (`fw-sec-n`), never a second one beside it.
    <Section id={`warehouse-${section.siteId}`} title={section.name} icon={<Warehouse />} tone="slate" tags={<span className="fw-sec-n">{rows.length}</span>}>
      {rows.length > 0 ? (
        <div className="fw-ows-stack">
          {rows.map((row) => (
            <ShipmentCard key={row.shipmentId} row={row} model={model} actions={actions} />
          ))}
        </div>
      ) : (
        <div className="fw-ows-empty">
          <span className="fw-ows-empty-ico">
            <Warehouse size={26} aria-hidden />
          </span>
          <span>{t('section.nothing')}</span>
        </div>
      )}
    </Section>
  )
}

function ShipmentCard({ row, model, actions }: { row: WarehouseRow; model: OurWarehousesViewModel; actions: OurWarehousesViewActions }): ReactElement {
  const t = useT('our-warehouses')
  const locale = useLocale()
  const first = row.salesOrders[0] ?? null
  const orderHref = (id: string) => `${model.prefix}/sales/orders/${encodeURIComponent(id)}?tab=shipments`
  const shipmentHref = `${model.prefix}/warehouse/shipments/${encodeURIComponent(row.shipmentId)}`
  const here = row.where === 'here'
  return (
    <article className={`fw-ows-bcard ${here ? 'is-here' : 'is-way'}`} aria-label={row.number}>
      {first ? <RecordPicture source="order" recordId={first.id} number={first.number} size="board" read={model.pictures ?? null} /> : <RecordPicture source="order" recordId={row.shipmentId} number={row.number} size="board" read={null} />}
      <div className="fw-ows-bmain">
        <div className="fw-ows-blink">
          <span className="fw-ows-bt">
            {row.salesOrders.length > 0 ? (
              row.salesOrders.map((order, index) => (
                <span key={order.id}>
                  {index > 0 ? ', ' : ''}
                  <Link className="fw-ows-bt" href={orderHref(order.id)}>
                    {order.number}
                  </Link>
                </span>
              ))
            ) : (
              <Link className="fw-ows-bt" href={shipmentHref}>
                {row.number}
              </Link>
            )}
          </span>
          <span className="fw-ows-bs">
            {row.customer.name} · {t('pieces', { count: row.pieces })} ·{' '}
            <Link className="fw-ows-bs" href={shipmentHref}>
              {row.number}
            </Link>
          </span>
          <span className="fw-ows-bmeta">
            {here ? (
              <Tag tone="neutral">
                <Warehouse size={12} aria-hidden /> {t('flag.here')}
              </Tag>
            ) : (
              <Tag tone="info">
                <Truck size={12} aria-hidden /> {t('flag.onTheWay')}
              </Tag>
            )}
            {row.gone > 0 ? <Tag>{t('flag.gone', { count: row.gone })}</Tag> : null}
            {row.asked > 0 ? <Tag tone="info">{t('flag.asked', { count: row.asked })}</Tag> : null}
            {row.border ? (
              <Tag tone={row.border.destination === 'EXPORT' ? 'warning' : 'neutral'}>
                <Globe2 size={12} aria-hidden /> {t(`flag.border.${row.border.destination}`, { country: countryName(row.border.to, locale) })}
              </Tag>
            ) : null}
            {row.label ? (
              <Tag tone="success">
                <CheckCircle2 size={12} aria-hidden /> {t('flag.label')}
              </Tag>
            ) : (
              <Tag tone="warning">
                <Hourglass size={12} aria-hidden /> {t('flag.noLabel')}
              </Tag>
            )}
          </span>
        </div>
        {here && model.acts.sendOn && row.pieces > (row.gone + row.asked > 0 ? 0 : 1) ? (
          <Button size="sm" onClick={() => actions.onPieces?.(row.shipmentId)}>
            <PackageOpen size={14} aria-hidden /> {t('act.pieces')}
          </Button>
        ) : null}
        {here && model.acts.sendOn && row.gone + row.asked === 0 ? (
          <Button size="sm" onClick={() => actions.onSendOn?.(row.shipmentId)}>
            <Truck size={14} aria-hidden /> {t('act.sendOn')}
          </Button>
        ) : null}
        {!here && model.acts.arrived ? (
          <Button size="sm" onClick={() => actions.onArrived?.(row.shipmentId)}>
            <CheckCircle2 size={14} aria-hidden /> {t('act.arrived')}
          </Button>
        ) : null}
      </div>
    </article>
  )
}
