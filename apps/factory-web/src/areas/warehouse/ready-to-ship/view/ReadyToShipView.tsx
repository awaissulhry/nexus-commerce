'use client'

import type { ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { Boxes, Check, CheckCheck, CheckCircle2, FileText, Maximize2, Package, Pause, Plus, Truck, Warehouse, X, XCircle } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { StateChip } from '../../../../lib/order-cells/view/StateChip'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { PartReading, Quiet, Section } from '../../../../lib/record-sections/Kit'
import type { ShipmentRow } from '../../shipments/api'
import { chipCountWords, rowActOf, SHIPMENT_CHIPS, type ChipCount, type CustomerGroup, type ReadyRow, type Said, type ShipmentChip, type ShipmentLine } from '../model'
// N33: one filter bar over the orders and the shipments.
import { READY_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { ListFilterBar, NoRowsWithFilters } from '../../../../list-frame/filters/ListFilterBar'
import { listFilter, type ListFilter } from '../../../../list-frame/filters/model'
import '../ready-to-ship.css'

/**
 * owb-ss3 step 3.4, look-matched in owb-ss-lm1a (ship.js `officeShip`; design plan walks 54, 57, 63) — Shipping › Ready to ship, drawn as
 * the prototype: section "Ready to ship" — per customer a head row (the box that ticks all its orders · THE CUSTOMER · how many orders ·
 * "These orders can go in one shipment."), then ONE wide card per order (its box outside; a green edge, the order's picture, "NUMBER ·
 * what it is", "customer · 2 of 2 pieces ready · promised day", its own **Ship…** / **Ship the ready pieces…** / **Plan a shipment…**);
 * the bar of acts shows above the list only while orders are ticked ("2 selected", **One shipment for the 2 orders…** (held with why:
 * two customers never travel together), **Add to SH-…**, Clear); section "Shipments" — chips that each count (Open · Shipped · Arrived ·
 * All) and one row per shipment (its state icon, "**SH-…** · customer · pieces · parcels", where it goes · carrier · the orders it carries ·
 * when it left · tracking, the state chip, the next step, open). Draws its model; fetches nothing (the pictures: the page's reader).
 */

export type Part<T> = { readonly state: 'reading' } | { readonly state: 'failed'; readonly problem: string } | { readonly state: 'ready'; readonly value: T }

export interface ReadyToShipViewModel {
  /** What stands on top of the page: the packages customers ask for (areas/warehouse/packages, mounted by the page). */
  readonly top?: ReactNode
  /** How many pieces of an order a customer asked for in a package: they are promised already. */
  readonly inPackages?: Readonly<Record<string, number>>
  readonly prefix: string
  readonly plan: boolean
  /** owb-ss-lm1a: pack and send too (shipping.manage): the order's act says Ship…, else Plan a shipment…. */
  readonly send?: boolean
  readonly groups: Part<readonly CustomerGroup[]>
  readonly ticked: ReadonlySet<string>
  readonly picked: { readonly orders: number; readonly customers: number; readonly pieces: number }
  readonly one: { readonly words: Said; readonly held: Said | null }
  /** The customer's DRAFT shipments the ticked orders may join ("Add to SH-…"). */
  readonly drafts: readonly { readonly shipmentId: string; readonly number: string }[]
  readonly busy: boolean
  /** A refused create or add, in the Warehouse's words (`shipments`: problem.write.*), with the API's sentence. */
  readonly problem: { readonly key: string; readonly detail: string | null } | null
  readonly chip: ShipmentChip
  readonly shipments: Part<readonly ShipmentLine[]>
  /** owb-ss-lm1a: each chip's count (its first page); absent: not read yet. */
  readonly counts?: Partial<Readonly<Record<ShipmentChip, ChipCount>>>
  /** owb-ss-lm1a: the page's picture reader (the order's picture); none: the placeholder. */
  readonly pictures?: ReadPictures | null
  /** N33: the filter bar's term (`?f=`). */
  readonly term?: string
  /** N33: one site only: the bar does not ask it. */
  readonly oneSite?: boolean
}

export interface ReadyToShipViewActions {
  readonly onTick?: (salesOrderId: string) => void
  readonly onTickCustomer?: (group: CustomerGroup) => void
  readonly onClear?: () => void
  readonly onOneShipment?: () => void
  readonly onAddTo?: (shipmentId: string) => void
  /** owb-ss-lm1a: the order's own act opens the window "Ship the whole order…". */
  readonly onShip?: (salesOrderId: string) => void
  readonly onChip?: (chip: ShipmentChip) => void
  readonly onRetry?: (part: 'orders' | 'shipments') => void
  /** owr-s3-fin2 (finish audit row 24; ship.js:139): a packed row's Ship it; a shipped row's Mark delivered / It arrived at the warehouse. */
  readonly onShipIt?: (shipmentId: string) => void
  readonly onDelivered?: (shipmentId: string) => void
  readonly onArrived?: (shipmentId: string) => void
  /** N33: the filter bar changed. */
  readonly onFilter?: (term: string) => void
}

export function ReadyToShipView({ model, actions = {} }: { model: ReadyToShipViewModel; actions?: ReadyToShipViewActions }): ReactElement {
  const t = useT('ready-to-ship')
  const filter = listFilter(READY_FILTERS, { term: model.term ?? '', onTerm: (term) => actions.onFilter?.(term), words: {}, labels: { shipBy: t('filter.promised') }, ...(model.oneSite ? { hide: ['site'] } : {}) })
  return (
    <div className="fw-pt fw-rts">
      {model.top}
      <ListFilterBar filter={filter} />
      <ReadySection model={model} actions={actions} filter={filter} />
      <ShipmentsSection model={model} actions={actions} filter={filter} />
    </div>
  )
}

function ReadySection({ model, actions, filter }: { model: ReadyToShipViewModel; actions: ReadyToShipViewActions; filter: ListFilter }): ReactElement {
  const t = useT('ready-to-ship')
  const s = useT('shipments')
  const groups = model.groups.state === 'ready' ? model.groups.value : []
  const orders = groups.reduce((sum, group) => sum + group.orders.length, 0)
  const answer = model.groups.state !== 'ready' ? null : orders === 0 ? (filter.term ? null : t('ready.empty')) : model.plan ? t('ready.answer') : null
  return (
    // owb-ss-lm1e (ship.js officeShip: sec('Ready to ship', package, emerald while something is ready, n = its orders)).
    <Section id="ready" title={t('ready.title')} answer={answer} info={<p>{t('ready.info')}</p>} icon={<Package />} tone={orders > 0 ? 'emerald' : 'slate'} count={orders}>
      {model.groups.state === 'reading' ? <PartReading rows={3} height={64} /> : null}
      {model.groups.state === 'failed' ? <Failed part={t('ready.title')} problem={s(model.groups.problem)} onRetry={() => actions.onRetry?.('orders')} /> : null}
      {model.plan && model.picked.orders > 0 ? (
        <div className="fw-rts-bulk" role="toolbar" aria-label={t('ready.bulk')}>
          <span className="fw-rts-bulkn">
            <CheckCheck size={15} aria-hidden /> {t('ready.selected', { count: model.picked.orders })}
          </span>
          <Button size="sm" variant="primary" heldReason={model.one.held ? t(model.one.held.key, model.one.held.params) : null} onClick={() => actions.onOneShipment?.()}>
            <Boxes size={14} aria-hidden /> {t(model.one.words.key, model.one.words.params)}
          </Button>
          {model.drafts.map((draft) => (
            <Button key={draft.shipmentId} size="sm" heldReason={model.busy ? t('held.busy') : null} onClick={() => actions.onAddTo?.(draft.shipmentId)}>
              <Plus size={14} aria-hidden /> {t('act.addTo', { number: draft.number })}
            </Button>
          ))}
          <span className="fw-rts-sp" />
          <Button size="sm" variant="quiet" onClick={() => actions.onClear?.()}>
            <X size={14} aria-hidden /> {t('ready.clear')}
          </Button>
        </div>
      ) : null}
      {model.problem ? (
        <Banner tone="danger" title={s(model.problem.key)}>
          {model.problem.detail}
        </Banner>
      ) : null}
      {groups.length > 0 ? (
        <div className="fw-rts-stack">
          {groups.map((group) => (
            <CustomerGroupRows key={group.partyId} group={group} model={model} actions={actions} />
          ))}
        </div>
      ) : model.groups.state === 'ready' && filter.term ? (
        <NoRowsWithFilters filter={filter} />
      ) : null}
    </Section>
  )
}

function CustomerGroupRows({ group, model, actions }: { group: CustomerGroup; model: ReadyToShipViewModel; actions: ReadyToShipViewActions }): ReactElement {
  const t = useT('ready-to-ship')
  const all = group.orders.every((row) => model.ticked.has(row.salesOrderId))
  const some = group.orders.some((row) => model.ticked.has(row.salesOrderId))
  return (
    <section className="fw-rts-group" aria-label={group.name}>
      <div className="fw-rts-gh">
        {model.plan ? (
          <Checkbox
            checked={all}
            ref={(box) => {
              if (box) box.indeterminate = some && !all
            }}
            onChange={() => actions.onTickCustomer?.(group)}
            aria-label={t('ready.tickCustomer', { name: group.name })}
          />
        ) : null}
        <span className="fw-rts-gname">{group.name}</span>
        <span className="fw-rts-n">{group.orders.length}</span>
        {group.orders.length > 1 ? <span className="fw-rts-gnote">{t('ready.together')}</span> : null}
      </div>
      {group.orders.map((row) => (
        <OrderLine key={row.salesOrderId} row={row} group={group} model={model} actions={actions} />
      ))}
    </section>
  )
}

function OrderLine({ row, group, model, actions }: { row: ReadyRow; group: CustomerGroup; model: ReadyToShipViewModel; actions: ReadyToShipViewActions }): ReactElement {
  const t = useT('ready-to-ship')
  const locale = useLocale()
  const act = rowActOf(row, { plan: model.plan, send: model.send ?? model.plan })
  const ready = row.ordered !== null && row.ordered > 0 ? t('ready.of', { ready: row.pieces, count: row.ordered }) : t('ready.pieces', { count: row.pieces })
  const promised = row.promised ? ` · ${t('ready.promised', { day: formatDate(`${row.promised}T12:00:00Z`, { locale }) })}` : ''
  return (
    <div className="fw-rts-line">
      {model.plan ? <Checkbox checked={model.ticked.has(row.salesOrderId)} onChange={() => actions.onTick?.(row.salesOrderId)} aria-label={t('ready.tickOrder', { number: row.number })} /> : null}
      <div className="fw-rts-bcard is-ready">
        <RecordPicture source="order" recordId={row.salesOrderId} number={row.number} size="board" read={model.pictures ?? null} />
        <div className="fw-rts-bmain">
          <Link className="fw-rts-blink" href={`${model.prefix}/sales/orders/${encodeURIComponent(row.salesOrderId)}?tab=shipments`}>
            <span className="fw-rts-bt">{row.title ? `${row.number} · ${row.title}` : row.number}</span>
            <span className="fw-rts-bs">
              {group.name} · {ready}
              {promised}
            </span>
          </Link>
          {(model.inPackages?.[row.salesOrderId] ?? 0) > 0 ? <Tag>{t('ready.inPackage', { count: model.inPackages![row.salesOrderId]! })}</Tag> : null}
          {act ? (
            // owr-gh-s2-visual (V12-P15): at 390 px "Ship the ready pieces…" was wider than the card and stuck out of it; the label may wrap.
            <Button size="sm" wrap onClick={() => actions.onShip?.(row.salesOrderId)}>
              <Truck size={14} aria-hidden /> {t(act.key, act.params)}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

/** The state of a shipment as the prototype's chip: Draft and Packed are line chips; Shipped and Delivered the order's own life chip. */
function ShipmentChipOf({ status, atWarehouse = false }: { status: ShipmentRow['status']; atWarehouse?: boolean }): ReactElement {
  const s = useT('shipments')
  // owr-s3-fin2 (finish audit row 25; ship.js:55 shState): a shipment that arrived at our warehouse says so
  if (status === 'SHIPPED') return <StateChip life={atWarehouse ? 'AT_OUR_WAREHOUSE' : 'SHIPPED'} />
  if (status === 'DELIVERED') return <StateChip life="DELIVERED" />
  const mark = status === 'PACKED' ? Package : status === 'CANCELLED' ? XCircle : FileText
  // owr-s3-20 (ship.js:207 → :140 shRow → :29 shChip → :20 SH_STATE packed = violet): the same chip as the order's Shipments tab draws
  return <StateChip chip={{ words: s(`status.${status}`), tone: status === 'PACKED' ? 'violet' : 'neutral', mark, line: true }} />
}

const ROW_ICON: Readonly<Partial<Record<ShipmentRow['status'], ReactNode>>> = Object.freeze({
  DRAFT: <FileText size={16} aria-hidden />,
  PACKED: <Package size={16} aria-hidden />,
  SHIPPED: <Truck size={16} aria-hidden />,
  DELIVERED: <CheckCircle2 size={16} aria-hidden />,
})

function ShipmentsSection({ model, actions, filter }: { model: ReadyToShipViewModel; actions: ReadyToShipViewActions; filter: ListFilter }): ReactElement {
  const t = useT('ready-to-ship')
  const s = useT('shipments')
  const locale = useLocale()
  const rows = model.shipments.state === 'ready' ? model.shipments.value : []
  const all = model.counts?.all
  return (
    // owb-ss-lm1e (sec('Shipments', truck, cyan while there are any, n = all of them)).
    <Section id="shipments" title={t('ships.title')} answer={all && all.n === 0 && !filter.term ? t('ships.empty') : null} info={<p>{t('ships.info')}</p>} icon={<Truck />} tone={all && all.n > 0 ? 'cyan' : 'slate'} count={all ? all.n : null}>
      {all && all.n === 0 && !filter.term ? null : (
        <div className="fw-rts-chips" role="group" aria-label={t('ships.chips')}>
          {SHIPMENT_CHIPS.map((chip) => (
            <FilterChip key={chip} pressed={model.chip === chip} count={chipCountWords(model.counts?.[chip]) ?? (model.chip === chip && model.shipments.state === 'ready' ? rows.length : undefined)} onClick={() => actions.onChip?.(chip)}>
              {t(`ships.chip.${chip}`)}
            </FilterChip>
          ))}
        </div>
      )}
      {model.shipments.state === 'reading' ? <PartReading rows={3} /> : null}
      {model.shipments.state === 'failed' ? <Failed part={t('ships.title')} problem={s(model.shipments.problem)} onRetry={() => actions.onRetry?.('shipments')} /> : null}
      {rows.length > 0 ? (
        <div className="fw-rts-ships">
          {rows.map((row) => {
            const href = `${model.prefix}/warehouse/shipments/${encodeURIComponent(row.id)}`
            // owr-s3-fin2 (finish audit row 25; ship.js:136-140, :56 destWord, :134 shDates): where it goes (· sent on to the customer),
            // the carrier, the orders, Left · Expected (until it arrived) · Arrived (our warehouse) / Delivered
            const arrived = row.leg === 'AT_OUR_WAREHOUSE' || row.leg === 'SENT_ON'
            const small = [
              t(row.to.kind === 'warehouse' ? 'ships.toWarehouse' : row.to.kind === 'direct' ? 'ships.direct' : 'ships.toCustomer', { name: row.to.name }) + (row.leg === 'SENT_ON' ? ` · ${t('ships.sentOn')}` : ''),
              row.carrier ?? t('ships.noCarrier'),
              row.orders.length > 0 ? t('ships.carries', { orders: row.orders.join(', ') }) : null,
              row.leftAt ? t('ships.left', { day: formatDate(row.leftAt, { locale }) }) : null,
              row.expectedAt && row.status !== 'DELIVERED' && !arrived ? t('ships.expected', { day: formatDate(row.expectedAt, { locale }) }) : null,
              row.arrivedAt ? t('ships.arrived', { day: formatDate(row.arrivedAt, { locale }) }) : row.deliveredAt ? t('ships.delivered', { day: formatDate(row.deliveredAt, { locale }) }) : null,
            ].filter((part): part is string => part !== null)
            const send = model.send ?? model.plan
            return (
              <div key={row.id} className="fw-rts-ship">
                <span className="fw-rts-sicon">{row.leg === 'AT_OUR_WAREHOUSE' ? <Warehouse size={16} aria-hidden /> : (ROW_ICON[row.status] ?? <FileText size={16} aria-hidden />)}</span>
                <span className="fw-rts-smain">
                  <span>
                    <b>{row.number}</b> · {row.customer} · {t('ships.pieces', { count: row.garments })} · {t('ships.parcels', { count: row.parcels })}
                  </span>
                  <small className="fw-rts-ssmall">
                    {small.join(' · ')}
                    {row.tracking.length > 0 ? (
                      <>
                        {' · '}
                        <span className="fw-rts-mono">{row.tracking.join(', ')}</span>
                      </>
                    ) : null}
                  </small>
                </span>
                {row.held ? (
                  <Tag tone="danger">
                    <Pause size={12} aria-hidden /> {t('ships.onHold')}
                  </Tag>
                ) : null}
                <ShipmentChipOf status={row.status} atWarehouse={row.leg === 'AT_OUR_WAREHOUSE'} />
                {/* owr-s3-fin2 (finish audit row 24; ship.js:139): a held row has no next step; packed: Ship it; shipped: It arrived at the
                    warehouse (on its way there) or Mark delivered (straight to the customer); at our warehouse: none (Our warehouses sends it on) */}
                {row.held ? null : row.status === 'DRAFT' && model.plan ? (
                  <Button size="sm" asChild>
                    <Link href={href}>
                      <Package size={14} aria-hidden /> {send ? t('ships.pack') : t('ships.openPlan')}
                    </Link>
                  </Button>
                ) : row.status === 'PACKED' && model.send ? (
                  <Button size="sm" onClick={() => actions.onShipIt?.(row.id)}>
                    <Truck size={14} aria-hidden /> {t('ships.shipIt')}
                  </Button>
                ) : row.status === 'SHIPPED' && model.send && row.leg === 'ON_THE_WAY' ? (
                  <Button size="sm" onClick={() => actions.onArrived?.(row.id)}>
                    <Check size={14} aria-hidden /> {t('ships.arrivedAct')}
                  </Button>
                ) : row.status === 'SHIPPED' && model.send && row.leg === null ? (
                  <Button size="sm" onClick={() => actions.onDelivered?.(row.id)}>
                    <Check size={14} aria-hidden /> {t('ships.deliveredAct')}
                  </Button>
                ) : null}
                <Button size="sm" variant="quiet" asChild>
                  <Link href={href} aria-label={t('ships.open', { number: row.number })}>
                    <Maximize2 size={14} aria-hidden />
                  </Link>
                </Button>
              </div>
            )
          })}
        </div>
      ) : model.shipments.state === 'ready' && filter.term ? (
        <NoRowsWithFilters filter={filter} />
      ) : model.shipments.state === 'ready' && !(all && all.n === 0) ? (
        <Quiet>{t('ships.none')}</Quiet>
      ) : null}
    </Section>
  )
}

/** A part that could not be read: one danger line with its own Try again (the rest of the page still draws). */
function Failed({ part, problem, onRetry }: { part: string; problem: string; onRetry?: () => void }): ReactElement {
  const t = useT('ready-to-ship')
  return (
    <Banner
      tone="danger"
      title={t('failed', { part })}
      action={
        onRetry ? (
          <Button size="sm" onClick={onRetry}>
            {t('retry')}
          </Button>
        ) : undefined
      }
    >
      {problem}
    </Banner>
  )
}
