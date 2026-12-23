'use client'

import type { ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { Check, CheckCheck, FileText, Hourglass, Landmark, Maximize2, Package, Pause, Truck, Undo2, Warehouse, XCircle } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { Note } from '../../../../../../lib/note/Note'
import { StateChip } from '../../../../../../lib/order-cells/view/StateChip'
import { rowAnchor } from '../../dock/discuss'
import type { RowAct } from '../doors'
import type { NextAct, ShipLine, WarehouseNote } from '../look'
import { ORDER_WARNING_WORD_KEYS } from '@nexus/factory-domain/sales/warnings/kinds'
import type { LegAct } from '../legs/model'
import { shipmentHref, shipmentTabHref } from './hrefs'
import { useShipSay } from './say'

/**
 * owb-ss-lm1d (look match, ship.js `shRow` + the warehouse note of `shipmentsTab`) — ONE line per shipment that carries this order: its
 * state icon, "**SH-0042** · 4 pieces (2 of this order) · 1 parcel", under it "To our Milan warehouse · DHL · Also carries SO-… · Left
 * 25/11 · tracking", the "On hold" flag, the state chip, its ONE next step and the button that opens it — its page in Warehouse, where
 * the parcels, the size grids, the dates, the DDT and every act of the old row ⋯ are (one click). A shipment that sits at our warehouse
 * has its note under the line: it waits for the customer's label (or the label is here) and **Send on to the customer**.
 *
 * owr-s3-5 (R6 B2–B4; plan.md "a second door"): Pack it… / Open the plan… and the expand button open the shipment WINDOW; Ship it ships
 * at once; It arrived and Send on act at once; the payment that is due stands under the note before Send on.
 */
export interface ShipmentLineProps {
  readonly line: ShipLine
  readonly prefix: string
  readonly companyId: string
  readonly next: NextAct
  readonly note: WarehouseNote | null
  /** Send on from the note (the leg's window); false: the reader may not. */
  readonly sendOn: boolean
  readonly onLegAct?: (act: LegAct) => void
  readonly onRowAct?: (act: RowAct) => void
  /** owr-s3-5 step 2: open the shipment window (Pack it… · Open the plan… · the expand button); absent (design index): its Warehouse page. */
  readonly onOpen?: () => void
  /** owr-s3-5 step 2: Ship it, at once (the window shows only when refused or warned). */
  readonly onShip?: () => void
  /** owr-s3-10b: the row's Mark delivered in one press (ship.js:139 sbtn('shDelivered')); absent (design index): the tab's own door. */
  readonly onDeliver?: () => void
}

const ICON: Readonly<Record<string, ReactNode>> = Object.freeze({
  DRAFT: <FileText size={16} aria-hidden />,
  PACKED: <Package size={16} aria-hidden />,
  SHIPPED: <Truck size={16} aria-hidden />,
  DELIVERED: <CheckCheck size={16} aria-hidden />,
  RETURNED: <Undo2 size={16} aria-hidden />,
  CANCELLED: <XCircle size={16} aria-hidden />,
})

export function ShipmentLineView({ line, prefix, companyId, next, note, sendOn, onLegAct, onRowAct, onOpen, onShip, onDeliver }: ShipmentLineProps): ReactElement {
  const t = useT('order-shipments')
  const s = useT('shipments')
  const w = useT('ship-ways')
  const o = useT('orders')
  const say = useShipSay()
  const locale = useLocale()
  const ref = { id: line.id, number: line.number }
  const href = shipmentHref(prefix, companyId, ref)
  const day = (at: string) => formatDate(at, { locale })
  const carrier = line.carrier ?? (line.transportBy === 'SENDER' ? t('line.ownVan') : line.transportBy === 'RECIPIENT' ? t('line.collected') : t('line.noCarrier'))
  const small = [
    line.to.kind === 'warehouse' ? t('line.toWarehouse', { name: line.to.name }) : t('line.toCustomer', { name: line.to.name }),
    ...(line.sentOn ? [t('line.sentOn')] : []),
    carrier,
    ...(line.others.length > 0 ? [t('line.alsoCarries', { orders: line.others.join(', ') })] : []),
    ...(line.leftAt ? [t('line.left', { day: day(line.leftAt) })] : []),
    ...(line.expectedAt ? [t('line.expected', { day: day(line.expectedAt) })] : []),
    ...(line.arrivedAt ? [t('line.arrived', { day: day(line.arrivedAt) })] : []),
    ...(line.deliveredAt ? [t('line.delivered', { day: day(line.deliveredAt) })] : []),
    ...(line.ddt ? [s('ready.ddt.ok', { number: line.ddt })] : []),
    ...(line.elsewhere ? [o(line.elsewhere.key, line.elsewhere.params)] : []),
    ...(line.noDdt ? [t('ships.chip.noDdt')] : []),
    ...(line.splitFrom ? [t('ships.chip.splitFrom', { number: line.splitFrom })] : []),
    ...(line.mergedInto ? [t('ships.chip.mergedInto', { number: line.mergedInto })] : []),
  ]
  const chip =
    line.status === 'SHIPPED' ? (
      <StateChip life={line.atWarehouse ? 'AT_OUR_WAREHOUSE' : 'SHIPPED'} />
    ) : line.status === 'DELIVERED' ? (
      <StateChip life="DELIVERED" />
    ) : (
      <StateChip chip={{ words: s(`status.${line.status}`), tone: line.status === 'PACKED' ? 'violet' /* owr-s3-20 (R7-3; ship.js:20 SH_STATE: packed is violet) */ : line.status === 'RETURNED' ? 'warning' : 'neutral', mark: line.status === 'PACKED' ? Package : line.status === 'RETURNED' ? Undo2 : line.status === 'CANCELLED' ? XCircle : FileText, line: true }} />
    )
  const icon = line.atWarehouse ? <Warehouse size={16} aria-hidden /> : (ICON[line.status] ?? <FileText size={16} aria-hidden />)
  return (
    <div className="fw-os-line-wrap">
      <div className={`fw-os-line${line.status === 'CANCELLED' ? ' is-cancelled' : ''}`} id={rowAnchor('Shipment', line.id) /* F-SA-266: the thread's and the legend's link to the row */} tabIndex={-1}>
        <span className="fw-os-line-i">{icon}</span>
        <span className="fw-os-line-m">
          <span>
            <b>{line.number}</b>
            {line.all !== null ? ` · ${t('line.pieces', { count: line.all })}` : ''}
            {line.mine !== null && line.all !== null && line.mine !== line.all ? ` ${t('line.ofThis', { count: line.mine })}` : ''}
            {line.parcels !== null && line.parcels > 0 ? ` · ${t('line.parcels', { count: line.parcels })}` : ''}
          </span>
          <small className="fw-os-line-s">
            {small.join(' · ')}
            {line.tracking.length > 0 ? (
              <>
                {' · '}
                <span className="fw-os-code">{line.tracking.join(', ')}</span>
              </>
            ) : null}
          </small>
        </span>
        {line.held ? (
          <Tag tone="danger">
            <Pause size={12} aria-hidden /> {t('line.onHold')}
          </Tag>
        ) : null}
        {chip}
        <NextButton next={next} href={href} companyId={companyId} prefix={prefix} line={line} onLegAct={onLegAct} onRowAct={onRowAct} onOpen={onOpen} onShip={onShip} onDeliver={onDeliver} say={say} w={w} t={t} />
        {onOpen ? (
          // owr-s3-5 step 2 (ship.js shRow `ibtn('modal','shp|…','expand')`): the expand button opens the shipment window.
          <Button size="sm" variant="quiet" onClick={onOpen} aria-label={t('line.open', { number: line.number })} title={t('line.open', { number: line.number })}>
            <Maximize2 size={14} aria-hidden />
          </Button>
        ) : (
          <Button size="sm" variant="quiet" asChild>
            <Link href={href} aria-label={t('line.open', { number: line.number })} title={t('line.open', { number: line.number })}>
              <Maximize2 size={14} aria-hidden />
            </Link>
          </Button>
        )}
      </div>
      {note?.paymentDue ? (
        // owr-s3-5 (R6 B3; ship.js shipModal's owing note): the payment that is due, BEFORE Send on — a warning, never a stop.
        // owr-s3-10 (owr-b-13 13.2): the design's note (its bank icon, the bold first sentence, the rest).
        <Note tone="warn" icon={<Landmark aria-hidden />} lead={w('leg.paymentDue.title')}>
          {w('leg.paymentDue.body')}
        </Note>
      ) : null}
      {(note?.asks ?? []).map((kind) => (
        <Note key={kind} tone="warn" icon={<Landmark aria-hidden />} lead={w(ORDER_WARNING_WORD_KEYS[kind])}>
          {w('leg.warningWhy')}
        </Note>
      ))}
      {note ? (
        // owr-s3-10 (prototype ship.js:162 `whNote`): `.note.info` with a check once the label is here, else `.note.warn` with the
        // hourglass; the bold sentence, then Send on as the design's small button inline after it (primary once the label is here).
        <Note tone={note.kind === 'label' ? 'info' : 'warn'} icon={note.kind === 'label' ? <Check aria-hidden /> : <Hourglass aria-hidden />} lead={note.kind === 'label' ? t('note.label') : t('note.waits', { place: note.place })}>
          {sendOn ? (
            <Button size="sm" className="fw-os-note-act" variant={note.kind === 'label' ? 'primary' : undefined} onClick={() => onLegAct?.('SEND_ON')}>
              <Truck size={14} aria-hidden /> {w('leg.act.sendOn')}
            </Button>
          ) : null}
        </Note>
      ) : null}
    </div>
  )
}

function NextButton({
  next,
  href,
  companyId,
  prefix,
  line,
  onLegAct,
  onRowAct,
  onOpen,
  onShip,
  onDeliver,
  say,
  w,
  t,
}: {
  next: NextAct
  href: string
  companyId: string
  prefix: string
  line: ShipLine
  onLegAct?: (act: LegAct) => void
  onRowAct?: ShipmentLineProps['onRowAct']
  onOpen?: () => void
  onShip?: () => void
  onDeliver?: () => void
  say: ReturnType<typeof useShipSay>
  w: ReturnType<typeof useT>
  t: ReturnType<typeof useT>
}): ReactElement | null {
  if (!next) return null
  if (next.kind === 'open')
    return onOpen ? (
      <Button size="sm" onClick={onOpen}>
        <Package size={14} aria-hidden /> {t(next.word === 'pack' ? 'line.pack' : 'line.plan')}
      </Button>
    ) : (
      <Button size="sm" asChild>
        <Link href={href}>
          <Package size={14} aria-hidden /> {t(next.word === 'pack' ? 'line.pack' : 'line.plan')}
        </Link>
      </Button>
    )
  if (next.kind === 'ship')
    return (
      <Button size="sm" onClick={onShip}>
        <Truck size={14} aria-hidden /> {t('line.ship')}
      </Button>
    )
  if (next.kind === 'step')
    return (
      <Button size="sm" asChild>
        <Link href={shipmentTabHref(prefix, companyId, { id: line.id, number: line.number }, next.tab)}>{t(`ships.next.${next.step}`)}</Link>
      </Button>
    )
  if (next.kind === 'leg')
    return (
      <Button size="sm" onClick={() => onLegAct?.(next.act)}>
        <Check size={14} aria-hidden /> {w('leg.act.arrived')}
      </Button>
    )
  // owr-s3-10b (ship.js:139 sbtn('shDelivered', …, 'Mark delivered', 'check')): Mark delivered is ONE press — the design's words, no "…".
  if (next.act.id === 'delivered' && onDeliver)
    return (
      <Button size="sm" onClick={onDeliver}>
        <Check size={14} aria-hidden /> {t('line.markDelivered')}
      </Button>
    )
  return (
    <Button size="sm" onClick={() => onRowAct?.(next.act)}>
      <Check size={14} aria-hidden /> {say(next.act.label)}
    </Button>
  )
}
