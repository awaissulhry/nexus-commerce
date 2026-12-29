'use client'

import type { ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { Boxes, Check, CheckCheck, CheckCircle2, ExternalLink, FileText, List, MoreHorizontal, Package, Pause, Plus, Printer, RotateCcw, Search, Settings, Truck, Warehouse, X, XCircle } from 'lucide-react'
import { Banner, Menu, tabPanelProps, Tabs, type MenuItemDef } from '@nexus/ui/components'
import { Button, Checkbox, Input, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { EmptyStart } from '../../../../lib/empty/EmptyStart'
import { StateChip } from '../../../../lib/order-cells/view/StateChip'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { PartReading, Quiet } from '../../../../lib/record-sections/Kit'
import type { ShipmentRow } from '../../shipments/api'
import { asksForCredit, leaveTogether, onTheWayRows, rowActOf, SHIPPING_TABS, toSendRows, type ChipCount, type CustomerGroup, type ReadyRow, type Said, type ShipmentLine, type ShippingTab } from '../model'
// N33: one filter bar over the orders and the shipments.
import { READY_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { ListFilterBar, NoRowsWithFilters } from '../../../../list-frame/filters/ListFilterBar'
import { listFilter, type ListFilter } from '../../../../list-frame/filters/model'
import '../ready-to-ship.css'

/**
 * Shipping, the one page of what goes out (`/warehouse/ready-to-ship?tab=`), its look: five tabs and Find in one head, then the tab's own list.
 *
 *   To send            the packages customers ask for (mounted by the page: `top`), the orders with ready pieces that nobody asked for, by
 *                      customer with tick boxes, what is started, and what is packed and waits for the driver
 *   On the way         every shipment that left and did not arrive
 *   In our warehouse   what waits there or goes there (mounted by the page: `warehouse`)
 *   Arrived · All      the same rows
 *
 * A row says one thing in a line and has ONE next step; the rest stands behind ⋯. Draws its model; fetches nothing.
 */

export type Part<T> = { readonly state: 'reading' } | { readonly state: 'failed'; readonly problem: string } | { readonly state: 'ready'; readonly value: T }

export interface ReadyToShipViewModel {
  /** What is being made now, for who may read it: a page with nothing to ship leads there. */
  readonly workHref?: string | null
  /** By shipment: papers of the law that stop it (./use-lacks). */
  readonly lacks?: ReadonlyMap<string, number>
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
  /** Pack and pack anyway: the window "Pack…" (shipping.pack). */
  readonly pack?: boolean
  /** The company's sites by id, when it has more than one: a row then says where it stands. */
  readonly siteNames?: ReadonlyMap<string, string> | null
  /** A shipment that left may be taken back (shipping.ship.undo). */
  readonly mayTakeBack?: boolean
  /** An arrival may be taken back (shipping.delivery.undo). */
  readonly mayTakeBackArrival?: boolean
  /** A refused create or add, in the Warehouse's words (`shipments`: problem.write.*), with the API's sentence. */
  readonly problem: { readonly key: string; readonly detail: string | null } | null
  readonly tab: ShippingTab
  /** The shipments of the tab (To send: those that are still here). */
  readonly shipments: Part<readonly ShipmentLine[]>
  /** What stands under each tab; absent: not read yet, no number. */
  readonly counts?: Partial<Readonly<Record<ShippingTab, ChipCount>>>
  /** What was typed into Find. */
  readonly q?: string
  /** In our warehouse: its own list (areas/warehouse/our-warehouses), mounted by the page. */
  readonly warehouse?: ReactNode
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
  readonly onTab?: (tab: ShippingTab) => void
  readonly onFind?: (q: string) => void
  readonly onRetry?: (part: 'orders' | 'shipments') => void
  /** "Pack…", and "Make the paper" of one the packing bench ended. */
  readonly onPack?: (row: ShipmentLine) => void
  /** "It left", one row or all that wait for the driver. */
  readonly onLeft?: (rows: readonly ShipmentLine[]) => void
  readonly onPapers?: (row: ShipmentLine) => void
  /** Take the paper and the label back (packed), or the leaving (on its way). */
  readonly onTakeBack?: (row: ShipmentLine) => void
  readonly onDelivered?: (shipmentId: string) => void
  readonly onArrived?: (shipmentId: string) => void
  /** The new labels that did not come out of the printer, as a PDF. */
  readonly onNewLabel?: (row: ShipmentLine) => void
  /** N33: the filter bar changed. */
  readonly onFilter?: (term: string) => void
}

export function ReadyToShipView({ model, actions = {} }: { model: ReadyToShipViewModel; actions?: ReadyToShipViewActions }): ReactElement {
  const t = useT('ready-to-ship')
  const filter = listFilter(READY_FILTERS, { term: model.term ?? '', onTerm: (term) => actions.onFilter?.(term), words: {}, labels: { shipBy: t('filter.promised') }, ...(model.oneSite ? { hide: ['site'] } : {}) })
  const settings = `${model.prefix}/warehouse/shipping`
  return (
    <div className="fw-pt fw-rts">
      <ListFilterBar filter={filter} />
      <div className="fw-rts-desk">
        <div className="fw-rts-head">
          <Tabs
            ariaLabel={t('tab.label')}
            idBase="shipping"
            overflow="scroll"
            active={model.tab}
            onChange={(id) => actions.onTab?.(id as ShippingTab)}
            tabs={SHIPPING_TABS.map((tab) => ({ id: tab, label: t(`tab.${tab}`), ...(tab === 'arrived' || tab === 'all' || !model.counts?.[tab] ? {} : { count: model.counts[tab].n }) }))}
          />
          <span className="fw-rts-tools">
            <Input size="sm" fieldClassName="fw-rts-find" leadingIcon={<Search size={14} aria-hidden />} aria-label={t('find.label')} placeholder={t('find.placeholder')} maxLength={64} value={model.q ?? ''} onChange={(event) => actions.onFind?.(event.target.value)} />
            <Menu
              label={<MoreHorizontal size={16} aria-hidden />}
              align="right"
              triggerProps={{ 'aria-label': t('more.label') }}
              items={[
                { id: 'list', label: t('more.list'), icon: <List size={14} aria-hidden />, href: `${model.prefix}/warehouse/shipments` },
                { id: 'settings', label: t('more.settings'), icon: <Settings size={14} aria-hidden />, href: settings },
              ]}
            />
          </span>
        </div>
        <div className="fw-rts-body" {...tabPanelProps('shipping', model.tab)}>
          {/* The packages count under "To send" on every tab: their part stays, hidden, while another tab is open. */}
          {model.tab === 'send' ? null : <div hidden>{model.top}</div>}
          {model.tab === 'send' ? <ToSend model={model} actions={actions} filter={filter} /> : model.tab === 'warehouse' ? model.warehouse : <Rows model={model} actions={actions} filter={filter} />}
        </div>
      </div>
    </div>
  )
}

const Group = ({ words, count, act, children }: { words: string; count: number; act?: ReactNode; children: ReactNode }): ReactElement => (
  <section className="fw-rts-group" aria-label={words}>
    <div className="fw-rts-gt">
      <h2>
        {words} <span className="fw-rts-n">{count}</span>
      </h2>
      {act}
    </div>
    {children}
  </section>
)

function ToSend({ model, actions, filter }: { model: ReadyToShipViewModel; actions: ReadyToShipViewActions; filter: ListFilter }): ReactElement {
  const t = useT('ready-to-ship')
  const s = useT('shipments')
  const groups = model.groups.state === 'ready' ? model.groups.value : []
  const orders = groups.reduce((sum, group) => sum + group.orders.length, 0)
  const { started, packed } = model.shipments.state === 'ready' ? toSendRows(model.shipments.value) : { started: [], packed: [] }
  const go = leaveTogether(packed)
  const read = model.groups.state === 'ready' && model.shipments.state === 'ready'
  return (
    <div className="fw-rts-stack">
      {model.top}
      {model.groups.state === 'reading' ? <PartReading rows={3} height={64} /> : null}
      {model.groups.state === 'failed' ? <Failed part={t('ready.title')} problem={s(model.groups.problem)} onRetry={() => actions.onRetry?.('orders')} /> : null}
      {model.shipments.state === 'failed' ? <Failed part={t('ships.title')} problem={s(model.shipments.problem)} onRetry={() => actions.onRetry?.('shipments')} /> : null}
      {orders > 0 ? (
        <Group words={t('ready.nobody')} count={orders}>
          {model.plan && model.picked.orders > 0 ? <Bulk model={model} actions={actions} /> : null}
          {model.problem ? (
            <Banner tone="danger" title={s(model.problem.key)}>
              {model.problem.detail}
            </Banner>
          ) : null}
          {groups.map((group) => (
            <CustomerGroupRows key={group.partyId} group={group} model={model} actions={actions} />
          ))}
        </Group>
      ) : null}
      {started.length > 0 ? (
        <Group words={t('ships.started')} count={started.length}>
          {started.map((row) => (
            <ShipmentRowLine key={row.id} row={row} model={model} actions={actions} />
          ))}
        </Group>
      ) : null}
      {packed.length > 0 ? (
        <Group
          words={t('ships.packed')}
          count={packed.length}
          act={
            model.send && go.length > 0 ? (
              <span className="fw-rts-gacts">
                {go.map((group) => (
                  <Button key={group.key} size="sm" wrap heldReason={model.busy ? t('held.busy') : null} onClick={() => actions.onLeft?.(group.rows)}>
                    <CheckCheck size={14} aria-hidden /> {t(group.by.name === null && group.by.kind === 'COURIER' ? 'act.theyLeft.COURIER_none' : `act.theyLeft.${group.by.kind}`, { count: group.rows.length, name: group.by.name ?? '' })}{group.siteId && model.siteNames?.get(group.siteId) ? ` · ${model.siteNames.get(group.siteId)}` : ''}
                  </Button>
                ))}
              </span>
            ) : undefined
          }
        >
          {packed.map((row) => (
            <ShipmentRowLine key={row.id} row={row} model={model} actions={actions} />
          ))}
        </Group>
      ) : null}
      {read && orders + started.length + packed.length === 0 ? filter.term ? <NoRowsWithFilters filter={filter} /> : <EmptyStart title={t('ready.empty')} line={t('ready.emptyLine')} press={model.workHref ? { words: t('ready.work'), href: model.workHref } : null} /> : null}
    </div>
  )
}

/** The acts for the ticked orders of one customer. */
function Bulk({ model, actions }: { model: ReadyToShipViewModel; actions: ReadyToShipViewActions }): ReactElement {
  const t = useT('ready-to-ship')
  return (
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
  )
}

function CustomerGroupRows({ group, model, actions }: { group: CustomerGroup; model: ReadyToShipViewModel; actions: ReadyToShipViewActions }): ReactElement {
  const t = useT('ready-to-ship')
  const all = group.orders.every((row) => model.ticked.has(row.salesOrderId))
  const some = group.orders.some((row) => model.ticked.has(row.salesOrderId))
  return (
    <section className="fw-rts-group" aria-label={group.name}>
      <div className="fw-rts-gh">
        <span className="fw-rts-gwho">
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
        </span>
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

/** The rows of On the way, Arrived and All. */
function Rows({ model, actions, filter }: { model: ReadyToShipViewModel; actions: ReadyToShipViewActions; filter: ListFilter }): ReactElement {
  const t = useT('ready-to-ship')
  const s = useT('shipments')
  const all = model.shipments.state === 'ready' ? model.shipments.value : []
  const rows = model.tab === 'way' ? onTheWayRows(all) : all
  return (
    <div className="fw-rts-stack">
      {model.shipments.state === 'reading' ? <PartReading rows={3} /> : null}
      {model.shipments.state === 'failed' ? <Failed part={t('ships.title')} problem={s(model.shipments.problem)} onRetry={() => actions.onRetry?.('shipments')} /> : null}
      {rows.map((row) => (
        <ShipmentRowLine key={row.id} row={row} model={model} actions={actions} />
      ))}
      {model.shipments.state === 'ready' && rows.length === 0 ? filter.term || model.q ? <NoRowsWithFilters filter={filter} /> : <Quiet>{t(`ships.no.${model.tab}`)}</Quiet> : null}
      {model.shipments.state === 'ready' && model.counts?.[model.tab]?.more ? (
        <Link className="fw-rts-all" href={`${model.prefix}/warehouse/shipments`}>
          {t('ships.older')}
        </Link>
      ) : null}
    </div>
  )
}

const kg = (value: string, locale: string): string => new Intl.NumberFormat(locale === 'it' ? 'it-IT' : 'en-GB', { maximumFractionDigits: 2 }).format(Number(value))

/** One shipment: who and what in one line, its state, ONE next step, the rest behind ⋯. */
function ShipmentRowLine({ row, model, actions }: { row: ShipmentLine; model: ReadyToShipViewModel; actions: ReadyToShipViewActions }): ReactElement {
  const t = useT('ready-to-ship')
  const locale = useLocale()
  const href = `${model.prefix}/warehouse/shipments/${encodeURIComponent(row.id)}`
  const send = model.send ?? model.plan
  const arrived = row.leg === 'AT_OUR_WAREHOUSE' || row.leg === 'SENT_ON'
  /** On its way to the customer, from the factory or on from our warehouse: it can arrive. */
  const canArrive = row.status === 'SHIPPED' && !!model.send && (row.leg === null || (row.leg === 'SENT_ON' && row.apart !== true))
  const labelFirst = row.newLabelsMissing.length > 0 && !!model.pack
  /** Papers of the law it can not leave without: said here, not only when "It left" is pressed. */
  const lacks = row.status === 'PACKED' && row.paper !== 'MISSING' && !row.held ? (model.lacks?.get(row.id) ?? 0) : 0
  const title = [row.customer, row.pack ? (row.pack.seq === null ? t('ships.package') : t('ships.packageNo', { seq: row.pack.seq })) : null].filter(Boolean).join(' · ')
  // At most what the row's state asks: what is in it, who brings it, and the one day that counts.
  const small = [
    row.number,
    model.siteNames?.get(row.siteId) ?? null,
    `${t('ships.pieces', { count: row.garments })}${row.parcels > 0 ? ` · ${t('ships.boxes', { count: row.parcels })}` : ''}${row.weightKg !== null ? ` · ${kg(row.weightKg, locale)} kg` : ''}`,
    row.to.kind === 'customer' ? null : t(row.to.kind === 'warehouse' ? 'ships.toWarehouse' : 'ships.direct', { name: row.to.name }) + (row.leg === 'SENT_ON' ? ` · ${t('ships.sentOn')}` : ''),
    row.by.kind === 'COURIER' ? (row.carrier ?? (row.status === 'DRAFT' ? null : t('ships.noCarrier'))) : t(`ships.by.${row.by.kind}`),
    row.status === 'PACKED' && row.paper === 'THERE' && row.packedAt ? t('ships.paperAt', { day: formatDate(row.packedAt, { locale }) }) : null,
    row.status === 'PACKED' && row.noWayBack ? t('ships.invoiceTravels') : null,
    row.leftAt ? t('ships.left', { day: formatDate(row.leftAt, { locale }) }) : null,
    row.expectedAt && row.status !== 'DELIVERED' && !arrived ? t('ships.expected', { day: formatDate(row.expectedAt, { locale }) }) : null,
    row.arrivedAt ? t('ships.arrived', { day: formatDate(row.arrivedAt, { locale }) }) : row.deliveredAt ? t('ships.delivered', { day: formatDate(row.deliveredAt, { locale }) }) : null,
  ].filter((part): part is string => part !== null)
  const more: MenuItemDef[] = [
    { id: 'open', label: t('ships.openIt'), icon: <Package size={14} aria-hidden />, href },
    ...((row.status === 'PACKED' || row.status === 'SHIPPED') && model.pack ? [{ id: 'papers', label: t('ships.papers'), icon: <Printer size={14} aria-hidden />, onSelect: () => actions.onPapers?.(row) }] : []),
    ...(lacks > 0 && model.send ? [{ id: 'left', label: t('act.left'), icon: <Check size={14} aria-hidden />, onSelect: () => actions.onLeft?.([row]) }] : []),
    ...(row.status === 'PACKED' && model.pack ? [{ id: 'back', label: t('ships.takeBackPaper'), icon: <RotateCcw size={14} aria-hidden />, onSelect: () => actions.onTakeBack?.(row) }] : []),
    // The button of the row is the new label then: that it arrived stands here.
    ...(canArrive && labelFirst ? [{ id: 'delivered', label: t('ships.deliveredAct'), icon: <Check size={14} aria-hidden />, onSelect: () => actions.onDelivered?.(row.id) }] : []),
    ...(row.status === 'SHIPPED' && model.mayTakeBack ? [{ id: 'back', label: t('ships.takeBack'), icon: <RotateCcw size={14} aria-hidden />, onSelect: () => actions.onTakeBack?.(row) }] : []),
    ...(row.status === 'DELIVERED' && model.mayTakeBackArrival ? [{ id: 'back', label: t(row.fetched ? 'ships.takeBack' : 'ships.notArrived'), icon: <RotateCcw size={14} aria-hidden />, onSelect: () => actions.onTakeBack?.(row) }] : []),
  ]
  return (
    <div className={`fw-rts-ship is-${row.status.toLowerCase()}`}>
      <span className="fw-rts-sicon">{row.leg === 'AT_OUR_WAREHOUSE' ? <Warehouse size={16} aria-hidden /> : (ROW_ICON[row.status] ?? <FileText size={16} aria-hidden />)}</span>
      <Link className="fw-rts-smain" href={href}>
        <b>{title}</b>
        <small className="fw-rts-ssmall">
          {small.join(' · ')}
          {row.tracking.length > 0 ? (
            <>
              {' · '}
              <span className="fw-rts-mono">{row.tracking.join(', ')}</span>
            </>
          ) : null}
        </small>
      </Link>
      {row.trackingLink && row.status !== 'DRAFT' && row.status !== 'PACKED' ? (
        <a className="fw-rts-track" href={row.trackingLink} target="_blank" rel="noreferrer noopener">
          <ExternalLink size={14} aria-hidden /> {t('ships.track', { name: row.carrier ?? '' }).trim()}
        </a>
      ) : null}
      {row.held ? (
        <Tag tone="danger">
          <Pause size={12} aria-hidden /> {t('ships.onHold')}
        </Tag>
      ) : row.newLabelsMissing.length > 0 ? (
        <Tag tone="danger">
          <Printer size={12} aria-hidden /> {t('ships.newLabel', { count: row.newLabelsMissing.length, boxes: row.newLabelsMissing.join(', ') })}
        </Tag>
      ) : row.status === 'PACKED' && row.paper === 'MISSING' ? (
        <Tag tone="warning">
          <FileText size={12} aria-hidden /> {t('ships.noPaper')}
        </Tag>
      ) : lacks > 0 ? (
        <Tag tone="danger">
          <FileText size={12} aria-hidden /> {t('ships.lacks', { count: lacks })}
        </Tag>
      ) : row.status === 'PACKED' ? (
        <Tag tone="info">
          <Truck size={12} aria-hidden /> {t('ships.waitsDriver')}
        </Tag>
      ) : null}
      {row.status === 'PACKED' || (row.status === 'DRAFT' && model.tab === 'send') ? null : <ShipmentChipOf status={row.status} atWarehouse={row.leg === 'AT_OUR_WAREHOUSE'} />}
      {row.held && !asksForCredit(row) ? null : row.status === 'DRAFT' && model.pack ? (
        <Button size="sm" onClick={() => actions.onPack?.(row)}>
          <Package size={14} aria-hidden /> {t('ships.pack')}
        </Button>
      ) : row.status === 'DRAFT' && model.plan ? (
        <Button size="sm" asChild>
          <Link href={href}>
            <Package size={14} aria-hidden /> {t('ships.openPlan')}
          </Link>
        </Button>
      ) : row.status === 'PACKED' && row.paper === 'MISSING' && model.pack && send ? (
        <Button size="sm" onClick={() => actions.onPack?.(row)}>
          <FileText size={14} aria-hidden /> {t('ships.makePaper')}
        </Button>
      ) : lacks > 0 && model.send ? (
        <Button size="sm" asChild>
          <Link href={href}>
            <FileText size={14} aria-hidden /> {t('ships.lacksWho')}
          </Link>
        </Button>
      ) : row.status === 'PACKED' && model.send ? (
        <Button size="sm" heldReason={model.busy ? t('held.busy') : null} onClick={() => actions.onLeft?.([row])}>
          <Check size={14} aria-hidden /> {t('act.left')}
        </Button>
      ) : row.status === 'SHIPPED' && model.send && row.leg === 'ON_THE_WAY' ? (
        <Button size="sm" onClick={() => actions.onArrived?.(row.id)}>
          <Check size={14} aria-hidden /> {t('ships.arrivedAct')}
        </Button>
      ) : labelFirst ? (
        <Button size="sm" onClick={() => actions.onNewLabel?.(row)}>
          <Printer size={14} aria-hidden /> {t('ships.newLabelPrint')}
        </Button>
      ) : canArrive ? (
        <Button size="sm" onClick={() => actions.onDelivered?.(row.id)}>
          <Check size={14} aria-hidden /> {t('ships.deliveredAct')}
        </Button>
      ) : null}
      <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" items={more} triggerProps={{ 'aria-label': t('ships.more', { number: row.number }) }} />
    </div>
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
