'use client'

import { useState, type ReactNode } from 'react'
import { MapPin, Truck } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import type { Order } from '../../../api'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { LineMenuButton } from '../../view/LineMenu'
import { PartFailed, Section } from '../../../../../../lib/record-sections/Kit' // F-OS-101: the Production kit, in place
import { elsewhereDoorOf, planOf, rowActsOf } from '../doors'
import { nextActOf, shipLineOf, warehouseNoteOf } from '../look'
import { shownShipments } from '../model'
import { nextOf } from '../rows'
import type { WhereModel } from '../where'
import { copyLinkTo, kitId } from './hrefs'
import { ShipmentLineView } from './ShipmentLine'
// owb-ss3 step 3.2: each row's leg (to our warehouse first) and the plan right.
import type { OrderLegsModel } from '../legs/OrderLegs'
import { legActsOf } from '../legs/model'

/**
 * F-OS-103 (order SHIPMENTS tab) — section 2 "Shipments" (#shipments; the old #deliveries lands here), look-matched in owb-ss-lm1d
 * (ship.js `shipmentsTab` "2 — the shipments that carry this order"): no sentence while there are shipments (the prototype's head counts
 * them), "No shipment yet: 7 garments are ready now." when there is none; the head keeps Record a shipment made elsewhere… · ⋯ · ⓘ; ONE
 * line per shipment (ShipmentLine.tsx: its next step and the door to its page in Warehouse, where the old row's parcels, size grids, dates,
 * DDT and ⋯ acts are), a shipment at our warehouse with its note and Send on; "Show N cancelled". Create shipment… and the drafts this
 * order may join ("Add to SH-…") stand in the tab's answer line (ShipmentsHead). Draws its model (look.ts, doors.ts); reads nothing.
 */
export function ShipmentsSection({ order, model, actions, where, legs }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions; where: WhereModel; /* owb-ss3 */ legs?: OrderLegsModel }) {
  const t = useT('order-shipments')
  const o = useT('orders')
  const [showCancelled, setShowCancelled] = useState(false)
  const rows = order.chain.shipments
  const shown = shownShipments(rows, showCancelled)
  const deliveries = model.shipmentDeliveries ?? null
  const byId = new Map((deliveries?.value?.shipments ?? []).map((row) => [row.id, row]))
  // owb-ss3 (settle L3): plan OR pack and send (shipping.plan OR shipping.manage).
  const plan = planOf(model.can, legs?.rights ?? null)
  // Pack and send: shipping.manage (the order read's createShipment ability, or the legs' send right).
  const send = legs?.rights.send === true || model.can.createShipment === true
  const elsewhere = elsewhereDoorOf(model.elsewhere, model.can)
  const buttons: ReactNode[] = []
  // F-OP-123: goods that left with a paper DDT written outside Nexus — hidden without the rights (D2), held with words by the order's state.
  if (elsewhere)
    buttons.push(
      <Button key="elsewhere" size="sm" heldReason={elsewhere.held ? o(elsewhere.held.key, elsewhere.held.params) : null} onClick={() => actions?.onRecordElsewhere?.()}>
        {o('elsewhere.title')}
      </Button>,
    )
  const more = <LineMenuButton label={t('ships.more')} items={[{ id: 'warehouse', label: t('ships.openWarehouse'), href: `${model.prefix}/warehouse/shipments` }, { id: 'copy', label: t('ships.copyLink'), onSelect: () => copyLinkTo('shipments') }]} />
  const info = <p>{t('ships.info')}</p>
  const live = shown.rows.length
  // One quiet line when nothing is shown (an order whose every shipment is cancelled shows the toggle, H2-B1).
  const empty = !plan ? t('ships.empty.warehouse') : where.mode === 'today' ? t('ships.empty.plain') : where.totals.ready > 0 ? t('ships.empty.ready', { count: where.totals.ready }) : t('ships.empty.nothing')
  return (
    <Section id={kitId('shipments')} title={o('ship.listTitle')} answer={live === 0 ? empty : null} buttons={buttons} more={more} info={info} icon={<Truck />} tone={live > 0 ? 'cyan' : 'slate'} count={live} /* owb-ss-lm1e: ship.js sec(truck, cyan, n) */>
      {/* L5: the old Deliveries card's address lands here (its card is in the shipments' pages now). */}
      <span id="deliveries" className="fw-os-alias" tabIndex={-1} />
      {deliveries?.problem ? <PartFailed part={t('ships.deliveriesPart')} problem={deliveries.problem} onRetry={actions?.shipmentsTab?.onRetryDeliveries} /> : null}
      {live > 0 || model.deliverTo ? (
        <div className="fw-os-lines">
          {/* owr-s3-fin2 (audit row 28; ship.js:162 `qdirect`): a direct delivery to the customer's own customer stands here too — the name
              on the parcel and the address the customer shared for THIS order, nothing else of that customer */}
          {model.deliverTo ? (
            <div className="fw-os-line-wrap">
              <div className="fw-os-line">
                <span className="fw-os-line-i">
                  <MapPin size={16} aria-hidden />
                </span>
                <span className="fw-os-line-m">
                  <b>{t('ships.direct', { name: model.deliverTo.name })}</b>
                  <small className="fw-os-line-s">{model.deliverTo.line}</small>
                </span>
                <Tag tone="info">{t('ships.shared')}</Tag>
              </div>
            </div>
          ) : null}
          {shown.rows.map((row) => {
            const leg = legs?.legs.get(row.id) ?? null
            const legActs = leg && legs ? legActsOf(leg, legs.rights) : []
            const line = shipLineOf(row, order, leg)
            const next = nextActOf(line, { plan, send, legActs, rowActs: rowActsOf(row, order.id, byId.get(row.id) ?? null, model.can, leg), step: nextOf(row) })
            return (
              <ShipmentLineView
                key={row.id}
                line={line}
                prefix={model.prefix}
                companyId={order.companyId}
                next={next}
                note={warehouseNoteOf(leg)}
                sendOn={legActs.includes('SEND_ON')}
                onLegAct={legs ? (act) => legs.onAct(row.id, act) : undefined}
                onRowAct={(act) => actions?.shipmentsTab?.onAct?.(row.id, act.id, act.holdId)}
                // owr-s3-5 step 2: the shipment window (a second door on the Warehouse commands) and the row's Ship it.
                onOpen={legs ? () => legs.onOpenShipment(row.id, { onChanged: actions?.onReload, onMarkDelivered: () => actions?.shipmentsTab?.onAct?.(row.id, 'delivered') }) : undefined}
                onShip={legs ? () => legs.onOpenShipment(row.id, { onChanged: actions?.onReload, shipAtOnce: true }) : undefined}
                // owr-s3-10b (the lead's decision: the design's one press, ship.js:109): Mark delivered at once; over a carrier's labels the
                // server asks why, and the tab's own delivered window asks it.
                onDeliver={legs ? () => legs.onOpenShipment(row.id, { onChanged: actions?.onReload, deliverAtOnce: true, onMarkDelivered: () => actions?.shipmentsTab?.onAct?.(row.id, 'delivered') }) : undefined}
              />
            )
          })}
        </div>
      ) : null}
      {shown.cancelled > 0 ? (
        <div className="fw-os-foot">
          <button type="button" className="fw-pt-link" onClick={() => setShowCancelled((value) => !value)} aria-expanded={showCancelled}>
            {showCancelled ? o('ship.hideCancelled') : o('ship.showCancelled', { count: shown.cancelled })}
          </button>
        </div>
      ) : null}
    </Section>
  )
}
