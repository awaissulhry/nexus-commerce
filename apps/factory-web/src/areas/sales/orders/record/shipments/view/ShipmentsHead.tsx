'use client'

import Link from 'next/link'
import { Boxes, Eye, Plus, Truck } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../../lib/i18n/provider'
import type { Order } from '../../../api'
import { readOnlyOnPage } from '../../../model'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { createDoorOf, planOf } from '../doors'
import { answerToneOf, headOf } from '../head'
import type { OrderLegsModel } from '../legs/OrderLegs'
import type { WhereModel } from '../where'
import { sentenceOf, useShipSay } from './say'

/**
 * F-OS-101 (order SHIPMENTS tab, 10-design §3), look-matched in owb-ss-lm1c (ship.js `shipmentsTab` `answerLine`; walk 56) — the tab's one
 * answer above its sections, drawn as the prototype's answer line: a card tinted by where the order stands (every piece left: green ·
 * partly: blue · ready, not shipped, or a problem: yellow · nothing yet: grey), a truck tile, the lead in bold ("**Partly shipped · 2 of 7
 * garments have left.**") and the rest after it, and at its right the tab's ONE **Create shipment · 12 pieces…** (moved here from the
 * Shipments section, as the prototype; hidden without the plan right; owr-a-f15 (W8; ship.js:153): no button when nothing is ready, as
 * P — never a held one) and — owb-ss-lm1d — the drafts this
 * order may join ("Add to SH-…", F-OP-122). Under the sentence, once for the whole
 * tab, "Read-only: …" for a reader who changes nothing on the page. Draws its model (shipments/head.ts, doors.ts); reads nothing.
 */
export function ShipmentsHead({ order, model, actions, where, legs }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions; where: WhereModel; legs?: OrderLegsModel }) {
  const say = useShipSay()
  const s = useT('shipments')
  const t = useT('order-shipments')
  const o = useT('orders')
  const depth = useT('warehouse-shipments-depth') // the join reasons, in the Warehouse's own words
  const head = headOf(order, where, model.shipmentDeliveries?.value ?? null)
  const [lead, ...rest] = head.parts.map(say)
  const readOnly = readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold })
  // owb-ss3 (settle L3): Create shipment… opens for plan OR pack and send (shipping.plan OR shipping.manage). owr-b-68 (BLOCKS D22): also
  // while garments are still being made, for who may ship them before their release (shipping.unreleased.override).
  const create = createDoorOf(order, { createShipment: planOf(model.can, legs?.rights ?? null), shipUnreleased: model.can.shipUnreleased }, where, model.prefix, !!actions?.onCreateShipment)
  const ready = where.mode === 'counted' ? where.totals.ready : 0
  const words = ready > 0 ? t('ships.create.withCount', { count: ready }) : o('step.createShipment')
  return (
    <div id="ship-answer" className={`fw-os-ans is-${answerToneOf(head, order, where)}`}>
      <span className="fw-os-ans-i" aria-hidden>
        <Truck size={17} />
      </span>
      <p className="fw-os-ans-p">
        {lead ? <b>{sentenceOf([lead])}</b> : null}
        {rest.length > 0 ? ` ${sentenceOf(rest)}` : null}
        {readOnly ? (
          <span className="fw-os-head-wall">
            <Eye size={13} aria-hidden /> {s('record.readOnly')}
          </span>
        ) : null}
      </p>
      {create.kind === 'open' ? (
        create.inPlace ? (
          <Button size="sm" onClick={() => actions?.onCreateShipment?.()}>
            <Plus size={14} aria-hidden /> {words}
          </Button>
        ) : (
          <Button size="sm" asChild>
            <Link href={create.href}>
              <Plus size={14} aria-hidden /> {words}
            </Link>
          </Button>
        )
      ) : null}
      {/* owr-s2-ov3 (BLOCKS A18): ready, the delivery address still to follow — the door says why it waits. */}
      {create.kind === 'held' ? (
        <Button size="sm" heldReason={say(create.words)}>
          <Plus size={14} aria-hidden /> {words}
        </Button>
      ) : null}
      {/* F-OP-122 → owb-ss-lm1d (ship.js: "Add to SH-…" beside Create shipment): the customer's DRAFTs this order may join (shipping.manage). */}
      {(model.joinable ?? []).map((row) => (
        <Button key={row.shipmentId} size="sm" heldReason={row.held ? depth(row.held.key, row.held.params) : null} onClick={() => actions?.onJoinShipment?.(row.shipmentId)}>
          <Boxes size={14} aria-hidden /> {t('ships.addTo', { number: row.number })}
        </Button>
      ))}
    </div>
  )
}
